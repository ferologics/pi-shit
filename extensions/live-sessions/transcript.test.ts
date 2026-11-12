import { describe, expect, it } from "vitest";
import { currentBranch, tailParts } from "./transcript.js";

describe("tailParts", () => {
    it("shows the last two user turns with replies and tool calls on the current branch", () => {
        const at = "2026-10-28T10:00:00.000Z";
        const user = (id: string, parentId: string | null, text: string) => ({
            type: "message" as const,
            id,
            parentId,
            timestamp: at,
            message: { role: "user" as const, content: text, timestamp: 0 },
        });
        const assistant = (id: string, parentId: string, content: unknown[], stopReason = "stop") => ({
            type: "message" as const,
            id,
            parentId,
            timestamp: at,
            message: { role: "assistant", content, stopReason, timestamp: 0 },
        });
        const entries = [
            { type: "session", version: 3, id: "s", timestamp: at, cwd: "/" },
            user("u1", null, "first task"),
            assistant("a1", "u1", [{ type: "text", text: "done one" }]),
            user("u2", "a1", "second task"),
            assistant("a2", "u2", [
                { type: "text", text: "looking" },
                { type: "toolCall", id: "c", name: "bash", arguments: { command: "git status\nmore" } },
            ]),
            user("u3", "a2", "third task"),
            assistant("a3", "u3", [], "error"),
            // An abandoned branch that is not the leaf's ancestor.
            user("x", "a1", "abandoned"),
            user("u4", "a3", "fourth"),
        ] as unknown as Parameters<typeof currentBranch>[0];

        const markdown = tailParts(currentBranch(entries)).join("\n\n");
        expect(markdown).not.toContain("second task");
        expect(markdown).not.toContain("abandoned");
        expect(markdown).toContain("**You:** third task");
        expect(markdown).toContain("**Error:** the request failed");
        expect(markdown).toContain("**You:** fourth");
    });

    it("shows a message from another session as that, not as yours", () => {
        const at = "2026-10-28T10:00:00.000Z";
        const header = "[Message from another Pi session (project app, session s1)]\n\n";
        const entries = [
            { type: "session", version: 3, id: "s", timestamp: at, cwd: "/" },
            {
                type: "message",
                id: "u1",
                parentId: null,
                timestamp: at,
                message: { role: "user", content: `${header}please review`, timestamp: 0 },
            },
        ] as unknown as Parameters<typeof currentBranch>[0];
        const markdown = tailParts(currentBranch(entries)).join("\n\n");
        expect(markdown).toBe("**✉ Message from another Pi session (project app, session s1):** please review");
    });
});
