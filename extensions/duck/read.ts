// How the Duck reads the main session: its current branch as a conversation, with each stretch of tool activity
// collapsed to one line that names the call showing it in full.

import { readFile } from "node:fs/promises";
import type { FileEntry, SessionEntry } from "@earendil-works/pi-coding-agent";
import { MESSAGE_HEADER, MESSAGE_TYPE, type Sender, senderLine } from "../live-sessions/message.js";
import { type Content, currentBranch, readEntriesUntil, textOf, userTurns } from "../live-sessions/transcript.js";

export const PAGE_CHARS = 50_000;

/**
 * Where the Duck stopped reading. Without `read`, everything up to and including the entry is behind it; with `read`,
 * the first `read` characters of that entry's text are, and the rest of the entry (its tool calls) is not.
 */
export interface Cursor {
    entryId: string;
    read?: number;
}

export interface Page {
    text: string;
    /** Where this page stopped; undefined when it read nothing. */
    cursor: Cursor | undefined;
    /** Whether more follows this page. */
    more: boolean;
}

/** One block of the conversation: an entry's text, or a stretch of tool activity over entries first…last. */
interface Part {
    first: number;
    last: number;
    text: string;
    tools: boolean;
}

function count(chars: number): string {
    return chars.toLocaleString("en-US");
}

function readCall(entryId: string, offset?: number): string {
    return offset === undefined
        ? `duck_read({ entry: "${entryId}" })`
        : `duck_read({ entry: "${entryId}", offset: ${offset} })`;
}

function assistantText(entry: SessionEntry): string {
    if (entry.type !== "message" || entry.message.role !== "assistant") return "";
    const message = entry.message;
    const lines = message.content.flatMap((block) =>
        block.type === "text" && block.text.trim() ? [block.text.trim()] : [],
    );
    if (message.stopReason === "error") lines.push(`**Error:** ${message.errorMessage ?? "the request failed"}`);
    return lines.join("\n\n");
}

function toolCalls(entry: SessionEntry): { name: string; arguments: unknown }[] {
    if (entry.type !== "message" || entry.message.role !== "assistant") return [];
    return entry.message.content.flatMap((block) => (block.type === "toolCall" ? [block] : []));
}

const isToolResult = (entry: SessionEntry) => entry.type === "message" && entry.message.role === "toolResult";

/** An entry's own text in the conversation, for entries that aren't tool activity. Undefined when it has none. */
function entryText(entry: SessionEntry): string | undefined {
    if (entry.type === "compaction") return `*(earlier conversation compacted; its summary:)*\n${entry.summary}`;
    if (entry.type === "branch_summary") return `*(summary of a branch left behind:)*\n${entry.summary}`;
    if (entry.type === "custom_message") {
        if (!entry.display) return undefined;
        const text = textOf(entry.content as Content);
        if (entry.customType !== MESSAGE_TYPE) return `*${entry.customType}:* ${text}`;
        const from = senderLine((entry.details as { from?: Sender } | undefined)?.from);
        return `**✉ Message from ${from}:** ${text.replace(MESSAGE_HEADER, "")}`;
    }
    if (entry.type !== "message") return undefined;
    const message = entry.message;
    if (message.role === "user") {
        // Messages from other sessions arrive as user messages that start with a header naming their origin.
        const text = textOf(message.content as Content);
        const header = text.match(MESSAGE_HEADER)?.[0];
        return header ? `**✉ ${header.trim().slice(1, -1)}:** ${text.slice(header.length)}` : `**User:** ${text}`;
    }
    if (message.role === "assistant") {
        const text = assistantText(entry);
        return text ? `**Agent:** ${text}` : undefined;
    }
    if (message.role === "bashExecution") {
        return `**User ran:** \`! ${message.command}\` \`(output: ${readCall(entry.id)})\``;
    }
    return undefined;
}

/** The conversation from `start`: entries' text whole, each stretch of tool activity as one line. */
function conversation(branch: SessionEntry[], start: number): Part[] {
    const parts: Part[] = [];
    let stretch: { first: number; last: number; names: Map<string, number>; calls: number; failed: number } | undefined;
    const flush = () => {
        if (!stretch) return;
        const id = branch[stretch.first]!.id;
        const names = [...stretch.names]
            .sort((a, b) => b[1] - a[1])
            .map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
        const failed = stretch.failed > 0 ? `, ${stretch.failed} failed` : "";
        const what =
            stretch.calls === 0
                ? "more tool output"
                : `${stretch.calls} tool call${stretch.calls === 1 ? "" : "s"}: ${names.join(", ")}${failed}`;
        parts.push({ first: stretch.first, last: stretch.last, text: `\`(${what} · ${readCall(id)})\``, tools: true });
        stretch = undefined;
    };
    for (let index = start; index < branch.length; index++) {
        const entry = branch[index]!;
        const calls = toolCalls(entry);
        if (isToolResult(entry) || calls.length > 0) {
            const text = entryText(entry);
            if (text) {
                flush();
                parts.push({ first: index, last: index, text, tools: false });
            }
            stretch ??= { first: index, last: index, names: new Map(), calls: 0, failed: 0 };
            stretch.last = index;
            for (const call of calls) {
                stretch.names.set(call.name, (stretch.names.get(call.name) ?? 0) + 1);
                stretch.calls++;
            }
            if (entry.type === "message" && entry.message.role === "toolResult" && entry.message.isError) {
                stretch.failed++;
            }
            continue;
        }
        const text = entryText(entry);
        if (text === undefined) continue;
        flush();
        parts.push({ first: index, last: index, text, tools: false });
    }
    flush();
    return parts;
}

