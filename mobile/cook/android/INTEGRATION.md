# Android integration

Worktree is the shared TapeCut checkout. The React Native application registration is TapeCut. Android application ID and Kotlin package are com.tapecut. MainApplication installs TapeCutPackage. React Native 0.85.3 TurboModule TapeCutNative exposes execute(action, payloadJSON) as Promise<string>. The action and result schema is in ../ios/INTEGRATION.md. Mobile manifests and JS belong to the iOS team.

The project clock is 48,000 integer stereo frames per second with inclusive start and exclusive end, including on the bridge. The native mixer consumes stereo float32. The source reader converts supported original PCM on demand. Source selection uses unity clip, track and master gain. Export normalization and ceiling settings still apply. Arrangement playback and render consume one revision's clips, gains and mute/solo decisions. Owned originals are copied immediately from provider URIs. Completed exports are retained across system share and save cancellation.

Android provides system file and video pickers, owned content-URI import, MediaExtractor/MediaCodec decode, native output with audio focus, PCM16 WAV and gapless CBR MP3 export, SAF Save, Android Sharesheet and portable projects. Query capabilities before enabling optional features. Opening a saved project restores a stopped transport.

Portable exchange uses packages/project-format/README.md and the manifest in native design §15. Both teams can use packages/audio-fixtures/generate.py for a deterministic ZIP_STORED .tapecut and PCM16 WAV. Loop keys in the portable JSON are startFrames/endFrames. Source handles in the shared JS state are private UUIDs. Android remaps imported handles.

Minimum SDK 29 and target SDK 36. The device matrix includes Android 10, Android 16 with 16 KiB pages, Android 17 and an emulated Pixel Fold.

### Android build and emulator

Use JDK 17 for `JAVA_HOME` with the React Native Gradle 9.3.1 wrapper. Install SDK Platform 36, Build-Tools 36.0.0 and 35.0.0, NDK 27.1.12297006, and CMake 3.22.1 under `ANDROID_HOME`. Build-Tools 35.0.0 is requested by the autolinked libraries. Use an Android 10 or later device. The ARM64 Android 17 emulator on the implementation workstation boots as `emulator-5554` with 4 KiB memory pages.

From `mobile/` install dependencies with `npm ci` and run `npm start -- --host 127.0.0.1` in a separate terminal. Build and launch from the same directory with:

```sh
adb -s emulator-5554 reverse tcp:8081 tcp:8081
cd android
./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a
adb -s emulator-5554 install -r app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5554 shell am start -n com.tapecut/.MainActivity
```

Use the connected device's ABI for `reactNativeArchitectures`, or omit the override to build all configured ABIs. Release assembly embeds the JavaScript bundle and requires release signing for distribution.

For a local build that runs without Metro, use `./gradlew :app:assembleOffline -PreactNativeArchitectures=arm64-v8a` from `mobile/android/`. Install `app/build/outputs/apk/offline/app-offline.apk` on the selected device. This is a release-like build with the JavaScript bundle embedded and a local debug signature for test installs.

The second local test emulator is `TapeCut_API36_16k` at `emulator-5556`. It runs API 36 with an actual 16,384-byte page size. Both ARM64 APKs passed `zipalign -c -P 16 -v 4`, and all 16 packaged native libraries had 0x4000 alignment on every ELF load segment, including Oboe, Hermes and the MP3 encoder. The offline APK's merged manifest does not request Internet permission.

On the API 36 emulator in airplane mode with the Metro reverse removed, the offline APK cold-launched to Projects, created the bundled Night bus demo, played from 6 to 12 seconds, rendered MP3, and saved through Android's document provider. The file in Downloads was 289,152 bytes. FFprobe reported 48 kHz stereo MP3 at 192 kbps and 12.000 seconds. FFmpeg decoded 576,000 stereo frames. Captures are `stills/16k-offline-projects.png`, `stills/16k-offline-arrange.png` and `stills/16k-offline-mp3.png`.

The portable C audio header is packages/native-audio/include/tapecut_renderer.h. Build the C++ sources in packages/native-audio/src for both platforms. Up to 1,024 stereo frames per render block, with caller-supplied PCM reader. WAV exposes a target ceiling and cancellation callback. The optional encoder in packages/native-audio/mp3 takes two owned-by-caller seekable file descriptors and a prepared PCM16 WAV, returns a gapless-tagged 48 kHz stereo MP3. Apple can use the same encoder through encoder.h and link libmp3lame. The archive contains encoder 4.0 and its source license.

The Android singleTask activity accepts warm and cold incoming intents. Native staging copies granted URIs immediately. Poll incoming while active, attach the prepared result and receipt in one repository transaction, then call dismissIncoming. Retry returns the same prepared IDs.

Export recovery matches the immutable job configuration and media identities. Keep pendingExport.jobId on resume. When job reports canResumeWav, offer Resume WAV export using the captured revision. MP3 restarts encoding after interruption. Discard invokes cancel with the saved jobId to release working files.

