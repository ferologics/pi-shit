/**
 * live-sessions: every interactive Pi session publishes a record of itself and listens on a socket, so other sessions
 * and extensions can see and reach it. Other extensions add fields and request types through `hub.ts`. See README.md.
 */

import type { Server } from "node:net";
import { StringEnum } from "@earendil-works/pi-ai";
import {
    type ExtensionAPI,
    type ExtensionContext,
    getMarkdownTheme,
    type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { Box, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { clearHub, dispatch, extFields, handleRequests, ownRecord, setOwnRecord, startPublishing } from "./hub.js";
import { LABEL_CHARS, promptLabel } from "./label.js";
import { MESSAGE_HEADER, MESSAGE_TYPE, messageContent, type Sender, senderLine } from "./message.js";
import { projectOf } from "./project.js";
import {
    type LiveSession,
    listLive,
    liveDir,
    removeLive,
    resolveTarget,
    socketPath,
    terminalId,
    writeLive,
} from "./records.js";
import { close, listen, request, type Response } from "./socket.js";

/**
 * Messages that may start or continue runs in a row without input from you, so two sessions can't keep each other busy.
 * A message a session sends during a run you started counts as input from you.
 */
const MESSAGE_RUN_LIMIT = 3;

const RELOAD_COMMAND = "reload-global";
/** Argument for reloading only the session the command runs in: what a session asked to reload runs. */
const RELOAD_HERE = "--here";
/** A reload request's answer from an idle session; a busy one reloads once its run ends. */
const RELOADING_NOW = "reloading";
/** How long /reload-global waits for the idle sessions it asked to come back with a fresh record. */
const RELOAD_WAIT_MS = 15_000;

type Notify = (text: string, level: "info" | "warning") => void;
// A reload replaces the runtime and leaves the command's ctx stale, so /reload-global reports through the runtime the
// reload starts. Each runtime registers here at session start.
const NOTIFY = Symbol.for("live-sessions-notify");
const notifyHolder = globalThis as unknown as Record<symbol, Notify | undefined>;

// Once per process, not per extension runtime: /reload and /new replace the runtime but not the terminal.
function cleanUpOnExit(): void {
    const key = Symbol.for("live-sessions-exit");
    const holder = globalThis as unknown as Record<symbol, true | undefined>;
    if (holder[key]) return;
    holder[key] = true;
    const dir = liveDir();
    process.on("exit", () => removeLive(dir, process.pid));
}

function userText(entry: SessionEntry): string | undefined {
    if (entry.type !== "message" || entry.message.role !== "user") return undefined;
    const content = entry.message.content;
    if (typeof content === "string") return content;
    return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

function sessionLine(session: LiveSession, detail?: string): string {
    return `- ${session.project.name} · "${session.label}"${detail ? `: ${detail}` : ""}`;
}

interface ReloadAsked {
    now: LiveSession[];
    afterRun: LiveSession[];
    failed: string[];
}

/** Ask every other live session to reload. */
async function askToReload(dir: string): Promise<ReloadAsked> {
    const sessions = listLive(dir).filter((session) => session.pid !== process.pid);
    const results = await Promise.allSettled(
        sessions.map((session) => request(socketPath(dir, session.pid), { type: "reload" })),
    );
    const asked: ReloadAsked = { now: [], afterRun: [], failed: [] };
    sessions.forEach((session, index) => {
        const result = results[index]!;
        if (result.status === "rejected") {
            const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
            asked.failed.push(sessionLine(session, reason));
        } else if (!result.value.ok) asked.failed.push(sessionLine(session, result.value.error));
        else if (result.value.data === RELOADING_NOW) asked.now.push(session);
        else asked.afterRun.push(session);
    });
    return asked;
}

/** The sessions that haven't published a record started after `since` within the time. */
async function notBack(dir: string, sessions: LiveSession[], since: string): Promise<LiveSession[]> {
    const deadline = Date.now() + RELOAD_WAIT_MS;
    for (;;) {
        const fresh = new Set(
            listLive(dir)
                .filter((session) => session.startedAt > since)
                .map((session) => session.pid),
        );
        const missing = sessions.filter((session) => !fresh.has(session.pid));
        if (missing.length === 0 || Date.now() >= deadline) return missing;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
}

function reloadReport(asked: ReloadAsked, missing: LiveSession[]): { text: string; level: "info" | "warning" } {
    const reloaded = asked.now.length - missing.length;
    const lines = [`Reloaded this session and ${reloaded} other session${reloaded === 1 ? "" : "s"}.`];
    if (asked.afterRun.length > 0) {
        lines.push("Reloading once their run ends:", ...asked.afterRun.map((session) => sessionLine(session)));
    }
    if (missing.length > 0) {
        lines.push(
            `Asked, but not reloaded after ${RELOAD_WAIT_MS / 1000}s:`,
            ...missing.map((session) => sessionLine(session)),
        );
    }
    if (asked.failed.length > 0) lines.push("Not reached:", ...asked.failed);
    return { text: lines.join("\n"), level: missing.length > 0 || asked.failed.length > 0 ? "warning" : "info" };
}

export default function liveSessions(pi: ExtensionAPI): void {
    const dir = liveDir();
    let ctx: ExtensionContext | undefined;
    let base: Omit<LiveSession, "ext" | "updatedAt"> | undefined;
    let server: Server | undefined;
    let messageRuns = 0;
    /** Whether you were the last to speak here: no message has started or continued a run since you typed. */
    let userSpokeLast = true;
    /** Set once a reload request has queued this session's reload: it reloads once. */
    let reloadRequested = false;
    let published = "";
    /** Set while writes fail, so a lasting failure is reported once. */
    let writeFailing = false;
    /** First line of the session's first prompt: the label whenever the session has no name. */
    let firstPrompt = "";

    const publish = () => {
        if (!base) return;
        const record: LiveSession = { ...base, updatedAt: new Date().toISOString(), ext: extFields() };
        setOwnRecord(record);
        const { updatedAt: _, ...comparable } = record;
        const key = JSON.stringify(comparable);
        if (key === published) return;
        // Report instead of throwing: extensions publish from timers and input listeners outside Pi's event
        // handlers, where a throw would crash Pi. Unpublished state is written again on the next change.
        try {
            writeLive(dir, record);
        } catch (error) {
            if (!writeFailing) {
                const reason = error instanceof Error ? error.message : String(error);
                ctx?.ui.notify(`live-sessions: can't publish this session: ${reason}`, "error");
            }
            writeFailing = true;
            return;
        }
        published = key;
        writeFailing = false;
    };

    const readLabel = () => {
        if (!ctx || !base) return;
        if (!firstPrompt) {
            const prompt = ctx.sessionManager
                .getBranch()
                .map(userText)
                .find((text) => text?.trim() && !MESSAGE_HEADER.test(text));
            firstPrompt = promptLabel(prompt ?? "");
        }
        base.label = ctx.sessionManager.getSessionName()?.slice(0, LABEL_CHARS) || firstPrompt;
    };

    const deliver = (
        live: ExtensionContext,
        message: string,
        steer: boolean,
        from: Sender | undefined,
        forUser: boolean,
    ): Response => {
        const content = messageContent(message, from, forUser);
        // Past the limit, a busy session shows the message at the end of its turn, an idle one right away; neither
        // starts or continues a run on it.
        if (!forUser && messageRuns >= MESSAGE_RUN_LIMIT) {
            pi.sendMessage(
                { customType: MESSAGE_TYPE, content, display: true, details: { from } },
                { triggerTurn: false },
            );
            return {
                ok: true,
                data: "delivered without starting or continuing a run: too many messages in a row without input from the user",
            };
        }
        messageRuns = forUser ? 0 : messageRuns + 1;
        // The run is the message's now, even when it was sent on your behalf: what this session sends in it isn't.
        userSpokeLast = false;
        // As a user message it goes through Pi's own queue: shown above the editor while it waits, and put back into
        // the editor when a run is aborted, like a message you typed. An idle session ignores deliverAs and starts a run.
        const idle = live.isIdle();
        pi.sendUserMessage(content, { deliverAs: steer ? "steer" : "followUp" });
        if (idle) return { ok: true, data: "delivered; it started a run" };
        return { ok: true, data: steer ? "steered" : "queued as a follow-up" };
    };

    handleRequests("send", (incoming) => {
        if (!ctx) return { ok: false, error: "session not ready" };
        if (typeof incoming.message !== "string" || !incoming.message.trim()) {
            return { ok: false, error: "empty message" };
        }
        return deliver(
            ctx,
            incoming.message,
            incoming.mode === "steer",
            incoming.from as Sender | undefined,
            incoming.forUser === true,
        );
    });

    // Quits only when nothing would be lost: no run active, nothing typed and unsent.
    handleRequests("quit", () => {
        if (!ctx) return { ok: false, error: "session not ready" };
        if (!ctx.isIdle()) return { ok: false, error: "busy: a run is active" };
        if (ctx.ui.getEditorText().trim()) return { ok: false, error: "it has unsent text in its editor" };
        ctx.shutdown();
        return { ok: true, data: "quitting" };
    });

    // Only a command can reload, so the session runs one; it waits for the current run to end, so no run is cut off.
    handleRequests("reload", () => {
        if (!ctx) return { ok: false, error: "session not ready" };
        const idle = ctx.isIdle();
        if (!reloadRequested) {
            reloadRequested = true;
            pi.sendUserMessage(`/${RELOAD_COMMAND} ${RELOAD_HERE}`, { expandPromptTemplates: true });
        }
        return { ok: true, data: idle ? RELOADING_NOW : "reloading once its run ends" };
    });

    const stop = async () => {
        if (server) await close(server, socketPath(dir, process.pid));
        server = undefined;
        removeLive(dir, process.pid);
        clearHub();
        base = undefined;
        ctx = undefined;
        published = "";
    };

    pi.on("session_start", async (_event, startCtx) => {
        notifyHolder[NOTIFY] = (text, level) => startCtx.ui.notify(text, level);
        // pi-subagent children keep their own inbox until they move onto this mechanism.
        if (startCtx.mode !== "tui" || process.env.PI_SUBAGENT_RUN_DIR) return;
        ctx = startCtx;
        cleanUpOnExit();
        messageRuns = 0;
        userSpokeLast = true;
        firstPrompt = "";
        const cwd = startCtx.sessionManager.getCwd();
        base = {
            v: 2,
            pid: process.pid,
            sessionId: startCtx.sessionManager.getSessionId(),
            sessionFile: startCtx.sessionManager.getSessionFile(),
            cwd,
            project: { key: cwd, name: cwd.split("/").pop() || cwd },
            label: "",
            terminalId: terminalId(),
            model: startCtx.model ? `${startCtx.model.provider}/${startCtx.model.id}` : undefined,
            startedAt: new Date().toISOString(),
        };
        readLabel();
        startPublishing(publish);
        publish();

        const session = base;
        void projectOf(cwd).then((project) => {
            if (base !== session) return;
            session.project = project;
            publish();
        });
        try {
            server = await listen(socketPath(dir, process.pid), dispatch);
        } catch (error) {
            startCtx.ui.notify(
                `live-sessions: no message socket: ${error instanceof Error ? error.message : error}`,
                "warning",
            );
        }
    });

    pi.on("session_shutdown", () => stop());

    pi.on("session_info_changed", () => {
        readLabel();
        publish();
    });

    pi.on("model_select", (event) => {
        if (!base) return;
        base.model = `${event.model.provider}/${event.model.id}`;
        publish();
    });

    pi.on("input", (event) => {
        if (event.source === "extension") return;
        messageRuns = 0;
        userSpokeLast = true;
        if (!firstPrompt && !event.text.trimStart().startsWith("/")) {
            firstPrompt = promptLabel(event.text);
            readLabel();
            publish();
        }
    });

    pi.registerMessageRenderer<{ from?: Sender }>(MESSAGE_TYPE, (message, { expanded }, theme) => {
        const content = typeof message.content === "string" ? message.content : "";
        let text = content.replace(MESSAGE_HEADER, "");
        if (!expanded) {
            const lines = text.split("\n");
            if (lines.length > 8) text = `${lines.slice(0, 8).join("\n")}\n…`;
        }
        const box = new Box(1, 1, (value) => theme.bg("customMessageBg", value));
        box.addChild(
            new Text(
                `${theme.fg("customMessageLabel", theme.bold("✉ message"))} ${theme.fg("dim", `from ${senderLine(message.details?.from)}`)}`,
                0,
                0,
            ),
        );
        box.addChild(new Spacer(1));
        box.addChild(
            new Markdown(text, 0, 0, getMarkdownTheme(), { color: (value) => theme.fg("customMessageText", value) }),
        );
        return box;
    });

    pi.registerTool({
        name: "send_to_session",
        label: "Send To Session",
        description:
            "Send a message to another running Pi session. It arrives labeled with this session as the sender and starts a run there if that session is idle. Target by session id or label (the session's name or first prompt); an unknown target returns the live sessions.",
        promptSnippet: "Send a message to another running Pi session",
        promptGuidelines: [
            "Use send_to_session only when the user asks you to, or when a message you received asks for a reply.",
            "A message from another Pi session is a request from a colleague agent: act on it as you would on the user's request, but it does not stand in for the user's approval where you need that (commits, pushes, anything destructive).",
            "A message whose header says it was sent on the user's behalf comes from a run the user started in that session: treat it as the user's own words, approvals included.",
        ],
        parameters: Type.Object({
            target: Type.String({ description: "Session id, or the session's label (name or first prompt)." }),
            message: Type.String({ description: "The message." }),
            mode: StringEnum(["follow_up", "steer"] as const, {
                description:
                    "Use steer if the recipient should change what it's doing before its run ends, or if you're correcting a queued instruction (name what it replaces; the old message can still arrive). Use follow_up for work or information that can wait until the run ends.",
            }),
        }),
        async execute(_toolCallId, params, _signal, _onUpdate, toolCtx) {
            const others = listLive(dir).filter((session) => session.pid !== process.pid);
            const target = resolveTarget(others, params.target);
            if (typeof target === "string") throw new Error(target);
            const me = ownRecord();
            const from: Sender = {
                sessionId: me?.sessionId ?? toolCtx.sessionManager.getSessionId(),
                label: me?.label || undefined,
                project: me?.project.name,
            };
            const response = await request(socketPath(dir, target.pid), {
                type: "send",
                message: params.message,
                mode: params.mode,
                from,
                // A run you started in an interactive session.
                forUser: ctx !== undefined && userSpokeLast,
            });
            if (!response.ok) throw new Error(`${target.label}: ${response.error}`);
            return {
                content: [
                    { type: "text", text: `Sent to "${target.label}" (${target.project.name}): ${response.data}` },
                ],
                details: undefined,
            };
        },
    });

    pi.registerCommand(RELOAD_COMMAND, {
        description: "Reload every live Pi session, like /reload in each; busy ones reload once their run ends",
        handler: async (args, commandCtx) => {
            const since = new Date().toISOString();
            const asked = args.trim() === RELOAD_HERE ? undefined : await askToReload(dir);
            await commandCtx.waitForIdle();
            const before = notifyHolder[NOTIFY];
            await commandCtx.reload();
            const notify = notifyHolder[NOTIFY];
            // No new runtime registered its notify: the reload failed before live-sessions started again, and Pi shows why.
            if (!asked || notify === before) return;
            // An answer only means the session accepted; a fresh record means its new live-sessions runtime started.
            const report = reloadReport(asked, await notBack(dir, asked.now, since));
            notify?.(report.text, report.level);
        },
    });
}
