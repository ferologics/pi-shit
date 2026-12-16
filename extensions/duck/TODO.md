# TODO

Where the Duck fits: `../tank/VISION.md`.

## Done

- [x] `/duck` and `/duck-new`: a Duck on the other model family in a Rex pane to the right, paired in both session files, resumed with its history.
- [x] A new Duck opens with `thoughts on <main session file> ?`. `duck_read`: the whole conversation on its current branch, then what's new, with tool activity one call away; notes into the main session through `send_to_session`.
- [x] Restore after a Rex server restart: the Duck reports `pi --session <duck id>` (Rex's built-in `pi` rule trusts it), Rex resumes it in its pane, and its `duck-of` entry keeps it a Duck. Rehearsed on a throwaway Rex server.
- [x] The prompt says how you work with a Duck: read first, settled stays settled, verdict first, relay only when asked, do the work it's handed.
- [x] A relayed note has two voices: your words quoted, and the Duck's part under a label that tells the main session to act on it unless it goes against a decision of yours, and that it approves nothing.
- [x] Monitoring: after `duck_monitor`, the Duck gets a turn each time the main session finishes a run, until told to stop. It speaks unprompted only then, and those turns can't send notes. Rehearsed with two Pi sessions in tmux, paired by hand.
- [x] A second opinion, not a second project manager: the prompt tells apart questions about the work, about the main session, and for the main session. A note carries findings, not the Duck's design; a question for the main session goes as your words with the Duck's take left out; a Duck says which parts of the work were its own and offers a cold reader. Replayed on two Dec 15–16 turns against the old prompt; not yet seen live.

## Open

- [ ] `duck_read` doesn't enforce a whole first read; the prompt and the tool description ask for it. Check the first calls of the next Ducks (8 of the first 16 opened with `turns`).
- [ ] The prompt and monitoring haven't run with an Opus Duck, or on a long main session. Check the next Ducks' answers and notes against the prompt's rules.
- [ ] Check the next Ducks' notes: designs or steps in the Duck's part, a Duck take added to a question meant for the main session, and whether the main session's answers to relayed questions differ from the Duck's.
