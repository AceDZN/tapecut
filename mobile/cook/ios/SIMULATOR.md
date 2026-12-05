# iPhone Simulator verification

The current combined Release passed both Trust the Process and precision editing on the dedicated iPhone. [Current report, six captures and saved WAV](TRUST-THE-PROCESS.md)

## Earlier fixture baseline

TapeCut 0.1.0 (1) passed its Release UI test on an iPhone 16 Simulator running iOS 18.3.1 (22D8075) on December 5, 2026. Xcode 16.2 (16C5032a) built the arm64 app with the iOS 18.2 SDK. The final run (r05) completed in **187.304 seconds with zero failures**. [Device and build manifest](stills/iphone-simulator-r05/host.json) · [XCTest log](stills/iphone-simulator-r05/xctest.log)

## Editing and export

The test imported Night bus.tapecut and Station.wav through the system Files picker. It previewed a three-second sample, placed it on Voice at six seconds, undid and redid the edit, and reopened the project after terminating the app. It also toggled and undid Mute, saved a WAV through Files, rendered an MP3 and opened and dismissed the system share sheet.

| Check | Verified result |
| --- | --- |
| Saved edit | The SQLite record retained Station.wav source frames 144,000–287,999 and timeline start frame 288,000 at 48 kHz. [Database receipt](stills/iphone-simulator-r05/project.txt) |
| First cut.wav | The saved stereo WAV has 432,000 frames (9 s). The first six seconds stayed within one PCM16 level of silence. The selected audio follows at six seconds. [Audio receipt](stills/iphone-simulator-r05/saved-wave.txt) · [Saved WAV](stills/iphone-simulator-r05/First%20cut.wav) |
| Night bus.mp3 | The stereo MP3 decoded to 576,000 frames (12 s) at 48 kHz. The file is 289,152 bytes. [Audio receipt](stills/iphone-simulator-r05/rendered-mp3.txt) · [Rendered MP3](stills/iphone-simulator-r05/Night%20bus.mp3) |

## Screens and design review

Each original is a 1179 × 2556 PNG captured by `xcrun simctl io` during the passing journey. Select a screen to view it at full resolution. [SHA-256 checksums for the images and audio](stills/iphone-simulator-r05/checksums.json)

| Screen | Approved board | Screen | Approved board |
| --- | --- | --- | --- |
| [Projects](stills/iphone-simulator-r05/projects.png) | R02 | [Placed clip](stills/iphone-simulator-r05/placement-result.png) | R22 |
| [Arrange](stills/iphone-simulator-r05/arrange-night-bus.png) | R01 | [Mix](stills/iphone-simulator-r05/mix.png) | R05 |
| [Sampler](stills/iphone-simulator-r05/sampler-station-3s-6s.png) | R01 | [Export ready](stills/iphone-simulator-r05/export-ready.png) | R06 |

The three-track Arrange screen keeps the overview, edit tools and transport visible. The Sampler shows the 3.000–6.000 s range in both its handles and its numeric fields. The three-second clip shows “Station” in full. The complete 64 pt Export badge sits below the Dynamic Island. Arrange, Sampler and Mix match the first passing run pixel for pixel. Projects shows the new edit time. [iPhone board comparisons](compare/iphone-simulator-r05) · [iPhone and Android Arrange comparison](../../../docs/native-design/build-review/arrange-comparison.jpg)

## Reproduce the run

Follow the [build, fixture and test commands](../../ios/HostTests/Simulator/README.md) with a dedicated booted iPhone. CocoaPods 1.15.2 installed the 77 locked dependencies. The verification build enabled access to its Documents folder for the Files test. Physical-device audio routes, accessibility and sustained performance remain release checks. [Platform handoff](HANDOFF.md)


## Build identity and earlier captures

The first passing journey took 363.979 s. A separate top-of-page check reproduced the badge overlap at scroll position 0% on both fresh and restored exports. In r05 the badge spans y=261–452 px, with 117 clear rows below the Island. [First-pass originals and receipts](stills/iphone-simulator-r03) · [Scroll diagnostic](stills/iphone-simulator-r04/RESULT.md)

The final app used the preserved r03 native executable and all 35 framework files. Two independently built Metro bundles from the corrected JavaScript were byte-identical. The local ad hoc app signature and installed native binary, frameworks and Hermes bytecode were checked. The tested layout changes are in commit `d1335ef`. Both runs produced identical audio files and identical persisted clip coordinates. [Build and source hashes](stills/iphone-simulator-r05/source-provenance.json)
