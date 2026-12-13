#!/usr/bin/env bash
# Stage checked tag artifacts into a new directory. Does not publish or access a signing key.
set -euo pipefail
input=${1:?Directory containing the downloaded installers and signed APK}
out=${2:?New directory for the four public installers}
tag="v$(node -p 'require("./package.json").version')"
[[ $(git rev-parse HEAD) == "$(git rev-parse "$tag^{commit}")" ]]
[[ -z $(git status --porcelain) ]]
base="ZhongShengXiang-$tag"
unsigned="$input/$base-Android-unsigned.apk"
signed="$input/$base-Android.apk"
apksigner verify --verbose --print-certs "$signed"
# Signing must not replace any APK payload entry, including the source reference.
for apk in "$unsigned" "$signed"; do
  unzip -tq "$apk"
  unzip -p "$apk" assets/SOURCE.txt | grep -F "/tree/$(git rev-parse HEAD)"
done
cmp <(unzip -Z1 "$unsigned") <(unzip -Z1 "$signed")
while IFS= read -r entry; do
  cmp <(unzip -p "$unsigned" "$entry") <(unzip -p "$signed" "$entry")
done < <(unzip -Z1 "$unsigned")
files=("$base-Windows-x64-Setup.exe" "$base-macOS-Universal.dmg" "$base-Linux-x64.deb" "$base-Android.apk")
for name in "${files[@]}"; do [[ -s "$input/$name" ]] || { echo "Missing $name" >&2; exit 1; }; done
mkdir "$out"
for name in "${files[@]}"; do cp "$input/$name" "$out/"; done
(cd "$out" && sha256sum "${files[@]}")
