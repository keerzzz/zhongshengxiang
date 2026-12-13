#!/usr/bin/env bash
# From a clean checkout with pnpm install --frozen-lockfile, on the target OS.
set -euo pipefail
platform=${1:?Choose linux, windows, macos or android}
case "$platform:$(uname -s)" in
  linux:Linux)   format=deb; suffix=Linux-x64.deb ;;
  windows:MINGW*) format=nsis; suffix=Windows-x64-Setup.exe ;;
  macos:Darwin)  format=dmg; suffix=macOS-Universal.dmg ;;
  android:Linux) ;;
  *) echo "Unsupported host for $platform" >&2; exit 1 ;;
esac
if [[ -n $(git status --porcelain --untracked-files=normal) ]]; then
  echo 'Package a clean checkout so SOURCE.txt identifies the actual source.' >&2
  exit 1
fi
version=$(node -p 'require("./package.json").version')
root=apps/desktop/src-tauri
out=dist/installers
verify=dist/verification
mkdir -p "$out" "$verify"
if [[ -n $(ls -A "$out") ]]; then
  echo "$out must be empty. Move previous installers before retrying." >&2
  exit 1
fi
pnpm build
if [[ $platform == android || $platform == linux ]]; then
  ZSX_STANDALONE=1 pnpm --filter @zsx/mobile exec vite build --outDir dist/standalone
fi
if [[ $platform == linux ]]; then
  ZSX_STANDALONE=1 pnpm --filter @zsx/web exec vite build --outDir dist/standalone
  cp examples/snow-lanterns.zsx.json "$verify/"
fi
pnpm --filter @zsx/web... --filter @zsx/mobile... licenses list --prod --json > "$verify/dependencies.json"
node scripts/release-apps.mjs "$platform"
if [[ $platform == android ]]; then
  exec bash apps/mobile/android/build.sh
fi
cargo test --release --locked --manifest-path "$root/Cargo.toml" --features custom-protocol --lib --bins
args=()
bundle="$root/target/release/bundle"
if [[ $platform == macos ]]; then
  args+=(--target universal-apple-darwin)
  bundle="$root/target/universal-apple-darwin/release/bundle"
fi
# Keep generated resources outside the normal developer build.
pnpm --filter @zsx/desktop exec tauri build --ci --bundles "$format" "${args[@]}" \
  --config '{"bundle":{"resources":{"../../../dist/verification/SOURCE.txt":"SOURCE.txt","../../../dist/verification/LICENSES.txt":"LICENSES.txt"}}}' -- --locked
shopt -s nullglob
files=("$bundle/$format/"*"_${version}_"*."${suffix##*.}")
[[ ${#files[@]} == 1 ]] || { echo "Expected one $format installer for $version" >&2; exit 1; }
cp "${files[0]}" "$out/ZhongShengXiang-v$version-$suffix"
