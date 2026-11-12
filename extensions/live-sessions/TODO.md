# TODO

## Consumers still to move onto it

- [ ] `session-registry.ts` in the dotfiles (Pi session restore) keeps its own record of each session's cwd, session file and `$REX_BLOCK`. Decide whether it reads the live record instead.
- [ ] pi-jobs watch delivery: deliver a watch's report into its live source session with a `send` request (`../pi-jobs/TODO.md`).
- [ ] pi-subagent's parent-to-child inbox (upstream package): move it onto `send` (fork or upstream change). Until then subagent children publish no record.

## Parked

- [ ] `/reload-global`: `/reload` in every live session at once, as a `reload` request. Built and tested inside tank's predecessor (`git stash` "parked: /reload-global in the-dude"), then shelved until this layer existed. What it needs:
  - Only a command context can reload, so a receiving session dispatches its own command with `pi.sendUserMessage("/<command>", { expandPromptTemplates: true })`. The handler runs even mid-run; it calls `ctx.waitForIdle()`, then `ctx.reload()`, so no run is cut off.
  - The initiating session reports from the runtime the reload creates: the old ctx is stale, the chat is rebuilt, and an info notify collapses into Pi's own "Reloaded …" status line.
  - Sessions running code without the request answer `unknown request`, so the first rollout needs one manual `/reload` each.
