# AGENTS.md - pi-shit context

Combined Pi package repo. This repo is the monorepo source of truth for skills/extensions, and mirrors them to downstream repos.

## Mirror repos

- `extensions/` is mirrored to `~/dev/pi-extensions` (git subtree)
- `extensions/deep-review/` is also mirrored to `~/dev/pi-deep-review` (nested subtree fan-out)
- `extensions/pi-ghostty-hunk/` is also mirrored to `~/dev/pi-ghostty-hunk` (nested subtree fan-out)
- `extensions/pi-ghostty-lazygit/` is also mirrored to `~/dev/pi-ghostty-lazygit` (nested subtree fan-out)
- `extensions/pi-jobs/` is also mirrored to `~/dev/pi-jobs` (nested subtree fan-out)
- `extensions/pi-notify/` is also mirrored to `~/dev/pi-notify` (nested subtree fan-out)
- `extensions/pi-quote-copy/` is also mirrored to `~/dev/pi-quote-copy` (nested subtree fan-out)
- `extensions/pi-system-theme/` is also mirrored to `~/dev/pi-system-theme` (nested subtree fan-out)
- `extensions/pi-verbosity-control/` is also mirrored to `~/dev/pi-verbosity-control` (nested subtree fan-out)
- `extensions/pi-web/` is also mirrored to `~/dev/pi-web` (nested subtree fan-out)
- `skills/` is mirrored to `~/dev/pi-skills` (git subtree)
- `themes/` is synced from `zenobi-us/pi-rose-pine`

## Subtree sync policy (important)

Use a **one-directional monorepo-first flow**:

- Do day-to-day edits in this repo (`skills/` and `extensions/`).
- Publish downstream mirrors with:
  - `just publish-skills`
  - `just publish-extensions`
  - `just publish-pi-deep-review`
  - `just publish-pi-ghostty-hunk`
  - `just publish-pi-ghostty-lazygit`
  - `just publish-pi-jobs`
  - `just publish-pi-notify`
  - `just publish-pi-quote-copy`
  - `just publish-pi-system-theme`
  - `just publish-pi-verbosity-control`
  - `just publish-pi-web`
  - `just publish` (all mirrors)

Do **not** do normal development directly in downstream mirrors.

`just pull-skills` / `just pull-extensions` / `just pull-pi-deep-review` / `just pull-pi-ghostty-hunk` / `just pull-pi-ghostty-lazygit` / `just pull-pi-jobs` / `just pull-pi-notify` / `just pull-pi-quote-copy` / `just pull-pi-system-theme` / `just pull-pi-verbosity-control` / `just pull-pi-web` are **repair-only** for emergency one-off downstream edits.

`just pull-extensions` also runs `pull-pi-deep-review`, `pull-pi-ghostty-hunk`, `pull-pi-ghostty-lazygit`, `pull-pi-jobs`, `pull-pi-notify`, `pull-pi-quote-copy`, `pull-pi-system-theme`, `pull-pi-verbosity-control`, and `pull-pi-web` so nested mirror changes are pulled too.

If an emergency downstream hotfix is unavoidable in `~/dev/pi-skills`, `~/dev/pi-extensions`, `~/dev/pi-deep-review`, `~/dev/pi-ghostty-hunk`, `~/dev/pi-ghostty-lazygit`, `~/dev/pi-jobs`, `~/dev/pi-notify`, `~/dev/pi-quote-copy`, `~/dev/pi-system-theme`, `~/dev/pi-verbosity-control`, or `~/dev/pi-web`:

1. Commit/push downstream.
2. Run the matching `just pull-*` in this repo to pull it back.
3. Resume normal work from `pi-shit` only.

## Forked upstreams (`forks.json`)

`forks.json` records every piece of Pi code we run as a modified copy of someone else's: the upstream repo (compared at its default branch), what we changed and why, and how to bring upstream changes in. Kinds:

- `file`: one upstream file copied into pi-shit, with our patches as commits on top. `base` is the upstream commit the copy matches.
- `subtree`: a squashed subtree in pi-shit. The base is the `git-subtree-split` of its last squash commit.
- `repo`: a fork repo (`ours` + `oursBranch`). The base is where that branch splits from upstream; `pr` is the upstream PR that would let us drop it.

Commands:

