#!/usr/bin/env bash
set -euo pipefail

# Safely split adt-open/ into an independent branch preserving only Apache-2.0 Open Core history.
# Usage:
#   ./scripts/git/export-adt-open.sh [branch-name] [remote-url-or-name]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

TARGET_BRANCH="${1:-adt-open-release}"
REMOTE="${2:-}"

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "[export-adt-open] BLOCKED: Working tree is dirty. Commit or stash changes first."
  exit 1
fi

echo "[export-adt-open] Running mandatory Open Core compliance gates..."
node scripts/git/check-open-core-boundary.mjs
node adt-open/scripts/ci-license-clean.mjs

echo "[export-adt-open] Splitting adt-open/ subtree into branch '$TARGET_BRANCH'..."
SPLIT_SHA="$(git subtree split --prefix=adt-open -b "$TARGET_BRANCH")"
echo "[export-adt-open] Created clean Open Core commit: $SPLIT_SHA on branch '$TARGET_BRANCH'"

if [[ -n "$REMOTE" ]]; then
  echo "[export-adt-open] Pushing '$TARGET_BRANCH' -> '$REMOTE'..."
  git push "$REMOTE" "$TARGET_BRANCH:main"
fi
