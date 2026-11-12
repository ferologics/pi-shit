// How extensions reach this session's record and socket. Pi loads every extension with its own copy of each module,
// so the hub lives on globalThis, created by whichever extension gets here first. live-sessions clears it at every
// session shutdown; extensions register their request handlers again in their factory, which runs after it.

import type { LiveSession } from "./records.js";
import type { Handler, Request, Response } from "./socket.js";

interface Hub {
    handlers: Map<string, Handler>;
    fields: Map<string, unknown>;
    /** This session's record as last published; undefined while it publishes none (print mode, subagents). */
    record: LiveSession | undefined;
    /** Set by live-sessions while it publishes: write the record again. */
    republish: (() => void) | undefined;
}

const KEY = Symbol.for("pi-live-sessions");

function hub(): Hub {
    const holder = globalThis as unknown as Record<symbol, Hub | undefined>;
    holder[KEY] ??= { handlers: new Map(), fields: new Map(), record: undefined, republish: undefined };
    return holder[KEY];
}

/** Answer requests of this type on this session's socket. Call it from the extension factory. */
export function handleRequests(type: string, handler: Handler): void {
    hub().handlers.set(type, handler);
}

/** Publish `fields` under `ext.<owner>` in this session's record; undefined removes them. */
export function publishFields(owner: string, fields: unknown): void {
    const state = hub();
    if (fields === undefined) state.fields.delete(owner);
    else state.fields.set(owner, fields);
    state.republish?.();
}

/** This session's record as last published. */
export function ownRecord(): LiveSession | undefined {
    return hub().record;
}

// The rest is for live-sessions itself.

export function startPublishing(republish: () => void): void {
    hub().republish = republish;
}

export function extFields(): Record<string, unknown> {
    return Object.fromEntries(hub().fields);
}

export function setOwnRecord(record: LiveSession | undefined): void {
    hub().record = record;
}

export async function dispatch(request: Request): Promise<Response> {
    const handler = hub().handlers.get(request.type);
    if (!handler) return { ok: false, error: "unknown request" };
    return handler(request);
}

export function clearHub(): void {
    const state = hub();
    state.handlers.clear();
    state.fields.clear();
    state.record = undefined;
    state.republish = undefined;
}
