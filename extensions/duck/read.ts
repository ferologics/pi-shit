// How the Duck reads the main session: every entry whole except tool results, in pages, from where it stopped last.

import type { FileEntry, SessionEntry } from "@earendil-works/pi-coding-agent";
import { MESSAGE_HEADER, MESSAGE_TYPE, type Sender, senderLine } from "../live-sessions/message.js";
import {
    type Content,
    currentBranch,
    readEntriesUntil,
    textOf,
    toolCallLine,
    userTurns,
} from "../live-sessions/transcript.js";

/** A tool result shows this much; the rest is one `duck_read({ entry })` away. */
export const TOOL_RESULT_CHARS = 2000;
export const PAGE_CHARS = 50_000;
/** Where the first read starts: the main session's last few user turns. */
export const FIRST_TURNS = 3;

/** Where the Duck stopped reading: the first `read` characters of entry `entryId` are behind it. */
export interface Cursor {
    entryId: string;
    read: number;
}

export interface Page {
    text: string;
    /** Where this page stopped; undefined when it read nothing. */
    cursor: Cursor | undefined;
    /** Whether more follows this page. */
    more: boolean;
}

function count(chars: number): string {
    return chars.toLocaleString("en-US");
}

function cutNote(shown: number, total: number, call: string): string {
    return `[cut at ${count(shown)} of ${count(total)} chars: ${call}]`;
}

function output(head: string, text: string, entryId: string, full: boolean): string {
    if (full || text.length <= TOOL_RESULT_CHARS) return `${head}\n${text}`;
    const rest = cutNote(TOOL_RESULT_CHARS, text.length, `duck_read({ entry: "${entryId}" })`);
    return `${head}\n${text.slice(0, TOOL_RESULT_CHARS)}\n${rest}`;
}

/**
 * An entry as the Duck reads it: messages whole, tool calls as one line, tool results cut at TOOL_RESULT_CHARS with
 * the call that shows the rest (or whole when `full`). Undefined for entries with nothing to read.
 */
export function entryText(entry: SessionEntry, full = false): string | undefined {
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
        const lines: string[] = [];
        for (const block of message.content) {
            if (block.type === "text" && block.text.trim()) lines.push(block.text.trim());
            if (block.type === "toolCall") lines.push(toolCallLine(block.name, block.arguments));
        }
        if (message.stopReason === "error") lines.push(`**Error:** ${message.errorMessage ?? "the request failed"}`);
        return lines.length > 0 ? `**Agent:** ${lines.join("\n\n")}` : undefined;
    }
    if (message.role === "toolResult") {
        const head = `\`↳ ${message.toolName}${message.isError ? " failed" : ""}\``;
        return output(head, textOf(message.content as Content), entry.id, full);
    }
    if (message.role === "bashExecution") {
        return output(`**User ran:** \`! ${message.command}\``, message.output, entry.id, full);
    }
    return undefined;
}

/**
 * Entries of `branch` from index `start`, skipping the first `offset` characters of that one, up to `limit`
 * characters. A page ends between entries; only an entry longer than a whole page is split across pages.
 */
export function readPage(branch: SessionEntry[], start: number, offset: number, limit = PAGE_CHARS): Page {
    const parts: string[] = [];
    let used = 0;
    let cursor: Cursor | undefined;
    for (let index = start; index < branch.length; index++) {
        const entry = branch[index]!;
        const text = entryText(entry) ?? "";
        const from = index === start ? offset : 0;
        const rest = text.slice(from);
        if (rest && used + rest.length > limit) {
            const room = limit - used;
            if (rest.length <= limit || room <= 0) return { text: parts.join("\n\n"), cursor, more: true };
            const read = from + room;
            const note = `[page ends at ${count(read)} of ${count(text.length)} chars of this entry: call duck_read again to continue]`;
            parts.push(`${rest.slice(0, room)}\n${note}`);
            return { text: parts.join("\n\n"), cursor: { entryId: entry.id, read }, more: true };
        }
        if (rest) {
            parts.push(rest);
            used += rest.length + 2;
        }
        cursor = { entryId: entry.id, read: text.length };
    }
    return { text: parts.join("\n\n"), cursor, more: false };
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

/** One entry in full, from `offset`, up to `limit` characters, with the call that continues it. */
export function readEntry(entry: SessionEntry, offset: number, limit = PAGE_CHARS): string {
    const text = entryText(entry, true) ?? "(this entry has no text)";
    const end = offset + limit;
    if (end >= text.length) return text.slice(offset);
    return `${text.slice(offset, end)}\n${cutNote(end, text.length, `duck_read({ entry: "${entry.id}", offset: ${end} })`)}`;
}

/** The main session's current branch, reading only as much of its file as reaching `enough` takes. */
export async function readBranch(
    sessionFile: string,
    enough: (branch: SessionEntry[]) => boolean,
): Promise<SessionEntry[]> {
    return currentBranch(await readEntriesUntil(sessionFile, (entries) => enough(currentBranch(entries))));
}

/** Enough of the branch to go back `turns` user turns. */
export const hasTurns = (turns: number) => (branch: SessionEntry[]) => userTurns(branch) >= turns;

/** Enough of the branch to contain the entry the cursor points at. */
export const hasEntry = (entryId: string) => (branch: SessionEntry[]) => branch.some((entry) => entry.id === entryId);

/** Any entry of the file by id, reading only as much of its end as finding it takes. */
export async function findEntry(sessionFile: string, entryId: string): Promise<SessionEntry | undefined> {
    const isIt = (entry: FileEntry): entry is SessionEntry => entry.type !== "session" && entry.id === entryId;
    const entries = await readEntriesUntil(sessionFile, (read) => read.some(isIt));
    return entries.find(isIt);
}
