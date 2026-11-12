/**
 * Duck: a second opinion on a session, on the other model family, in a Rex pane to its right. `/duck` opens this
 * session's Duck or focuses it; `/duck-new` replaces it. The Duck reads the main session's transcript with
 * `duck_read` and sends it notes with `send_to_session`. See README.md.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ownRecord, publishFields } from "../live-sessions/hub.js";
import { isAlive, listLive, liveDir, socketPath } from "../live-sessions/records.js";
import { request, type Response } from "../live-sessions/socket.js";
import { focusTerminal, inRex, splitRight } from "../rex/rex.js";
import {
    DUCK_ENTRY,
    DUCK_OF_ENTRY,
    type DuckPairing,
    duckOf,
    type MainPairing,
    otherModel,
    pairedDuck,
} from "./pairing.js";
import {
    type Cursor,
    entryDetail,
    hasEntry,
    type Page,
    readBranch,
    readFrom,
    readPage,
    readWholeBranch,
    resume,
    turnsStart,
    hasTurns,
} from "./read.js";

/** How long /duck focuses the pane it just opened while the Duck starts and has no record yet. */
const STARTUP_MS = 15_000;
const QUIT_TIMEOUT_MS = 2000;
const EXIT_WAIT_MS = 3000;

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function text(value: string, cursor?: Cursor) {
    return { content: [{ type: "text" as const, text: value }], details: cursor ? { cursor } : {} };
}

function pageText(heading: string, page: Page, previous: Cursor | undefined) {
    if (!page.text) return text("Nothing new in the main session since your last read.", previous);
    const more = page.more ? "\n\n[more follows: call duck_read again to continue]" : "";
    return text(`${heading}\n\n${page.text}${more}`, page.cursor ?? previous);
}

/** Where the Duck stopped reading: the cursor of its latest `duck_read`. */
function lastCursor(branch: SessionEntry[]): Cursor | undefined {
    for (let index = branch.length - 1; index >= 0; index--) {
        const entry = branch[index]!;
        if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
        if (entry.message.toolName !== "duck_read") continue;
        const cursor = (entry.message.details as { cursor?: Cursor } | undefined)?.cursor;
        if (cursor) return cursor;
    }
    return undefined;
}

async function quit(pid: number): Promise<Response> {
    try {
        return await request(socketPath(liveDir(), pid), { type: "quit" }, QUIT_TIMEOUT_MS);
    } catch (error) {
        return { ok: false, error: errorText(error) };
    }
}

