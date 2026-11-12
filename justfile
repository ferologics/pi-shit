default:
    @just --list

check: fmt skills-check extensions-check release-config-check release-test

fmt:
    dprint fmt

md-fmt:
    dprint fmt

skills-check:
    just --justfile skills/justfile check

extensions-check:
    just --justfile extensions/justfile check

remove-hooks:
    rm -f .git/hooks/pre-commit
    echo "✓ Pre-commit hook removed"

setup-hooks:
    #!/usr/bin/env sh
    echo '#!/bin/sh' > .git/hooks/pre-commit
    echo 'just check || exit 1' >> .git/hooks/pre-commit
    chmod +x .git/hooks/pre-commit
    echo "✓ Pre-commit hook installed"

regen-manifest:
    node scripts/regen-pi-manifest.mjs

# Upstreams we forked (forks.json): new upstream commits since our base, a review command, and how to pull
forks:
    node scripts/forks.mjs

release-config-check:
    node scripts/release.mjs --validate

release-test:
    node --test scripts/release.test.mjs

# Release automation (version bumps + mirror publish + GitHub releases; npm publish via trusted workflows).
release target bump="patch":
    just check
    node scripts/release.mjs --target {{target}} --bump {{bump}}

release-dry target bump="patch":
    node scripts/release.mjs --target {{target}} --bump {{bump}} --dry-run

# Primary flow: edit in pi-shit, then publish mirrors.
publish:
    @just publish-skills
    @just publish-extensions
    @just publish-pi-deep-review
    @just publish-pi-ghostty-hunk
    @just publish-pi-ghostty-lazygit
    @just publish-pi-jobs
    @just publish-pi-notify
    @just publish-pi-quote-copy
    @just publish-pi-system-theme
    @just publish-pi-verbosity-control
    @just publish-pi-web

publish-skills skills-branch="master":
    git subtree push --prefix=skills pi-skills {{skills-branch}}

publish-extensions extensions-branch="main":
    git subtree push --prefix=extensions pi-extensions {{extensions-branch}}

publish-pi-deep-review pi-deep-review-branch="main":
    git subtree push --prefix=extensions/deep-review git@github.com:ferologics/pi-deep-review.git {{pi-deep-review-branch}}

publish-pi-ghostty-hunk pi-ghostty-hunk-branch="main":
    git subtree push --prefix=extensions/pi-ghostty-hunk git@github.com:ferologics/pi-ghostty-hunk.git {{pi-ghostty-hunk-branch}}

publish-pi-ghostty-lazygit pi-ghostty-lazygit-branch="main":
    git subtree push --prefix=extensions/pi-ghostty-lazygit git@github.com:ferologics/pi-ghostty-lazygit.git {{pi-ghostty-lazygit-branch}}

publish-pi-jobs pi-jobs-branch="main":
    git subtree push --prefix=extensions/pi-jobs git@github.com:ferologics/pi-jobs.git {{pi-jobs-branch}}

publish-pi-notify pi-notify-branch="master":
    git subtree push --prefix=extensions/pi-notify git@github.com:ferologics/pi-notify.git {{pi-notify-branch}}

publish-pi-quote-copy pi-quote-copy-branch="main":
    git subtree push --prefix=extensions/pi-quote-copy git@github.com:ferologics/pi-quote-copy.git {{pi-quote-copy-branch}}

publish-pi-system-theme pi-system-theme-branch="main":
    git subtree push --prefix=extensions/pi-system-theme git@github.com:ferologics/pi-system-theme.git {{pi-system-theme-branch}}

publish-pi-verbosity-control pi-verbosity-control-branch="main":
    git subtree push --prefix=extensions/pi-verbosity-control git@github.com:ferologics/pi-verbosity-control.git {{pi-verbosity-control-branch}}

publish-pi-web pi-web-branch="main":
    git subtree push --prefix=extensions/pi-web git@github.com:ferologics/pi-web.git {{pi-web-branch}}

# Repair flow: pull one-off direct downstream edits back into pi-shit.
repair-pull:
    @just pull-skills
    @just pull-extensions
    @just update-themes
    @just regen-manifest

