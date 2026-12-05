#!/bin/sh
# Compile the Apple production subset against the macOS SDK without an iOS simulator.
set -eu

if [ "$#" -ne 2 ]; then
    printf 'Usage: %s INPUT.tapecut OUTPUT_DIRECTORY\n' "$0" >&2
    exit 2
fi

qa_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH= cd -- "$qa_dir/../../../.." && pwd)
native="$repo/mobile/ios/TapeCut/Native"
audio="$repo/packages/native-audio"
lame_prefix=${TAPECUT_QA_LAME_PREFIX:-$(brew --prefix lame)}
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
input="$1"
output="$2"

set --
clt=/Library/Developer/CommandLineTools/usr/include/swift
if [ "$(xcode-select -p)" = /Library/Developer/CommandLineTools ] &&
    [ -f "$clt/bridging.modulemap" ] && [ -f "$clt/module.modulemap" ]; then
    # Some Command Line Tools installations ship two maps for SwiftBridging.
    touch "$scratch/empty.modulemap"
    cat >"$scratch/overlay.json" <<EOF
{"version":0,"roots":[{"type":"file","name":"$clt/module.modulemap","external-contents":"$scratch/empty.modulemap"}]}
EOF
    set -- -vfsoverlay "$scratch/overlay.json" -Xcc -ivfsoverlay -Xcc "$scratch/overlay.json"
fi

cat >"$scratch/bridge.h" <<EOF
#include "$audio/include/tapecut_renderer.h"
#include "$audio/mp3/encoder.h"
EOF

# Snapshot the files so an active platform edit does not race Swift's build.
cp "$qa_dir/AppleExchange.swift" "$repo/mobile/ios/TapeCut/Database/TapeCutDatabase.swift" \
    "$native/TapeCutStore.swift" "$native/TapeCutAssets.swift" "$native/TapeCutDecoder.swift" \
    "$native/TapeCutRender.swift" "$native/TapeCutExport.swift" "$native/TapeCutZip.swift" \
    "$native/TapeCutBundle.swift" "$scratch/"

xcrun clang++ -std=c++17 -O2 -I "$audio/include" -c "$audio/src/tapecut_renderer.cpp" -o "$scratch/render.o"
xcrun clang++ -std=c++17 -O2 -I "$audio/include" -c "$audio/src/tapecut_resample.cpp" -o "$scratch/resample.o"
xcrun clang++ -std=c++17 -O2 -I "$lame_prefix/include/lame" -c "$audio/mp3/encoder.cpp" -o "$scratch/encoder.o"
xcrun swiftc "$@" -parse-as-library -import-objc-header "$scratch/bridge.h" \
    "$scratch"/*.swift "$scratch/render.o" "$scratch/resample.o" "$scratch/encoder.o" \
    -L "$lame_prefix/lib" -lmp3lame -lc++ -lsqlite3 -lz -o "$scratch/apple-exchange"
"$scratch/apple-exchange" "$input" "$output"
