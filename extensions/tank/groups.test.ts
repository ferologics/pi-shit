import { describe, expect, it } from "vitest";
import { describeSessions } from "./agent.js";
import { groupSessions } from "./groups.js";
import type { TankSession } from "./sessions.js";

function session(pid: number, fields: Omit<Partial<TankSession>, "project"> & { project?: string } = {}): TankSession {
    const { project = "pi-shit", ...rest } = fields;
    return {
        v: 2,
        pid,
        sessionId: `0000000${pid}-aaaa-bbbb-cccc-dddddddddddd`,
        cwd: `/repo/${project}`,
        project: { key: `github.com/me/${project}`, name: project },
        label: `session ${pid}`,
        status: "idle",
        statusSince: "2026-10-28T10:00:00.000Z",
        startedAt: `2026-10-28T10:00:0${pid}.000Z`,
        updatedAt: "2026-10-28T10:00:00.000Z",
        ext: {},
        ...rest,
    };
}

describe("groupSessions", () => {
    const layout = [
        {
            id: "s1",
            label: "work",
            tabs: [
                { id: "w1", label: "", blocks: ["t3"] },
                { id: "w2", label: "", blocks: ["t1", "t2"] },
            ],
        },
        { id: "s2", label: "urgent", tabs: [{ id: "w3", label: "", blocks: ["t4"] }] },
    ];

    it("groups by Rex session in tab order, titled by its label, sorted by their best priority", () => {
        const groups = groupSessions(
            [
                session(1, { terminalId: "t1" }),
                session(2, { terminalId: "t2", project: "dotfiles" }),
                session(3, { terminalId: "t3" }),
                session(4, { terminalId: "t4", priority: 0 }),
            ],
            layout,
        );
        expect(groups.map((group) => group.title)).toEqual(["urgent", "work"]);
        expect(groups[0]!.priority).toBe(0);
        expect(groups[1]!.sessions.map((member) => member.pid)).toEqual([3, 1, 2]);
    });

    it("groups sessions outside Rex by project, after the Rex sessions", () => {
        const groups = groupSessions(
            [
                session(1, { terminalId: "t1" }),
                session(2, { project: "mobile" }),
                session(3, { project: "mobile" }),
                session(5, { terminalId: "gone" }),
            ],
            layout,
        );
        expect(groups.map((group) => [group.title, group.sessions.map((member) => member.pid)])).toEqual([
            ["work", [1]],
            ["mobile", [2, 3]],
            ["pi-shit", [5]],
        ]);
    });

    it("groups everything by project when there is no Rex layout", () => {
        const groups = groupSessions([session(1, { terminalId: "t1" }), session(2, { project: "mobile" })], undefined);
        expect(groups.map((group) => group.title)).toEqual(["mobile", "pi-shit"]);
    });
});

describe("describeSessions", () => {
    it("lists sessions by Rex session in sidebar order with their tab, then the ones outside Rex", () => {
        const now = Date.parse("2026-10-28T10:05:00.000Z");
        const listed = describeSessions(
            [
                session(1, {
                    terminalId: "t1",
                    label: "fix login",
                    priority: 0,
                    recap: { text: "Fixing it.", at: "" },
                }),
                session(2, { terminalId: "t2", isTank: true }),
                session(3, { label: "in tmux" }),
            ],
            [
                { id: "s1", label: "tank", tabs: [{ id: "w1", label: "", blocks: ["t2"] }] },
                {
                    id: "s2",
                    label: "work",
                    tabs: [
                        { id: "w2", label: "", blocks: ["x"] },
                        { id: "w3", label: "", blocks: ["t1"] },
                    ],
                },
            ],
            now,
        );
        expect(listed.split("\n")).toEqual([
            'Rex session "tank":',
            '- 00000002-aaaa-bbbb-cccc-dddddddddddd · pi-shit · "session 2" · idle 5m · this is you · tab 1',
            "  cwd: /repo/pi-shit · model: unknown · file: (not saved yet)",
            'Rex session "work":',
            '- 00000001-aaaa-bbbb-cccc-dddddddddddd · pi-shit · "fix login" · idle 5m · p0 · tab 2',
            "  recap: Fixing it.",
            "  cwd: /repo/pi-shit · model: unknown · file: (not saved yet)",
            "Not in Rex:",
            '- 00000003-aaaa-bbbb-cccc-dddddddddddd · pi-shit · "in tmux" · idle 5m',
            "  cwd: /repo/pi-shit · model: unknown · file: (not saved yet)",
        ]);
    });
});
