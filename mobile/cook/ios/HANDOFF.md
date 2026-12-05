# TapeCut iOS implementation handoff

The current combined Release passed both Trust the Process and precision editing on the dedicated iPhone. [Current report, six captures and saved WAV](TRUST-THE-PROCESS.md)

The shared React Native app is registered as `TapeCut`. Its iOS target opens projects, imports original audio or video, auditions exact ranges, edits and mixes arrangements, persists changes in SQLite, and renders local WAV/MP3 outputs. Files Open In, the document and photo pickers, playback, rendering, portable bundles, sharing and saving use the native Apple adapters. React Native 0.85.3 and React 19.2.3 are locked under `mobile/`. The v1 bundle and C++ renderer live under `packages/` and are shared with Android.

[Verification receipts](VERIFICATION.txt) include test results, output sizes and file digests.

The shipping Swift AppDelegate, generated TurboModule provider, Fabric, Hermes, native SVG, safe-area components and native audio service were built and run together on Apple Silicon through Mac Catalyst. The Catalyst verification build has its own sandbox and identifier. The Release app has also passed the [dedicated iPhone Simulator journey](SIMULATOR.md). Physical iPhone/iPad installation and hardware checks remain open.

## Original Mac Catalyst screens

These are unaltered Window Server captures of the TapeCut verification app on macOS 15.0.1 arm64, using the macOS 15.2 SDK and an iOS 17 Mac Catalyst deployment target. The compact app window is 390 × 845 UIKit points and the original image is 600 × 1300 display pixels.

| Screen | Original capture | Approved board comparison |
| --- | --- | --- |
| Projects | [Saved projects](stills/catalyst-final/projects-populated.png) and [first launch](stills/catalyst-final/projects-empty.png) | [R02](compare/catalyst-final/projects-populated.jpg) |
| Arrange | [Three-track demo](stills/catalyst-final/arrange.png) | [R01](compare/catalyst-final/arrange.jpg) |
| Sampler | [Paused Station.wav, 3–6 seconds](stills/catalyst-final/sampler-3s-6s.png) and [original 0–10 second default](stills/catalyst-final/sampler.png) | [R01 with matched range](compare/catalyst-final/sampler-3s-6s.jpg) |
| Mix | [Track and master controls](stills/catalyst-final/mix.png) | [R05](compare/catalyst-final/mix.jpg) |
| Export | [Settings](stills/catalyst-final/export-settings.png), [ready](stills/catalyst-final/export-ready.png), [system sharing](stills/catalyst-final/share-sheet.png) | [R06](compare/catalyst-final/export-ready.jpg) |
| Expanded | [Expanded native window](stills/catalyst-final/tablet.png) | [R10](compare/catalyst-final/tablet.jpg) |

The matching first-cut session also produced [Arrange with one clip at 6 s](stills/catalyst-final/placement-result.png), its [numeric Move sheet](stills/catalyst-final/move.png), and a [read-only SQLite receipt](stills/catalyst-final/first-cut-sqlite.json). Moving to 6.500 s and back to 6.000 s preserved the source range.

The CALayer diagnostic snapshot omitted some composited text and icons. Window Server captures retain the visible Export, Mute/Solo, editing, placement and transfer actions. Two independent reviewers read them directly, and Apple Vision OCR corroborated the readings on all five primary screens. [Capture method and evidence](stills/catalyst-r03/README.md) · [OCR transcript](stills/catalyst-final/labels.txt)

## Runtime verification

