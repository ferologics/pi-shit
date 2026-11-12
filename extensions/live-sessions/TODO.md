# TODO

## Consumers still to move onto it

- [ ] `session-registry.ts` in the dotfiles (Pi session restore) keeps its own record of each session's cwd, session file and `$REX_BLOCK`. Decide whether it reads the live record instead.
- [ ] pi-jobs watch delivery: deliver a watch's report into its live source session with a `send` request (`../pi-jobs/TODO.md`).
- [ ] pi-subagent's parent-to-child inbox (upstream package): move it onto `send` (fork or upstream change). Until then subagent children publish no record.
