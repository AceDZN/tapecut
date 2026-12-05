#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd -- "$script_dir/../../.." && pwd)
native="$repo/mobile/ios/TapeCut/Native"
database="$repo/mobile/ios/TapeCut/Database/TapeCutDatabase.swift"
scratch_base=${TAPECUT_HOST_TESTS_DIR:-${TMPDIR:-/tmp}}
mkdir -p "$scratch_base"
scratch=$(mktemp -d "$scratch_base/tapecut-waveform-check.XXXXXX")
scratch=$(cd -- "$scratch" && pwd)
trap 'rm -rf -- "$scratch"' EXIT
shared="$repo/packages/native-audio"
sdk=$(xcrun --sdk macosx --show-sdk-path)
flags=()

# Some CLT updates leave both the old implicit and new explicit SwiftBridging
# module maps installed. Mask the duplicate in the test compiler's virtual
# filesystem only, so an affected host does not need system file changes.
clt=$(xcode-select -p)
bridge="$clt/usr/include/swift"
if [[ -f "$bridge/module.modulemap" && -f "$bridge/bridging.modulemap" ]] &&
  grep -q "module SwiftBridging" "$bridge/module.modulemap" &&
  grep -q "module SwiftBridging" "$bridge/bridging.modulemap"; then
  python3 - "$bridge/module.modulemap" "$scratch" <<'PY'
import json
import pathlib
import sys
legacy = sys.argv[1]
scratch = pathlib.Path(sys.argv[2])
empty = scratch / 'empty.modulemap'
empty.touch()
(scratch / 'overlay.json').write_text(json.dumps({
    'version': 0,
    'roots': [{'type': 'file', 'name': legacy, 'external-contents': str(empty)}]
}))
PY
  flags+=(-vfsoverlay "$scratch/overlay.json" -Xcc -ivfsoverlay -Xcc "$scratch/overlay.json")
fi
swift_flags=()
if [[ ${#flags[@]} -gt 0 ]]; then swift_flags=("${flags[@]}"); fi


xcrun --sdk macosx clang++ -std=c++20 -O2 -c -I"$shared/include" \
  "$shared/src/tapecut_renderer.cpp" -o "$scratch/mixer.o"
xcrun --sdk macosx swiftc ${swift_flags[@]+"${swift_flags[@]}"} -sdk "$sdk" -O -parse-as-library \
  -import-objc-header "$native/TapeCutBridging.h" \
  "$database" "$native"/TapeCut{Store,Assets,Decoder,Render,Waveforms}.swift \
  "$repo/mobile/ios/Tests/WaveTilesCheck.swift" "$scratch/mixer.o" \
  -lsqlite3 -lc++ -framework AVFoundation -o "$scratch/check-wave-tiles"
"$scratch/check-wave-tiles" "$scratch"
