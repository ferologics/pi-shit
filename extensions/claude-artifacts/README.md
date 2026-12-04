# claude-artifacts

`claude_artifact`: read a claude.ai artifact link (`claude.ai/artifact/…`, `claude.ai/code/artifact/…`) as markdown, Claude Docs included.

## How it reads an artifact

An artifact page is a shell; the artifact renders in a sandboxed `*.frame.claudeusercontent.com` iframe, and a Claude Doc's text streams in over a live connection that only a signed-in claude.ai browser gets. So the tool renders the artifact the way a browser does:

1. Copies the claude.ai cookies, and only those, from the default Firefox profile into a throwaway profile.
2. Starts headless Firefox on that profile with its devtools server (`--start-debugger-server`).
3. Waits until the artifact's frame shows at least 200 characters that stopped changing, then takes that frame's HTML.
4. Kills Firefox, deletes the throwaway profile, and converts the HTML to markdown with `pi-web`'s converter.

A read takes about 5-30 seconds.

It drives Firefox through the devtools protocol rather than WebDriver because WebDriver marks the browser as automated (`navigator.webdriver`), and claude.ai's Cloudflare check then asks for a human click on the artifact's data request.

## Requirements

- macOS with Firefox at `/Applications/Firefox.app`.
- The default Firefox profile signed in to claude.ai, with access to the artifact.

## Errors

- **Firefox is not signed in to claude.ai** / **sent Firefox to its login page**: sign in to claude.ai in Firefox.
- **Cloudflare challenged the headless Firefox**: open the link once in Firefox, so its Cloudflare cookie is fresh, then retry.
- **did not finish rendering within 60s**: the message quotes what the frame showed (for example "Reconnecting…").

## Why not an API

There is no public API for artifacts. The internal one Claude Code uses (`api.anthropic.com/api/frame/…` with a claude.ai OAuth token) returns a Claude Doc's viewer but not its text, and the Claude Docs connector (`mcp-proxy.anthropic.com`) refuses docs shared by link (`{"verdict":"deny","reason":"access"}`), as [anthropics/claude-code#97962](https://github.com/anthropics/claude-code/issues/97962) reports for Claude Code itself.
