import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const FIREFOX = "/Applications/Firefox.app/Contents/MacOS/firefox";
const FIREFOX_DIR = join(homedir(), "Library", "Application Support", "Firefox");
const RENDER_TIMEOUT_MS = 60_000;
const POLL_MS = 1500;
// Docs show a short "Loading…"/"Reconnecting…" line until their content arrives.
const MIN_TEXT_CHARS = 200;

// Firefox's devtools server, unlike WebDriver, doesn't flag the browser as automated, so Cloudflare lets it through.
const USER_JS = [
    'user_pref("devtools.debugger.remote-enabled", true);',
    'user_pref("devtools.chrome.enabled", true);',
    'user_pref("devtools.debugger.prompt-connection", false);',
].join("\n");

// Runs in the artifact's frame: drop status lines and controls, and give tables the shape turndown converts.
const CLEAN_HTML = `(() => {
    const body = document.body.cloneNode(true);
    for (const el of body.querySelectorAll("script, style, noscript, button, colgroup, [role=status], [role=alert], [aria-live]")) el.remove();
    for (const cell of body.querySelectorAll("td, th")) {
        const paragraphs = [...cell.querySelectorAll(":scope > p")];
        if (paragraphs.length) cell.innerHTML = paragraphs.map((p) => p.innerHTML).join("<br>");
    }
    return body.innerHTML;
})()`;

type Packet = Record<string, any>;

export interface RenderedArtifact {
    title: string;
    html: string;
}

/** The profile Firefox opens by default: the `Default=` of its install section in profiles.ini. */
async function defaultProfile(): Promise<string> {
    const ini = await readFile(join(FIREFOX_DIR, "profiles.ini"), "utf8");
    const path = /^\[Install[^\]]*\][^[]*?^Default=(.+)$/m.exec(ini)?.[1]?.trim();
    if (!path) throw new Error("No default Firefox profile in profiles.ini.");
    return join(FIREFOX_DIR, path);
}

/** A throwaway profile holding only the claude.ai cookies of the default Firefox profile. */
async function claudeProfile(): Promise<string> {
    const source = await defaultProfile();
    const dir = await mkdtemp(join(tmpdir(), "pi-claude-artifact-"));
    await copyFile(join(source, "cookies.sqlite"), join(dir, "cookies.sqlite"));
    await copyFile(join(source, "cookies.sqlite-wal"), join(dir, "cookies.sqlite-wal")).catch(() => {});
    const db = new DatabaseSync(join(dir, "cookies.sqlite"));
    try {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        db.exec("DELETE FROM moz_cookies WHERE host <> 'claude.ai' AND host NOT LIKE '%.claude.ai'");
        db.exec("VACUUM");
        const { count } = db.prepare("SELECT count(*) AS count FROM moz_cookies WHERE name = 'sessionKey'").get() as {
            count: number;
        };
        if (count === 0) throw new Error("Firefox is not signed in to claude.ai. Sign in there, then retry.");
    } catch (error) {
        db.close();
        await rm(dir, { recursive: true, force: true });
        throw error;
    }
    db.close();
    await writeFile(join(dir, "user.js"), `${USER_JS}\n`);
    return dir;
}

