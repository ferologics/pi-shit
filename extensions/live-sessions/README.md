# live-sessions

Every interactive Pi session publishes a record of itself and listens on a socket, so other sessions and extensions can see it and reach it. It gives every session one tool, `send_to_session`. [tank](../tank/) builds its board and Tank on it.

## What each session publishes

Every interactive session (not print/RPC mode, not pi-subagent children) writes `~/.local/state/pi/live/<pid>.json` (`$XDG_STATE_HOME/pi/live` when set) and removes it on exit. Entries of processes that died without cleaning up are deleted by the next reader.

```json
{
    "v": 2,
    "pid": 4242,
    "sessionId": "…",
    "sessionFile": "~/.pi/agent/sessions/….jsonl",
    "cwd": "/Users/you/dev/app",
    "project": { "key": "github.com/you/app", "name": "app" },
    "label": "fix the flaky login test",
    "terminalId": "0DF93B4C-…",
    "model": "anthropic/claude-opus-5-5",
    "startedAt": "…",
    "updatedAt": "…",
    "ext": { "tank": { "status": "idle", "statusSince": "…", "priority": 0 } }
}
```

- `project.key` is the repo's remote URL without scheme, user and `.git`, so every clone of a repo shares it. Repos without a remote use their git common dir (shared by worktrees), anything else its cwd.
- `label` is the session's name (`/name`), else the first line of its first prompt (files attached with @ skipped).
- `terminalId` is the Rex block the session runs in (`$REX_BLOCK`; Rex keeps it across server restarts). Sessions outside Rex have none.
- `ext` holds what other extensions publish about the session, one key per extension.

## Requests

Each session also listens on `~/.local/state/pi/live/<pid>.sock` (only your user can open it) for newline-delimited JSON requests. Replies are `{"ok":true,"data":…}` or `{"ok":false,"error":"…"}`; a request type no extension handles gets `unknown request`.

- `{"type":"send","message":"…","mode":"follow_up"|"steer","from":{"sessionId","label","project"}}` delivers the message as a user message that starts with `[Message from another Pi session (project …, session …)]`. An idle session starts a run on it. A busy one queues it as a follow-up (default) or a steer in Pi's own queue: it shows above the editor while it waits, and an abort puts it back into the editor like a message you typed.
- `{"type":"quit"}` quits the session when nothing would be lost: it refuses while a run is active or while its editor holds unsent text.

Other extensions add their own request types (tank: `priority`). [duck](../duck/) uses `quit` to replace a Duck.

`send_to_session` targets a session by id or label; an unknown or ambiguous target returns the live sessions. After 3 messages in a row with no input from you, further messages are shown but neither start nor continue a run, so two sessions can't keep each other busy.

## For extensions

`hub.ts` is how an extension reaches its own session's record and socket. Pi loads every extension with its own copy of each module, so the hub lives on `globalThis`; load order doesn't matter.

- `publishFields(owner, fields)` sets `ext.<owner>` in this session's record (undefined removes it) and writes the record.
- `handleRequests(type, handler)` answers requests of that type. Call it in the extension factory: live-sessions clears every handler and field at session shutdown (`/reload`, `/new`, `/resume`, `/fork`, quit), and factories run again after it.
- `ownRecord()` is this session's record as last published.

To read other sessions: `listLive()` and `resolveTarget()` in `records.ts`, `request()` in `socket.ts`, and `readTail()` in `transcript.ts` for the end of a session's transcript.
