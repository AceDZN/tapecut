# TapeCut macOS Catalyst verification

This test target runs the iOS React Native application on an Apple Silicon Mac. It uses the shipping Swift AppDelegate and TapeCut Swift and Objective-C++ modules, a production Metro bundle compiled to Hermes bytecode, React Native Fabric, and the native safe-area and SVG components. The verification bundle has its own application identifier and sandbox. Xcode builds, iPhone/iPad layout and hardware, device signing, Photos library imports, and physical audio-route behavior still need device verification.

## Build and run

Install the JavaScript dependencies with `npm ci` from `mobile`. From the checkout root:

```bash
export TAPECUT_CATALYST_BUILD_DIR=/tmp/tapecut-catalyst
mobile/ios/HostTests/Catalyst/fetch.sh
mobile/ios/HostTests/Catalyst/build.sh
open -a "$TAPECUT_CATALYST_BUILD_DIR/TapeCut Catalyst.app" --args --tapecut-catalyst-probe
```

The build uses the selected macOS SDK and Apple Clang and Swift. It was verified on macOS 15.0.1 with Command Line Tools and the macOS 15.2 SDK. On this host, set `TAPECUT_CATALYST_LEGACY_LIBCXX=1` when invoking `build.sh`. That flag lets Catalyst resolve two aligned-allocation symbols from the host libc++abi in the test bundle's copy of React Native Dependencies. The React Native archives, iOS project, and system libraries retain their distributed binaries.

## Capture and run a smoke check

The optional probe captures the verification window's layers and UIKit view hierarchy from inside the process. The tree includes labels, values, traits, and frames needed for repeatable actions. The probe's taps take the same path through UIKit hit-testing and the React Native touch recognizer in the test process.

Use a Window Server capture of the Catalyst app window for visual review. The probe's layer PNG is a layout diagnostic. Core Animation's in-process layer capture can omit composited button text and icons that are visible in the live window.

```bash
probe=mobile/ios/HostTests/Catalyst/probe.py
"$probe" resize 300 650
"$probe" snapshot /tmp/tapecut-projects.png --tree /tmp/tapecut-projects.json
"$probe" tap 'Try a demo'
"$probe" snapshot /tmp/tapecut-arrange.png --tree /tmp/tapecut-arrange.json
```

Once Arrange opens, use the Play and Pause buttons and observe the playhead. In Mix, mute Voice and use Undo to restore it. Open Samples, choose Station, and enter frame `48001` using Advanced frame input for the selection start. Add the selection to the arrangement at the playhead. After relaunching, reopen the project and verify the new clip is still present.

Open Export, render a short file, cancel the native share and save panels, then save to a local scratch folder. Use the system controls for the native picker and share panel. Check the saved file with `ffprobe -v error -show_streams -show_format`.

Generate portable project and audio import fixtures locally:

```bash
python3 packages/audio-fixtures/generate.py /tmp/tapecut-catalyst/fixtures --video
```

Projects can import `First cut.tapecut`. From the sample library, Add audio and Files can import `Door.wav` to open its sampler. The app's verification data is stored under `~/Library/Containers/org.tapecut.catalyst.verification/Data/Library/Application Support/TapeCut`.
