#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C LANG=C

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd -- "$here/../../../.." && pwd)
mobile="$repo/mobile"
ios="$mobile/ios"
native="$ios/TapeCut/Native"
sdk=$(xcrun --sdk macosx --show-sdk-path)
target=arm64-apple-ios17.0-macabi
ios_support="$sdk/System/iOSSupport/System/Library/Frameworks"
scratch="${TAPECUT_CATALYST_BUILD_DIR:-${TMPDIR:-/tmp}/tapecut-apple-runtime}"
mkdir -p "$scratch"
scratch=$(cd -- "$scratch" && pwd)
app="$scratch/TapeCut Catalyst.app"
assembly="$scratch/assembly"
built_app="$assembly/TapeCut Catalyst.app"
contents="$built_app/Contents"
frameworks="$contents/Frameworks"
resources="$contents/Resources"
objects="$scratch/objects"
includes="$scratch/include"
generated="$scratch/generated"
modules="$mobile/node_modules"
cpus="${TAPECUT_CATALYST_JOBS:-$(sysctl -n hw.ncpu)}"

rn="$scratch/core/React.xcframework"
deps="$scratch/dependencies/packages/react-native/third-party/ReactNativeDependencies.xcframework"
hermes="$scratch/hermes/destroot"
slice=ios-arm64_x86_64-maccatalyst
bundle_id=org.tapecut.catalyst.verification

rn_version=$(node -e 'process.stdout.write(require(process.argv[1]).version)' "$modules/react-native/package.json")
if [[ "$rn_version" != 0.85.3 || ! -d "$rn/$slice" || ! -d "$deps/$slice" || ! -d "$hermes" ]]; then
  printf 'Install mobile npm dependencies and run %s/fetch.sh for the matching React Native 0.85.3 artifacts.\n' "$here" >&2
  exit 1
fi

rm -rf -- "$assembly"
mkdir -p "$contents/MacOS" "$frameworks" "$resources" "$objects" "$includes" "$generated"

