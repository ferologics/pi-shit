import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { DUCK_ENTRY, DUCK_OF_ENTRY, duckOf, otherModel, pairedDuck } from "./pairing.js";
import {
    type Cursor,
    entryText,
    findEntry,
    hasTurns,
    PAGE_CHARS,
    readBranch,
    readEntry,
    readPage,
    TOOL_RESULT_CHARS,
    turnsStart,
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

const user = (text: string) => entry({ type: "message", message: { role: "user", content: text, timestamp: 0 } });
const agent = (text: string) =>
    entry({
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 0 },
    });
const toolResult = (text: string) =>
    entry({
        type: "message",
        message: {
            role: "toolResult",
            toolCallId: "c",
            toolName: "bash",
            content: [{ type: "text", text }],
            isError: false,
            timestamp: 0,
        },
    });
const custom = (customType: string, data: unknown) => entry({ type: "custom", customType, data });

function fresh(): void {
    lastId = null;
    nextId = 0;
}

/** Text of a long string that shows where each part of it came from. */
function long(chars: number): string {
    let text = "";
    for (let line = 0; text.length < chars; line++) text += `line ${line} of the plan\n`;
    return text.slice(0, chars);
}

/** Read a branch the way repeated duck_read calls do, from `start`, until nothing more follows. */
function readAll(branch: SessionEntry[], start: number): string[] {
    const pages: string[] = [];
    let page = readPage(branch, start, 0);
    pages.push(page.text);
    while (page.more) {
        const cursor = page.cursor as Cursor;
        page = readPage(
            branch,
            branch.findIndex((candidate) => candidate.id === cursor.entryId),
            cursor.read,
        );
        pages.push(page.text);
    }
    return pages;
}

const PAGE_NOTE = /\n\[page ends at [^\]]*\]$/;

describe("duck_read pages", () => {
    it("returns a 30k-character plan whole in one call", () => {
        fresh();
        const plan = long(30_000);
        const branch = [user("plan it"), agent(plan)];
        const page = readPage(branch, turnsStart(branch, 3), 0);
        expect(page.more).toBe(false);
        expect(page.text).toContain(plan);
    });

    it("splits a 120k message across calls without losing a character", () => {
        fresh();
        const message = agent(long(120_000));
        const branch = [user("go"), message];
        const pages = readAll(branch, 0);
        expect(pages).toHaveLength(3);
        expect(pages.every((page) => page.length <= PAGE_CHARS + 200)).toBe(true);
        // Each page after the first continues the message where the previous one stopped.
        const joined = pages.map((page) => page.replace(PAGE_NOTE, "")).join("");
        expect(joined).toBe(`${entryText(branch[0]!)}\n\n${entryText(message)}`);
    });

    it("ends a page between entries when the next one fits on a page of its own", () => {
        fresh();
        const branch = [agent(long(30_000)), agent(long(30_000))];
        const pages = readAll(branch, 0);
        expect(pages).toHaveLength(2);
        expect(pages.some((page) => PAGE_NOTE.test(page))).toBe(false);
    });

    it("continues from the cursor with only what is new", () => {
        fresh();
        const branch = [user("first"), agent("first answer")];
        const first = readPage(branch, 0, 0);
        branch.push(user("second"), agent("second answer"));
        const cursor = first.cursor as Cursor;
        const next = readPage(
            branch,
            branch.findIndex((candidate) => candidate.id === cursor.entryId),
            cursor.read,
        );
        expect(next.text).toBe("**User:** second\n\n**Agent:** second answer");
        const caughtUp = next.cursor as Cursor;
        expect(readPage(branch, branch.length - 1, caughtUp.read).text).toBe("");
    });
});

describe("duck_read tool results", () => {
    it("cuts a long tool result with the call that shows all of it, page by page", () => {
        fresh();
        const output = long(80_000);
        const result = toolResult(output);
        const shown = entryText(result)!;
        expect(shown).toContain(output.slice(0, TOOL_RESULT_CHARS));
        expect(shown).not.toContain(output.slice(0, TOOL_RESULT_CHARS + 1));
        expect(shown).toContain(`[cut at 2,000 of 80,000 chars: duck_read({ entry: "${result.id}" })]`);

        const first = readEntry(result, 0);
        expect(first).toContain(`duck_read({ entry: "${result.id}", offset: ${PAGE_CHARS} })`);
        const rest = readEntry(result, PAGE_CHARS);
        const full = entryText(result, true)!;
        expect(first.replace(/\n\[cut at [^\]]*\]$/, "") + rest).toBe(full);
        expect(full).toContain(output);
    });
});

describe("reading the main session's file", () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    it("finds the branch and any entry by id", async () => {
        fresh();
        const dir = mkdtempSync(join(tmpdir(), "duck-"));
        dirs.push(dir);
        const file = join(dir, "main.jsonl");
        const entries = [user("one"), agent("a"), toolResult("out"), user("two"), agent("b")];
        const lines = [{ type: "session", version: 3, id: "s", timestamp: at, cwd: "/" }, ...entries];
        writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);

        const branch = await readBranch(file, hasTurns(1));
        expect(branch.at(-1)?.id).toBe(entries.at(-1)!.id);
        expect(turnsStart(branch, 1)).toBe(branch.findIndex((candidate) => candidate.id === entries[3]!.id));
        expect((await findEntry(file, entries[2]!.id))?.id).toBe(entries[2]!.id);
        expect(await findEntry(file, "missing")).toBeUndefined();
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
