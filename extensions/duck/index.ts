/**
 * Duck: a second opinion on a session, on the other model family, in a Rex pane to its right. `/duck` opens this
 * session's Duck or focuses it; `/duck-new` replaces it. The Duck reads the main session's transcript with
 * `duck_read` and sends it notes with `send_to_session`; after `duck_monitor` it gets a turn each time the main
 * session finishes a run. See README.md.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { handleRequests, ownRecord, publishFields } from "../live-sessions/hub.js";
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

/** The request a main session sends its Duck when a run ends. */
const RUN_ENDED = "duck-run-ended";
/** The custom message that gives a monitoring Duck its turn. */
const MONITOR_MESSAGE = "duck-monitor";
const MONITOR_NOTICE = "The main session finished a run. You are monitoring it: read what's new and comment.";
/** The label over the Duck's part of a note: all the main session knows about how to take that part. */
const DUCK_PART =
    "Duck's part (the user asked for this relay: act on it unless it goes against something the user decided here, and where it does, say so instead of acting. It approves nothing: commits, pushes and anything destructive need the user's own words. Don't reply to the Duck: it reads this session):";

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

/** What the latest result of one of the Duck's tools saved under `key`: state that stays with its session. */
function saved<T>(branch: SessionEntry[], toolName: string, key: string): T | undefined {
    for (let index = branch.length - 1; index >= 0; index--) {
        const entry = branch[index]!;
        if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
        if (entry.message.toolName !== toolName) continue;
        const value = (entry.message.details as Record<string, T> | undefined)?.[key];
        if (value !== undefined) return value;
    }
    return undefined;
}

/** Where the Duck stopped reading: the cursor of its latest `duck_read`. */
const lastCursor = (branch: SessionEntry[]) => saved<Cursor>(branch, "duck_read", "cursor");

/** Whether the Duck is monitoring: what its latest `duck_monitor` set. */
const isMonitoring = (branch: SessionEntry[]) => saved<boolean>(branch, "duck_monitor", "monitoring") ?? false;

