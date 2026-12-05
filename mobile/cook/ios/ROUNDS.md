# TapeCut iOS rounds
## R01 · 10:14:57 UTC
Read the native contract and the 22 full-resolution boards. React Native 0.85.3 template generated in scratch and platform ownership agreed. The Mac has arm64 Command Line Tools. Spotlight and /Applications found no Xcode, and xcrun simctl reports the tool unavailable. Target compilation, simulator UI and device interactions need an Xcode host. Build Metro/codegen, run host audio and project checks, and capture the shared UI using a labeled host renderer where possible.

### R01 evidence and decisions

Twelve running shared React Native screen captures and VoiceOver-adjacent browser accessibility trees live in `stills/r01`. The host is Chromium with React Native Web and the iOS layout branch. Its audio renderer calls the real portable C++ core. At 390 × 844 the first vertical slice imported a WAV, auditioned [144000, 288000), placed and moved it, undid/redid, reopened its project and exported 576,044 WAV bytes. The 12-second MP3 was also decoded independently. Native picker, touch and assistive technology results require their own checks.

Two independent Sol critics reviewed the twelve matched board panels. Across dimensions, the first scored 6–9 and the second 5–8. Both prioritized the Move preview, the large-text Sampler filename and control layout, and weak Projects thumbnails. The Mix meter presentation, sparse export confirmation and tablet card truncation were additional issues. The arrangement overview stacked incorrectly and trim/placement labels competed with the source range. R02 addressed these issues, retained absolute frame alignment and added measured output peaks.

## R02 · reviewed 10:49 UTC

`compare/r02` contains 12 approved-board / running-host pairs. `stills/r02/checks.txt` describes the repeatable file and interaction checks. Independent Sol review used composition, contrast/color, hierarchy, density, waveform/time, then accessibility/adaptivity, each out of ten.

| Screen | Scores |
| --- | --- |
| Projects empty | 8 / 8 / 8 / 7 / 7 / 8 |
| Projects populated | 5 / 8 / 7 / 5 / 5 / 8 |
| Arrange | 8 / 8 / 8 / 8 / 7 / 8 |
| Sampler | 7 / 8 / 8 / 7 / 7 / 8 |
| Sampler at 200% | 8 / 8 / 9 / 8 / 7 / 9 |
| Mix | 7 / 8 / 8 / 7 / 7 / 7 |
| Placement | 7 / 7 / 8 / 7 / 7 / 8 |
| Placement result | 5 / 8 / 7 / 5 / 9 / 8 |
| Move | 9 / 8 / 9 / 9 / 9 / 8 |
| Export settings | 8 / 7 / 8 / 8 / 9 / 8 |
| Export ready | 6 / 8 / 7 / 6 / 7 / 8 |
| Tablet | 8 / 8 / 8 / 8 / 7 / 8 |

The Move preview now aligns the actual 6–9 s clip to its ruler. Large text preserves the full filename and duration. Remaining priorities for R03 are the gap after the sparse arrangement overview, populated Projects showing saved recent work and playhead, and a 12-second Sampler ruler whose 3 s and 6 s labels line up with its handles. Review also identified host slider announcements and modal focus for follow-up.

## R03 · started 10:51 UTC

Run the UIKit production service on Mac Catalyst, investigate actual RN/Fabric Catalyst startup, recheck the native WAV recovery path after forced termination, implement and test source overview hydration, and recapture the adjusted shared screens. Device-only checks are retained for handoff.

### R03 review and native runtime evidence

Two genuine saved recent projects now populate Projects. The empty artwork uses measured peaks from TapeCut’s own demo files. The Sampler ruler labels both exact endpoints and the sparse arrangement places its contextual tools below the overview. Thirteen running scenes include compact landscape. The first independent review of R03 rated the following dimensions in the order used above.

| Screen | Scores |
| --- | --- |
| Projects empty | 8 / 8 / 8 / 8 / 7 / 8 |
| Projects populated | 8 / 8 / 8 / 8 / 8 / 8 |
| Arrange | 8 / 8 / 8 / 8 / 9 / 7 |
| Sampler | 8 / 8 / 8 / 7 / 9 / 7 |
| Sampler at 200% | 8 / 8 / 9 / 8 / 8 / 7 |
| Mix | 8 / 8 / 8 / 7 / 7 / 6 |
| Placement | 8 / 8 / 8 / 8 / 9 / 7 |
| Placement result | 7 / 8 / 8 / 6 / 9 / 7 |
| Move | 9 / 8 / 9 / 9 / 9 / 7 |
| Export settings | 8 / 8 / 8 / 8 / 9 / 7 |
| Export ready | 7 / 8 / 8 / 6 / 8 / 8 |
| Tablet | 9 / 8 / 8 / 8 / 9 / 7 |
| Landscape | 9 / 8 / 8 / 9 / 9 / 7 |