Cook scores, earlier visual feedback and fixes are recorded in [the round ledger](ROUNDS.md).

### Renderer meter ABI and durable incoming handoff · 10:43 UTC

The shared renderer exposes `tapecut_mix_with_meters` in `packages/native-audio/include/tapecut_renderer.h`. It takes the existing block window and output, followed by a caller-owned stereo peak buffer, track count and scratch buffer. Allocate 2 floats per track for peaks and 2 × frames × tracks floats for scratch outside the callback. Peaks include each track's summed clips and track/master gain. Android publishes measured results while playing. The ordinary mix entry point remains available.

Android now retains incoming content and its prepared IDs until the shared repository explicitly acknowledges a successful commit using dismissIncoming. Portable v1 caps align with the Apple reader at 252 assets/sources, 128 tracks, 4096 clips and container stream indices 0–255.

### Shared shell observations · 10:48 UTC

API 37 at actual 200% Android font scale: Start/End selectors and named boundary increment/decrement work. Start moved 00:03.000 → 00:03.010 and back, and scrolling revealed Preview above the pinned Add button. The fresh critic measured waveform + overview taking ~34% of the initial content height, so Preview is initially below the fold. Compact those diagrams at large text if feasible. In compact landscape, Export ends near x=1580 of 2274 safe pixels, leaving 694 px beyond the button. Right-align the header actions; preserve the bottom editing group. In Mix, the unity tick should have a fixed readable 0 dB label independent of the current numeric gain. Adaptive controls are scrollable at expanded 2208×1840 / 420 dpi. This display override has no hardware hinge.

Android now implements the waveformTiles/cancelWaveformTiles actions for bounded visible waveform detail, based on actual decoded PCM and a cancellable worker. The retained device probe compares full and partial zoom tiles against the original PCM values.

### System export continuation and folding regions · 10:52 UTC

Android reports a live job field `backgroundActive` only while its API 35+ mediaProcessing foreground service has started. The rendering screen can poll job and use “You can switch apps while this export runs.” when true; retain the existing keep-open message otherwise. Service notifications use generic text, progress, cancel, and a link back to TapeCut. A timeout retains the latest checkpoint; explicit cancel discards partial output.

Android now returns `capabilities.windowLayout: true`. Read `windowLayout {}` on mount and on React Native DeviceEventEmitter event `TapeCutWindowLayoutChanged`. Response is `{hinge:null}` or `{hinge:{left,top,right,bottom,orientation:"vertical"|"horizontal",separating:boolean}}` in window-local dp. AndroidX reports a zero-width separating fold on some devices; clear that seam as well. The shared editor should size its panes to the returned usable regions for a real fold. The standard AVD reports no separating fold.

The native completed export receipt now includes appliedGain (linear amplitude) and up to 128 actual stereo peak bins from the rendered PCM master, including pre-encoding peaks for MP3. The shared ready screen can show the waveform for either platform. Surface the measured gain as 20 × log10(appliedGain) dB when present.

### Shared verification

The shared repository and session tests passed (8 tests), and TypeScript passed after the shared team corrected an import in Timeline. The provider, native recovery, Apple exchange and Android device checks have reproducible harnesses and evidence under [qa](qa/README.md) and [qa/devices](qa/devices/README.md).

### Stereo meter and route receipts · 11:06 UTC

Transport retains peak and trackPeaks scalar values for existing callers. It also returns stereoPeak: [L,R] and trackStereoPeaks: {trackId:[L,R]} with measured independent 50 ms channel peaks. On empty/paused outputs use zero; the uncapped per-channel values can drive clip latches. The shared Mix view currently paints both columns from one scalar. Please consume the two-channel fields where present. monotonicMs corresponds to the frame observation. Audio focus loss and the noisy-route broadcast pause and provide an actionable transport message. The internal outputHealth action returns the actual backend, driver underrun count where available and written frames, and does not persist user data.

### Android corpus, delayed peaks and notification controls · 11:19 UTC

The Android decoder returned exactly 144,000 project frames for the common VBR MP3 impulse fixture. Its three peaks occurred at frames 4,800, 72,000 and 143,520. Android uses the existing decoder timing for that fixture. The Android module now implements sourceMetadata and the preparing/ready/failed peak protocol for supported seekable AAC. The first and last windows must decode before the fast path is selected. Device-level qualification is ongoing.

TapeCut declares Android's optional POST_NOTIFICATIONS permission. The shared shell can explain and request it when the user explicitly enables task notifications or background listening. Startup should remain prompt-free. Denial leaves native playback, foreground export and API 35+ service obligations intact; when notification access is denied Android controls which service UI is visible. The manifest limits mediaProcessing service component availability to API 35+.

### Sampler selection paint · 11:25 UTC

