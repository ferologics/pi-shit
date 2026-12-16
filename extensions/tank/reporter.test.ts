import { describe, expect, it } from "vitest";
import { isOwnTabLabel } from "./reporter.js";

describe("isOwnTabLabel", () => {
    it("relabels a tab Pi named, and keeps a name you gave it", () => {
        const cases: [current: string, previous: string, sessionLabel: string, own: boolean][] = [
            // What this process put there before the session's label or priority changed.
            ["fix the login test", "fix the login test", "login test", true],
            // What an earlier run of the session put there, before a restart.
            ["fix the login test", "", "fix the login test", true],
            ["p1 · fix the login test", "", "fix the login test", true],
            // A name you gave the tab, in this run or before a restart.
            ["login", "fix the login test", "fix the login test", false],
            ["login", "", "fix the login test", false],
        ];
        for (const [current, previous, sessionLabel, own] of cases) {
            expect(isOwnTabLabel(current, previous, sessionLabel)).toBe(own);
        }
    });
});