| Check | Result |
| --- | --- |
| Import and precision | The native Files picker opened an actual portable project and a WAV. AVFoundation imported 44.1 kHz PCM, AAC/M4A, VBR MP3 and an MP4 audio stream. Video with no audio and corrupt audio were rejected. A real UIKit numeric edit persisted source frame 48,001, and an accessibility action moved a clip by 480 frames. |
| Arrange, mix and persistence | Native audition and arrangement advanced the playhead through AVAudioEngine. Mute and Undo changed the actual track state. Force-quit and reopen restored the extended arrangement. A separate SIGKILL SQLite test recovered acknowledged revision 2 and its exact clip range. The same check verified previous-snapshot recovery and rollback after an injected write failure. |
| Exact selection | Imported Station.wav used source frames [144000, 288000). An exact 3 s source render produced 144,000 stereo PCM16 frames and 576,044 WAV bytes. The shared UI test placed that source at 288,000, moved it to 432,000, undid/redid, and reopened the saved edit. |
| Render, cancel, share and save | The native share sheet showed the actual MP3. Dismissing share or cancelling the system save panel preserved it. A subsequent save wrote a 289,152-byte, 12.000 s, 48 kHz stereo MP3, which decoded to exactly 576,000 frames. The internal and saved files had the same SHA-256, `82cfaf9a6d5f5d1076ea0205e17bd93a159a22ee51cf660a92898c50569d2fec`. Explicit cancellation of a live export removed its partial files. |
| Interrupted render | SIGKILL after a 96,256-frame durable WAV checkpoint preserved every byte of that prefix. Resumed PCM matched a clean render byte for byte. A mixed AAC source matched within one PCM16 LSB. A modified checkpoint was detected and rebuilt. MP3 restarts its encode pass. |
| Portable exchange | The Apple adapter read an Android-exported project and rendered a WAV identical to the Android output, SHA-256 `d93774133ab0dd9162f1c1189365897f80b33c645116cac6b04a83344df9aba6`. A second exchange preserved the original MP4, AAC stream index 1, and all 576,000 frames. [Exchange test](../android/qa/README.md) |
| Long source and storage | The decoder read the final sample of a sparse two-hour file and rejected two hours plus one frame. Across two independent PM runs, one-hour AAC returned its first 10 s preview in 0.65–1.65 s. Near-end reads took 0.016–0.044 s. The full 512-bin analysis continued in the background. Measured cache allocation was 4,620,288 bytes and maximum RSS was 44,564,480–45,236,224 bytes. The 12-minute sparse-wave test passed detail alignment, EOF, corruption repair, cancellation and cache regeneration. Trash and live projects sharing an original count its bytes once. Seven-day quarantine preserves references from the current library, prior snapshot, jobs and inbox. |
| Import and playback lifecycle | Cancelling a real coordinated host-file read unblocked the import while its file presenter still held the URL. Cancelling a copy left no staged media; retry copied the original. Injected UIKit/AVAudioSession notifications exercised background policy, preview pause, route loss, interruption and service reset. Session tests cover native remote pause/resume for the matching project/revision, stale replies and pending command races. |
| Performance fixtures | On this Mac a 60 s, four-track, 40-clip normalized render took 0.53 s for WAV and 1.62 s for MP3 in one run. The eight-track, 128-clip ten-minute fixture with a one-hour source started near its last slot in 0.029 s and returned eight measured track meters. These are host measurements. |
| Additional interaction and accessibility | Repeated shared UI checks cover modal isolation, dialog headings, adjustable values, exact input, alternate clip commands, 200% host font scale, compact landscape and tablet. The utility journey also covers source removal/Undo, trim/fades/gain, multiselect, loop export, Trash/restore, Help, Privacy and diagnostics preview. [Shared UI checks](stills/r05/checks.txt) · [Utility evidence](compare/utilities/NOTES.md) · [Visual review history](ROUNDS.md) |

Two generated audio outputs are retained with the run. [MP3 saved through the system panel](outputs/Night%20bus.mp3) · [Exact three-second stereo WAV](outputs/Station%203s%20to%206s.wav)

## Reproduce on this Mac

From the checkout root, install the mobile JavaScript dependencies with `cd mobile && npm ci`. Run `npm run typecheck` and `npm test` in that directory. From the repository root, use the following for the native fixtures and verification build. The scripts create isolated test stores. Native service and codec checks require Apple Silicon, Command Line Tools, Python 3 and FFmpeg.

```sh
bash mobile/ios/scripts/check-database.sh
bash mobile/ios/scripts/check-wave-tiles.sh
bash mobile/ios/HostTests/run.sh --long
bash mobile/ios/HostTests/Service/run.sh --benchmark

export TAPECUT_CATALYST_BUILD_DIR=/tmp/tapecut-catalyst
mobile/ios/HostTests/Catalyst/fetch.sh
TAPECUT_CATALYST_LEGACY_LIBCXX=1 mobile/ios/HostTests/Catalyst/build.sh
open -a "$TAPECUT_CATALYST_BUILD_DIR/TapeCut Catalyst.app" --args --tapecut-catalyst-probe
```

