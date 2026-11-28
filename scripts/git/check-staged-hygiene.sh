#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(git rev-parse --show-toplevel)"
cd "$ROOT_DIR"

MAX_BYTES=$((5 * 1024 * 1024))
CURRENT_BRANCH="$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)"

# 1. Branch protection & naming policy (Trunk-Based Development)
if [[ -n "$CURRENT_BRANCH" ]]; then
  if [[ "$CURRENT_BRANCH" == "main" || "$CURRENT_BRANCH" == "master" ]]; then
    if [[ "${ADT_ALLOW_MAIN_COMMIT:-0}" != "1" ]]; then
      echo "[pre-commit] BLOCKED: Direct commits to '$CURRENT_BRANCH' are disallowed."
      echo "  Create a short-lived branch instead: git checkout -b feat/<topic>"
      echo "  (Bootstrap/emergency override only: ADT_ALLOW_MAIN_COMMIT=1 git commit ...)"
      exit 1
    fi
  elif ! [[ "$CURRENT_BRANCH" =~ ^(feat|fix|docs|refactor|test|chore|ci|perf|build|hotfix|release)/[a-z0-9][a-z0-9._/-]*$ ]]; then
    echo "[pre-commit] BLOCKED: Branch '$CURRENT_BRANCH' violates naming standard."
    echo "  Allowed prefixes: feat/, fix/, docs/, refactor/, test/, chore/, ci/, perf/, build/, hotfix/, release/"
    exit 1
  fi
fi

# Collect staged non-deleted files safely (NUL-delimited)
STAGED_FILES=()
while IFS= read -r -d '' f; do
  STAGED_FILES+=("$f")
done < <(git diff --cached --name-only --diff-filter=ACMR -z)

if [[ ${#STAGED_FILES[@]} -eq 0 ]]; then
  exit 0
fi

# 2. Large file & conflict marker & secret scan on staged content
SECRET_RE='(AKIA[0-9A-Z]{16}|-----BEGIN (RSA|EC|OPENSSH|DSA|PGP) PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|xox[baprs]-[A-Za-z0-9-]{10,})'

HAS_OPEN_CHANGES=0
HAS_WORKER_CHANGES=0

for f in "${STAGED_FILES[@]}"; do
  [[ "$f" == adt-open/* ]] && HAS_OPEN_CHANGES=1
  [[ "$f" == adt-platform/workers/* ]] && HAS_WORKER_CHANGES=1

  # Large binary guard (skip if tracked via Git LFS attributes in future)
  SIZE=$(git cat-file -s ":$f" 2>/dev/null || echo 0)
  if (( SIZE > MAX_BYTES )); then
    echo "[pre-commit] BLOCKED: '$f' is $((SIZE / 1024 / 1024))MB (>5MB limit). Store large binaries in RustFS/object storage."
    exit 1
  fi

  # Conflict marker check on added lines
  if git diff --cached -U0 -- "$f" | grep -E '^\+(<{7}|={7}|>{7})( |$)' >/dev/null 2>&1; then
    echo "[pre-commit] BLOCKED: Unresolved merge conflict marker found in '$f'."
    exit 1
  fi

  # Secret pattern check on added lines (exclude docs & workflow examples explicitly if needed)
  if [[ "$f" != docs/* && "$f" != *.md && "$f" != "scripts/git/check-staged-hygiene.sh" ]]; then
    if git diff --cached -U0 -- "$f" | grep -E '^\+' | grep -E "$SECRET_RE" >/dev/null 2>&1; then
      echo "[pre-commit] BLOCKED: Potential secret/private key detected in staged diff for '$f'."
      exit 1
    fi
  fi
done

# 3. Incremental deterministic compliance checks
if (( HAS_OPEN_CHANGES == 1 )); then
  node scripts/git/check-open-core-boundary.mjs
  node adt-open/scripts/ci-license-clean.mjs
  if [[ -d "adt-open/node_modules" ]]; then
    pnpm --dir adt-open typecheck
  fi
fi

if (( HAS_WORKER_CHANGES == 1 )); then
  python3 adt-platform/scripts/check_model_lock.py
fi

echo "[pre-commit] PASSED (${#STAGED_FILES[@]} staged file(s) checked)."