On the Android API 37 screen `compare/r04/night-bus-sampler.jpg`, the visible handles, numeric fields, and wash correctly show 3–6 s, but the cream waveform retains the previous 0–10 s dynamic SVG clip until remount. The matching color change is wrong on both charts. Android's RN SVG consumer caches its clip path. In `SourceWave`, key the clipped Path (or a remounted SVG/Defs group) by the actual range and viewport, or draw just the selected path geometry. Give the playhead a distinct cap. These changes belong to the shared shell. The fresh motion reviewer confirmed that the real playhead advances only within the chosen 3–6 s range. Arrange still has a large empty area below Overview and its Export button sits left of the right content edge.

### Final Android comparison · 11:40 UTC

The full-resolution Night bus files, actual device identity and SHA-256 values are in [the Android capture set](stills/final/README.md). The latest fresh critic rated portrait Mix lowest. Its track-gain hit area measures 292 physical pixels, about 111 dp on the 420 dpi phone, with a shorter visual rail; a second fader row would provide more travel. Android exposes independent per-channel meters. System media Play/Pause now preserves the applied project revision and committed loop. The explicit Stop, project switch and sampler actions clear remote ownership. The API 36 locked-media test passed.

Earlier APK `2e0d83720a9a`, API 36, isolated Android user with 50 local projects. 12 process-cold samples measured Projects visible p95 1.991 s and populated Night bus open p95 444 ms. Actual pinch/pan changed the timeline's ruler. Android HWUI reported 20/124 pinch frames and 25/119 pan frames missing deadlines. This emulator trace exceeds the proposed 5% budget. The remaining work is to profile the shared Timeline/Wave renderer and repeat on a physical minimum-tier device. See [performance evidence](qa/performance/).

The verified four-ABI APK and unsigned AAB are linked from [the Android handoff](HANDOFF.md). The final installed Android package has SHA-256 `798fe773ec0b920cfc7c9fc5966f0943d6e1cbd50f0ec3eba819959f537dd80a`. The final five captures show Projects, Arrange, Sampler, Mix and whole-project Export. Tests use the device with the installed offline bundle and do not require a Metro server. Generated fixture archives and original media stay local.

### Final audio integration

Native Stop now invalidates in-flight AAC page decoding. Each set of stereo track meters carries the revision and frame interval of the submitted PCM. Remote Play uses a separate transport queue, and a timed-out resume requires another explicit Play. In the release APK the Android sampler returned to its paused 3–6 s state 3.336 s after activation. [Audio probe](qa/audition/outputs/measurement.txt) · [Native review fixes](qa/performance/audio-review-798fe773.log)


## Android control and MP3 follow-up

Android 0.1.1 adds an indexed MP3 reader that reports project frames on the same 48 kHz clock. Android host probes for a one-hour 44.1 kHz CBR and a one-hour 48 kHz VBR file both reported 172,800,000 frames and recovered the 739 Hz tail marker at a distant half-second window. Both produced 370 rising zero crossings in the selected 24,000 frames. The Apple production host decoder agreed on both durations and the CBR marker. Its 48 kHz VBR tail yielded 335 crossings. Cross-platform signal agreement at that offset remains open. Current Android APK identity and end-to-end evidence belong to [the control-fix verification](qa/control-fixes/).

The four-ABI Android 0.1.1 (2) installer is SHA-256 `317f67e4388f7fb87d211f3fd83ac61333f85f717bc1db011b3e882bb80a5527`. ARM64 staging used `df1c657acf35b502f141090b0cc3c7fe969bd81b6664b17547fc311b8b821099` and has byte-identical ARM64 native libraries, DEX and bundled JS. Changes cover touch trimming, native playback command ordering, indexed MP3 original reads, progressive overview peaks and high-resolution visible waveform tiles. The Android 10 ARM64 emulator imported a one-hour 44.1 kHz VBR MP3, auditioned its last two seconds, placed its last ten seconds and saved the expected 480,000 stereo frames with the correct tail marker. The [new five-screen Night bus capture set](stills/0.1.1/README.md) comes from the installed universal 0.1.1 build. The prior gallery retains its original 0.1.0 build identity. [Current installer and verification](HANDOFF.md)

## Trust the Process · Android 0.1.2

The unchanged `demo` bridge action returns five ordinary source records in numeric filename order. Gradle bundles the files from `public/demo/trust-the-process/`, and `TapeCutStorage.store` imports the original bytes under new library IDs. All five have 3,072,000 stereo frames on the project clock. The shared TypeScript score controls clip placement, track gains and fades. The installed four-ABI APK's SHA-256 is `83e78fd04a2ab06895c6ed5b42d00ae38d0ceaa4b0da7922e21e8f238869ccdb` for source revision `5ab7e830a50d344ab2941cd108be46922ad6421f`. [Build and audio receipts](qa/trust-build/README.md)
