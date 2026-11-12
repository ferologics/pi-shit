import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clearHub, dispatch, handleRequests } from "./hub.js";
import { promptLabel } from "./label.js";
import { normalizeRemote } from "./project.js";
import { type LiveSession, listLive, removeLive, resolveTarget, socketPath, writeLive } from "./records.js";
import { close, listen, request } from "./socket.js";

const dirs: string[] = [];
function tempDir(): string {
    // Unix socket paths are limited to about 104 bytes on macOS, so keep this short.
    const dir = mkdtempSync(join(tmpdir(), "live-"));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    clearHub();
});

function session(pid: number, fields: Partial<LiveSession> = {}): LiveSession {
    const now = new Date().toISOString();
    return {
        v: 2,
        pid,
        sessionId: `0000000${pid}-aaaa-bbbb-cccc-dddddddddddd`,
        cwd: "/tmp",
        project: { key: "github.com/a/b", name: "b" },
        label: "fix the thing",
        startedAt: now,
        updatedAt: now,
        ext: {},
        ...fields,
    };
}

describe("live files", () => {
    it("lists live sessions and deletes entries of dead processes", async () => {
        const dir = tempDir();
        writeLive(dir, session(process.pid));
        const child = spawn(process.execPath, ["-e", ""]);
        const deadPid = child.pid!;
        await new Promise((resolve) => child.on("exit", resolve));
        writeLive(dir, session(deadPid));
        writeFileSync(socketPath(dir, deadPid), "");

        expect(listLive(dir).map((entry) => entry.pid)).toEqual([process.pid]);
        expect(existsSync(join(dir, `${deadPid}.json`))).toBe(false);
        expect(existsSync(socketPath(dir, deadPid))).toBe(false);

        removeLive(dir, process.pid);
        expect(listLive(dir)).toEqual([]);
    });

    it("returns nothing when the directory does not exist", () => {
        expect(listLive(join(tmpdir(), "live-missing-dir"))).toEqual([]);
    });
});

describe("socket and hub", () => {
    it("hands each request to the handler registered for its type", async () => {
        const dir = tempDir();
        const path = socketPath(dir, process.pid);
        const seen: unknown[] = [];
        handleRequests("send", (incoming) => {
            seen.push(incoming);
            return { ok: true, data: "delivered" };
        });
        const server = await listen(path, dispatch);
        try {
            await expect(request(path, { type: "send", message: "hi" })).resolves.toEqual({
                ok: true,
                data: "delivered",
            });
            await expect(request(path, { type: "reload" })).resolves.toEqual({ ok: false, error: "unknown request" });
            expect(seen).toEqual([{ type: "send", message: "hi" }]);
            clearHub();
            await expect(request(path, { type: "send", message: "hi" })).resolves.toEqual({
                ok: false,
                error: "unknown request",
            });
        } finally {
            await close(server, path);
        }
        expect(existsSync(path)).toBe(false);
    });
});

describe("resolveTarget", () => {
    const sessions = [
        session(1, { label: "fix the e2e login test" }),
        session(2, { label: "e2e flaky checkout" }),
        session(3, { label: "release pi-web" }),
    ];

    it("finds a session by id prefix, exact label or unique label substring", () => {
        expect(resolveTarget(sessions, "00000003-aaaa")).toMatchObject({ pid: 3 });
        expect(resolveTarget(sessions, "Release pi-web")).toMatchObject({ pid: 3 });
        expect(resolveTarget(sessions, "checkout")).toMatchObject({ pid: 2 });
    });

    it("lists the live sessions when the target is ambiguous or unknown", () => {
        expect(resolveTarget(sessions, "e2e")).toContain("matches more than one session");
        const unknown = resolveTarget(sessions, "nope");
        expect(unknown).toContain("matches no live session");
        expect(unknown).toContain('"release pi-web"');
    });
});

describe("promptLabel", () => {
    it("labels a prompt by your own text, skipping files attached with @", () => {
        const file = '<file name="/tmp/the-dude/slice-1-brief.md">\n# The Dude: first slice\n</file>';
        expect(promptLabel(`${file}\nRead the brief, then propose the plan.`)).toBe(
            "Read the brief, then propose the plan.",
        );
        expect(promptLabel(file)).toBe("slice-1-brief.md");
        expect(promptLabel("fix the login test\nmore")).toBe("fix the login test");
    });
});

describe("normalizeRemote", () => {
    it("gives clones of one repo the same key whatever the URL form", () => {
        const key = "github.com/ferologics/pi-shit";
        expect(normalizeRemote("git@github.com:ferologics/pi-shit.git")).toBe(key);
        expect(normalizeRemote("https://github.com/ferologics/pi-shit")).toBe(key);
        expect(normalizeRemote("https://user@github.com/Ferologics/pi-shit.git/")).toBe(key);
        expect(normalizeRemote("ssh://git@github.com:22/ferologics/pi-shit.git")).toBe(key);
        expect(normalizeRemote("")).toBeUndefined();
    });
});
