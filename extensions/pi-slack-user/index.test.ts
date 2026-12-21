import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import piSlackUserExtension from "./index.js";

interface RegisteredTool {
    execute: (
        toolCallId: string,
        params: { url: string; text: string },
        signal: AbortSignal | undefined,
        onUpdate: undefined,
        ctx: {
            hasUI: boolean;
            ui: {
                confirm: (title: string, message: string) => Promise<boolean>;
            };
        },
    ) => Promise<{ content: Array<{ type: string; text: string }>; details: Record<string, unknown> }>;
}

const originalToken = process.env.SLACK_USER_TOKEN;

function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
}

/** A Slack Web API stand-in: answers each method with the given body and records the calls. */
function stubSlack(responses: Record<string, unknown>) {
    const calls: Array<{ method: string; body: Record<string, string> }> = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const method = String(input).replace("https://slack.com/api/", "");
        calls.push({ method, body: Object.fromEntries(new URLSearchParams(String(init?.body))) });
        return jsonResponse(responses[method] ?? { ok: false, error: "unexpected_method" });
    });
    vi.stubGlobal("fetch", fetchMock);
    return { calls, fetchMock };
}

function loadPostTool(): RegisteredTool {
    const tools = new Map<string, RegisteredTool>();
    const pi = {
        registerTool(tool: RegisteredTool & { name: string }) {
            tools.set(tool.name, tool);
        },
        registerCommand() {},
    };

    piSlackUserExtension(pi as never);
    const tool = tools.get("slack_post_url");
    if (!tool) throw new Error("slack_post_url was not registered");
    return tool;
}

beforeEach(() => {
    process.env.SLACK_USER_TOKEN = "xoxp-test-token";
});

afterEach(() => {
    vi.unstubAllGlobals();
    if (originalToken === undefined) {
        delete process.env.SLACK_USER_TOKEN;
    } else {
        process.env.SLACK_USER_TOKEN = originalToken;
    }
});

describe("slack_post_url", () => {
    it("does not post when confirmation is declined", async () => {
        const { calls } = stubSlack({ "conversations.info": { ok: true, channel: { name: "general" } } });
        const tool = loadPostTool();
        const confirm = vi.fn().mockResolvedValue(false);

        const result = await tool.execute(
            "call-1",
            {
                url: "https://example.slack.com/archives/C123/p1700000000123456",
                text: "Exact reply",
            },
            undefined,
            undefined,
            { hasUI: true, ui: { confirm } },
        );

        expect(confirm).toHaveBeenCalledWith(
            "Post Slack reply?",
            "Reply in a thread in #general (C123)\nhttps://example.slack.com/archives/C123/p1700000000123456\n\nExact message:\nExact reply",
        );
        expect(calls.map((call) => call.method)).toEqual(["conversations.info"]);
        expect(result.details).toEqual({ posted: false });
    });

    it("refuses to post when interactive confirmation is unavailable", async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        const tool = loadPostTool();

        await expect(
            tool.execute(
                "call-1",
                {
                    url: "https://example.slack.com/archives/C123/p1700000000123456",
                    text: "Exact reply",
                },
                undefined,
                undefined,
                { hasUI: false, ui: { confirm: vi.fn() } },
            ),
        ).rejects.toThrow("interactive UI confirmation");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
        [
            "shows the channel name",
            { ok: true, channel: { name: "engineering-releases" } },
            "#engineering-releases (C0CTN47CACW)",
        ],
        [
            "says why the channel name is missing",
            { ok: false, error: "missing_scope", needed: "channels:read" },
            "C0CTN47CACW (name unavailable: Slack conversations.info failed: missing_scope (needed: channels:read))",
        ],
    ])("posts a new channel message from a channel link and %s", async (_case, info, channel) => {
        const { calls } = stubSlack({
            "conversations.info": info,
            "chat.postMessage": { ok: true, channel: "C0CTN47CACW", ts: "1700000010.654321" },
        });
        const tool = loadPostTool();
        const confirm = vi.fn().mockResolvedValue(true);

        const result = await tool.execute(
            "call-1",
            { url: "https://example.slack.com/archives/C0CTN47CACW", text: "Shipped v1" },
            undefined,
            undefined,
            { hasUI: true, ui: { confirm } },
        );

        expect(confirm).toHaveBeenCalledWith(
            "Post Slack message?",
            `New message in ${channel}\nhttps://example.slack.com/archives/C0CTN47CACW\n\nExact message:\nShipped v1`,
        );
        expect(calls.at(-1)).toEqual({
            method: "chat.postMessage",
            body: { channel: "C0CTN47CACW", text: "Shipped v1" },
        });
        expect(result.content[0]?.text).toBe(
            "Posted Slack message: https://example.slack.com/archives/C0CTN47CACW/p1700000010654321",
        );
    });
});