The Catalyst helper verifies the checksums of the public pinned archives and the test app’s ad-hoc signature. The legacy C++ compatibility setting is specific to the tested macOS 15.0.1 host. See the [Catalyst runner](../../ios/HostTests/Catalyst/README.md) for capture and interaction commands and the [shared presentation harness](harness/README.md) for Chromium captures. The Metro and native entry points are under [mobile](../../package.json) and [iOS](../../ios/TapeCut/AppDelegate.swift). [Shared adapter contract](INTEGRATION.md)

## Xcode and iPhone verification

The deployment target is iOS 17 for iPhone and iPad. On a machine with compatible full Xcode, CocoaPods and a downloaded runtime, start in the repository root. Select the intended installed simulator by its actual identifier.

```sh
cd mobile
npm ci
bundle install
(cd ios && bundle exec pod install)
xcodebuild -workspace ios/TapeCut.xcworkspace -scheme TapeCut -showdestinations
xcrun simctl list devices available
# Set TAPECUT_SIMULATOR_ID to an available iPhone or iPad simulator UDID.
xcodebuild -workspace ios/TapeCut.xcworkspace -scheme TapeCut -configuration Release \
  -destination "id=$TAPECUT_SIMULATOR_ID" -derivedDataPath /tmp/TapeCutDeviceBuild build
xcrun simctl bootstatus "$TAPECUT_SIMULATOR_ID" -b
xcrun simctl install "$TAPECUT_SIMULATOR_ID" /tmp/TapeCutDeviceBuild/Build/Products/Release-iphonesimulator/TapeCut.app
xcrun simctl launch "$TAPECUT_SIMULATOR_ID" org.tapecut.mobile
```

For a physical installation, select the signing team for the TapeCut target in the generated CocoaPods workspace and build to the selected iPhone/iPad. Generate the fixtures with `python3 packages/audio-fixtures/generate.py /tmp/TapeCutFixtures --video`. Import the portable project through Files, or seed the simulator Photos library with `xcrun simctl addmedia "$TAPECUT_SIMULATOR_ID" /tmp/TapeCutFixtures/Station.mp4` and import from Videos.

- Verify signing, install, offline cold launch and reopen on the minimum supported iPhone and a current iPhone/iPad.
- Exercise Photos/iCloud downloads, Files provider cancellation/permission loss, warm and cold system Open In, share/save failures, and iPad popover placement.
- Exercise VoiceOver rotor/flick/escape, Switch Control, hardware keyboard focus, system Dynamic Type, touch handles, safe areas and rotation. The human first-use test and physical-device timing budgets remain open.
- Test actual speaker, wired and Bluetooth routes, calls/alarms, lock screen and Control Center remote commands, OS background-task expiry, memory pressure, thermal behavior and 15-minute stability on the minimum tier.

A split inside a fade currently offers an actionable explanation. Portable v1 can preserve the outer fade on an ordinary split. A split through an active equal-power envelope would require both mobile renderers to agree on an additional envelope offset. Per-screen visual scores reach 7–9 across the final native captures; use the recorded evidence when deciding release readiness.

## Earlier Night bus fixture verification

The earlier Release fixture test passed in 187.304 seconds with zero failures on the iPhone 16 Simulator running iOS 18.3.1 (22D8075). Xcode 16.2 (16C5032a) built against SDK 18.2. The journey imported both fixtures through Files, previewed and paused Station.wav at 3–6 s, placed the clip at 6 s on Voice, undid and redid the edit, terminated and relaunched TapeCut, muted and restored Voice, saved a WAV through Files, and presented the native share sheet for the MP3. [Six raw simctl frames](SHOTS.md#earlier-night-bus-fixture-captures) · [Simulator report](SIMULATOR.md) · [Reproduction commands](../../ios/HostTests/Simulator/README.md)

SQLite retained source frames [144000,288000) at timeline frame 288000. The nine-second WAV matched predicted PCM bytes. The twelve-second MP3 matched the independent Android file byte-for-byte. The same files and edit were recovered in both successful runs. The final build reused the original executable and frameworks, and its two JavaScript changes match commit `d1335ef`. [Build identity](stills/iphone-simulator-r05/source-provenance.json) · [Audio and screenshot hashes](stills/iphone-simulator-r05/checksums.json)

The final selected clip reads “Station” and the 64 pt Export badge clears the Dynamic Island. The [six final board pairs](compare/iphone-simulator-r05), [first passing captures](stills/iphone-simulator-r03) and [scroll-position diagnostic](stills/iphone-simulator-r04/RESULT.md) preserve the comparison.
