#!/usr/bin/env bash
set -euo pipefail
qa_dir="$(cd "$(dirname "$0")" && pwd)"
serial="${1:?Pass the serial for the final APK emulator}"
harness="${2:?Pass the built harness APK}"
input="${3:?Pass the directory with generated fixtures}"
output="${4:?Pass an output directory}"
mode="${5:-both}"
platform_adb="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
adb=("$platform_adb" -s "$serial")
mkdir -p "$output"
user="$("${adb[@]}" shell am get-current-user | tr -d '\r')"
apk="$("${adb[@]}" shell pm path --user "$user" com.tapecut | sed -n 's/^package://p' | head -1 | tr -d '\r')"
{
  "${adb[@]}" shell getprop ro.build.version.sdk
  "${adb[@]}" shell getprop ro.product.model
  "${adb[@]}" shell wm size
  "${adb[@]}" shell wm density
  "${adb[@]}" shell toybox sha256sum "$apk"
  LC_ALL=C shasum -a 256 "$input/ControlTen.wav" "$input/ControlHour.mp3"
} >"$output/build-and-fixtures.txt"

"${adb[@]}" install -r "$harness"
for fixture in ControlTen.wav ControlHour.mp3; do
  "${adb[@]}" push "$input/$fixture" "/sdcard/Download/$fixture"
  "${adb[@]}" shell am broadcast --user "$user" -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file:///sdcard/Download/$fixture"
done

run_case() {
  local name="$1"
  "${adb[@]}" shell am instrument -w -e user "$user" -e mode "$name-regression" com.tapecut.measure/.Measure | tee "$output/$name.txt"
  grep -q '^MEASUREMENT COMPLETE' "$output/$name.txt"
}

if [[ "$mode" == both || "$mode" == short ]]; then
  run_case short
  "${adb[@]}" pull /data/local/tmp/tapecut-regression-trim-and-transport.png "$output/trim-and-transport.png"
fi
if [[ "$mode" == both || "$mode" == hour ]]; then
  test_started="$("${adb[@]}" shell "date '+%m-%d %H:%M:%S.000'" | tr -d '\r')"
  run_case hour
  for capture in hour-waveform hour-tail-audition hour-export-ready; do
    "${adb[@]}" pull "/data/local/tmp/tapecut-regression-$capture.png" "$output/$capture.png"
  done
  pid="$("${adb[@]}" shell pidof com.tapecut | tr -d '\r')"
  "${adb[@]}" logcat --pid="$pid" -d -T "$test_started" -s AAudio AudioTrack >"$output/hour-audio.txt"
  grep -q 'called with 480000 frames delivered' "$output/hour-audio.txt"
  saved="$(sed -n 's/^Saved WAV through Android Files: \(.*\.wav\)$/\1/p' "$output/hour.txt")"
  "${adb[@]}" pull "/sdcard/Download/$saved" "$output/TrustRegressionTail.wav"
  {
    LC_ALL=C shasum -a 256 "$output/TrustRegressionTail.wav"
    python3 "$qa_dir/../control-fixes/check_hour_tail.py" "$output/TrustRegressionTail.wav"
  } | tee "$output/hour-wav.txt"
fi
