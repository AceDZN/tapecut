#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../../../.." && pwd)"
testdir="$root/packages/native-audio/tests/android"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
tools="$sdk/build-tools/36.0.0"
platform="$sdk/platforms/android-36/android.jar"
kotlin_classes="$root/mobile/android/app/build/tmp/kotlin-classes/${TAPECUT_ANDROID_VARIANT:-debug}"
kotlin_stdlib="$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib" -name 'kotlin-stdlib-2*.jar' | head -n 1)"
adb="$sdk/platform-tools/adb"
work="$(mktemp -d)"
fixture_package=com.tapecut.audio.test
trap 'rm -rf "$work"' EXIT

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 DEVICE_SERIAL (requires installed debug-signed TapeCut APK, matching Kotlin classes, JDK 17, and ffmpeg)" >&2
  exit 2
fi
serial="$1"

mkdir -p "$work/classes" "$work/dex" "$work/assets"
engine="$root/packages/native-audio"
"${CXX:-c++}" -std=c++17 -O2 -Wall -Wextra -Werror -I"$engine/include"   "$engine/src/tapecut_renderer.cpp" "$engine/tests/parity_fixture.cpp" -o "$work/parity"
"$work/parity" "$work/assets"
ffmpeg -hide_banner -loglevel error -f lavfi -i "color=s=160x90:r=24:d=0.8" \
  -f lavfi -i "sine=frequency=997:sample_rate=44100:duration=0.8" \
  -f lavfi -i "sine=frequency=659:sample_rate=48000:duration=0.8" \
  -map 0:v -map 1:a -map 2:a -c:v libx264 -pix_fmt yuv420p -c:a aac -ac:a:0 2 -ac:a:1 1 \
  -movflags +faststart -shortest "$work/assets/fixture.mp4"

if [[ "${TAPECUT_AAC_SEEK:-false}" == true ]]; then
  ffmpeg -hide_banner -loglevel error -f lavfi \
    -i 'aevalsrc=0.23*sin(2*PI*(97*t+0.11*t*t))+0.18*sin(2*PI*829*t)*(0.75+0.25*sin(2*PI*0.7*t)):s=48000:d=300' \
    -c:a aac -profile:a aac_low -b:a 96k -movflags +faststart "$work/assets/seek-five-minutes.m4a"
fi

if [[ "${TAPECUT_AAC_TAIL:-false}" == true ]]; then
  if [[ -n "${TAPECUT_AAC_LONG_FIXTURE:-}" ]]; then
    cp "$TAPECUT_AAC_LONG_FIXTURE" "$work/assets/long-marker.m4a"
  else
    ffmpeg -hide_banner -loglevel error -f lavfi -i 'sine=frequency=192:sample_rate=48000:duration=3599' \
      -f lavfi -i 'sine=frequency=739:sample_rate=48000:duration=1' -filter_complex '[0:a][1:a]concat=v=0:a=1:n=2' \
      -c:a aac -profile:a aac_low -b:a 64k -movflags +faststart "$work/assets/long-marker.m4a"
  fi
fi

if [[ "${TAPECUT_MP3_TAIL:-false}" == true || "${TAPECUT_MP3_ONLY:-false}" == true ]]; then
  if [[ -n "${TAPECUT_MP3_CBR_FIXTURE:-}" ]]; then
    cp "$TAPECUT_MP3_CBR_FIXTURE" "$work/assets/long-marker.mp3"
  else
    ffmpeg -hide_banner -loglevel error -f lavfi -i 'sine=frequency=192:sample_rate=44100:duration=3599' \
      -f lavfi -i 'sine=frequency=739:sample_rate=44100:duration=1' -filter_complex '[0:a][1:a]concat=v=0:a=1:n=2' \
      -c:a libmp3lame -b:a 96k "$work/assets/long-marker.mp3"
  fi
  if [[ -n "${TAPECUT_MP3_VBR_FIXTURE:-}" ]]; then
    cp "$TAPECUT_MP3_VBR_FIXTURE" "$work/assets/long-marker.vbr.mp3"
  else
    ffmpeg -hide_banner -loglevel error -f lavfi -i 'sine=frequency=192:sample_rate=48000:duration=3599' \
      -f lavfi -i 'sine=frequency=739:sample_rate=48000:duration=1' -filter_complex '[0:a][1:a]concat=v=0:a=1:n=2' \
      -c:a libmp3lame -q:a 6 "$work/assets/long-marker.vbr.mp3"
  fi
fi

cat > "$work/AndroidManifest.xml" <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.tapecut.audio.test">
  <uses-sdk android:minSdkVersion="29" android:targetSdkVersion="36" />
  <application android:hasCode="true" android:label="TapeCut audio fixtures" />
  <instrumentation android:name="com.tapecut.audio.test.AudioFixtureInstrumentation"
                   android:targetPackage="com.tapecut" />
</manifest>
XML

"${JAVA_HOME:+$JAVA_HOME/bin/}javac" --release 17 -encoding UTF-8 \
  -cp "$platform:$kotlin_classes:$kotlin_stdlib" \
  -d "$work/classes" "$testdir/AudioFixtureInstrumentation.java"
"$tools/d8" --lib "$platform" --min-api 29 --output "$work/dex" \
  "$work/classes/com/tapecut/audio/test/"*.class
"$tools/aapt2" link -I "$platform" --manifest "$work/AndroidManifest.xml" \
  -A "$work/assets" -o "$work/unpacked.apk"
(cd "$work/dex" && zip -q "$work/unpacked.apk" classes.dex)
"$tools/zipalign" -p 4 "$work/unpacked.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "${ANDROID_DEBUG_KEYSTORE:-$HOME/.android/debug.keystore}" \
  --ks-pass pass:android --out "$work/audio-fixtures.apk" "$work/aligned.apk"

"$adb" -s "$serial" install -r "$work/audio-fixtures.apk"
"$adb" -s "$serial" shell am instrument -w -e longAudio "${TAPECUT_LONG_AUDIO:-false}" -e aacSeek "${TAPECUT_AAC_SEEK:-false}" \
  -e aacTail "${TAPECUT_AAC_TAIL:-false}" -e mp3Only "${TAPECUT_MP3_ONLY:-false}" -e mp3Tail "${TAPECUT_MP3_TAIL:-false}" "$fixture_package/.AudioFixtureInstrumentation" | tee "$work/result"
"$adb" -s "$serial" uninstall "$fixture_package"
grep -q 'PASS audio fixtures' "$work/result"
