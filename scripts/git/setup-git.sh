#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

git config --local core.hooksPath .githooks
git config --local commit.template .gitmessage
git config --local core.autocrlf input
git config --local pull.rebase true
git config --local rebase.autoStash true
git config --local fetch.prune true
git config --local push.autoSetupRemote true
git config --local rerere.enabled true
git config --local branch.sort -committerdate

chmod +x .githooks/pre-commit .githooks/commit-msg .githooks/pre-push \
  scripts/git/check-staged-hygiene.sh \
  scripts/git/check-open-core-boundary.mjs \
  scripts/git/check-commit-msg.mjs \
  scripts/git/setup-git.sh \
  scripts/git/export-adt-open.sh

echo "[setup-git] Configured repo-local enterprise Git defaults for $ROOT_DIR"
git config --local --list
