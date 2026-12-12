import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHub, dispatch } from "../live-sessions/hub.js";
import { liveDir, socketPath, writeLive } from "../live-sessions/records.js";
import { close, listen, type Request, request } from "../live-sessions/socket.js";
import duck from "./index.js";
import { DUCK_ENTRY } from "./pairing.js";

const RUN_ENDED = { type: "duck-run-ended" };

type Handler = (event: object, ctx: object) => unknown;
interface Tool {
    name: string;
    execute(id: string, params: object, signal: undefined, onUpdate: undefined, ctx: object): Promise<object>;
}

/** A Pi session with the duck extension loaded, as far as the extension can tell: its entries and its events. */
function session(id: string, flags: Record<string, string> = {}, entries: SessionEntry[] = []) {
    const handlers = new Map<string, Handler[]>();
    const tools = new Map<string, Tool>();
    let idle = true;
    let status: string | undefined;
    const add = (fields: object) => entries.push({ id: `${id}-${entries.length}`, ...fields } as SessionEntry);
    const ctx = {
        isIdle: () => idle,
        sessionManager: { getSessionId: () => id, getBranch: () => entries, getEntries: () => entries },
        ui: {
            setStatus: (_key: string, text: string | undefined) => {
                status = text;
            },
        },
    };
    const pi = {
        registerFlag() {},
        registerCommand() {},
        getFlag: (name: string) => flags[name],
        on: (event: string, handler: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
        registerTool: (tool: Tool) => tools.set(tool.name, tool),
        appendEntry: (customType: string, data: unknown) => add({ type: "custom", customType, data }),
        // As Pi does: a custom message sent with triggerTurn to an idle session starts a run.
        sendMessage: (message: object, options: { triggerTurn: boolean }) => {
            expect(idle && options.triggerTurn).toBe(true);
            add({ type: "custom_message", ...message });
            idle = false;
        },
    };
    duck(pi as unknown as ExtensionAPI);
    const emit = async (event: string, fields: object = {}) => {
        let result: unknown;
        for (const handler of handlers.get(event) ?? []) {
            result = (await handler({ type: event, ...fields }, ctx)) ?? result;
        }
        return result;
    };
    return {
        entries,
        status: () => status,
        /** The turns the monitor started. */
        turns: () => entries.filter((entry) => entry.type === "custom_message").length,
        start: () => emit("session_start", { reason: "startup" }),
        /** The user types a prompt: it starts a run, or goes into the one that is running. */
        say: (text: string) => {
            add({ type: "message", message: { role: "user", content: text } });
            idle = false;
        },
        /** The agent calls one of the Duck's tools. */
        call: async (name: string, params: object) => {
            const result = await tools.get(name)!.execute("call", params, undefined, undefined, ctx);
            add({ type: "message", message: { role: "toolResult", toolName: name, ...result } });
        },
        /** Why the agent's call of this tool is blocked right now, if it is. */
        blocked: async (toolName: string) =>
            ((await emit("tool_call", { toolName, input: {} })) as { reason?: string } | undefined)?.reason,
        /** The run ends. */
        settle: (aborted = false) => {
            idle = true;
            return emit("agent_settled", { aborted });
        },
    };
}

/** The Duck of main-1, as /duck starts it. */
async function startDuck() {
    const made = session("duck-1", { duck: "main-1", "duck-file": "/main-1.jsonl" });
    await made.start();
    return made;
}

/** A Duck the user told to monitor, idle again. */
async function monitoringDuck() {
    const made = await startDuck();
    made.say("monitor the session");
    await made.call("duck_monitor", { on: true });
    await made.settle();
    return made;
}

let dir: string;
let stateHome: string | undefined;
let server: Server | undefined;

beforeEach(() => {
    // Unix socket paths are limited to about 104 bytes on macOS, so keep this short.
    dir = mkdtempSync(join(tmpdir(), "duck-"));
    stateHome = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = dir;
});

afterEach(async () => {
    if (server) await close(server, socketPath(liveDir(), process.pid));
    server = undefined;
    if (stateHome === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = stateHome;
    rmSync(dir, { recursive: true, force: true });
    clearHub();
});

describe("monitoring", () => {
    it("gives the Duck a turn each time the main session's run ends, from 'monitor' until 'stop'", async () => {
        const made = await startDuck();
        expect(await dispatch(RUN_ENDED)).toEqual({ ok: true });
        expect(made.turns()).toBe(0);

        made.say("monitor the session");
        await made.call("duck_monitor", { on: true });
        await made.settle();
        expect(made.status()).toBe("monitoring");
        // More than three in a row: these aren't messages from a session, so live-sessions' limit doesn't count them.
        for (let run = 1; run <= 5; run++) {
            await dispatch(RUN_ENDED);
            expect(made.turns()).toBe(run);
            await made.settle();
        }

        made.say("stop monitoring");
        await made.call("duck_monitor", { on: false });
        await made.settle();
        expect(made.status()).toBeUndefined();
        await dispatch(RUN_ENDED);
        expect(made.turns()).toBe(5);
    });

    it("waits for a busy Duck to finish, then gives it one turn for the runs that ended meanwhile", async () => {
        const made = await monitoringDuck();
        made.say("wdyt?");
        await dispatch(RUN_ENDED);
        await dispatch(RUN_ENDED);
        expect(made.turns()).toBe(0);
        await made.settle();
        expect(made.turns()).toBe(1);
        await made.settle();
        expect(made.turns()).toBe(1);
    });

    it("starts no turn after the user stops the Duck with Escape", async () => {
        const made = await monitoringDuck();
        made.say("wdyt?");
        await dispatch(RUN_ENDED);
        await made.settle(true);
        expect(made.turns()).toBe(0);
        await dispatch(RUN_ENDED);
        expect(made.turns()).toBe(1);
    });

    it("keeps monitoring when the Duck is resumed without its flags", async () => {
        const before = await monitoringDuck();
        const resumed = session("duck-1", {}, before.entries);
        await resumed.start();
        expect(resumed.status()).toBe("monitoring");
        await dispatch(RUN_ENDED);
        expect(resumed.turns()).toBe(1);
    });

    it("sends no note from a turn the monitor started, until the user speaks", async () => {
        const made = await monitoringDuck();
        expect(await made.blocked("send_to_session")).toBeUndefined();
        await dispatch(RUN_ENDED);
        expect(await made.blocked("send_to_session")).toMatch(/didn't ask/);
        expect(await made.blocked("bash")).toBeUndefined();
        made.say("relay that");
        expect(await made.blocked("send_to_session")).toBeUndefined();
    });

    it("has the main session tell its running Duck when a run ends, unless the user aborted it", async () => {
        const main = session("main-1");
        main.entries.push({
            type: "custom",
            customType: DUCK_ENTRY,
            data: { duck: "duck-1", main: "main-1" },
        } as SessionEntry);
        await main.start();
        const now = new Date().toISOString();
        writeLive(liveDir(), {
            v: 2,
            pid: process.pid,
            sessionId: "duck-1",
            cwd: "/tmp",
            project: { key: "/tmp", name: "tmp" },
            label: "duck",
            startedAt: now,
            updatedAt: now,
            ext: { duck: { main: "main-1" } },
        });
        const socket = socketPath(liveDir(), process.pid);
        const got: Request[] = [];
        server = await listen(socket, (incoming) => {
            got.push(incoming);
            return { ok: true };
        });

        await main.settle(true);
        await main.settle();
        await vi.waitFor(() => expect(got).toHaveLength(1));
        // Requests arrive in the order they were sent, so by now an aborted run's would be here too.
        await request(socket, { type: "last" });
        expect(got).toEqual([RUN_ENDED, { type: "last" }]);
    });
});
