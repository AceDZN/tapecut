#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
ios=$(cd "$here/../.." && pwd)
repo=$(cd "$ios/../.." && pwd)
native="$ios/TapeCut/Native"
work=$(mktemp -d "${TMPDIR:-/tmp}/tapecut-service.XXXXXX")
sdk=$(xcrun --sdk macosx --show-sdk-path)
target=arm64-apple-ios17.0-macabi
frameworks="$sdk/System/iOSSupport/System/Library/Frameworks"
encoder="$ios/build/Encoder/catalyst"
"$ios/scripts/build-encoder.sh" --catalyst
common=(-target "$target" -isysroot "$sdk" -F"$frameworks" -O2 -std=c++20)
xcrun clang++ "${common[@]}" -fobjc-arc -c "$native/TapeCutPlayback.mm" -o "$work/playback.o"
xcrun clang++ "${common[@]}" -I"$repo/packages/native-audio/include" -c "$repo/packages/native-audio/src/tapecut_renderer.cpp" -o "$work/mixer.o"
swift=(-D TAPECUT_HOST_CHECK -target "$target" -sdk "$sdk" -F"$frameworks" -F"$encoder")
maps="$(xcode-select -p)/usr/include/swift"
if [[ -f "$maps/module.modulemap" && -f "$maps/bridging.modulemap" ]] && grep -q 'module SwiftBridging' "$maps/module.modulemap" && grep -q 'module SwiftBridging' "$maps/bridging.modulemap"; then
  touch "$work/empty.modulemap"
  python3 -c 'import json,sys; json.dump({"version":0,"roots":[{"type":"file","name":sys.argv[1],"external-contents":sys.argv[2]+"/empty.modulemap"}]},open(sys.argv[2]+"/overlay.json","w"))' "$maps/module.modulemap" "$work"
  swift+=(-vfsoverlay "$work/overlay.json" -Xcc -ivfsoverlay -Xcc "$work/overlay.json")
fi
xcrun swiftc "${swift[@]}" -parse-as-library -O -whole-module-optimization -import-objc-header "$native/TapeCutBridging.h" \
  "$ios/TapeCut/Database/TapeCutDatabase.swift" "$native"/*.swift "$here"/*.swift "$work/mixer.o" "$work/playback.o" \
  -framework UIKit -framework TapeCutMP3 -framework AVFoundation -framework PhotosUI -framework MediaPlayer \
  -lc++ -lsqlite3 -lz -Xlinker -rpath -Xlinker "$encoder" -o "$work/verify"
ditto "$repo/public/demo/trust-the-process" "$work/trust-the-process"
python3 "$repo/packages/audio-fixtures/generate.py" "$work/fixtures"
export TAPECUT_TEST_ROOT="$work/state"
"$work/verify" prepare "$work/fixtures/First cut.tapecut"
"$work/verify" reopen "$work/fixtures/First cut.tapecut"
if [[ "${1:-}" == "--benchmark" ]]; then
  ffmpeg -hide_banner -loglevel error -f lavfi -i anullsrc=r=48000:cl=mono -t 3600 -c:a aac -b:a 32k "$work/fixtures/hour.m4a"
  export TAPECUT_TEST_ROOT="$work/benchmark"
  /usr/bin/time -l "$work/verify" benchmark "$work/fixtures/hour.m4a"
fi
