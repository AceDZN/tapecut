#!/bin/bash
set -euo pipefail

: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
serial="${1:?Pass the Android device serial}"
here="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
adb=("$ANDROID_HOME/platform-tools/adb" -s "$serial")
android_jar="$ANDROID_HOME/platforms/android-36/android.jar"
build_tools="$ANDROID_HOME/build-tools/${2:-36.0.0}"

mkdir "$scratch/classes" "$scratch/dex"
"$JAVA_HOME/bin/javac" -encoding UTF-8 --release 11 -cp "$android_jar" \
    -d "$scratch/classes" "$here/SamplerProbe.java"
JAVA_HOME="$JAVA_HOME" "$build_tools/d8" --min-api 29 --output "$scratch/dex" \
    "$scratch/classes/com/tapecut/accessibilityprobe/SamplerProbe.class"
"$build_tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$android_jar" \
    --min-sdk-version 29 --target-sdk-version 36 -o "$scratch/unsigned.apk"
zip -jq "$scratch/unsigned.apk" "$scratch/dex/classes.dex"
JAVA_HOME="$JAVA_HOME" "$build_tools/apksigner" sign --ks "$HOME/.android/debug.keystore" \
    --ks-pass pass:android --out "$scratch/probe.apk" "$scratch/unsigned.apk"
"${adb[@]}" install -r "$scratch/probe.apk"
output=$("${adb[@]}" shell am instrument -w com.tapecut.accessibilityprobe/.SamplerProbe)
printf '%s\n' "$output"
[[ "$output" == *'PASS TalkBack sampler actions, original range restored'* ]]
