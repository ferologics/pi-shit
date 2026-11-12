// A main session and its Duck name each other in their own session files, so the pairing survives resume and restore.
// Each side counts only entries it wrote about itself: a fork or clone copies the entries, not the role.

import type { SessionEntry } from "@earendil-works/pi-coding-agent";

/** In the main session: its Duck. */
export const DUCK_ENTRY = "duck";
/** In the Duck: the session it is the Duck of. */
export const DUCK_OF_ENTRY = "duck-of";

export interface MainPairing {
    duck: string;
    main: string;
}

export interface DuckPairing {
    duck: string;
    main: string;
    mainFile: string;
}

function latest<T>(entries: SessionEntry[], customType: string, accept: (data: T) => boolean): T | undefined {
    for (let index = entries.length - 1; index >= 0; index--) {
        const entry = entries[index]!;
        if (entry.type === "custom" && entry.customType === customType && accept(entry.data as T)) {
            return entry.data as T;
        }
    }
    return undefined;
}

/** This main session's Duck: the latest one it paired itself with. */
export function pairedDuck(entries: SessionEntry[], sessionId: string): string | undefined {
    return latest<MainPairing>(entries, DUCK_ENTRY, (data) => data.main === sessionId)?.duck;
}

/** What this session is the Duck of, when it is a Duck. */
export function duckOf(entries: SessionEntry[], sessionId: string): DuckPairing | undefined {
    return latest<DuckPairing>(entries, DUCK_OF_ENTRY, (data) => data.duck === sessionId);
}

interface ScopedModel {
    model: { provider: string; id: string };
    thinkingLevel?: string;
}

/** The model for a new Duck: the first Ctrl+P model (`enabledModels`) from another provider, with its pinned level. */
export function otherModel(scoped: readonly ScopedModel[], provider: string | undefined): string | undefined {
    const found = scoped.find((candidate) => candidate.model.provider !== provider);
    if (!found) return undefined;
    const model = `${found.model.provider}/${found.model.id}`;
    return found.thinkingLevel ? `${model}:${found.thinkingLevel}` : model;
}
