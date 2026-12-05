#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../../../.." && pwd)"
engine="$root/packages/native-audio"
android="$root/mobile/android/app/src/main/cpp/audio"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

"${CXX:-c++}" -std=c++17 -O2 -Wall -Wextra -Werror -I"$engine/include" -I"$android" \
  "$engine/src/tapecut_resample.cpp" "$android/mp3_source.cpp" \
  "$engine/tests/android/mp3_source_test.cpp" -o "$work/mp3_source_test"

# Distinct channels, an evolving tone and sparse impulses exercise timing and
# bit-reservoir recovery with delay/padding, and with no duration header.
for rate in 44100 48000; do
  signal="aevalsrc=0.2*sin(2*PI*(193*t+7*t*t))+0.6*not(mod(n\,16001))|0.3*sin(2*PI*718*t)-0.5*not(mod(n\,17789)):s=$rate:d=12.345"
  for channels in 1 2; do
    for mode in cbr vbr no-tag; do
      case "$mode" in
        cbr) encoder=(-b:a 128k) ;;
        vbr) encoder=(-q:a 4) ;;
        no-tag) encoder=(-b:a 128k -write_xing 0) ;;
      esac
      name="$work/$rate-$channels-$mode"
      ffmpeg -v error -f lavfi -i "$signal" -ac "$channels" -c:a libmp3lame "${encoder[@]}" "$name.mp3"
      ffmpeg -v error -i "$name.mp3" -c:a pcm_f32le -f f32le "$name.raw"
      "$work/mp3_source_test" "$name.mp3" "$name.raw" "$name.project.raw"
    done
  done
done

# Optional one-hour CBR/VBR Android markers from run.sh. The last second
# contains a 739 Hz tone distinct from the main body.
for path in "$@"; do
  "$work/mp3_source_test" "$path"
done
