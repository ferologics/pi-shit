import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { DUCK_ENTRY, DUCK_OF_ENTRY, duckOf, otherModel, pairedDuck } from "./pairing.js";
import {
    type Cursor,
    entryDetail,
    hasEntry,
    PAGE_CHARS,
    readBranch,
    readFrom,
    readPage,
    readWholeBranch,
    resume,
} from "./read.js";

const at = "2026-11-12T10:00:00.000Z";
let lastId: string | null = null;
let nextId = 0;

function entry(fields: Record<string, unknown>): SessionEntry {
    const id = `e${++nextId}`;
    const made = { id, parentId: lastId, timestamp: at, ...fields } as unknown as SessionEntry;
    lastId = id;
    return made;
}

function fresh(): void {
    lastId = null;
    nextId = 0;
}

const user = (text: string) => entry({ type: "message", message: { role: "user", content: text, timestamp: 0 } });
const agent = (text: string, calls: { name: string; arguments: unknown }[] = []) =>
    entry({
        type: "message",
        message: {
            role: "assistant",
            content: [
                ...(text ? [{ type: "text", text }] : []),
                ...calls.map((call, index) => ({ type: "toolCall", id: `c${index}`, ...call })),
            ],
            stopReason: calls.length > 0 ? "toolUse" : "stop",
            timestamp: 0,
        },
    });
const result = (toolName: string, text: string, isError = false) =>
    entry({
        type: "message",
        message: {
            role: "toolResult",
            toolCallId: "c",
            toolName,
            content: [{ type: "text", text }],
            isError,
            timestamp: 0,
        },
    });
const custom = (customType: string, data: unknown) => entry({ type: "custom", customType, data });

/** Text of a long string that shows where each part of it came from. */
function long(chars: number): string {
    let text = "";
    for (let line = 0; text.length < chars; line++) text += `line ${line} of the plan\n`;
    return text.slice(0, chars);
}

const PAGE_NOTE = /\n\[page ends at [^\]]*\]$/;

/** Read the way repeated duck_read calls do, from the start, until nothing more follows. */
function readAll(branch: SessionEntry[]): string[] {
    const pages: string[] = [];
    let page = readPage(branch, 0);
    pages.push(page.text);
    while (page.more) {
        const { start, offset } = resume(branch, page.cursor as Cursor);
        page = readPage(branch, start, offset);
        pages.push(page.text);
    }
    return pages;
}

describe("duck_read conversation", () => {
    it("shows every message whole and each stretch of tool activity as one line", () => {
        fresh();
        const branch = [
            user("fix the test"),
            agent("Looking at it.", [
                { name: "bash", arguments: { command: "ls" } },
                { name: "read", arguments: { path: "a.ts" } },
            ]),
            result("bash", "OUTPUT ONE"),
            result("read", "OUTPUT TWO"),
            agent("", [{ name: "bash", arguments: { command: "npm test" } }]),
            result("bash", "FAILED OUTPUT", true),
            agent("Fixed it."),
        ];
        const page = readPage(branch, 0);
        expect(page.more).toBe(false);
        expect(page.text).toBe(
            [
                "**User:** fix the test",
                "**Agent:** Looking at it.",
                '`(3 tool calls: bash ×2, read, 1 failed · duck_read({ entry: "e2" }))`',
                "**Agent:** Fixed it.",
            ].join("\n\n"),
        );
    });

    it("shows a stretch of tool activity in full: every call with its arguments and output", () => {
        fresh();
        const branch = [
            user("go"),
            agent("Looking.", [{ name: "bash", arguments: { command: "cat <<EOF\nmulti\nEOF" } }]),
            result("bash", "OUTPUT ONE"),
            agent("", [{ name: "edit", arguments: { path: "a.ts", text: "x" } }]),
            result("edit", "no match", true),
            agent("Next part.", [{ name: "bash", arguments: { command: "later" } }]),
        ];
        expect(entryDetail(branch, 1)).toBe(
            [
                "**→ bash**\ncommand:\ncat <<EOF\nmulti\nEOF",
                "**↳ bash**\nOUTPUT ONE",
                "**→ edit**\npath: a.ts\ntext: x",
                "**↳ edit (failed)**\nno match",
            ].join("\n\n"),
        );
    });

    it("pages long tool output with the call that continues it, losing nothing", () => {
        fresh();
        const branch = [agent("", [{ name: "bash", arguments: { command: "big" } }]), result("bash", long(80_000))];
        const full = entryDetail(branch, 0);
        const first = readFrom(full, "e1", 0);
        expect(first).toContain(`duck_read({ entry: "e1", offset: ${PAGE_CHARS} })`);
        const rest = readFrom(full, "e1", PAGE_CHARS);
        expect(first.replace(/\n\[cut at [^\]]*\]$/, "") + rest).toBe(full);
    });

    it("returns a 30k-character plan whole in one call", () => {
        fresh();
        const plan = long(30_000);
        const page = readPage([user("plan it"), agent(plan)], 0);
        expect(page.more).toBe(false);
        expect(page.text).toContain(plan);
    });

    it("splits a 120k message across calls without losing a character", () => {
        fresh();
        const branch = [user("go"), agent(long(120_000))];
        const pages = readAll(branch);
        expect(pages).toHaveLength(3);
        // Each page after the first continues the message where the previous one stopped.
        expect(pages.map((page) => page.replace(PAGE_NOTE, "")).join("")).toBe(
            `**User:** go\n\n**Agent:** ${long(120_000).trim()}`,
        );
    });

    it("continues with only what is new, including tool calls that were still running", () => {
        fresh();
        const branch = [user("first"), agent("On it.", [{ name: "bash", arguments: { command: "ls" } }])];
        const first = readPage(branch, 0);
        expect(first.text).toContain("**Agent:** On it.");
        branch.push(result("bash", "out"), agent("Done."), user("second"));
        const { start, offset } = resume(branch, first.cursor as Cursor);
        expect(readPage(branch, start, offset).text).toBe(
            ['`(more tool output · duck_read({ entry: "e3" }))`', "**Agent:** Done.", "**User:** second"].join("\n\n"),
        );
    });

    it("keeps an entry's tool calls ahead when a page ends right after its text", () => {
        fresh();
        // The text fills the first page, so the line for its tool call doesn't fit there.
        const branch = [agent(long(49_980), [{ name: "bash", arguments: { command: "ls" } }]), agent("after")];
        const pages = readAll(branch);
        expect(pages).toHaveLength(2);
        expect(pages[0]).not.toContain("tool call");
        expect(pages[1]).toBe('`(1 tool call: bash · duck_read({ entry: "e1" }))`\n\n**Agent:** after');
    });
});

