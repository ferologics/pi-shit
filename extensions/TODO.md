# Extensions TODO Index

Use this file as an index (and for truly shared extension-platform chores).

## Extension backlogs

- Deep review: `deep-review/TODO.md`
- Duck: `duck/TODO.md`
- Pi Ghostty Hunk: `pi-ghostty-hunk/TODO.md`
- Live sessions: `live-sessions/TODO.md`
- Pi jobs: `pi-jobs/TODO.md`
- Pi system theme: `pi-system-theme/TODO.md`
- Plan mode: `plan-mode/TODO.md`
- Pi verbosity control: `pi-verbosity-control/TODO.md`
- Prompt stash: `prompt-stash/TODO.md`
- Tank: `tank/TODO.md`

## Shared live-session layer (decided)

Built as [`live-sessions/`](live-sessions/): an extension that publishes each interactive session's record and answers its socket, plus a library for reading and reaching other sessions.

- Extension and library: the extension is the only writer; reading records, resolving targets, sending requests and reading transcripts are plain Node, so pi-jobs' daemon can import them.
- Extensions reach it through a process-wide hub (`Symbol.for`, `hub.ts`), not `pi.events`, which has no replies and depends on load order. The hub is cleared at every session shutdown; extensions register again in their factory.
- Core fields: pid, session id and file, cwd, project, label, terminal id, model, start and update times. Each consumer publishes its own under `ext.<name>` (tank: status, priority, recap).
- Operations: the core carries `send` and `quit` (only when idle with an empty editor). Consumers register their own request types (tank: `priority`); Pi operations don't pass through generically.
- Rex stays out of it: the record carries `$REX_BLOCK` as `terminalId`, and the `rex` CLI lives in the `rex/` library that tank and duck use.

Consumers still to move onto it, and the parked `/reload-global`: `live-sessions/TODO.md`.

## Ownership rules

- Put extension-specific TODOs next to the extension folder.
- Keep this file short and pointer-oriented.
- Keep upstream source-of-truth aligned in `~/dev/pi-extensions` when working there.