A UIKit Catalyst host linked React Native, Fabric, Hermes, the generated TurboModule provider and Apple/native audio. It booted TapeCut, imported with the system Files picker and exercised the system share sheet without delivering to any external recipient. A cancelled save retained the completed export. Saving locally produced a valid 12-second, 48 kHz stereo MP3. The first UIKit drawViewHierarchy PNGs encoded dark color channels with an additional gamma transformation. The native window’s actual display and a subsequent sRGB layer capture agree on the intended background. `stills/catalyst-r01` preserves the raw first run for geometry only.

### R04 · 11:01 UTC

Address the review’s accessibility findings by making chooser and selection state explicit, publishing numeric slider bounds and readable time/gain, restoring focus to modal triggers, hiding the covered surface from accessibility during local dialogs, and correcting the collapsed vertical gain rail. Check these in the running scene and repeat compiler, export and recovery tests. Capture additional utilities and authentic native sRGB images.

At 11:09 UTC a Window Server / CALayer comparison confirmed that CALayer.renderInContext omitted pressable label and icon sublayers. The macOS window visibly showed Export, clip actions, Mute/Solo, Add to arrangement and share/save actions. The canonical native captures and board pairs now use the original composited app window from screencapture. The two diagnostic capture methods are kept alongside the evidence with clear suffixes. Color agreement alone had been insufficient to verify the layer captures.

## R05 · 11:11 UTC

The compact, landscape, large-text and tablet presentations completed all 13 fixture captures again after focus entry/return, adjustable bounds, remote transport and sparse layout changes. The additional utility journey covered 21 board panels. Tests exercised inspector trim/gain/fades, multiselect, Undo, exact loop export, source removal/Undo, Settings, Trash/restore, Help, Privacy and diagnostics preview. Native storage attribution was corrected after the utility review found an overlapping Trash estimate. No diagnostic report was sent.

Two fresh critics reviewed the corrected original Window Server captures with the approved boards. Ordered scores below are visual judgments. Mix shows gain/time instead of a waveform.

| Screen | Independent critic A | Independent critic B |
| --- | --- | --- |
| Projects | 8 / 9 / 9 / 8 / 8 / 9 | 9 / 9 / 9 / 8 / 8 / 8 |
| Arrange | 8 / 9 / 9 / 8 / 8 / 9 | 9 / 9 / 9 / 8 / 7 / 8 |
| Sampler | 8 / 9 / 9 / 8 / 7 / 8 | 9 / 9 / 9 / 8 / 8 / 8 |
| Mix | 8 / 9 / 8 / 8 / — / 9 | 9 / 9 / 9 / 8 / 9 / 8 |
| Export | 8 / 9 / 8 / 8 / 8 / 9 | 9 / 9 / 9 / 8 / 9 / 8 |

Both reviews read all disputed labels in the actual window. The sampler’s visible grip now stays inside its canvas at exact source boundaries while the selection line stays sample-aligned. Retain the raw saved-project screens and also capture the real Station.wav with the board’s 144000–288000 interval. The quiet demo, actual file size, native Mac window chrome and operating system metrics are inherent to the pictured session. Physical accessibility and performance remain separate gates.

11:20 UTC, native Station.wav verification. The actual numeric range controls were set to [144000, 288000), playback was paused, and Window Server captured the unchanged app window. The selection spans the ruler from 3 s to 6 s over the original audio envelope. The original default demo 0–10 s scene is also retained. See `compare/catalyst-final/sampler-3s-6s.jpg`.

## Handoff · 11:25 UTC

The final checkout rebuilt, passed strict recursive code-signature verification, and launched in a fresh Mac Catalyst process. UIKit exposed Projects, Settings, New project and the saved First cut on that launch. All 16 Jest tests passed. The command-line tools still lack simctl and the iPhoneOS SDK. The run closed after 70 minutes, before the scheduled 90-minute scope check. [Handoff and device checks](HANDOFF.md).

## iPhone Simulator follow-up · 12:16 UTC