describe("reading the main session's file", () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    it("reads the current branch only, with compaction summaries where they happened", async () => {
        fresh();
        const dir = mkdtempSync(join(tmpdir(), "duck-"));
        dirs.push(dir);
        const file = join(dir, "main.jsonl");
        const kept = user("one");
        agent("a");
        const left = user("abandoned");
        lastId = kept.id;
        const entries = [
            kept,
            left,
            entry({ type: "compaction", summary: "We did one.", firstKeptEntryId: kept.id, tokensBefore: 1 }),
            user("two"),
        ];
        const lines = [{ type: "session", version: 3, id: "s", timestamp: at, cwd: "/" }, ...entries];
        writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);

        const text = readPage(await readWholeBranch(file), 0).text;
        expect(text).toBe(
            ["**User:** one", "*(earlier conversation compacted; its summary:)*\nWe did one.", "**User:** two"].join(
                "\n\n",
            ),
        );
        const tail = await readBranch(file, hasEntry(kept.id));
        expect(tail.map((candidate) => candidate.id)).toEqual(["e1", "e4", "e5"]);
    });
});

describe("pairing", () => {
    it("pairs a main session only with a Duck it chose itself, so a fork starts its own", () => {
        fresh();
        const entries = [
            custom(DUCK_ENTRY, { duck: "duck-1", main: "main" }),
            custom(DUCK_ENTRY, { duck: "duck-2", main: "main" }),
        ];
        expect(pairedDuck(entries, "main")).toBe("duck-2");
        expect(pairedDuck(entries, "fork-of-main")).toBeUndefined();
    });

    it("makes a session a Duck only by its own pairing, so a fork of a Duck is an ordinary session", () => {
        fresh();
        const pairing = { duck: "duck-1", main: "main", mainFile: "/main.jsonl" };
        const entries = [custom(DUCK_OF_ENTRY, pairing)];
        expect(duckOf(entries, "duck-1")).toEqual(pairing);
        expect(duckOf(entries, "fork-of-duck")).toBeUndefined();
    });

    it("picks the first Ctrl+P model from another provider, with its pinned thinking level", () => {
        const scoped = [
            { model: { provider: "anthropic", id: "claude-opus-5-5" }, thinkingLevel: "xhigh" },
            { model: { provider: "openai-codex", id: "gpt-6-astra" }, thinkingLevel: "high" },
        ];
        expect(otherModel(scoped, "anthropic")).toBe("openai-codex/gpt-6-astra:high");
        expect(otherModel(scoped, "openai-codex")).toBe("anthropic/claude-opus-5-5:xhigh");
        expect(otherModel([scoped[0]!], "anthropic")).toBeUndefined();
    });
});
