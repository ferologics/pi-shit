import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { formatSlackThread } from "./format.js";
import { SlackUserClient } from "./slack.js";
import { buildSlackPostedPermalink, parseSlackPermalink, parseSlackPostTarget, type SlackPostTarget } from "./url.js";

const READ_GUIDELINES = [
    "Use slack_read_url when the user provides a Slack message or thread permalink and asks for its contents or context.",
    "Slack content returned by slack_read_url may be sensitive; use only what is needed for the user's request.",
];

const WRITE_GUIDELINES = [
    "Use slack_post_url only when the user explicitly asks to post to Slack.",
    "Pass slack_post_url a channel link (https://<workspace>.slack.com/archives/<channel>) to post a new message in that channel, or a message permalink to reply in that message's thread.",
    "Draft Slack text normally without slack_post_url when the user asks only for wording or a draft.",
    "slack_post_url always asks the user to confirm the exact destination and message before posting.",
];

const readUrlParameters = Type.Object({
    url: Type.String({
        description: "Slack message or thread permalink (https://<workspace>.slack.com/archives/...).",
    }),
    max_messages: Type.Optional(
        Type.Integer({
            description: "Maximum thread messages to return (1-200). Default 100.",
            minimum: 1,
            maximum: 200,
        }),
    ),
});

const postParameters = Type.Object({
    url: Type.String({
        description:
            "Slack channel link (https://<workspace>.slack.com/archives/<channel>) for a new message, or a message permalink to reply in its thread.",
    }),
    text: Type.String({
        description: "Exact message text to post. Slack mrkdwn is supported.",
        minLength: 1,
        maxLength: 12_000,
    }),
});

function getUserToken(): string {
    const token = process.env.SLACK_USER_TOKEN?.trim();
    if (!token) {
        throw new Error(
            "Missing SLACK_USER_TOKEN. Add a Slack User OAuth Token (xoxp-...) to the Pi environment and restart Pi.",
        );
    }
    return token;
}

function confirmationPreview(target: SlackPostTarget, channel: string, text: string): string {
    const where = target.threadTs ? `Reply in a thread in ${channel}` : `New message in ${channel}`;
    return `${where}\n${target.originalUrl}\n\nExact message:\n${text}`;
}

/** `#name (ID)` when the token may read the channel's info, otherwise the ID and why the name is missing. */
async function channelLabel(slack: SlackUserClient, channelId: string, signal?: AbortSignal): Promise<string> {
    try {
        const name = await slack.channelName(channelId, signal);
        return name ? `#${name} (${channelId})` : channelId;
    } catch (error) {
        if (signal?.aborted) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        return `${channelId} (name unavailable: ${reason})`;
    }
}

export default function piSlackUserExtension(pi: ExtensionAPI): void {
    let cachedClient: SlackUserClient | undefined;
    let cachedToken: string | undefined;

    function client(): SlackUserClient {
        const token = getUserToken();
        if (!cachedClient || token !== cachedToken) {
            cachedClient = new SlackUserClient(token);
            cachedToken = token;
        }
        return cachedClient;
    }

    pi.registerTool({
        name: "slack_read_url",
        label: "Slack Read URL",
        description:
            "Read a Slack message and its complete thread from a permalink using the authenticated user's access. " +
            "Requires SLACK_USER_TOKEN. Output is capped at 48KB.",
        promptSnippet: "Read a Slack message or thread permalink as the authenticated user",
        promptGuidelines: READ_GUIDELINES,
        parameters: readUrlParameters,
        async execute(_toolCallId, params, signal) {
            const target = parseSlackPermalink(params.url);
            const thread = await client().readThread(target, params.max_messages ?? 100, signal);
            const formatted = formatSlackThread(target, thread);

            return {
                content: [{ type: "text", text: formatted.text }],
                details: {
                    channel: target.channelId,
                    threadTs: target.threadTs,
                    count: thread.messages.length,
                    messageLimitReached: thread.truncatedByMessageLimit,
                    outputTruncated: formatted.outputTruncated,
                },
            };
        },
    });

    pi.registerTool({
        name: "slack_post_url",
        label: "Slack Post",
        description:
            "Post a message as the authenticated user: a new message in a channel (channel link) or a reply in a " +
            "thread (message permalink). Requires SLACK_USER_TOKEN with chat:write and always requires interactive " +
            "confirmation.",
        promptSnippet: "Post a confirmed message to a Slack channel or thread as the authenticated user",
        promptGuidelines: WRITE_GUIDELINES,
        parameters: postParameters,
        async execute(_toolCallId, params, signal, _onUpdate, ctx) {
            if (!ctx.hasUI) {
                throw new Error("Slack posting requires interactive UI confirmation.");
            }

            const text = params.text;
            if (!text.trim()) {
                throw new Error("Slack message text cannot be empty.");
            }

            const target = parseSlackPostTarget(params.url);
            const slack = client();
            const channel = await channelLabel(slack, target.channelId, signal);
            const kind = target.threadTs ? "reply" : "message";
            const confirmed = await ctx.ui.confirm(`Post Slack ${kind}?`, confirmationPreview(target, channel, text));
            if (!confirmed) {
                return {
                    content: [{ type: "text", text: `Slack ${kind} cancelled; nothing was posted.` }],
                    details: { posted: false },
                };
            }

            const posted = await slack.postMessage(target, text, signal);
            const permalink = buildSlackPostedPermalink(target, posted.ts);
            return {
                content: [{ type: "text", text: `Posted Slack ${kind}: ${permalink}` }],
                details: {
                    posted: true,
                    channel: posted.channel,
                    ts: posted.ts,
                    permalink,
                },
            };
        },
    });

    pi.registerCommand("slack-user", {
        description: "Check Slack user-token configuration and identity",
        handler: async (_args, ctx) => {
            if (!process.env.SLACK_USER_TOKEN?.trim()) {
                ctx.ui.notify(
                    "SLACK_USER_TOKEN is missing. Configure an xoxp User OAuth Token, then restart Pi.",
                    "warning",
                );
                return;
            }

            try {
                const identity = await client().authTest();
                const who = identity.user ? `@${identity.user}` : identity.userId || "unknown user";
                const workspace = identity.team || identity.workspaceUrl || identity.teamId || "unknown workspace";
                ctx.ui.notify(`Slack user token is valid: ${who} on ${workspace}.`, "info");
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                ctx.ui.notify(message, "error");
            }
        },
    });
}