A separate verification pass was requested after the initial handoff. The coordinator owns the Xcode 16.2 installation, first launch, runtime and dedicated simulator boot. The shared TapeCut scheme now has a simulator-only XCUITest target. Fresh Sol implementation and review covered scheme wiring, Files staging, exact UI controls, saved-audio checks and the six raw simctl screenshot milestones. The PM verified CocoaPods 1.15.2, native module registration, scheme/source references, Swift parsing, screenshot milestone agreement, TypeScript and all 16 Jest tests. The native iPhone SDK and booted iPhone were still unavailable during preparation. The [simulator runner](../../ios/HostTests/Simulator/README.md) records the stages and evidence paths.

### iPhone Simulator scope check · 16:43 UTC

At minute 90 of the Xcode-ready verification phase, the requested Release build, device-specific UI test, six raw captures, independent PCM/MP3 checks and restored SQLite placement had all passed on the dedicated iPhone 16. The remaining follow-up is restricted to two reviewed layout fixes. The diagnostic reproduced the original badge overlap on a freshly rendered MP3 and after scrolling to top. The corrected JavaScript is built from the PR baseline with only modal safe-area and clip-label changes; the original r03 signed app and all media are preserved for comparison.

### iPhone correction and handoff · 17:01 UTC

A second full run passed on the same iPhone 16 in 187.304 s with zero failures. A test attempt using an older local picker selector had ended before import. The successful repeat used the exact test runner from the first passing journey. The locally signed r03 native shell and 35 identical framework files hosted only the two reviewed JavaScript changes. A second independent Metro build produced identical JavaScript. The installed native executable, frameworks and Hermes bytecode were verified again after XCTest.

The fresh board review confirmed the entire 192 px Export badge clears the Island and the selected three-second clip shows “Station.” Arrange, Sampler and Mix match the r03 pixels. Projects reflects the new edit time. The saved WAV and rendered MP3 matched byte-for-byte across both runs. SQLite retained the same clip coordinates and revision. [Originals, audio, device manifest, test log and digests](stills/iphone-simulator-r05) · [Board comparisons](compare/iphone-simulator-r05) · [Top-of-page diagnostic](stills/iphone-simulator-r04/RESULT.md).

### Combined-source iPhone run · 17:31 UTC

This follow-up started at 17:31:55 UTC, with a 19:01:55 scope check and a 19:31:55 hard stop if needed. The coordinator requested a new full Release build after merging PR #7, with the same five Trust the Process stems and edit score as the web app. This run retains the earlier evidence and uses the existing dedicated iPhone 16. The new gallery covers Trust the Process Projects, Arrange, Sampler, Mix and Export, plus the precise Station.wav placement from the real Files journey. The first passing captures, saved audio and SQLite checks remain separately attributable.

### Trust the Process playback and Files verification · 18:38 UTC

The first combined build stopped audio during the Station selection and again as the 64-second demo reached its next two-second decoded page. The iOS-only correction in `f744b19ac042` primes and starts the producer before AVAudioEngine, keeps normal refill responsive and fetches upcoming source pages on a bounded worker. Native host checks passed, including mixing the 8-second entry from memory after a disk cache clear. The corrected signed iPhone app has 59 packaged files. Shared JavaScript and renderer inputs match the combined Android source.

The corrected app twice completed the five-track demo, including native master readings of −11.1 and −9.5 dB, cold reopen, a full 64 s WAV, and Save to Files. The WAVs were byte-identical. Independent decoding and reconstruction gave 0.99999997 correlation. The separate precision test reached placement, Undo, Redo, reopen and render, then an accessibility query raced a transitional Files picker button. The final test runner uses the previously successful import navigation and confirms the active destination before saving. [Initial playback failure](stills/iphone-simulator-trust-r01/RESULT.md) · [First corrected demo](stills/iphone-simulator-trust-r03/RESULT.md)

### Combined Release handoff · 18:49 UTC

Both XCUITests passed together in 377.832 s, with zero failures. The installed app matched the 59-file signed build from `f744b19ac042`. The demo master meter reached −10.9 dB. The saved demo WAV matched an independent mix to a correlation of 0.99999997. The fixture WAV, MP3 and SQLite placement also passed their independent checks. The final six 1179 × 2556 frames were reviewed against R01, R02, R05, R06 and R22. Some fitted clip labels truncate, and the remaining mixer rows are reachable by scrolling. [Report, six raw frames, media and checksums](TRUST-THE-PROCESS.md)

The original Night bus and First cut projects and their saved WAV were restored. A further real demo run in that library passed in 163.711 s. The app is foregrounded on Projects with Trust the Process ready to open. This phase completed in approximately 77 minutes, before its scheduled 90-minute check.
