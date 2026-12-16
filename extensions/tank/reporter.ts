// Runs in every interactive Pi session: publishes what the board shows (status, priority, recap) in the session's
// live record and takes priority changes from the board. Adds no prompt text and no tools.

import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { handleRequests, ownRecord, publishFields } from "../live-sessions/hub.js";
import { firstLine } from "../live-sessions/label.js";
import { labelTab, ownTabLabel } from "../rex/rex.js";
import { FOCUS_DISABLE, FOCUS_ENABLE, FocusParser } from "./focus.js";
import { isTankHome } from "./home.js";
import type { Priority, TankFields } from "./sessions.js";
import { type CarriedStatus, StatusTracker } from "./status.js";

const PRIORITY_TYPE = "tank-priority";
const RECAP_TYPE = "session-recap";
const SESSION_POLL_MS = 5000;
// A reload replaces this runtime, tracker included, so the status, focus included, goes to the next one through here.
const CARRIED = Symbol.for("tank-status-carried");
const carriedHolder = globalThis as unknown as Record<symbol, CarriedStatus | undefined>;

/** Shared with the rest of the extension: whether the board is open here. */
export interface Reporter {
    setBoardOpen(open: boolean): void;
}

function latestCustom<T>(branch: SessionEntry[], customType: string): { data: T; timestamp: string } | undefined {
    for (let index = branch.length - 1; index >= 0; index--) {
        const entry = branch[index]!;
        if (entry.type === "custom" && entry.customType === customType) {
            return { data: entry.data as T, timestamp: entry.timestamp };
        }
    }
    return undefined;
}

/**
 * Whether a session may relabel its tab, which has a label other than Rex's default: only when the label is what
 * this process last put there, or the session's label with or without a priority (what an earlier run put there).
 * Anything else is a name you gave the tab, and it stays.
 */
export function isOwnTabLabel(current: string, previous: string, sessionLabel: string): boolean {
    return current === previous || current.replace(/^p[0-3] · /, "") === sessionLabel;
}

function lastError(messages: readonly unknown[]): string | undefined {
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index] as Partial<AssistantMessage>;
        if (message?.role !== "assistant") continue;
        return message.stopReason === "error" ? firstLine(message.errorMessage ?? "") || "error" : undefined;
    }
    return undefined;
}

