import { describe, expect, it } from "vitest";
import { buildSlackPostedPermalink, parseSlackPermalink, parseSlackPostTarget } from "./url.js";

describe("Slack permalink parsing", () => {
    it("parses a root message permalink", () => {
        expect(parseSlackPermalink("https://example.slack.com/archives/C0123ABC456/p1700000000123456")).toEqual({
            originalUrl: "https://example.slack.com/archives/C0123ABC456/p1700000000123456",
            workspaceUrl: "https://example.slack.com",
            channelId: "C0123ABC456",
            messageTs: "1700000000.123456",
            threadTs: "1700000000.123456",
        });
    });

    it("uses thread_ts when the permalink points at a reply", () => {
        const target = parseSlackPermalink(
            "https://example.slack.com/archives/C0123ABC456/p1700009999654321?thread_ts=1700000000.123456&cid=C0123ABC456",
        );

        expect(target.messageTs).toBe("1700009999.654321");
        expect(target.threadTs).toBe("1700000000.123456");
    });

    it("rejects non-Slack URLs and non-message Slack URLs", () => {
        expect(() => parseSlackPermalink("https://example.com/archives/C123/p1700000000123456")).toThrow("slack.com");
        expect(() => parseSlackPermalink("https://example.slack.com/client/T123/C123")).toThrow("/archives/");
    });
});

describe("Slack post targets", () => {
    it("posts a new message for a channel link and a thread reply for a message permalink", () => {
        expect(parseSlackPostTarget("https://example.slack.com/archives/c0ctn47cacw")).toEqual({
            originalUrl: "https://example.slack.com/archives/c0ctn47cacw",
            workspaceUrl: "https://example.slack.com",
            channelId: "C0CTN47CACW",
        });
        expect(
            parseSlackPostTarget(
                "https://example.slack.com/archives/C123/p1700009999654321?thread_ts=1700000000.123456&cid=C123",
            ),
        ).toEqual({
            originalUrl:
                "https://example.slack.com/archives/C123/p1700009999654321?thread_ts=1700000000.123456&cid=C123",
            workspaceUrl: "https://example.slack.com",
            channelId: "C123",
            threadTs: "1700000000.123456",
        });
        expect(() => parseSlackPostTarget("https://example.slack.com/client/T123/C123")).toThrow("channel link");
    });

    it("builds the permalink of a posted message", () => {
        const channel = parseSlackPostTarget("https://example.slack.com/archives/C123");
        const thread = parseSlackPostTarget("https://example.slack.com/archives/C123/p1700000000123456");

        expect(buildSlackPostedPermalink(channel, "1700000010.654321")).toBe(
            "https://example.slack.com/archives/C123/p1700000010654321",
        );
        expect(buildSlackPostedPermalink(thread, "1700000010.654321")).toBe(
            "https://example.slack.com/archives/C123/p1700000010654321?thread_ts=1700000000.123456&cid=C123",
        );
    });
});
