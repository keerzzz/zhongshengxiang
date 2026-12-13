#!/usr/bin/env bash
# Run from the repository root after generating the offline mobile app and notices.
set -euo pipefail
sdk=${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK directory}
tools="$sdk/build-tools/36.0.0"
android="${ANDROID_JAR:-$sdk/platforms/android-36/android.jar}"
version=$(node -p 'require("./package.json").version')
src=apps/mobile/android
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{assets,classes} dist/installers
cp "dist/verification/zsx-mobile-v$version.html" "$work/assets/index.html"
cp dist/verification/{SOURCE,LICENSES}.txt "$work/assets/"
"$tools/aapt2" compile --dir "$src/res" -o "$work/res.zip"
"$tools/aapt2" link -I "$android" --manifest "$src/AndroidManifest.xml" --version-name "$version" \
  -A "$work/assets" -o "$work/unsigned.apk" "$work/res.zip"
javac -encoding UTF-8 --release 11 -classpath "$android" -d "$work/classes" "$src/MainActivity.java"
"$tools/d8" --release --min-api 30 --lib "$android" --output "$work" "$work"/classes/org/zhongshengxiang/mobile/beta/*.class
(cd "$work" && zip -q unsigned.apk classes.dex)
unsigned="dist/installers/ZhongShengXiang-v$version-Android-unsigned.apk"
"$tools/zipalign" -f 4 "$work/unsigned.apk" "$unsigned"
"$tools/zipalign" -c 4 "$unsigned"
"$tools/aapt2" dump badging "$unsigned" > "$work/info"
grep -F "package: name='org.zhongshengxiang.mobile.beta'" "$work/info" | grep -F "versionName='$version'"
grep -F "launchable-activity: name='org.zhongshengxiang.mobile.beta.MainActivity'" "$work/info"
if grep -q '^uses-permission:' "$work/info"; then echo 'Unexpected Android permissions' >&2; exit 1; fi