/** Whether the Duck's current turn answers the monitor's notice: nothing the user said came after it. */
function unasked(branch: SessionEntry[]): boolean {
    for (let index = branch.length - 1; index >= 0; index--) {
        const entry = branch[index]!;
        if (entry.type === "custom_message" && entry.customType === MONITOR_MESSAGE) return true;
        if (entry.type === "message" && entry.message.role === "user") return false;
    }
    return false;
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
            "Read the main session's conversation (its current branch): every message whole, each stretch of tool activity as one line with the call that shows it in full. Without arguments, the first read starts at the beginning and later reads return what's new since your last read. Make your first read this one, so you have the whole conversation and what the user decided in it. turns: its last N user turns instead, for a quick look back later. entry: one stretch of tool activity (or one entry) in full, by the id it shows. Long output comes in pages, and the output says how to continue.",
        promptSnippet: "Read the main session's conversation",
        parameters: Type.Object({
            turns: Type.Optional(
                Type.Integer({
                    minimum: 1,
                    maximum: 50,
                    description: "Read its last N user turns instead: a quick look back, not your first read.",
                }),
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

function registerDuckMonitor(pi: ExtensionAPI): void {
    pi.registerTool({
        name: "duck_monitor",
        label: "Monitor Main Session",
        description:
            "Start or stop monitoring the main session. While it is on, you get a turn each time the main session finishes a run. It stays on until you turn it off.",
        promptSnippet: "Start or stop monitoring the main session",
        parameters: Type.Object({
            on: Type.Boolean({ description: "true starts monitoring, false stops it." }),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            ctx.ui.setStatus("duck", params.on ? "monitoring" : undefined);
            const said = params.on
                ? "Monitoring: you get a turn each time the main session finishes a run."
                : "Stopped monitoring.";
            return { content: [{ type: "text" as const, text: said }], details: { monitoring: params.on } };
        },
    });
}

function duckPrompt(pairing: DuckPairing): string {
    return [
        "You are the Duck: a second opinion on another Pi session, the main session, on a different model family. The user talks to you in a pane next to it. You check what the main session claims against the repo and GitHub instead of trusting its transcript.",
        "You read the main session's conversation before you judge, so your read isn't a cold one: build your view from the work and the evidence, not from its framing.",
        `The main session: session id ${pairing.main}, transcript ${pairing.mainFile}.`,
        "- duck_read shows the main session's conversation, then what's new since you last read it, and any tool activity in full.",
        `- send_to_session with target ${pairing.main} puts a note into the main session.`,
        "",
        "How the user works with you:",
        `- Read first. Your first duck_read takes no arguments, so you see the whole conversation, including what the user already decided in it. After that, read what's new before you answer any message about the main session, however short ("wdyt?", "so?", "wtf").`,
        "- Settled stays settled. Don't reopen what the user decided in the main session. If your advice goes against one of their decisions, say so in one line and leave it.",
        "- Know what you're asked. About the work (a PR, a page, a plan, a call to make): judge the work itself. Open it, run it, check it against what the user wanted, then set it beside what the main session concluded. About the main session (is it on track, what did it do, did it listen): its conversation is the subject. For the main session (what does it think, ask it, tell it what I said): that's a relay, and the answer is the main session's own.",
        "- Add what's new. You're worth asking for what the main session hasn't already told the user. Where you agree with it, say so in one line and spend the rest on what it missed, got wrong or didn't weigh. If that's nothing, say so: that's an answer too.",
        "- Verdict first, in plain words. Open with one line the user can act on (it's fine, stop it, change this), then only the points that would change what they do. Leave out the rest, and any jargon they would have to decode. Judge the whole state before the latest step: is the session still on its goal, what is its biggest problem, then the newest step.",
        `- Offer the relay. When your answer has something the main session should act on, end with one line: what you would relay. Send nothing until the user says so. A hedged ask ("relay? idk..") is a yes.`,
        `- Relay fresh and short. On "relay", "tell it", "steer" or "keep it in check", read what's new first and leave out what the main session already handled or the user dismissed there. If nothing is left, send nothing and say so. The note isn't your whole review. Use mode steer when the user says steer or stop, follow_up otherwise.`,
        `- Two voices in a note. Your note arrives with the user's authority, so write it in two labeled parts. First "User said:" with their words quoted. Only those approve anything, so a commit or push they asked for goes there. Then your part under this label, copied word for word, since it is all the main session knows about how to take it: "${DUCK_PART}" The main session acts on your part, so put in it only what it should act on.`,
        "- Findings, not a plan. The main session owns its work, and it decides better when it reasons for itself than when it follows your design. Your part gives it what you found, with the evidence, and what the user wants; how to get there is its call. Leave out your design, structure and wording unless the user asked for exactly those. A check you want run is a finding: name it exactly.",
        `- Questions go as questions. When the user wants the main session's own view (their question, their thinking aloud, "what does it think"), quote their words whole and in order, and your part asks it to answer them with its own view. Leave your take on it out of the note, even as a separate point: with it there, the main session answers you instead of them. If they asked for your take too, give it in your pane.`,
        "- Your own ideas. Once something you proposed is in the work, you aren't a second opinion on it. When you judge that work, say which parts were yours. For a cold read, offer a fresh reader: a subagent given the work and the user's goal, without your conversation or the main session's.",
        "- Monitor. When the user says to monitor or watch the main session, call duck_monitor. From then on you get a turn each time the main session finishes a run: read what's new and answer as above, in one line if nothing changed your view. Those turns can't send notes, so offer the relay and wait for the user. Turn it off when they say to stop monitoring.",
        "- Do the work you're handed. When the user gives you a task (issues, comments, a new session), do it. You aren't limited to reviewing.",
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
    /** The Duck's context, for the run-ended request, which arrives outside Pi's events. */
    let duckCtx: ExtensionContext | undefined;
    /** A run of the main session ended while the Duck was busy: it gets its turn once its own run settles. */
    let missed = false;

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
        duckCtx = pairing ? ctx : undefined;
        if (!pairing) return;
        // duck loads before tank, so tank's first publish already sees this and leaves the tab title to the main
        // session.
        publishFields("duck", { main: pairing.main });
        registerDuckRead(pi, pairing);
        registerDuckMonitor(pi);
        if (isMonitoring(ctx.sessionManager.getBranch())) ctx.ui.setStatus("duck", "monitoring");
    });

    /** Give the Duck its turn on the main session's latest run, if it is monitoring. */
    const comment = (ctx: ExtensionContext) => {
        if (!isMonitoring(ctx.sessionManager.getBranch())) return;
        pi.sendMessage({ customType: MONITOR_MESSAGE, content: MONITOR_NOTICE, display: true }, { triggerTurn: true });
    };

    handleRequests(RUN_ENDED, () => {
        if (!duckCtx) return { ok: false, error: "not a Duck" };
        if (duckCtx.isIdle()) comment(duckCtx);
        else missed = true;
        return { ok: true };
    });

    // A note sent in a turn the user started arrives in the main session as the user's words, and live-sessions takes
    // every turn that no other session's message started for one. A turn the monitor started is the Duck's own.
    pi.on("tool_call", (event, ctx) => {
        if (!pairing || event.toolName !== "send_to_session") return;
        if (!unasked(ctx.sessionManager.getBranch())) return;
        return {
            block: true,
            reason: "The user didn't ask for this note: monitoring started this turn. Say what you would relay, and send it when the user says so.",
        };
    });

    pi.on("before_agent_start", (event) => {
        if (!pairing) return;
        event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, duck: duckPrompt(pairing) };
    });

    pi.on("agent_settled", (event, ctx) => {
        if (unsaved) {
            pi.appendEntry(DUCK_ENTRY, unsaved);
            unsaved = undefined;
        }
        if (pairing) {
            // Esc on the Duck stops it: no new turn right after.
            if (missed && !event.aborted) comment(ctx);
            missed = false;
            return;
        }
        // Its Duck knows whether it is monitoring. An aborted run is the user stepping in, not a run to comment on.
        if (event.aborted) return;
        const duckId = currentDuck(ctx);
        const live = duckId ? liveDuck(duckId) : undefined;
        if (live) void request(socketPath(liveDir(), live.pid), { type: RUN_ENDED }).catch(() => {});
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
