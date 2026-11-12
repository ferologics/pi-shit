import { type LiveSession, listLive } from "../live-sessions/records.js";
import type { Status } from "./status.js";

export type Priority = 0 | 1 | 2 | 3;

/** What tank publishes about a session, under `ext.tank` in its live record. */
export interface TankFields {
    status: Status;
    statusSince: string;
    /** Why the session needs you: a dialog's title or a run's error. */
    statusDetail?: string;
    priority?: Priority;
    recap?: { text: string; at: string };
    /** This session runs in Tank's home: it is Tank. */
    isTank?: true;
}

/** A live session as the board and Tank see it: its record with tank's fields on top. */
export type TankSession = LiveSession & TankFields;

/** A session without tank's fields (tank isn't loaded there) shows as idle since it started. */
export function tankView(session: LiveSession): TankSession {
    const fields = session.ext.tank as TankFields | undefined;
    return { ...session, ...(fields ?? { status: "idle", statusSince: session.startedAt }) };
}

export function listSessions(dir: string): TankSession[] {
    return listLive(dir).map(tankView);
}