async function freePort(): Promise<number> {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return port;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Firefox Remote Debugging Protocol over TCP: "<byte length>:<json>" packets. */
class Devtools {
    private buffer = Buffer.alloc(0);
    private readonly replies = new Map<string, ((packet: Packet) => void)[]>();
    private readonly listeners = new Set<(packet: Packet) => void>();
    private readonly socket: net.Socket;

    constructor(socket: net.Socket) {
        this.socket = socket;
        socket.on("data", (chunk) => this.receive(Buffer.from(chunk)));
        // A crashed or killed Firefox answers every pending request with an error.
        socket.on("close", () => {
            for (const queue of this.replies.values()) for (const reply of queue.splice(0)) reply({ error: "closed" });
        });
    }

    static async connect(port: number, deadline: number): Promise<Devtools> {
        while (Date.now() < deadline) {
            const socket = await new Promise<net.Socket | undefined>((resolve) => {
                const s: net.Socket = net.connect(port, "127.0.0.1", () => resolve(s));
                s.on("error", () => resolve(undefined));
            });
            if (socket) return new Devtools(socket);
            await sleep(300);
        }
        throw new Error("Firefox's devtools server never came up.");
    }

    private receive(chunk: Buffer): void {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (;;) {
            const colon = this.buffer.indexOf(58);
            if (colon < 0) return;
            const end = colon + 1 + Number(this.buffer.subarray(0, colon).toString());
            if (this.buffer.length < end) return;
            const packet = JSON.parse(this.buffer.subarray(colon + 1, end).toString()) as Packet;
            this.buffer = this.buffer.subarray(end);
            // Replies carry no "type"; events (tabListChanged, evaluationResult, ...) and the greeting do.
            if ((packet.type && !packet.error) || packet.applicationType) {
                for (const listener of this.listeners) listener(packet);
            } else {
                this.replies.get(packet.from)?.shift()?.(packet);
            }
        }
    }

    on(listener: (packet: Packet) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Replies to one actor arrive in request order. */
    request(to: string, type: string, extra: Packet = {}): Promise<Packet> {
        return new Promise((resolve) => {
            const queue = this.replies.get(to) ?? [];
            queue.push(resolve);
            this.replies.set(to, queue);
            const json = Buffer.from(JSON.stringify({ to, type, ...extra }));
            this.socket.write(Buffer.concat([Buffer.from(`${json.length}:`), json]));
        });
    }

    /** Evaluate in a frame; undefined when the frame went away. */
    async evaluate(consoleActor: string, text: string): Promise<unknown> {
        let resolveResult: (packet: Packet) => void = () => {};
        const result = new Promise<Packet>((resolve) => {
            resolveResult = resolve;
        });
        const off = this.on((p) => {
            if (p.from === consoleActor && p.type === "evaluationResult") resolveResult(p);
        });
        try {
            const reply = await this.request(consoleActor, "evaluateJSAsync", { text });
            if (reply.error) return undefined;
            const value = (await result).result;
            if (value?.type !== "longString") return value;
            return (await this.request(value.actor, "substring", { start: 0, end: value.length })).substring;
        } finally {
            off();
        }
    }

    close(): void {
        this.socket.destroy();
    }
}

/**
 * Open a claude.ai artifact in headless Firefox signed in as the user, wait until its frame has rendered,
 * and return that frame's HTML.
 */
export async function renderArtifact(url: string, signal?: AbortSignal): Promise<RenderedArtifact> {
    const profile = await claudeProfile();
    const port = await freePort();
    const firefox = spawn(
        FIREFOX,
        ["--headless", "--no-remote", "--profile", profile, "--start-debugger-server", String(port), url],
        { stdio: "ignore" },
    );
    const exited = new Promise((resolve) => firefox.once("exit", resolve));
    const stop = () => firefox.kill();
    signal?.addEventListener("abort", stop);
    const deadline = Date.now() + RENDER_TIMEOUT_MS;
    let devtools: Devtools | undefined;
    try {
        devtools = await Devtools.connect(port, deadline);
        const client = devtools;

        let tab: Packet | undefined;
        while (!tab && Date.now() < deadline) {
            const { tabs } = await client.request("root", "listTabs");
            tab = (tabs as Packet[] | undefined)?.find(
                (t) => !t.isZombieTab && t.url?.startsWith("https://claude.ai/"),
            );
            if (!tab) await sleep(300);
        }
        if (!tab) throw new Error("Firefox never opened the artifact.");

        const { frame: top } = await client.request(tab.actor, "getTarget");
        const frames = new Map<string, Packet>();
        client.on((p) => {
            if (p.type === "target-available-form" && !p.target.isTopLevelTarget) frames.set(p.target.actor, p.target);
            if (p.type === "target-destroyed-form") frames.delete(p.target.actor);
        });
        const watcher = await client.request(tab.actor, "getWatcher", { isServerTargetSwitchingEnabled: true });
        await client.request(watcher.actor, "watchTargets", { targetType: "frame" });

        let lastLength = -1;
        let lastText = "";
        while (Date.now() < deadline) {
            if (signal?.aborted) throw new Error("Cancelled.");
            await sleep(POLL_MS);
            const where = String(await client.evaluate(top.consoleActor, "location.pathname"));
            if (where.startsWith("/login")) throw new Error("claude.ai sent Firefox to its login page.");
            if (where.startsWith("/api/challenge_redirect")) {
                throw new Error(
                    "Cloudflare challenged the headless Firefox. Open the link once in Firefox, then retry.",
                );
            }

            let best: Packet | undefined;
            let bestText = "";
            for (const frame of frames.values()) {
                const text = await client.evaluate(frame.consoleActor, "document.body ? document.body.innerText : ''");
                if (typeof text === "string" && text.length > bestText.length) {
                    best = frame;
                    bestText = text;
                }
            }
            lastText = bestText;
            if (best && bestText.length >= MIN_TEXT_CHARS && bestText.length === lastLength) {
                const html = await client.evaluate(best.consoleActor, CLEAN_HTML);
                const title = await client.evaluate(top.consoleActor, "document.title");
                if (typeof html === "string") return { title: String(title ?? ""), html };
            }
            lastLength = bestText.length;
        }
        const seen = lastText.trim().slice(0, 80);
        throw new Error(`The artifact did not finish rendering within 60s${seen ? ` (it showed "${seen}")` : ""}.`);
    } finally {
        signal?.removeEventListener("abort", stop);
        devtools?.close();
        firefox.kill();
        await exited;
        await rm(profile, { recursive: true, force: true });
    }
}
