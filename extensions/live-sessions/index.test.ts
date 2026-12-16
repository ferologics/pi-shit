import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dispatch } from "./hub.js";
import liveSessions from "./index.js";
import { liveDir, socketPath, writeLive } from "./records.js";
import { close, listen, type Request } from "./socket.js";

type Handler = (event: object, ctx: object) => unknown;
interface Tool {
    name: string;
    execute(id: string, params: object, signal: undefined, onUpdate: undefined, ctx: object): Promise<object>;
}

/** A session with live-sessions loaded, as far as the extension can tell, next to one other live session. */
async function session() {
    const handlers = new Map<string, Handler[]>();
    const tools = new Map<string, Tool>();
    const ctx = {
        mode: "tui",
        isIdle: () => true,
        sessionManager: {
            getSessionId: () => "11111111-aaaa-bbbb-cccc-dddddddddddd",
            getSessionFile: () => undefined,
            getSessionName: () => "here",
            getCwd: () => dir,
            getBranch: () => [],
        },
        ui: { notify() {} },
    };
    const pi = {
        on: (event: string, handler: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
        registerTool: (tool: Tool) => tools.set(tool.name, tool),
        registerCommand() {},
        registerMessageRenderer() {},
        sendMessage() {},
        sendUserMessage() {},
    };
    liveSessions(pi as unknown as ExtensionAPI);
    const emit = async (event: string, fields: object = {}) => {
        for (const handler of handlers.get(event) ?? []) await handler({ type: event, ...fields }, ctx);
    };
    await emit("session_start");

    // The other session: a record under a pid that is alive and not this process, and what arrives on its socket.
    const pid = process.ppid;
    const now = new Date().toISOString();
    writeLive(liveDir(), {
        v: 2,
        pid,
        sessionId: "22222222-aaaa-bbbb-cccc-dddddddddddd",
        cwd: "/tmp",
        project: { key: "/tmp", name: "tmp" },
        label: "there",
        startedAt: now,
        updatedAt: now,
        ext: {},
    });
    const got: Request[] = [];
    const server = await listen(socketPath(liveDir(), pid), (incoming) => {
        got.push(incoming);
        return { ok: true, data: "delivered" };
    });
    return {
        /** You type a prompt here. */
        type: () => emit("input", { source: "interactive", text: "go on" }),
        /** A message from another session arrives here. */
        receive: (forUser: boolean) =>
            dispatch({ type: "send", message: "note", mode: "follow_up", from: { project: "tmp" }, forUser }),
        /** The agent here sends a message to the other session; whether it went out as sent on your behalf. */
        sendsForUser: async () => {
            await tools
                .get("send_to_session")!
                .execute("call", { target: "there", message: "hi", mode: "follow_up" }, undefined, undefined, ctx);
            return got.at(-1)?.forUser;
        },
        stop: async () => {
            await emit("session_shutdown");
            await close(server, socketPath(liveDir(), pid));
        },
    };
}

let dir: string;
let stateHome: string | undefined;
let stop: (() => Promise<void>) | undefined;

beforeEach(() => {
    // Unix socket paths are limited to about 104 bytes on macOS, so keep this short.
    dir = mkdtempSync(join(tmpdir(), "live-"));
    stateHome = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = dir;
});

afterEach(async () => {
    await stop?.();
    stop = undefined;
    if (stateHome === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = stateHome;
    rmSync(dir, { recursive: true, force: true });
});

describe("sent on your behalf", () => {
    it("marks what a session sends only while you were the last to speak there", async () => {
        const here = await session();
        stop = here.stop;
        expect(await here.sendsForUser()).toBe(true);

        // A run a message started is not yours, whether or not the message was sent on your behalf.
        expect(await here.receive(false)).toEqual({ ok: true, data: "delivered; it started a run" });
        expect(await here.sendsForUser()).toBe(false);
        await here.type();
        expect(await here.sendsForUser()).toBe(true);

        expect(await here.receive(true)).toEqual({ ok: true, data: "delivered; it started a run" });
        expect(await here.sendsForUser()).toBe(false);
        await here.type();
        expect(await here.sendsForUser()).toBe(true);
    });

    it("always runs on a message sent on your behalf and counts from it again, so answers still stop after 3", async () => {
        const here = await session();
        stop = here.stop;
        const ran = { ok: true, data: "delivered; it started a run" };
        for (let message = 1; message <= 3; message++) expect(await here.receive(false)).toEqual(ran);
        expect(await here.receive(false)).toEqual({ ok: true, data: expect.stringContaining("without starting") });

        expect(await here.receive(true)).toEqual(ran);
        for (let message = 1; message <= 3; message++) expect(await here.receive(false)).toEqual(ran);
        expect(await here.receive(false)).toEqual({ ok: true, data: expect.stringContaining("without starting") });
    });
});
