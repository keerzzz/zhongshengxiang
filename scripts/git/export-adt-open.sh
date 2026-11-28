#!/usr/bin/env bash
set -euo pipefail

# Safely split adt-open/ into an independent branch preserving only Apache-2.0 Open Core history,
# then scan the ACTUAL split worktree before any push.
# Usage:
#   ./scripts/git/export-adt-open.sh [branch-name] [remote-url-or-name]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

TARGET_BRANCH="${1:-adt-open-release}"
REMOTE="${2:-}"
TMP_TREE=""

cleanup() {
  if [[ -n "$TMP_TREE" && -d "$TMP_TREE" ]]; then
    git worktree remove --force "$TMP_TREE" >/dev/null 2>&1 || rm -rf "$TMP_TREE" 2>/dev/null || true
  fi
}
trap cleanup EXIT

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "[export-adt-open] BLOCKED: Working tree is dirty. Commit or stash changes first."
  exit 1
fi

echo "[export-adt-open] Splitting adt-open/ subtree into branch '$TARGET_BRANCH'..."
SPLIT_SHA="$(git subtree split --prefix=adt-open -b "$TARGET_BRANCH")"
echo "[export-adt-open] Created clean Open Core commit: $SPLIT_SHA on branch '$TARGET_BRANCH'"

TMP_TREE="$(mktemp -d)"
git worktree add --detach "$TMP_TREE" "$TARGET_BRANCH" >/dev/null

echo "[export-adt-open] Scanning actual exported subtree worktree '$TMP_TREE'..."
node scripts/git/check-open-core-boundary.mjs --root "$TMP_TREE"
if [[ -n "${ADT_PYTHON_BIN:-}" ]]; then
  ADT_PYTHON_BIN="$ADT_PYTHON_BIN" node "$TMP_TREE/scripts/ci-license-clean.mjs" --root "$TMP_TREE" --require-python
else
  node "$TMP_TREE/scripts/ci-license-clean.mjs" --root "$TMP_TREE"
fi

if [[ -n "$REMOTE" ]]; then
  echo "[export-adt-open] Pushing '$TARGET_BRANCH' -> '$REMOTE'..."
  git push "$REMOTE" "$TARGET_BRANCH:main"
fi