/**
 * The conversation from `start` (skipping the first `offset` characters of that entry's text), up to `limit`
 * characters. A page ends between blocks; only a block longer than a whole page is split across pages.
 */
export function readPage(branch: SessionEntry[], start: number, offset = 0, limit = PAGE_CHARS): Page {
    const out: string[] = [];
    let used = 0;
    let cursor: Cursor | undefined;
    for (const part of conversation(branch, start)) {
        const from = part.first === start && !part.tools ? offset : 0;
        const rest = part.text.slice(from);
        const entryId = branch[part.last]!.id;
        // After an entry's text, its own tool calls may still be ahead, so the cursor stays on the entry.
        const done: Cursor = part.tools ? { entryId } : { entryId, read: part.text.length };
        if (!rest) {
            cursor = done;
            continue;
        }
        if (used + rest.length > limit) {
            const room = limit - used;
            if (rest.length <= limit || room <= 0) return { text: out.join("\n\n"), cursor, more: true };
            const read = from + room;
            const note = `[page ends at ${count(read)} of ${count(part.text.length)} chars of this entry: call duck_read again to continue]`;
            out.push(`${rest.slice(0, room)}\n${note}`);
            return { text: out.join("\n\n"), cursor: { entryId, read }, more: true };
        }
        out.push(rest);
        used += rest.length + 2;
        cursor = done;
    }
    return { text: out.join("\n\n"), cursor, more: false };
}

/** Where to continue after `cursor`: the branch index and the offset into that entry's text, or -1 when it's gone. */
export function resume(branch: SessionEntry[], cursor: Cursor): { start: number; offset: number } {
    const index = branch.findIndex((entry) => entry.id === cursor.entryId);
    if (index === -1) return { start: -1, offset: 0 };
    return cursor.read === undefined ? { start: index + 1, offset: 0 } : { start: index, offset: cursor.read };
}

/** Index of the entry `turns` user turns from the end of `branch` (its start when it has fewer). */
export function turnsStart(branch: SessionEntry[], turns: number): number {
    let seen = 0;
    for (let index = branch.length - 1; index >= 0; index--) {
        const entry = branch[index]!;
        if (entry.type === "message" && entry.message.role === "user" && ++seen === turns) return index;
    }
    return 0;
}

function argumentLines(args: unknown): string {
    if (!args || typeof args !== "object") return args === undefined ? "" : JSON.stringify(args);
    return Object.entries(args as Record<string, unknown>)
        .map(([key, value]) => {
            if (typeof value !== "string") return `${key}: ${JSON.stringify(value)}`;
            return value.includes("\n") ? `${key}:\n${value}` : `${key}: ${value}`;
        })
        .join("\n");
}

/** One entry in full: for tool activity, the whole stretch it starts, every call with its arguments and output. */
export function entryDetail(branch: SessionEntry[], index: number): string {
    const entry = branch[index]!;
    if (entry.type === "message" && entry.message.role === "bashExecution") {
        return `**User ran:** \`! ${entry.message.command}\`\n${entry.message.output}`;
    }
    if (!isToolResult(entry) && toolCalls(entry).length === 0) return entryText(entry) ?? "(this entry has no text)";
    const lines: string[] = [];
    for (let at = index; at < branch.length; at++) {
        const current = branch[at]!;
        const calls = toolCalls(current);
        if (calls.length > 0) {
            if (at > index && assistantText(current)) break;
            for (const call of calls) lines.push(`**→ ${call.name}**\n${argumentLines(call.arguments)}`);
        } else if (current.type === "message" && current.message.role === "toolResult") {
            const head = `**↳ ${current.message.toolName}${current.message.isError ? " (failed)" : ""}**`;
            lines.push(`${head}\n${textOf(current.message.content as Content)}`);
        } else if (entryText(current) !== undefined) {
            break;
        }
    }
    return lines.join("\n\n");
}

/** `text` from `offset`, up to `limit` characters, with the call that continues it. */
export function readFrom(text: string, entryId: string, offset: number, limit = PAGE_CHARS): string {
    const end = offset + limit;
    if (end >= text.length) return text.slice(offset);
    return `${text.slice(offset, end)}\n[cut at ${count(end)} of ${count(text.length)} chars: ${readCall(entryId, end)}]`;
}

/** The main session's whole current branch. */
export async function readWholeBranch(sessionFile: string): Promise<SessionEntry[]> {
    const entries: FileEntry[] = [];
    for (const line of (await readFile(sessionFile, "utf8")).split("\n")) {
        try {
            if (line.trim()) entries.push(JSON.parse(line) as FileEntry);
        } catch {}
    }
    return currentBranch(entries);
}

/** The end of the main session's current branch, reading only as much of its file as reaching `enough` takes. */
export async function readBranch(
    sessionFile: string,
    enough: (branch: SessionEntry[]) => boolean,
): Promise<SessionEntry[]> {
    return currentBranch(await readEntriesUntil(sessionFile, (entries) => enough(currentBranch(entries))));
}

/** Enough of the branch to go back `turns` user turns. */
export const hasTurns = (turns: number) => (branch: SessionEntry[]) => userTurns(branch) >= turns;

/** Enough of the branch to contain this entry. */
export const hasEntry = (entryId: string) => (branch: SessionEntry[]) => branch.some((entry) => entry.id === entryId);