# The React Native Maven archives expand versioned Mac framework symlinks
# into copies. Reconstruct the standard layout in the app's local copies.
copy_react_framework() {
  local source="$1" name="$2"
  local destination="$frameworks/$name.framework"
  ditto "$source/Versions/A" "$destination/Versions/A"
  ln -s A "$destination/Versions/Current"
  ln -s "Versions/Current/$name" "$destination/$name"
  ln -s Versions/Current/Resources "$destination/Resources"
  for package in "$source"/*.bundle; do
    if [[ -d "$package" ]]; then
      ditto "$package" "$destination/Resources/$(basename "$package")"
    fi
  done
}
copy_react_framework "$rn/$slice/React.framework" React
copy_react_framework "$deps/$slice/ReactNativeDependencies.framework" ReactNativeDependencies
ditto "$hermes/Library/Frameworks/universal/hermesvm.xcframework/$slice/hermesvm.framework" "$frameworks/hermesvm.framework"

base=(-target "$target" -isysroot "$sdk" -F"$ios_support")
cflags=("${base[@]}" -O0 -DNDEBUG -fPIC -I"$includes" -I"$deps/Headers" -F"$frameworks" -Wno-nullability-completeness)
objc=(-fobjc-arc -fblocks -include UIKit/UIKit.h)
cxx=(-std=c++20 -DFOLLY_MOBILE=1 -DFOLLY_USE_LIBCPP=1 -DFOLLY_CFG_NO_COROUTINES=1 -DFOLLY_HAVE_CLOCK_GETTIME=1)
swift=(-target "$target" -sdk "$sdk" -F"$ios_support" -F"$frameworks" -import-objc-header "$native/TapeCutBridging.h" -module-name TapeCut)
clt=$(xcode-select -p)
if [[ -f "$clt/usr/include/swift/module.modulemap" && -f "$clt/usr/include/swift/bridging.modulemap" ]] &&
  grep -q 'module SwiftBridging' "$clt/usr/include/swift/module.modulemap" &&
  grep -q 'module SwiftBridging' "$clt/usr/include/swift/bridging.modulemap"; then
  python3 - "$clt/usr/include/swift/module.modulemap" "$scratch" <<'PY'
import json
from pathlib import Path
import sys
scratch = Path(sys.argv[2])
empty = scratch / "empty.modulemap"
empty.touch()
(scratch / "overlay.json").write_text(json.dumps({
    "version": 0,
    "roots": [{"type": "file", "name": sys.argv[1], "external-contents": str(empty)}],
}))
PY
  swift+=(-vfsoverlay "$scratch/overlay.json" -Xcc -ivfsoverlay -Xcc "$scratch/overlay.json")
  cflags+=(-ivfsoverlay "$scratch/overlay.json")
fi

python3 - "$rn/Headers" "$includes" <<'PY'
from pathlib import Path
import sys
headers, target = map(Path, sys.argv[1:])
# Recreate the flattened public header names and C++ hierarchy that pods expose.
for library in sorted(headers.iterdir()):
    if not library.is_dir():
        continue
    for source in sorted(library.rglob("*.h")):
        relative = source.relative_to(library)
        if len(relative.parts) > 1:
            output = target / relative
            output.parent.mkdir(parents=True, exist_ok=True)
            if not output.exists():
                output.symlink_to(source)
    alias = target / library.name
    alias.mkdir(exist_ok=True)
    for source in library.glob("*.h"):
        output = alias / source.name
        if not output.exists():
            output.symlink_to(source)
PY

(cd "$mobile" && node node_modules/react-native/scripts/generate-codegen-artifacts.js \
  --path "$mobile" --targetPlatform ios --outputPath "$generated")
codegen="$generated/build/generated/ios"
safe="$modules/react-native-safe-area-context"
svg="$modules/react-native-svg"
cflags+=(-I"$codegen" -I"$codegen/ReactCodegen" -I"$codegen/ReactAppDependencyProvider"
  -I"$safe/common/cpp" -I"$svg/common/cpp" -I"$svg/common/cpp/react/renderer/components" -I"$native" -I"$scratch" -DRCT_NEW_ARCH_ENABLED=1)
rn_minor="${rn_version#*.}"
cflags+=(-DREACT_NATIVE_MINOR_VERSION="${rn_minor%%.*}")

# The older host libc++ can resolve these aligned allocation symbols from libc++abi.
# Apply the compatibility reexport only to the copy inside the host verification app.
if [[ "${TAPECUT_CATALYST_LEGACY_LIBCXX:-0}" == 1 ]]; then
  mkdir -p "$frameworks/Compat.framework"
  printf 'void TapeCutLinkHostCxx(void) {}\n' > "$scratch/compat.c"
  xcrun clang "${base[@]}" -dynamiclib "$scratch/compat.c" -Wl,-reexport-lc++ \
    -Wl,-reexport-lc++abi -Wl,-install_name,@rpath/Compat.framework/Compat \
    -o "$frameworks/Compat.framework/Compat"
  install_name_tool -change /usr/lib/libc++.1.dylib @rpath/Compat.framework/Compat \
    "$frameworks/ReactNativeDependencies.framework/Versions/A/ReactNativeDependencies"
fi

printf 'Compiling TapeCut Swift and native audio\n'
"$ios/scripts/build-encoder.sh" --catalyst
ditto "$ios/build/Encoder/catalyst/TapeCutMP3.framework" "$frameworks/TapeCutMP3.framework"
# These module declarations give Swift the names CocoaPods normally generates
# for the official ObjC headers and React Native's generated app provider.
cat > "$assembly/ReactSwift.modulemap" <<MODULEMAP
module React {
  header "$includes/React/RCTBridge.h"
  header "$includes/React/RCTBundleURLProvider.h"
  export *
}
module React_RCTAppDelegate {
  header "$includes/React_RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h"
  header "$includes/React_RCTAppDelegate/RCTReactNativeFactory.h"
  export *
}
module ReactAppDependencyProvider {
  header "$codegen/ReactAppDependencyProvider/RCTAppDependencyProvider.h"
  export *
}
MODULEMAP
swift+=(-Xcc -I"$includes" -Xcc -fmodule-map-file="$assembly/ReactSwift.modulemap")
xcrun swiftc "${swift[@]}" -parse-as-library -whole-module-optimization -emit-object \
  -emit-objc-header-path "$scratch/TapeCut-Swift.h" "$ios/TapeCut/Database/TapeCutDatabase.swift" \
  "$ios/TapeCut/AppDelegate.swift" "$native"/*.swift -o "$objects/SwiftService.o"

compile() {
  local source="$1" output="$2"
  case "$source" in
    *.m) xcrun clang "${cflags[@]}" "${objc[@]}" -c "$source" -o "$output";;
    *.mm) xcrun clang++ "${cflags[@]}" "${objc[@]}" "${cxx[@]}" -c "$source" -o "$output";;
    *.cpp) xcrun clang++ "${cflags[@]}" "${cxx[@]}" -c "$source" -o "$output";;
  esac
}
cflags+=(-I"$repo/packages/native-audio/include")
while IFS= read -r directory; do
  cflags+=(-I"$directory")
done < <(find "$safe/ios" "$svg/apple" -type d)

printf 'Compiling React Codegen, safe areas, SVG, and the TapeCut bridge\n'
sources=("$here/Host.m" "$here/Probe.m" "$native"/TapeCut{Native,Playback}.mm "$repo/packages/native-audio/src/tapecut_renderer.cpp")
while IFS= read -r source; do
  sources+=("$source")
done < <(find "$codegen" "$safe/ios" "$safe/common/cpp" "$svg/apple" "$svg/common/cpp" -type f \
  \( -name '*.m' -o -name '*.mm' -o -name '*.cpp' \) ! -name '*.macos.*' | sort)
link_objects=("$objects/SwiftService.o")
batch=()
for source in "${sources[@]}"; do
  key=$(printf '%s' "$source" | shasum | cut -c1-16)
  output="$objects/$(basename "$source").$key.o"
  link_objects+=("$output")
  compile "$source" "$output" > "$output.log" 2>&1 &
  batch+=("$!:$output")
  if [[ ${#batch[@]} -ge $cpus ]]; then
    for job in ${batch[@]+"${batch[@]}"}; do
      wait "${job%%:*}" || { cat "${job#*:}.log"; exit 1; }
    done
    batch=()
  fi
done
for job in ${batch[@]+"${batch[@]}"}; do
  wait "${job%%:*}" || { cat "${job#*:}.log"; exit 1; }
done

printf 'Linking the Catalyst app\n'
xcrun swiftc -target "$target" -sdk "$sdk" -F"$ios_support" -F"$frameworks" "${link_objects[@]}" -lc++ -lsqlite3 -lz \
  -framework UIKit -framework React -framework ReactNativeDependencies -framework hermesvm -framework TapeCutMP3 \
  -framework AVFoundation -framework CoreMedia -framework CoreText -framework CoreGraphics -framework CoreImage \
  -framework PhotosUI -framework UniformTypeIdentifiers -framework QuartzCore -framework ImageIO \
  -Xlinker -rpath -Xlinker @executable_path/../Frameworks -o "$contents/MacOS/TapeCut"

printf 'Bundling the actual TapeCut entry point with Metro and Hermes\n'
mkdir -p "$assembly/metro-assets"
(cd "$mobile" && node node_modules/react-native/cli.js bundle --platform ios --dev false \
  --entry-file index.js --bundle-output "$assembly/main.js" --assets-dest "$assembly/metro-assets")
"$hermes/bin/hermesc" -w -O -emit-binary -out "$resources/main.jsbundle" "$assembly/main.js"
ditto "$assembly/metro-assets" "$resources"
ditto "$repo/public/demo/trust-the-process" "$resources/trust-the-process"

# CocoaPods normally copies the Core Image filter resources for react-native-svg.
filters="$resources/RNSVGFilters.bundle/Contents"
mkdir -p "$filters/Resources"
cp "$svg"/apple/Filters/MetalCI/*.{iphoneos,macosx}.metallib "$filters/Resources"
python3 - "$filters/Info.plist" <<'PYPLIST'
import plistlib
import sys
with open(sys.argv[1], "wb") as output:
    plistlib.dump(dict(CFBundleIdentifier="org.tapecut.catalyst.svg-filter-resources",
                      CFBundleName="RNSVGFilters", CFBundlePackageType="BNDL",
                      CFBundleVersion="1"), output)
PYPLIST
python3 - "$ios/TapeCut/Info.plist" "$contents/Info.plist" "$bundle_id" <<'PY'
import plistlib
import sys
with open(sys.argv[1], "rb") as source:
    plist = plistlib.load(source)
plist.update(
    CFBundleExecutable="TapeCut",
    CFBundleIdentifier=sys.argv[3],
    CFBundleName="TapeCut Catalyst",
    CFBundleDisplayName="TapeCut Catalyst",
    CFBundleShortVersionString="1.0",
    CFBundleVersion="1",
    CFBundleSupportedPlatforms=["MacOSX"],
    LSMinimumSystemVersion="14.0",
)
for key in ("LSRequiresIPhoneOS", "UILaunchStoryboardName", "UIRequiredDeviceCapabilities"):
    plist.pop(key, None)
with open(sys.argv[2], "wb") as output:
    plistlib.dump(plist, output)
PY
for framework in "$frameworks"/*.framework; do
  codesign --force --sign - "$framework"
done
codesign --force --sign - --entitlements "$here/Entitlements.plist" "$built_app"
codesign --verify --deep --strict "$built_app"
if [[ -d "$app" ]]; then
  rm -rf -- "$app"
fi
mv "$built_app" "$app"
printf '%s\n' "$app"
