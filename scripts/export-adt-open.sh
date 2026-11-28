#!/usr/bin/env bash
# Export the standalone open-core adt-open subtree and verify license, schema sync,
# unidirectional boundary, and free-v1 sample pack redistributability in isolation.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_OPEN="$REPO_ROOT/adt-open"
TARGET_DIR="${1:-}"
CLEANUP_TEMP=0

if [ -z "$TARGET_DIR" ]; then
  TARGET_DIR="$(mktemp -d "${TMPDIR:-/tmp}/adt-open-export.XXXXXX")"
  CLEANUP_TEMP=1
fi

cleanup() {
  if [ "$CLEANUP_TEMP" -eq 1 ] && [ -d "$TARGET_DIR" ]; then
    rm -rf "$TARGET_DIR"
  fi
}
trap cleanup EXIT

mkdir -p "$TARGET_DIR"

tar -C "$SRC_OPEN" \
  --exclude="node_modules" \
  --exclude=".turbo" \
  --exclude="dist" \
  --exclude=".venv" \
  --exclude="__pycache__" \
  --exclude=".pytest_cache" \
  --exclude="*.egg-info" \
  -cf - . | tar -C "$TARGET_DIR" -xf -

# 1. Verify zero reverse references to private adt-platform in exported tree
node "$REPO_ROOT/scripts/git/check-open-core-boundary.mjs" --root "$TARGET_DIR"

# 2. Verify schema codegen parity inside exported standalone tree (pure Node built-ins)
node "$TARGET_DIR/packages/schema/scripts/generate-schemas.mjs" --check

# 3. Verify open-source license purity inside exported standalone tree
node "$TARGET_DIR/scripts/ci-license-clean.mjs" --root "$TARGET_DIR"

# 4. Verify minimal free-v1-sample pack carries attribution & license metadata
for req_file in "manifest.json" "CREDITS.txt" "LICENSES/CC-BY-4.0.txt" "cards/catalog.json"; do
  if [ ! -f "$TARGET_DIR/packs/free-v1-sample/$req_file" ]; then
    echo "[export-adt-open] FAILED: missing packs/free-v1-sample/$req_file in exported tree" >&2
    exit 1
  fi
done

echo "[export-adt-open] PASSED: exported standalone adt-open tree verified at $TARGET_DIR"