async function waitForExit(pid: number): Promise<void> {
    const until = Date.now() + EXIT_WAIT_MS;
    while (isAlive(pid) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
}

function registerDuckRead(pi: ExtensionAPI, pairing: DuckPairing): void {
    pi.registerTool({
        name: "duck_read",
        label: "Read Main Session",
        description:
            "Read the main session's conversation (its current branch): every message whole, each stretch of tool activity as one line with the call that shows it in full. Without arguments, the first read starts at the beginning and later reads return what's new since your last read. turns: its last N user turns instead. entry: one stretch of tool activity (or one entry) in full, by the id it shows. Long output comes in pages, and the output says how to continue.",
        promptSnippet: "Read the main session's conversation",
        parameters: Type.Object({
            turns: Type.Optional(
                Type.Integer({ minimum: 1, maximum: 50, description: "Read its last N user turns instead." }),
            ),
            entry: Type.Optional(
                Type.String({ description: "An entry id from the conversation: that entry in full." }),
            ),
            offset: Type.Optional(Type.Integer({ minimum: 0, description: "With entry: where to continue." })),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            const file = pairing.mainFile;
            if (!existsSync(file)) return text("The main session has nothing on disk yet: it hasn't had a prompt.");
            if (params.entry) {
                const branch = await readBranch(file, hasEntry(params.entry));
                const index = branch.findIndex((entry) => entry.id === params.entry);
                if (index === -1) throw new Error(`No entry ${params.entry} on the main session's current branch`);
                return text(readFrom(entryDetail(branch, index), params.entry, params.offset ?? 0));
            }
            if (params.turns) {
                const branch = await readBranch(file, hasTurns(params.turns));
                const heading = `Its last ${params.turns} user turn${params.turns === 1 ? "" : "s"}:`;
                return pageText(heading, readPage(branch, turnsStart(branch, params.turns)), undefined);
            }
            const cursor = lastCursor(ctx.sessionManager.getBranch());
            if (cursor) {
                const branch = await readBranch(file, hasEntry(cursor.entryId));
                const { start, offset } = resume(branch, cursor);
                if (start !== -1) return pageText("Since your last read:", readPage(branch, start, offset), cursor);
            }
            const branch = await readWholeBranch(file);
            const moved = cursor ? "The main session moved to another branch since your last read. " : "";
            return pageText(`${moved}The main session from its start:`, readPage(branch, 0), cursor);
        },
    });
}

function duckPrompt(pairing: DuckPairing): string {
    return [
        "You are the Duck: a second opinion on another Pi session, the main session, on a different model family. The user talks to you in a pane next to it.",
        `The main session: session id ${pairing.main}, transcript ${pairing.mainFile}.`,
        "- duck_read shows the main session's conversation, then what's new since you last read it, and any tool activity in full.",
        `- send_to_session with target ${pairing.main} puts a note into the main session.`,
    ].join("\n");
}

export default function duck(pi: ExtensionAPI): void {
    pi.registerFlag("duck", { description: "Start as the Duck of this session id (set by /duck)", type: "string" });
    pi.registerFlag("duck-file", { description: "The main session's file (set by /duck)", type: "string" });

    /** Set while this session is a Duck. */
    let pairing: DuckPairing | undefined;
    /** The pane this session last opened a Duck in, while that Duck starts. */
    let opened: { duck: string; block: string; at: number } | undefined;
    /** A pairing made during a run, saved once it settles: never between a running turn's own entries. */
    let unsaved: MainPairing | undefined;

    pi.on("session_start", (event, ctx) => {
        const own = ctx.sessionManager.getSessionId();
        pairing = duckOf(ctx.sessionManager.getBranch(), own);
        const main = pi.getFlag("duck");
        const mainFile = pi.getFlag("duck-file");
        // The flags make a Duck only of the session the process starts with, not of one opened later in it.
        if (!pairing && event.reason === "startup" && typeof main === "string" && typeof mainFile === "string") {
            pairing = { duck: own, main, mainFile };
            pi.appendEntry(DUCK_OF_ENTRY, pairing);
        }
        if (!pairing) return;
        // duck loads before tank, so tank's first publish already sees this and leaves the tab title to the main
        // session.
        publishFields("duck", { main: pairing.main });
        registerDuckRead(pi, pairing);
    });

    pi.on("before_agent_start", (event) => {
        if (!pairing) return;
        event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, duck: duckPrompt(pairing) };
    });

    pi.on("agent_settled", () => {
        if (!unsaved) return;
        pi.appendEntry(DUCK_ENTRY, unsaved);
        unsaved = undefined;
    });

    const currentDuck = (ctx: ExtensionContext): string | undefined =>
        unsaved?.duck ?? pairedDuck(ctx.sessionManager.getEntries(), ctx.sessionManager.getSessionId());

    const liveDuck = (duckId: string) => listLive(liveDir()).find((session) => session.sessionId === duckId);

    const pairNewDuck = (ctx: ExtensionContext): string => {
        const entry: MainPairing = { duck: randomUUID(), main: ctx.sessionManager.getSessionId() };
        if (ctx.isIdle()) pi.appendEntry(DUCK_ENTRY, entry);
        else unsaved = entry;
        return entry.duck;
    };

    /** Start or resume the Duck in a pane to the right. A Duck that never had a prompt has no file and starts over. */
    const openDuck = async (ctx: ExtensionContext, duckId: string) => {
        const mainFile = ctx.sessionManager.getSessionFile();
        if (!mainFile) throw new Error("this session isn't saved (--no-session)");
        const sessionDir = ctx.sessionManager.getSessionDir();
        const command = ["pi", "--session-dir", sessionDir, "--session-id", duckId];
        command.push("--duck", ctx.sessionManager.getSessionId(), "--duck-file", mainFile);
        const started = readdirSync(sessionDir).some((name) => name.endsWith(`_${duckId}.jsonl`));
        if (!started) {
            const model = otherModel(ctx.scopedModels, ctx.model?.provider);
            if (!model) throw new Error("no model from another provider in your Ctrl+P models (enabledModels)");
            const label = ownRecord()?.label;
            command.push("--model", model, "--name", label ? `duck: ${label}` : "duck");
            // Its first prompt, as if you typed it: how you start a review of a session.
            command.push("--", `thoughts on ${mainFile} ?`);
        }
        const block = await splitRight(process.env.REX_BLOCK!, "duck", ctx.sessionManager.getCwd(), command);
        opened = { duck: duckId, block, at: Date.now() };
    };

    const guard = (ctx: ExtensionContext, command: string): boolean => {
        if (!inRex()) {
            ctx.ui.notify(`/${command} needs Rex.`, "error");
            return false;
        }
        if (pairing) {
            ctx.ui.notify(`This session is a Duck. Run /${command} in its main session.`, "info");
            return false;
        }
        return true;
    };

    pi.registerCommand("duck", {
        description: "Open this session's Duck (a second opinion on the other model family) in a pane to the right",
        handler: async (_args, ctx) => {
            if (!guard(ctx, "duck")) return;
            try {
                const duckId = currentDuck(ctx);
                if (duckId) {
                    const sessions = listLive(liveDir());
                    const live = sessions.find((session) => session.sessionId === duckId);
                    if (live) {
                        if (!live.terminalId) throw new Error("it runs outside Rex");
                        await focusTerminal(live.terminalId);
                        return;
                    }
                    // The pane opened moments ago, while the Duck starts and has no record yet. A session that
                    // publishes from that pane is not the Duck: the Duck would have matched above.
                    const starting = opened?.duck === duckId && Date.now() - opened.at < STARTUP_MS;
                    const block = starting ? opened!.block : undefined;
                    if (block && !sessions.some((session) => session.terminalId === block)) {
                        const focused = await focusTerminal(block).then(
                            () => true,
                            () => false,
                        );
                        if (focused) return;
                    }
                }
                await openDuck(ctx, duckId ?? pairNewDuck(ctx));
            } catch (error) {
                ctx.ui.notify(`Couldn't open the Duck: ${errorText(error)}`, "error");
            }
        },
    });

    pi.registerCommand("duck-new", {
        description: "Replace this session's Duck with a fresh one",
        handler: async (_args, ctx) => {
            if (!guard(ctx, "duck-new")) return;
            try {
                const old = currentDuck(ctx);
                const live = old ? liveDuck(old) : undefined;
                if (live) {
                    const response = await quit(live.pid);
                    if (!response.ok) {
                        ctx.ui.notify(`The Duck stays open: ${response.error}.`, "warning");
                        return;
                    }
                    await waitForExit(live.pid);
                }
                opened = undefined;
                await openDuck(ctx, pairNewDuck(ctx));
            } catch (error) {
                ctx.ui.notify(`Couldn't open a new Duck: ${errorText(error)}`, "error");
            }
        },
    });

    // A Duck belongs to its main session: when the main session switches to another one, its Duck quits, unless it is
    // busy. Its session stays, so /duck after coming back resumes it.
    pi.on("session_shutdown", async (event, ctx) => {
        if (unsaved) {
            pi.appendEntry(DUCK_ENTRY, unsaved);
            unsaved = undefined;
        }
        if (pairing || !["new", "resume", "fork"].includes(event.reason)) return;
        const duckId = currentDuck(ctx);
        const live = duckId ? liveDuck(duckId) : undefined;
        if (!live) return;
        const response = await quit(live.pid);
        if (!response.ok) ctx.ui.notify(`The Duck of the previous session stays open: ${response.error}`, "warning");
    });
}