pull-skills skills-branch="master":
    git subtree pull --prefix=skills pi-skills {{skills-branch}}

pull-extensions extensions-branch="main" pi-deep-review-branch="main" pi-ghostty-hunk-branch="main" pi-ghostty-lazygit-branch="main" pi-jobs-branch="main" pi-notify-branch="master" pi-quote-copy-branch="main" pi-system-theme-branch="main" pi-verbosity-control-branch="main" pi-web-branch="main":
    git subtree pull --prefix=extensions pi-extensions {{extensions-branch}}
    just pull-pi-deep-review pi-deep-review-branch={{pi-deep-review-branch}}
    just pull-pi-ghostty-hunk pi-ghostty-hunk-branch={{pi-ghostty-hunk-branch}}
    just pull-pi-ghostty-lazygit pi-ghostty-lazygit-branch={{pi-ghostty-lazygit-branch}}
    just pull-pi-jobs pi-jobs-branch={{pi-jobs-branch}}
    just pull-pi-notify pi-notify-branch={{pi-notify-branch}}
    just pull-pi-quote-copy pi-quote-copy-branch={{pi-quote-copy-branch}}
    just pull-pi-system-theme pi-system-theme-branch={{pi-system-theme-branch}}
    just pull-pi-verbosity-control pi-verbosity-control-branch={{pi-verbosity-control-branch}}
    just pull-pi-web pi-web-branch={{pi-web-branch}}

pull-pi-deep-review pi-deep-review-branch="main":
    git subtree pull --prefix=extensions/deep-review git@github.com:ferologics/pi-deep-review.git {{pi-deep-review-branch}}

pull-pi-ghostty-hunk pi-ghostty-hunk-branch="main":
    git subtree pull --prefix=extensions/pi-ghostty-hunk git@github.com:ferologics/pi-ghostty-hunk.git {{pi-ghostty-hunk-branch}}

pull-pi-ghostty-lazygit pi-ghostty-lazygit-branch="main":
    git subtree pull --prefix=extensions/pi-ghostty-lazygit git@github.com:ferologics/pi-ghostty-lazygit.git {{pi-ghostty-lazygit-branch}}

pull-pi-jobs pi-jobs-branch="main":
    git subtree pull --prefix=extensions/pi-jobs git@github.com:ferologics/pi-jobs.git {{pi-jobs-branch}}

pull-pi-notify pi-notify-branch="master":
    git subtree pull --prefix=extensions/pi-notify git@github.com:ferologics/pi-notify.git {{pi-notify-branch}}

pull-pi-quote-copy pi-quote-copy-branch="main":
    git subtree pull --prefix=extensions/pi-quote-copy git@github.com:ferologics/pi-quote-copy.git {{pi-quote-copy-branch}}

pull-pi-system-theme pi-system-theme-branch="main":
    git subtree pull --prefix=extensions/pi-system-theme git@github.com:ferologics/pi-system-theme.git {{pi-system-theme-branch}}

pull-pi-verbosity-control pi-verbosity-control-branch="main":
    git subtree pull --prefix=extensions/pi-verbosity-control git@github.com:ferologics/pi-verbosity-control.git {{pi-verbosity-control-branch}}

pull-pi-web pi-web-branch="main":
    git subtree pull --prefix=extensions/pi-web git@github.com:ferologics/pi-web.git {{pi-web-branch}}

# Merge new earendil-works/pi-review commits into extensions/pi-review (squashed subtree; our changes stay on top)
pull-pi-review-upstream:
    git subtree pull --prefix=extensions/pi-review https://github.com/earendil-works/pi-review.git main --squash

# Merge new mitsuhiko/agent-stuff prompt-editor.ts changes into extensions/prompt-editor (three-way; our patches stay)
pull-prompt-editor-upstream:
    node scripts/forks.mjs pull prompt-editor

update-themes:
    mkdir -p themes
    curl -fsSL https://raw.githubusercontent.com/zenobi-us/pi-rose-pine/main/themes/rose-pine-main.json -o themes/rose-pine.json
    curl -fsSL https://raw.githubusercontent.com/zenobi-us/pi-rose-pine/main/themes/rose-pine-dawn.json -o themes/rose-pine-dawn.json
