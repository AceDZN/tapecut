#!/bin/bash
set -euo pipefail

: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
serial="${1:?Pass the AVD or use --build-only}"
output="${2:-$(pwd)}"
here="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d)"
adb=("$ANDROID_HOME/platform-tools/adb" -s "$serial")
sdk_jar="$ANDROID_HOME/platforms/android-36/android.jar"
sdk_tools="$ANDROID_HOME/build-tools/36.0.0"
package=com.tapecut.auditionprobe
installed=false
recording=false
record_name="tapecut-audition-$(date +%s).webm"

cleanup() {
    if "$recording"; then "${adb[@]}" emu screenrecord stop; fi
    if "$installed"; then "${adb[@]}" uninstall "$package"; fi
    rm -rf "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

mkdir "$scratch/classes" "$scratch/dex"
"$JAVA_HOME/bin/javac" -encoding UTF-8 --release 11 -classpath "$sdk_jar" \
    -d "$scratch/classes" "$here/AuditionProbe.java"
"$sdk_tools/d8" --lib "$sdk_jar" --min-api 29 --output "$scratch/dex" "$scratch/classes/com/tapecut/auditionprobe/"*.class
"$sdk_tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$sdk_jar" \
    --min-sdk-version 29 --target-sdk-version 36 -o "$scratch/unsigned.apk"
zip -jq "$scratch/unsigned.apk" "$scratch/dex/classes.dex"
"$sdk_tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
    --out "$scratch/probe.apk" "$scratch/unsigned.apk"
if [[ "$serial" == --build-only ]]; then echo 'Audition probe compiled'; exit 0; fi

mkdir -p "$output"
[[ -z "$("${adb[@]}" shell pm path "$package" || true)" ]]
"${adb[@]}" install --no-incremental "$scratch/probe.apk"
installed=true
player_pid=$("${adb[@]}" shell pidof com.tapecut | tr -d '\r')
[[ "$player_pid" =~ ^[0-9]+$ ]]
start_time=$("${adb[@]}" shell "date '+%m-%d %H:%M:%S.000'" | tr -d '\r')

if [[ "${TAPECUT_QA_RECORD:-0}" == 1 ]]; then
    console_reply=$("${adb[@]}" emu screenrecord start --time-limit 10 "$record_name" 2>&1 || true)
    printf '%s\n' "$console_reply" | tee "$output/console.txt"
    if [[ "$console_reply" == *OK* && "$console_reply" != *KO:* ]]; then recording=true; fi
fi

"${adb[@]}" shell am instrument -w -e playerPid "$player_pid" "$package/.AuditionProbe" | tee "$output/probe.txt"
"${adb[@]}" logcat -d -T "$start_time" --pid "$player_pid" -s AAudio:V | tee "$output/aaudio.txt"
"${adb[@]}" exec-out screencap -p > "$output/preview-returned.png"
if "$recording"; then
    "${adb[@]}" emu screenrecord stop || true
    recording=false
    avd_name=$("${adb[@]}" emu avd name | head -1 | tr -d '\r')
    for avd_root in "${ANDROID_AVD_HOME:-$HOME/.android/avd}" "$here" "$(pwd)"; do
        for capture in "$avd_root/$avd_name.avd/console_out/$record_name" "$avd_root/$record_name"; do
            if [[ -s "$capture" ]]; then mv "$capture" "$output/night-bus-preview.webm"; break 2; fi
        done
    done
fi
rg -q 'PASS sampler audition' "$output/probe.txt"
rg -q 'AAUDIO_OK|requestStart' "$output/aaudio.txt"
rg -q 'requestStop|AAudioStream_close' "$output/aaudio.txt"
