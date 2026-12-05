# Export safe-area diagnostic

The Export ready badge did not move after scrolling to the top. On all four raw 1179 × 2556 captures, the center band of visible amber spans y=145–275 px and the black Dynamic Island spans y=34–143 px (inclusive, zero-based). The earlier XCTest accessibility snapshot placed the full 64 pt badge at y=28 pt (84 px), with the vertical scroll bar already at 0%. The Island therefore obscures the upper portion of the badge at the top position.

Xcode 16.2 (16C5032a), iOS Simulator SDK 18.2, dedicated iPhone 16 on iOS 18.3.1 (22D8075), UDID `ED926A0D-6872-4E3D-BDD4-952FA91BBD70`. XCTest launched the pinned r03 Release build, chose Continue editing Night bus, opened Export, and captured the restored completion view. XCTest dragged down three times from normalized app coordinates (0.45, 0.34) to (0.45, 0.74), waited 0.6 s after the gestures and captured the settled screen. It then tapped New export, MP3, and Render audio, waited for Export ready and Night bus.mp3, and captured the untouched completion followed by the same top-scroll check. Each PNG was recorded with `xcrun simctl io UDID screenshot --type=png` while XCTest waited. One test passed with zero failures.

The app executable, Hermes executable and Hermes JS bundle matched the installed r03 app before the run. SHA-256 values from the preserved app are recorded below.

```
4eb16c1f1ea0dab137ed3f2add5b87344787a3ea21314b41bbde4e844526285a  TapeCut
b12b98b124245e9b51189e27de86ef94f68bf545436ba32ea794ba766aa7e622  Frameworks/hermesvm.framework/hermesvm
3aacd71f0629bf29dc3bf72bccf28d19055b761f94761c40f8312dd7b404abc5  main.jsbundle
```

## Raw PNG SHA-256

- `export-ready-at-top.png` · `e09fd7eec654a4800daccd55cc69ea6604dd6751a60bfdb8aae1adcaebfc6cfa`
- `export-ready-initial.png` · `e09fd7eec654a4800daccd55cc69ea6604dd6751a60bfdb8aae1adcaebfc6cfa`
- `export-ready-restored-at-top.png` · `e09fd7eec654a4800daccd55cc69ea6604dd6751a60bfdb8aae1adcaebfc6cfa`
- `export-ready-restored.png` · `e09fd7eec654a4800daccd55cc69ea6604dd6751a60bfdb8aae1adcaebfc6cfa`

Machine-local XCTest result and full log are under `mobile/ios/build/SimulatorVerification/ui-replay-h1xod5t2/`.
