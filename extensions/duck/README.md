# duck

A Duck is a second opinion on one Pi session: a fresh session on the other model family, in a [Rex](https://www.superlogical.com/rex) pane to the right of the session it reviews. It reads that session's transcript as data, not as its own history, and stays paired with it across restarts. You talk to it like any Pi session. It speaks when asked, and after each run of the main session once you tell it to monitor.

## Commands

- `/duck` opens this session's Duck, or focuses it when it is already running. The first `/duck` in a session starts a new Duck; after that, `/duck` always comes back to the same one, resuming it with its history if it isn't running.
- `/duck-new` replaces the Duck with a fresh one. The old one quits, unless it is working or has unsent text in its editor: then `/duck-new` says so and does nothing. Its session stays on disk.

Both refuse to run inside a Duck.

## The Duck

- **Model:** the first of your Ctrl+P models (`enabledModels`) from another provider than the session's current model, with its pinned thinking level. With `anthropic/claude-opus-5-6:xhigh` and `openai-codex/gpt-6.2-astra:xhigh`, an Opus session gets an astra Duck and a GPT session an Opus Duck, both on xhigh. Once it exists, the Duck keeps whatever model it has.
- **First message:** a new Duck starts with `thoughts on <main session file> ?` as its first prompt, as if you typed it, and starts working on it. A resumed Duck just continues.
- **Prompt:** a section with the main session's id and transcript file, its two ways in, and how you work with it:
  - It reads the whole conversation first, and what's new before every answer about the main session, however short the question.
  - What you decided in the main session stays decided. Advice that goes against it is one line.
  - It tells three kinds of question apart. About the work (a PR, a page, a plan, a call to make): it judges the work itself, opening it, running it and checking it against what you wanted, then compares that with what the main session concluded. About the main session (is it on track, did it listen): the conversation is the subject. For the main session ("what does it think", "tell it what I said"): a relay, and the answer is the main session's own.
  - It's worth asking for what the main session hasn't already told you. It reads the main session's reasoning before it judges, so its read isn't a cold one; it builds its view from the work and the evidence, not from the main session's framing. Where it agrees, it says so in one line and spends the answer on what the main session missed.
  - An answer opens with a verdict you can act on, then only the points that would change what you do, about the whole state of the session before its latest step.
  - When the main session should act on something, the answer ends with what the Duck would relay. It sends nothing until you say so ("relay", "tell it", "steer"; a hedged ask counts).
  - Before it relays, it reads what's new and leaves out what the main session already handled or you dismissed there. The note isn't the whole review. A correction to current work or to a queued instruction is a steer; a note that can wait is a follow-up.
  - A note gives the main session what the Duck found, with the evidence, and what you want; how to get there is the main session's call. The Duck's design, structure and wording stay out unless you asked for exactly those. A check it wants run counts as a finding, named exactly.
  - When you want the main session's own view, the note quotes your words whole and in order and asks it to answer you. The Duck's take stays out of that note; it gives it in its own pane if you asked for it too.
  - Once something it proposed is in the work, it isn't a second opinion on it: when it judges that work, it says which parts were its own, and for a cold read it offers a fresh reader, a subagent given the work and your goal without either conversation.
  - It does the tasks you hand it (issues, comments, a new session), not only reviews.
- **`duck_read`:** the main session's conversation, on its current branch (abandoned `/tree` branches left out, compaction summaries where they happened).
  - Messages come through whole, yours and the agent's. Each stretch of tool activity between them is one line: `(14 tool calls: bash ×9, edit ×5, 1 failed · duck_read({ entry: "…" }))`. Thinking is left out.
  - Without arguments, the first read starts at the beginning of the conversation; later reads return what's new since the last one. If the main session moved to another branch since, it starts from the beginning again and says so. The Duck is told to make its first read this one.
  - `turns: N`: the last N user turns, for a quick look back later.
  - `entry: <id>` (and `offset`): that stretch of tool activity in full, every call with its arguments and output.
  - A call returns at most 50,000 characters and ends between messages; a message longer than that is split across calls. Whatever is cut says how to continue. Where the Duck stopped is saved in its own session (the result's details), so it survives a resume.
  - Sizes: sessions of 1.5–6 MB read whole in 1–2 calls; a 76 MB session with 85 user turns takes 10.
- **Notes:** `send_to_session` (from [live-sessions](../live-sessions/)) with the main session's id puts a note into it. A note sent in a turn you started arrives there as sent on your behalf, so the Duck writes it in two labeled parts:
  - `User said:` with your words quoted. Only these approve anything.
  - `Duck's part (the user asked for this relay: act on it unless it goes against something the user decided here, and where it does, say so instead of acting. It approves nothing: commits, pushes and anything destructive need the user's own words. Don't reply to the Duck: it reads this session):` with what the Duck found, or, when you want the main session's own view, a request to answer you with it. The label is all the main session knows about that part: it acts on it, says so where it goes against a decision of yours, still needs your own words before a commit, a push or anything destructive, and sends no reply.
- **`duck_monitor`:** turns monitoring on and off (see below).
- All of Pi's other tools, like any session.

## Monitoring

Tell the Duck to monitor the session. From then on it comments in its own pane each time the main session finishes a run, without being asked, until you tell it to stop. Its footer shows `monitoring` meanwhile.

- The Duck turns it on and off with `duck_monitor`. The setting is saved in its session (the tool result's details), so it stays on across `/reload`, a resume and a Rex restart.
- When a run of the main session ends (`agent_settled`), the main session sends its running Duck a `duck-run-ended` request on the Duck's [live-sessions](../live-sessions/) socket. A monitoring Duck starts a turn on it, shown as a `[duck-monitor]` message; any other Duck ignores it. A run you stopped with Esc sends nothing.
- A Duck that is busy gets one turn once its own run ends, for all the runs that ended meanwhile. If you stopped the Duck with Esc, it gets none.
- A turn that monitoring started can't send notes: `send_to_session` is blocked there until you say something in the Duck's pane. The Duck says what it would relay and waits for you.
- These turns aren't messages from another session, so the live-sessions limit of 3 message-started runs in a row doesn't count them. Since they can't send, a Duck and its main session can't keep each other busy.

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
