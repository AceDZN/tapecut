#!/bin/bash
set -euo pipefail

: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
serial="${1:?Pass a dedicated Android API 35+ device serial or --build-only}"
seconds="${2:-240}"
timeout_ms="${3:-800}"
[[ "$seconds" =~ ^[0-9]+$ && "$timeout_ms" =~ ^[0-9]+$ ]]
here="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d)"
adb=("$ANDROID_HOME/platform-tools/adb" -s "$serial")
android_jar="$ANDROID_HOME/platforms/android-36/android.jar"
build_tools="$ANDROID_HOME/build-tools/36.0.0"
package=com.tapecut.fgsrenderprobe
property=media_processing_fgs_timeout_duration
previous=''
configured=false
installed=false

restore() {
    if "$configured"; then
        if [[ "$previous" == null ]]; then
            "${adb[@]}" shell device_config delete activity_manager "$property"
        else
            "${adb[@]}" shell device_config put activity_manager "$property" "$previous"
        fi
        restored=$("${adb[@]}" shell device_config get activity_manager "$property" | tr -d '\r')
        [[ "$restored" == "$previous" ]]
        printf 'RESTORED %s=%s\n' "$property" "$restored"
    fi
    if "$installed"; then "${adb[@]}" uninstall "$package"; fi
    rm -rf "$scratch"
}
trap restore EXIT
trap 'exit 130' INT TERM HUP

mkdir "$scratch/classes" "$scratch/dex"
"$JAVA_HOME/bin/javac" --release 11 -classpath "$android_jar" -d "$scratch/classes" "$here/RenderTimeoutProbe.java"
"$build_tools/d8" --lib "$android_jar" --min-api 35 --output "$scratch/dex" \
    "$scratch/classes/com/tapecut/fgsrenderprobe/"*.class
"$build_tools/aapt2" link --manifest "$here/TurboModuleManifest.xml" -I "$android_jar" \
    --min-sdk-version 35 --target-sdk-version 36 -o "$scratch/unsigned.apk"
zip -jq "$scratch/unsigned.apk" "$scratch/dex/classes.dex"
"$build_tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
    --out "$scratch/probe.apk" "$scratch/unsigned.apk"
if [[ "$serial" == --build-only ]]; then echo 'Built production renderer probe'; exit 0; fi

sdk=$("${adb[@]}" shell getprop ro.build.version.sdk | tr -d '\r')
[[ "$sdk" -ge 35 ]]
[[ -z "$("${adb[@]}" shell pm path "$package" || true)" ]]
"${adb[@]}" install --no-incremental "$scratch/probe.apk"
installed=true
previous=$("${adb[@]}" shell device_config get activity_manager "$property" | tr -d '\r')
configured=true
"${adb[@]}" shell device_config put activity_manager "$property" "$timeout_ms"
[[ "$("${adb[@]}" shell device_config get activity_manager "$property" | tr -d '\r')" == "$timeout_ms" ]]
"${adb[@]}" shell am instrument -w -e seconds "$seconds" "$package/.RenderTimeoutProbe" | tee "$scratch/result.txt"
rg -qF 'PASS actual TapeCut render, Android FGS quota timeout and WAV resume' "$scratch/result.txt"