export function registerReporter(pi: ExtensionAPI): Reporter {
    let ctx: ExtensionContext | undefined;
    let tracker = new StatusTracker();
    let priority: Priority | undefined;
    let recap: TankFields["recap"];
    let isTank = false;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let focusListener: ((chunk: Buffer) => void) | undefined;
    let boardOpen = false;
    let pendingPriority: { priority: Priority | null } | undefined;
    /** The label this session last chose for its Rex tab. */
    let tabLabel = "";

    /**
     * Title this session's Rex tab with its label and priority, so the sidebar says what each tab is. A tab you
     * named keeps your name.
     */
    const labelOwnTab = () => {
        const record = ownRecord();
        // A Duck shares its main session's tab, and the title is the main session's.
        if (!record?.terminalId || record.ext.duck) return;
        const label = record.label && priority !== undefined ? `p${priority} · ${record.label}` : record.label;
        if (label === tabLabel) return;
        const previous = tabLabel;
        tabLabel = label;
        // Cosmetic: a failed rename stays quiet, and the next label or priority change tries again.
        ownTabLabel()
            .then((tab) => {
                if (tab.label === label) return;
                if (tab.isDefault || isOwnTabLabel(tab.label, previous, record.label)) return labelTab(label);
            })
            .catch(() => {});
    };

    const publish = () => {
        if (!ctx) return;
        const fields: TankFields = {
            status: tracker.status,
            statusSince: new Date(tracker.since).toISOString(),
            ...(tracker.detail ? { statusDetail: tracker.detail } : {}),
            ...(priority === undefined ? {} : { priority }),
            ...(recap ? { recap } : {}),
            ...(isTank ? { isTank: true as const } : {}),
        };
        publishFields("tank", fields);
        labelOwnTab();
    };

    /** Re-read what lives in the session file: priority and the latest recap. */
    const readSession = () => {
        if (!ctx) return;
        const branch = ctx.sessionManager.getBranch();
        if (!pendingPriority) {
            const saved = latestCustom<{ priority: Priority | null }>(branch, PRIORITY_TYPE)?.data.priority;
            priority = saved ?? undefined;
        }
        const latest = latestCustom<{ text?: unknown }>(branch, RECAP_TYPE);
        if (latest && typeof latest.data?.text === "string") recap = { text: latest.data.text, at: latest.timestamp };
    };

    handleRequests("priority", (request) => {
        if (!ctx) return { ok: false, error: "session not ready" };
        const wanted = request.priority;
        if (wanted !== null && !(typeof wanted === "number" && [0, 1, 2, 3].includes(wanted))) {
            return { ok: false, error: "priority must be 0–3 or null" };
        }
        priority = wanted === null ? undefined : (wanted as Priority);
        // Never between a running turn's own entries: save it once the run settles.
        if (tracker.isRunning) pendingPriority = { priority: wanted as Priority | null };
        else pi.appendEntry(PRIORITY_TYPE, { priority: wanted });
        publish();
        return { ok: true };
    });

    const attachFocus = () => {
        if (focusListener || !process.stdin.isTTY || !process.stdout.isTTY) return;
        const parser = new FocusParser();
        focusListener = (chunk: Buffer) => {
            for (const event of parser.feed(chunk.toString("binary"))) {
                if (event === "in") tracker.focusIn();
                else tracker.focusOut();
                publish();
            }
        };
        process.stdin.on("data", focusListener);
        try {
            process.stdout.write(FOCUS_ENABLE);
        } catch {}
    };

    const detachFocus = () => {
        if (!focusListener) return;
        process.stdin.off("data", focusListener);
        focusListener = undefined;
        try {
            process.stdout.write(FOCUS_DISABLE);
        } catch {}
    };

    pi.on("session_start", (event, startCtx) => {
        const carried = event.reason === "reload" ? carriedHolder[CARRIED] : undefined;
        carriedHolder[CARRIED] = undefined;
        // The sessions live-sessions publishes.
        if (startCtx.mode !== "tui" || process.env.PI_SUBAGENT_RUN_DIR) return;
        ctx = startCtx;
        tracker = new StatusTracker(!startCtx.isIdle(), carried);
        pendingPriority = undefined;
        priority = undefined;
        recap = undefined;
        isTank = isTankHome(startCtx.sessionManager.getCwd());
        readSession();
        publish();
        attachFocus();
        pollTimer = setInterval(() => {
            readSession();
            publish();
        }, SESSION_POLL_MS);
    });

    pi.on("session_shutdown", (event) => {
        if (event.reason === "reload" && ctx) carriedHolder[CARRIED] = tracker.carried;
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = undefined;
        detachFocus();
        ctx = undefined;
    });

    pi.on("input", (event) => {
        if (event.source === "extension") return;
        tracker.input();
        publish();
    });

    pi.on("agent_start", () => {
        tracker.runStarted();
        publish();
    });

    pi.on("agent_end", (event) => {
        tracker.runEnded(lastError(event.messages));
    });

    pi.on("agent_settled", (event) => {
        tracker.runSettled(event.aborted);
        if (pendingPriority) {
            pi.appendEntry(PRIORITY_TYPE, pendingPriority);
            pendingPriority = undefined;
        }
        readSession();
        publish();
    });

    pi.on("tool_execution_start", () => tracker.toolStarted());

    pi.on("tool_execution_end", () => tracker.toolEnded());

    pi.on("ui_prompt_start", (event) => {
        // The board's own overlay goes through the same dialog API; it is not the session asking you.
        if (boardOpen) return;
        tracker.dialogOpened(event.title ?? event.kind);
        publish();
    });

    pi.on("ui_prompt_end", () => {
        tracker.dialogClosed();
        publish();
    });

    return {
        setBoardOpen: (open) => {
            boardOpen = open;
        },
    };
}
