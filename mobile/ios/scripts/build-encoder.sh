#!/bin/bash
# Build the shared encoder as a replaceable framework for device and simulator.
export LC_ALL=C LANG=C
set -euo pipefail
ios_dir="$(cd "$(dirname "$0")/.." && pwd)"
source_dir="$ios_dir/../../packages/native-audio/mp3"
build_dir="$ios_dir/build/Encoder"
archive="$source_dir/lame-4.0.tar.gz"
archive_hash=3df5124d5ad3a98312ffd7ba6a9b36230e4f8a3e66d3ce0f425e336c32d216eb
[[ "$(shasum -a 256 "$archive" | cut -d' ' -f1)" == "$archive_hash" ]] || { echo "TapeCut encoder source checksum mismatch" >&2; exit 1; }
mkdir -p "$build_dir"
work="$(mktemp -d "$build_dir/packing.XXXXXX")"
trap 'rm -rf "$work"' EXIT
tar -xzf "$archive" -C "$work"
lame="$work/lame-4.0"
encoder_sources=(VbrTag bitstream encoder fft gain_analysis id3tag lame newmdct presets psymodel quantize quantize_pvt reservoir set_get tables takehiro util vbrquantize version)
compile() {
  local sdk="$1" arch="$2" target="$3"
  local objects="$work/objects-$sdk-$arch" fw="$work/$sdk-$arch/TapeCutMP3.framework"
  mkdir -p "$objects" "$fw"
  local sdk_root
  sdk_root="$(xcrun --sdk "$sdk" --show-sdk-path)"
  local opts=(-target "$target" -isysroot "$sdk_root" -O2 -fPIC -I"$lame/include" -I"$source_dir")
  for c in "${encoder_sources[@]}"; do
    xcrun --sdk "$sdk" clang "${opts[@]}" -w -DHAVE_CONFIG_H -c "$lame/libmp3lame/$c.c" -o "$objects/lame-$c.o"
  done
  xcrun --sdk "$sdk" clang++ "${opts[@]}" -std=c++17 -c "$source_dir/encoder.cpp" -o "$objects/tapecut.o"
  xcrun --sdk "$sdk" clang++ "${opts[@]}" -dynamiclib -Wl,-install_name,@rpath/TapeCutMP3.framework/TapeCutMP3 "$objects"/*.o -o "$fw/TapeCutMP3"
  local platform
  case "$sdk" in iphonesimulator) platform=iPhoneSimulator;; iphoneos) platform=iPhoneOS;; *) platform=MacOSX;; esac
  cat > "$fw/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>TapeCutMP3</string>
<key>CFBundleName</key><string>TapeCutMP3</string>
<key>CFBundleIdentifier</key><string>org.tapecut.encoder</string>
<key>CFBundlePackageType</key><string>FMWK</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>MinimumOSVersion</key><string>15.1</string>
<key>CFBundleSupportedPlatforms</key><array><string>$platform</string></array>
</dict></plist>
PLIST
  cp "$lame/COPYING" "$fw/COPYING"
  cp "$lame/LICENSE" "$fw/LICENSE"
}
if [[ "${1:-}" == "--catalyst" ]]; then
  arch="$(uname -m)"
  compile macosx "$arch" "$arch-apple-ios17.0-macabi"
  ditto "$work/macosx-$arch/TapeCutMP3.framework" "$build_dir/catalyst/TapeCutMP3.framework"
  exit 0
fi
if [[ "${1:-}" == "--host" ]]; then
  arch="$(uname -m)"
  compile macosx "$arch" "$arch-apple-macos12"
  ditto "$work/macosx-$arch/TapeCutMP3.framework" "$build_dir/host/TapeCutMP3.framework"
  exit 0
fi
sdk_version="$(xcrun --sdk iphoneos --show-sdk-version)"
stamp="$(shasum -a 256 "$0" "$source_dir/encoder.cpp" "$source_dir/config.h" "$archive" | shasum -a 256 | cut -d' ' -f1)-$sdk_version"
if [[ -f "$build_dir/TapeCutMP3.xcframework/Info.plist" && "$(cat "$build_dir/key" 2>/dev/null)" == "$stamp" ]]; then exit 0; fi
compile iphoneos arm64 arm64-apple-ios15.1
compile iphonesimulator arm64 arm64-apple-ios15.1-simulator
compile iphonesimulator x86_64 x86_64-apple-ios15.1-simulator
sim="$work/simulator/TapeCutMP3.framework"
mkdir -p "$work/simulator"
ditto "$work/iphonesimulator-arm64/TapeCutMP3.framework" "$sim"
xcrun lipo -create "$work"/iphonesimulator-*/TapeCutMP3.framework/TapeCutMP3 -output "$sim/TapeCutMP3"
xcodebuild -create-xcframework -framework "$work/iphoneos-arm64/TapeCutMP3.framework" -framework "$sim" -output "$work/TapeCutMP3.xcframework"
ditto "$work/TapeCutMP3.xcframework" "$build_dir/TapeCutMP3.xcframework"
echo "$stamp" > "$build_dir/key"
