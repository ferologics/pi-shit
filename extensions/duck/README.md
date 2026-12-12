# duck

A Duck is a second opinion on one Pi session: a fresh session on the other model family, in a [Rex](https://www.superlogical.com/rex) pane to the right of the session it reviews. It reads that session's transcript as data, not as its own history, and stays paired with it across restarts. You talk to it like any Pi session; it speaks when asked.

## Commands

- `/duck` opens this session's Duck, or focuses it when it is already running. The first `/duck` in a session starts a new Duck; after that, `/duck` always comes back to the same one, resuming it with its history if it isn't running.
- `/duck-new` replaces the Duck with a fresh one. The old one quits, unless it is working or has unsent text in its editor: then `/duck-new` says so and does nothing. Its session stays on disk.

Both refuse to run inside a Duck.

## The Duck

- **Model:** the first of your Ctrl+P models (`enabledModels`) from another provider than the session's current model, with its pinned thinking level. With `anthropic/claude-opus-5-5:xhigh` and `openai-codex/gpt-6.2-astra:xhigh`, an Opus session gets an astra Duck and a GPT session an Opus Duck, both on xhigh. Once it exists, the Duck keeps whatever model it has.
- **First message:** a new Duck starts with `thoughts on <main session file> ?` as its first prompt, as if you typed it, and starts working on it. A resumed Duck just continues.
- **Prompt:** a short section with the main session's id and transcript file, and its two ways in.
- **`duck_read`:** the main session's conversation, on its current branch (abandoned `/tree` branches left out, compaction summaries where they happened).
  - Messages come through whole, yours and the agent's. Each stretch of tool activity between them is one line: `(14 tool calls: bash ×9, edit ×5, 1 failed · duck_read({ entry: "…" }))`. Thinking is left out.
  - Without arguments, the first read starts at the beginning of the conversation; later reads return what's new since the last one. If the main session moved to another branch since, it starts from the beginning again and says so.
  - `turns: N`: the last N user turns.
  - `entry: <id>` (and `offset`): that stretch of tool activity in full, every call with its arguments and output.
  - A call returns at most 50,000 characters and ends between messages; a message longer than that is split across calls. Whatever is cut says how to continue. Where the Duck stopped is saved in its own session (the result's details), so it survives a resume.
  - Sizes: sessions of 1.5–6 MB read whole in 1–2 calls; a 76 MB session with 85 user turns takes 10.
- **Notes:** `send_to_session` (from [live-sessions](../live-sessions/)) with the main session's id puts a note into it.
- All of Pi's other tools, like any session.

## Pairing

Each side names the other in its own session file:

- The main session saves a `duck` entry `{ duck, main }`; the latest whose `main` is the session itself counts. A fork or clone copies the entry but not the pairing, so it gets its own Duck. After `/new` there is none, so the next `/duck` starts a fresh Duck.
- The Duck saves a `duck-of` entry `{ duck, main, mainFile }`; a session is a Duck only when `duck` is its own id. A fork or clone of a Duck, and a session opened with `/new` or `/resume` in its pane, are ordinary sessions.

`/duck` starts the Duck with `pi --session-dir <the main session's> --session-id <duck id> --duck <main id> --duck-file <main file>`, plus `--model` and `--name "duck: <label>"` while the Duck has no session file yet. The flags make the process's first session a Duck; the `duck-of` entry keeps it one when it is resumed without them, as Rex does after a server restart (Pi reports `pi --session <duck id>`).

`/duck` finds the Duck by session id in the [live-sessions](../live-sessions/) records, never by pane, so a session that took over the Duck's old pane is not mistaken for it. For 15 seconds after opening a pane, while the Duck starts and has no record yet, `/duck` focuses that pane instead of opening a second one.

When the main session switches to another one (`/new`, `/resume`, `/fork`, `/clone`), its Duck quits, unless it is busy. Quitting the main session leaves the Duck open.

The Duck publishes `ext.duck = { main }` in its live record. tank's board doesn't show it (it is part of its main session), `tank_sessions` lists it as the Duck of its main session, and tank doesn't retitle the tab from it.

## Limits

- Pi writes a session to disk at its first prompt. A Duck closed before you asked it anything has no file, so session restore can't bring it back; `/duck` starts it again under the same id.
- A Duck in another Rex tab is focused there, which needs Remote Control on in Rex's settings.

## Requirements

- Pi running in Rex, with `pi` on your login shell's `PATH`
- [live-sessions](../live-sessions/), and the `rex/` library next to it
- A Ctrl+P model from another provider (`enabledModels`)
- [prompt-editor](../prompt-editor/) from this package, if you use prompt modes: upstream's copy applies the last mode over `--model`, so the Duck would start on the main session's family
