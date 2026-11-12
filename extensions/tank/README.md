# tank

One board for every Pi session you have open. Each interactive Pi session publishes what it is doing (through [live-sessions](../live-sessions/)); `/tank` in any session shows them all, grouped the way you group them (Rex sessions), with what each one is about and whether it needs you. Enter jumps to the session's tab.

It also gives you Tank, one persistent meta agent who sees all of those sessions: you talk to him about what is going on across your work and what to focus on next. See [VISION.md](VISION.md) and [TODO.md](TODO.md) for where it goes.

## The board

`/tank` or Hyper+T opens a fullscreen overlay, also while you are typing a message; Hyper+T closes it again. Hyper+T is `ctrl+shift+alt+super+t` (Caps Lock as Hyper), which needs a terminal that reports `super` through the Kitty keyboard protocol, like Rex.

- One group per Rex session (a group of tabs in Rex's sidebar), titled by its label, sessions in tab order. The header shows its best priority. Groups with a p0 session come first, the rest in sidebar order.
- Sessions outside Rex (tmux, other terminals) are grouped by project after them.
- A [Duck](../duck/) gets no card: it is part of its main session, in a pane next to it.
- Each card shows the status and how long the session has had it, the project, the label (the session's `/name`, else the first line of its first prompt), why it needs you, and the latest recap.

| Key         | What it does                                                                   |
| ----------- | ------------------------------------------------------------------------------ |
| `←↑↓→`      | Select a card (`hjkl` too)                                                     |
| `space`     | Peek: the session's last two prompts with replies and tool calls, kept current |
| `enter`     | Show the session's Rex tab, focus its pane and close the board                 |
| `p` `0`–`3` | Set the session's priority (`p` `-` clears it)                                 |
| `esc`       | Close the peek, or the board                                                   |

Priority is saved in the session itself (a `tank-priority` custom entry), so it survives `/resume` and session restore.

In Rex, each session also titles its tab with its label, after its priority when it has one (`p1 · fix the login test`), so Rex's sidebar says what each tab is.

## Statuses

| Status        | When                                                                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| working       | A run is active.                                                                                                                                                                                           |
| needs you     | A tool opened a blocking dialog (confirm, select, input), or the run failed. A failure stays until you type. Dialogs you open yourself (`/jobs`, `/btw`) don't count unless a tool is running at the time. |
| done (unseen) | The run finished while the terminal was unfocused. Clears when you focus the terminal or type.                                                                                                             |
| idle          | Everything else.                                                                                                                                                                                           |

Focus comes from terminal focus reports (DECSET 1004). Before the first report, a session counts as focused. Status and focus survive `/reload` and `/reload-global`; `/new`, `/resume` and `/fork` start them over.

## What each session publishes

Each session's record and socket come from [live-sessions](../live-sessions/), which tank needs. tank adds its fields under `ext.tank` in the record:

```json
{
    "status": "needs-you",
    "statusSince": "…",
    "statusDetail": "failed: Connection error.",
    "priority": 0,
    "recap": { "text": "…", "at": "…" }
}
```

- `recap` is the latest `session-recap` custom entry, written by [tmustier's session-recap](https://github.com/tmustier/pi-extensions/tree/main/session-recap) when it is installed.
- `isTank: true` marks the session that is Tank.

It answers one request type on the session's socket: `{"type":"priority","priority":0|1|2|3|null}` sets the priority, as `p` on the board does. Messages between sessions (`send_to_session`) are live-sessions'.

## Tank

Tank is a Pi session started in his home: a directory with the marker `.pi/tank.json`. Sessions anywhere else stay ordinary sessions and never get his tools.

Set up his home once from the starter in this package, as its own git repo:

```bash
cp -R <this package>/extensions/tank/home ~/dev/tank
cd ~/dev/tank && git init && git add -A && git commit -m "Tank's home"
pi
```

- `AGENTS.md` is his prompt: what he is and what he has. Change it as you like.
- `NOTES.md` is in his prompt on every turn as `<notes>`: Directives, Priorities and Follow-ups as dated bullets, replaced in place, under 4000 characters. Topic notes go in `topics/<name>.md`, which he reads when needed.
- `.pi/tank.json` marks the home. `{ "notes": false }` turns his notes off: no notes section, no `tank_notes`.

His tools, besides live-sessions' `send_to_session`:

| Tool            | What it does                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `tank_sessions` | Every live session by Rex session and tab: id, project, label, status, priority, recap, file; Ducks marked |
| `tank_read`     | The end of a session's transcript; older history is in its session file                                    |
| `tank_priority` | Set a session's priority (p0–p3) or clear it                                                               |
| `tank_focus`    | Show a session's Rex tab and focus its pane                                                                |
| `tank_notes`    | Replace `NOTES.md` or a topic note; each edit is one git commit                                            |

A changed notes section reaches his prompt as a patch. On models that take mid-conversation system messages (Opus 5.5 and GPT-6 in Pi's catalog) the cached prompt survives it; on others Pi rebuilds the prompt.

## Requirements

- [live-sessions](../live-sessions/) loaded in every session; the board shows the sessions it publishes.
- Grouping by Rex session, tab titles and Enter need Rex; tank calls the `rex` CLI of the server its terminal belongs to, never starting one. Enter also needs Remote Control on in Rex's settings (Server > Client Info), since it asks the app to show the tab. Elsewhere the board groups by project and Enter only works for the session it was opened in.
- When the board can't read Rex's sessions, its title says why and it groups by project meanwhile.
- Focus reports need a terminal that sends them. In tmux, `set -g focus-events on`.
