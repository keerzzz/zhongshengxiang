#!/usr/bin/env bash
# Run from a clean repo root after pnpm install --frozen-lockfile on Linux x86-64.
set -euo pipefail
[[ $(uname -sm) == 'Linux x86_64' ]]
if [[ -n $(git status --porcelain --untracked-files=normal) ]]; then
  echo 'Package a clean checkout so SOURCE.txt identifies the actual source.' >&2
  exit 1
fi
version=$(node -p 'require("./package.json").version')
manifest=apps/desktop/src-tauri/Cargo.toml
out=dist/release
mkdir -p "$out"
if [[ -n $(ls -A "$out") ]]; then
  echo "$out must be empty. Move the previous artifacts before retrying." >&2
  exit 1
fi
pnpm build
ZSX_STANDALONE=1 pnpm --filter @zsx/web --filter @zsx/mobile exec vite build --outDir dist/standalone
node scripts/release-apps.mjs
cp examples/snow-lanterns.zsx.json "$out/"
cp docs/try-release.md "$out/README.md"
export CARGO_TARGET_DIR="$PWD/apps/desktop/src-tauri/target"
cargo test --release --locked --manifest-path "$manifest" --features tauri/custom-protocol --lib --bins
cargo build --release --locked --manifest-path "$manifest" --features tauri/custom-protocol --bin zsx-desktop
tar -czf "$out/zsx-linux-x86_64-v$version.tar.gz" -C "$CARGO_TARGET_DIR/release" zsx-desktop \
  -C "$PWD/$out" SOURCE.txt LICENSES.txt README.md snow-lanterns.zsx.json
(cd "$out" && sha256sum README.md SOURCE.txt LICENSES.txt snow-lanterns.zsx.json zsx-* > SHA256SUMS && sha256sum -c SHA256SUMS)
