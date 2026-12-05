#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
    echo "Usage: JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk $0 DEVICE APK [BUILD_TOOLS_VERSION]" >&2
    exit 2
fi

: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
export PATH="$JAVA_HOME/bin:$PATH"
serial="$1"
apk="$2"
sdk_tools="$ANDROID_HOME/build-tools/${3:-36.0.0}"
android_jar="$ANDROID_HOME/platforms/android-36/android.jar"
adb=("$ANDROID_HOME/platform-tools/adb" -s "$serial")
here="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/tapecut-recovery.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT

mkdir "$scratch/classes" "$scratch/dex"
asset_args=()
if [[ "${TAPECUT_AUDIO_REVIEW:-}" == true ]]; then
    mkdir "$scratch/assets"
    ffmpeg -v error -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=98' -c:a aac -b:a 64k \
        -movflags +faststart "$scratch/assets/cold.m4a"
    asset_args=(-A "$scratch/assets")
elif [[ "${TAPECUT_STRESS:-}" == true ]]; then
    mkdir "$scratch/assets"
    python3 "$here/../../../../../packages/audio-fixtures/generate.py" "$scratch/fixtures" --stress
    cp "$scratch/fixtures/Stress study.tapecut" "$scratch/assets/stress.tapecut"
    asset_args=(-A "$scratch/assets")
elif [[ -n "${TAPECUT_PLAYBACK_SECONDS:-}" || "${TAPECUT_CODECS:-}" == true ]]; then
    mkdir "$scratch/assets"
    python3 "$here/../../../../../packages/audio-fixtures/generate.py" "$scratch/fixtures" --standard --mp3-corpus
    cp "$scratch/fixtures/Standard study.tapecut" "$scratch/assets/standard.tapecut"
    cp "$scratch/fixtures/Impulse.mp3" "$scratch/assets/impulse.mp3"
    asset_args=(-A "$scratch/assets")
else
    mkdir "$scratch/assets"
    python3 - "$here/../../../../../packages/audio-fixtures/generate.py" "$scratch/assets/waveform.wav" <<'FIXTURE'
import runpy, sys
from pathlib import Path
runpy.run_path(sys.argv[1])["write_wav"](Path(sys.argv[2]), 48000, 1, 12)
FIXTURE
    asset_args=(-A "$scratch/assets")
fi
javac -encoding UTF-8 --release 11 -cp "$android_jar" -d "$scratch/classes" \
    "$here/src/com/tapecut/recoveryprobe/RecoveryProbe.java"
"$sdk_tools/d8" --min-api 29 --output "$scratch/dex" "$scratch/classes/com/tapecut/recoveryprobe/"*.class
"$sdk_tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$android_jar" \
    --min-sdk-version 29 --target-sdk-version 36 ${asset_args[@]+"${asset_args[@]}"} -o "$scratch/unsigned.apk"
zip -jq "$scratch/unsigned.apk" "$scratch/dex/classes.dex"
"$sdk_tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
    --out "$scratch/probe.apk" "$scratch/unsigned.apk"
"${adb[@]}" install -r "$apk"
"${adb[@]}" install -r "$scratch/probe.apk"

run_phase() {
    local phase="$1" output
    output=$("${adb[@]}" shell am instrument -w -e seconds "${TAPECUT_PLAYBACK_SECONDS:-0}" -e phase "$phase" com.tapecut.recoveryprobe/.RecoveryProbe)
    echo "$output"
    if [[ "$phase" == crash-* ]]; then
        [[ "$output" == *'Killing target process'* && "$output" == *'Process crashed'* ]]
    else
        [[ "$output" == *"PASS $phase"* ]]
    fi
}

run_phase prepare
if [[ "${TAPECUT_PROBE_MODE:-all}" == demo ]]; then
    run_phase demo
    run_phase storage
    run_phase waveform
    run_phase relink
    run_phase cleanup
    exit 0
fi
if [[ "${TAPECUT_AUDIO_REVIEW:-}" == true ]]; then
    run_phase audio-review
    run_phase cleanup
    exit 0
fi
if [[ "${TAPECUT_STRESS:-}" == true ]]; then
    run_phase stress
    run_phase cleanup
    exit 0
fi
if [[ "${TAPECUT_PROBE_MODE:-all}" == remote ]]; then
    run_phase remote
    run_phase cleanup
    exit 0
fi
if [[ "${TAPECUT_CODECS:-}" == true ]]; then
    run_phase vbr
    run_phase cleanup
    exit 0
fi
if [[ -n "${TAPECUT_PLAYBACK_SECONDS:-}" ]]; then
    run_phase playback
    run_phase cleanup
    exit 0
fi
run_phase storage
run_phase waveform
run_phase relink
for phase in reclaim-seed reclaim-held reclaim-corrupt reclaim-finish; do
    "${adb[@]}" shell am force-stop com.tapecut
    run_phase "$phase"
done
run_phase crash-wav
run_phase resume-wav
run_phase crash-mp3
run_phase resume-mp3
run_phase concurrency
run_phase remote
run_phase cleanup
