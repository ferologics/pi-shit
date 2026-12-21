export interface SlackPermalink {
    originalUrl: string;
    workspaceUrl: string;
    channelId: string;
    messageTs: string;
    threadTs: string;
}

/** Where to post: a channel link posts a new message, a message permalink replies in its thread. */
export interface SlackPostTarget {
    originalUrl: string;
    workspaceUrl: string;
    channelId: string;
    threadTs?: string;
}

const SLACK_TIMESTAMP = /^\d+\.\d{1,6}$/;
const CHANNEL_PATH = /^\/archives\/([A-Z][A-Z0-9]+)\/?$/i;
const MESSAGE_PATH = /^\/archives\/([A-Z][A-Z0-9]+)\/p(\d+)\/?$/i;

function timestampFromPath(digits: string): string {
    if (digits.length <= 6) {
        throw new Error("Slack permalink has an invalid message timestamp.");
    }

    return `${digits.slice(0, -6)}.${digits.slice(-6)}`;
}

function parseSlackUrl(input: string): URL {
    let url: URL;
    try {
        url = new URL(input.trim());
    } catch {
        throw new Error("Expected a valid Slack URL.");
    }

    if (url.protocol !== "https:" || (url.hostname !== "slack.com" && !url.hostname.endsWith(".slack.com"))) {
        throw new Error("Expected an HTTPS URL hosted on slack.com.");
    }

    return url;
}

function permalinkFromMatch(url: URL, match: RegExpMatchArray): SlackPermalink {
    const channelId = match[1].toUpperCase();
    const messageTs = timestampFromPath(match[2]);
    const requestedThreadTs = url.searchParams.get("thread_ts");

    if (requestedThreadTs && !SLACK_TIMESTAMP.test(requestedThreadTs)) {
        throw new Error("Slack permalink has an invalid thread_ts parameter.");
    }

    return {
        originalUrl: url.toString(),
        workspaceUrl: `${url.protocol}//${url.host}`,
        channelId,
        messageTs,
        threadTs: requestedThreadTs ?? messageTs,
    };
}

export function parseSlackPermalink(input: string): SlackPermalink {
    const url = parseSlackUrl(input);
    const match = url.pathname.match(MESSAGE_PATH);
    if (!match) {
        throw new Error("Expected a Slack message permalink containing /archives/<channel>/p<timestamp>.");
    }

    return permalinkFromMatch(url, match);
}

export function parseSlackPostTarget(input: string): SlackPostTarget {
    const url = parseSlackUrl(input);

    const channel = url.pathname.match(CHANNEL_PATH);
    if (channel) {
        return {
            originalUrl: url.toString(),
            workspaceUrl: `${url.protocol}//${url.host}`,
            channelId: channel[1].toUpperCase(),
        };
    }

    const message = url.pathname.match(MESSAGE_PATH);
    if (!message) {
        throw new Error(
            "Expected a Slack channel link (/archives/<channel>) or message permalink (/archives/<channel>/p<timestamp>).",
        );
    }

    const { originalUrl, workspaceUrl, channelId, threadTs } = permalinkFromMatch(url, message);
    return { originalUrl, workspaceUrl, channelId, threadTs };
}

export function buildSlackPostedPermalink(target: SlackPostTarget, messageTs: string): string {
    if (!SLACK_TIMESTAMP.test(messageTs)) {
        throw new Error("Slack returned an invalid message timestamp.");
    }

    const permalink = new URL(`/archives/${target.channelId}/p${messageTs.replace(".", "")}`, target.workspaceUrl);
    if (target.threadTs) {
        permalink.searchParams.set("thread_ts", target.threadTs);
        permalink.searchParams.set("cid", target.channelId);
    }
    return permalink.toString();
}