- `just forks` fetches each upstream into `~/.cache/checkouts/<host>/<org>/<repo>` (partial clones, the librarian skill's layout) and prints the upstream commits since our base, a diffstat, a review command, the pull command, and the PR state.
- `just pull-prompt-editor-upstream` (`node scripts/forks.mjs pull <name>`, kind `file` only) three-way merges upstream into our copy with `git merge-file` and moves `base` in `forks.json`. Conflicts are left as diff3 markers; resolve them, then commit the file and `forks.json` together.
- The dotfiles pi-jobs job `pi-forks` (Mondays 09:30) runs `just forks` and notifies on new upstream commits, a PR that is no longer open, or a failed check.

When you fork, copy, or subtree another upstream, add it to `forks.json`. When the fork goes away, remove its entry.

## Upstream subtree: pi-review

`extensions/pi-review/` is a squashed git subtree of `earendil-works/pi-review` (the `/review` extension). Our changes are normal pi-shit commits on top: PR #20 (the reviewer gets the PR description), a rubric bullet for band-aids, and a triage turn after every review that runs `/skill:review-triage`.

- `just pull-pi-review-upstream` merges new upstream commits. It is inbound only; nothing is published back.
- Upstream's `package.json`, lockfile, `tsconfig.json`, and `.gitignore` are deleted here. If upstream changes one of them, the pull conflicts on it; delete it again.
- Only the root package loads it: `extensions/pi-review/review.ts` is in the root manifest, and `scripts/regen-pi-manifest.mjs` keeps it there. The `extensions/` mirror carries the files but doesn't load them, because the triage turn needs the `review-triage` skill from `skills/`.
- biome and dprint skip it, so upstream's formatting stays and pulls don't conflict. `tsc` still type-checks it against the installed Pi.
- `review-triage` has `disable-model-invocation: true`: it never triggers on its own, and runs only through `/skill:review-triage`, which the triage turn sends and you can also type.

## Upstream copy: prompt-editor

`extensions/prompt-editor/prompt-editor.ts` is `mitsuhiko/agent-stuff`'s `extensions/prompt-editor.ts` (prompt modes, `/mode`, and the editor's Up history), with our patches on top. The first commit is the upstream file unchanged; later ones are ours. Dotfiles `~/.pi/agent/settings.json` excludes agent-stuff's own copy (`-extensions/prompt-editor.ts`), so only ours loads.

- Our patch: Up history holds only this session's prompts, like stock Pi. Upstream also loads up to 30 prompts from other sessions in the same cwd and sorts them all by time, so concurrent sessions in one directory got each other's last prompts first. Pi adds the session's prompts to the editor itself at startup (after `session_start`); on `/new`, `/resume`, `/fork` and `/reload` it adds them to the editor ours replaces, so ours copies them in.
- Our patch: a fresh session started with `--model` or `--thinking` keeps that choice. Upstream applies the last mode (`modes.json` `currentMode`) to every fresh session, over the command line. `/duck` relies on this to start the Duck on the other model family.
- `just pull-prompt-editor-upstream` brings upstream changes in (see Forked upstreams).
- Only the root package loads it (`scripts/regen-pi-manifest.mjs` keeps `extensions/prompt-editor/prompt-editor.ts` in the root manifest); the `extensions/` mirror carries the file but doesn't load it.
- biome and `tsc` skip it so upstream's formatting (tabs) stays and merges don't conflict. Upstream doesn't type-check against Pi 1.5.2 (the `max` thinking level, and `ModelSelectorComponent` now takes a `ModelRuntime`), and our copy doesn't fix that.
- `LICENSE` is agent-stuff's Apache-2.0 license.

## Release workflow (important)

Use `just release` to orchestrate version bumps, mirror publish, and GitHub releases (npm publish runs in per-repo trusted publisher workflows).

Releases require a clean working tree. Commit implementation changes first; the release script commits package version bumps and matching `package-lock.json` version metadata together.

For a compact visual flow, see the Mermaid diagram in `README.md` under **Release workflow**.

- Dry-run first: `just release-dry pi-deep-review minor`
- Then execute: `just release pi-deep-review minor`

Target propagation rules (canonical package names only):

- `pi-deep-review`: `pi-deep-review` -> `@ferologics/pi-extensions` -> `pi-shit`
- `pi-ghostty-hunk`: `pi-ghostty-hunk` -> `@ferologics/pi-extensions` -> `pi-shit`
- `pi-ghostty-lazygit`: `pi-ghostty-lazygit` -> `@ferologics/pi-extensions` -> `pi-shit`
- `pi-notify`: `pi-notify` -> `@ferologics/pi-extensions` -> `pi-shit`
- `pi-quote-copy`: `pi-quote-copy` -> `@ferologics/pi-extensions` -> `pi-shit`
- `pi-system-theme`: `pi-system-theme` -> `@ferologics/pi-extensions` -> `pi-shit`
- `pi-verbosity-control`: `pi-verbosity-control` -> `@ferologics/pi-extensions` -> `pi-shit`
- `@ferologics/pi-web`: `@ferologics/pi-web` -> `@ferologics/pi-extensions` -> `pi-shit`
- `@ferologics/pi-extensions`: `@ferologics/pi-extensions` -> `pi-shit`
- `@ferologics/pi-skills`: `@ferologics/pi-skills` -> `pi-shit`
- `pi-shit`: root only

Release target discovery is manifest-driven via `piRelease` in each release manifest (`repo` + `branch`, optional `subtreePublishRecipe`).

Trusted publisher prerequisites are external: each package must be configured in npm to trust its matching GitHub repo/workflow (`.github/workflows/npm-publish.yml`).

Brand-new packages need a one-time bootstrap publish: ship the repo + workflow first, publish the initial version manually to npm to create the package record, then configure the trusted publisher for later automated releases.

## Backlog routing (important)

- Root `TODO.md` is for **pi-shit package-level integration** tasks only.
- Extension-specific backlog lives in `extensions/<extension>/TODO.md`.
- Skill-specific backlog lives in `skills/<skill>/TODO.md`.
- `extensions/TODO.md` is an index/shared file, not a single-extension backlog dump.
- Keep backlog files aligned with downstream mirrors via subtree publish/sync.

## Checks

```bash
just check
```

Runs:

- Root markdown formatting (`dprint fmt`)
- Skills check (`just --justfile skills/justfile check`)
- Full extensions check (`just --justfile extensions/justfile check`)
- Release config validation (`node scripts/release.mjs --validate`)
- Release execution and dry-run regression tests (`node --test scripts/release.test.mjs`)
