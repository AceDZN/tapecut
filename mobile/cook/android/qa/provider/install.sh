#!/usr/bin/env bash
set -euo pipefail
: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
serial="${1:?Pass the dedicated device serial}"
sdk_tools="$ANDROID_HOME/build-tools/${2:-36.0.0}"
android_jar="$ANDROID_HOME/platforms/android-36/android.jar"
here="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/tapecut-provider.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
export PATH="$JAVA_HOME/bin:$PATH"

mkdir "$scratch/classes" "$scratch/dex"
javac -encoding UTF-8 --release 11 -cp "$android_jar" -d "$scratch/classes" \
    "$here/src/com/tapecut/providerqa/"*.java
"$sdk_tools/d8" --min-api 29 --output "$scratch/dex" "$scratch/classes/com/tapecut/providerqa/"*.class
"$sdk_tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$android_jar" \
    --min-sdk-version 29 --target-sdk-version 36 -o "$scratch/unsigned.apk"
zip -jq "$scratch/unsigned.apk" "$scratch/dex/classes.dex"
"$sdk_tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
    --out "$scratch/provider.apk" "$scratch/unsigned.apk"
"$ANDROID_HOME/platform-tools/adb" -s "$serial" install -r "$scratch/provider.apk"
