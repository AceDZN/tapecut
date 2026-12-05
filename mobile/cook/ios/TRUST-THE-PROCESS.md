# Trust the Process on iPhone

**Two Release UI tests passed together in 377.832 s with zero failures** on the dedicated iPhone 16 Simulator (iOS 18.3.1, 22D8075). TapeCut 0.1.0 (1) was built with Xcode 16.2 (16C5032a), arm64 Simulator SDK 18.2, Hermes, and 77 locked CocoaPods. The simulator build uses local ad hoc signing and enables its Documents folder in Files for fixture access. [XCTest log](stills/iphone-simulator-trust-r05/xctest.log) · [Device and SDK](stills/iphone-simulator-trust-r05/host.json)

## Verified journeys

| Test | Result |
| --- | --- |
| Try a demo · 169.751 s | Five offline MP3s opened as ordinary sources under their exact filenames. SQLite retained five tracks, 15 clips and a 64 s score through cold reopen. The looped 8–24 s vocal verse played and paused. Arrangement playback advanced and reached **−10.9 dB** on the live native master meter. [Five stem hashes, edit score and export receipt](stills/iphone-simulator-trust-r05/trust-the-process-verification.json) |
| Save the full song | Files saved 3,072,000 stereo PCM16 frames at 48 kHz (12,288,044 bytes). Independent FFmpeg decoding and mixing of the five repository MP3s gave correlation **0.99999997**, relative RMS error **0.000241**, and a measured signal level of **-21.00 dBFS RMS**. [Saved WAV](stills/iphone-simulator-trust-r05/Trust%20the%20Process.wav) |
| Precision edit · 208.082 s | Imported Night bus.tapecut and Station.wav through Files, previewed source 3–6 s, placed it at timeline 6 s on Voice, undid, redid, cold-reopened, toggled and undid Mute. SQLite retained source frames [144000,288000) at frame 288000. [Database receipt](stills/iphone-simulator-trust-r05/project.txt) |
| Save and share fixtures | Files saved a nine-second WAV with the selected audio beginning at 6 s. The full 12 s Night bus MP3 opened the system share sheet. Both output hashes match the previous verified fixture run. [WAV receipt](stills/iphone-simulator-trust-r05/saved-wave.txt) · [MP3 receipt](stills/iphone-simulator-trust-r05/rendered-mp3.txt) |

## Six original frames

All frames are original 1179 × 2556 simctl PNGs recorded while XCTest held the live screen.

| State | Raw simctl PNG | Approved board comparison |
| --- | --- | --- |
| Projects | [PNG](stills/iphone-simulator-trust-r05/demo-projects.png) | [R02](compare/iphone-simulator-trust-r05/demo-projects.jpg) |
| Arrange · fitted 64 s, Verse selected | [PNG](stills/iphone-simulator-trust-r05/demo-arrange.png) | [R01](compare/iphone-simulator-trust-r05/demo-arrange.jpg) |
| Sampler · lead vocal, 8–24 s | [PNG](stills/iphone-simulator-trust-r05/demo-sampler.png) | [R01](compare/iphone-simulator-trust-r05/demo-sampler.jpg) |
| Placement · Station on Voice at 6 s | [PNG](stills/iphone-simulator-trust-r05/placement-result.png) | [R22](compare/iphone-simulator-trust-r05/placement-result.jpg) |
| Mix · Trust the Process | [PNG](stills/iphone-simulator-trust-r05/demo-mix.png) | [R05](compare/iphone-simulator-trust-r05/demo-mix.jpg) |
| Export ready · full demo WAV | [PNG](stills/iphone-simulator-trust-r05/demo-export-ready.png) | [R06](compare/iphone-simulator-trust-r05/demo-export-ready.jpg) |

The fitted Arrange viewport shows all five tracks. Some short clip labels truncate at this zoom. The Projects thumbnail displays four lanes for the five-track project. Keys and Master are accessible by scrolling in Mix. The sampler reads 8.000–24.000 s, the Station clip spans 6–9 s, and the full Export badge clears the Dynamic Island.

## Build and reproduction

All 86 recorded production input files matched `f744b19ac0426e2db1b8ee635f8ab089e932f53b`. It includes PR #7 and the shared Trust the Process score. The iOS-only playback change starts the PCM producer before AVAudioEngine and prefetches upcoming pages within the existing 24 MiB cache. The combined build used a new DerivedData directory. The final XCTest runner exercised the same 59-file signed app tree verified after installation. The [build manifest](stills/iphone-simulator-trust-r05/combined-build.json) includes the app, Hermes, individual MP3 and source hashes.

| SHA-256 input | Digest |
| --- | --- |
| Signed app tree | `09c61657fd5b9e10364ced2f04b0fe204b0701eaca4d9cab4abaa1b8770bc53b` |
| Saved Trust the Process.wav | `30a5d3a525eb6aeac28e09c0a07f03a8749feb612f86e7950ba163b93e458da0` |

[Build, fixture and replay commands](../../ios/HostTests/Simulator/README.md#combined-release-demo-verification) · [All screenshot and audio checksums](stills/iphone-simulator-trust-r05/checksums.json) · [First playback failure](stills/iphone-simulator-trust-r01/RESULT.md)

The dedicated simulator was left booted on Projects with Trust the Process under Continue editing. Night bus and First cut retained their original project IDs and the existing First cut WAV. After restoring that library, the demo journey passed again in 163.711 s and saved the same WAV. [Final device receipt](stills/iphone-simulator-trust-r05/handoff-device.json)

Device-only release checks still include physical speaker/Bluetooth routes, calls and interruptions, VoiceOver/Switch Control, cloud Files/Photos providers, distribution signing, and sustained performance on the minimum supported hardware.
