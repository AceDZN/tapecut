# TapeCut for iOS and Android

TapeCut imports local audio or video, edits samples and multitrack arrangements, and exports stereo WAV or MP3. The React Native editor and both native adapters use the same 48 kHz frame clock and portable project format.

**Try a demo** opens *Trust the Process* offline with lead vocals, drums, bass, guitar and keys. Its 15 clips span 64 seconds. The web, iOS and Android editors share the [arrangement](../packages/demo/trust-the-process.json) and the [five original MP3 excerpts](../public/demo/trust-the-process).

## Review order

| Area | What to inspect |
| --- | --- |
| Product and interaction | [Design specification](../docs/mobile-app-design.md) and [22 reference boards](../docs/native-design/cook/SHOTS.md) |
| Audio and interchange | [Shared renderer](../packages/native-audio/README.md), [project format](../packages/project-format/README.md), and [fixture generator](../packages/audio-fixtures/generate.py) |
| Editor and persistence | [Shared application](src) and [session tests](__tests__) |
| Android | [Gradle project](android), [build instructions and measured results](cook/android/HANDOFF.md) |
| iOS | [Xcode workspace](ios/TapeCut.xcworkspace), [Trust the Process on iPhone](cook/ios/TRUST-THE-PROCESS.md), [earlier simulator results](cook/ios/SIMULATOR.md), [Apple platform report](cook/ios/HANDOFF.md), and [simulator test runner](ios/HostTests/Simulator/README.md) |
| Design comparison | Open the [gallery](../docs/native-design/build-review/index.html) from a local checkout. The [Arrange comparison](../docs/native-design/build-review/arrange-comparison.jpg) also previews on GitHub. Each capture identifies its runtime. |

## Run the shared tests

Use Node.js 22.11 or later. From `mobile/`, run the following commands.

```sh
npm ci
npm run typecheck
npm test
```

For native builds, follow the platform instructions above. Android generates the installable APK and unsigned AAB locally. Apple simulator tests require full Xcode, CocoaPods and an installed iOS runtime.
