# TapeCut for Android

The offline APK contains the bundled React Native application and runs without Metro. Android uses `TapeCut` as its registered component and `TapeCutNative.execute` as its native boundary. Sources, clips and transport positions use signed integer frames on a 48,000 Hz clock, with exclusive range ends. Android and Apple use the same C++ mixer, WAV renderer and portable project format.

## Android 0.1.2 · Trust the Process

Try a demo opens a 64-second project with five original MP3s, five editable tracks and fifteen clips. The offline universal APK is `mobile/cook/android/artifacts/TapeCut-0.1.2-offline-universal-83e78fd04a2a.apk` in the verification checkout. Its SHA-256 is `83e78fd04a2ab06895c6ed5b42d00ae38d0ceaa4b0da7922e21e8f238869ccdb`. Production inputs match `5ab7e830a50d344ab2941cd108be46922ad6421f`. [Package identity and reproduction](qa/trust-build/README.md)

The Android Downloads provider saved all 3,072,000 stereo frames. Against the independent reference mix of the five checked-in stems, correlation was 0.9999999925 and relative RMS error was 0.00012268. [Measured output](qa/trust-build/wav-reference.json)

The six raw phone captures are Projects, Arrange, Sampler, the selected clip after placement, Mix and rendered Export ready. The main Sampler shows Verse at 8–24 s. The placed vocal clip is selected at 6–9 s on the timeline. The 8–11 s source range and the pre-confirmation sheet are supplemental. The Android 10 emulator restored the paused 15.237 s playhead after process death. A 3.000 s vocal slice could be placed and removed with one Undo. [Current phone gallery](stills/trust-demo/README.md) · [Demo tests](qa/trust-demo/README.md)

On the same APK, the short-file touchscreen regression passed four trim directions, Undo and pause/resume. The one-hour MP3 previewed and exported its last ten seconds with the expected tone change at frame 384,000. Two consecutive unattended replays passed through the system picker and Downloads save, with 480,000 frames delivered to AudioTrack. [Unattended result](qa/trust-build/automation-replay.txt) Native tests passed for seekable one-hour CBR and VBR files, demo import, SQLite recovery, waveform tiles and relinking. [Control regression](qa/trust-regression/README.md) · [Native results](qa/trust-build/native-demo.txt)

## Android 0.1.1 control and waveform update

The verification checkout retains the universal APK at `mobile/cook/android/artifacts/TapeCut-0.1.1-offline-universal-317f67e4388f.apk`. Use the Gradle command below to build it in another checkout. Its SHA-256 is `317f67e4388f7fb87d211f3fd83ac61333f85f717bc1db011b3e882bb80a5527`. Version code 2 uses the same local signing certificate as version code 1. Installing the update over the previous build preserved the test projects. The ARM64 test APK and the universal APK contain identical Java/Kotlin bytecode, Hermes bundle and ARM64 libraries. [Build audit](qa/control-fixes/universal-build.txt)

Tap a clip in Arrange and drag either side grip inward to shorten it or outward to restore source audio. Sampler opens long recordings around the selection. Tap the full-file overview to move to another part of the recording, then use **Select visible range** to cut there. Indexed MP3 playback and export can seek directly to distant audio while the full waveform fills in. Pause preserves the current playback position.

On an Android 10 ARM64 phone emulator, a generated one-hour stereo VBR MP3 opened through the system file picker with real waveform data visible within 0.88 s of the selection tap. The editor previewed the final two seconds, then placed the final ten seconds into a project. The playhead paused at 0.708 s, held, and resumed. The WAV saved through Android Downloads had exactly 480,000 stereo frames and contained the expected change from 283 Hz to 739 Hz eight seconds into the export. This timing comes from one local emulator import of a 14.3 MB fixture. Physical-phone timing is unmeasured. [Test evidence](qa/control-fixes/README.md)

On the installed universal build, touchscreen drags shortened and lengthened a placed clip from both ends, Undo restored its previous length, and the paused playhead held before resuming. Two additional one-hour CBR/VBR fixtures passed native playback, far-seek render and waveform checks. The broader API 29 test found a separate AAC-in-MP4 duration discrepancy of 610 frames on a 0.8 s fixture. [Touch results](qa/control-fixes/final-editing.txt) · [MP3 results](qa/control-fixes/hour-native.txt) · [AAC observation](qa/control-fixes/api29-aac-probe.txt)

The 0.1.1 gallery shows Projects, populated Arrange, a three-second Sampler selection, Mix and Export from the installed 0.1.1 universal APK. [Five Night bus screens](stills/0.1.1/README.md)

The Android 0.1.1 implementation is commit `0e0e891` on `fix/android-audio-editing`. Its base is the iPhone gallery revision `d0f2f9b` on `feat/native-apps`. The APK digest above identifies the tested Android binary.

## Original 0.1.0 builds

| Artifact | Identity |
| --- | --- |
| `TapeCut-0.1.0-offline-universal-798fe773ec0b.apk` | `com.tapecut` 0.1.0 (1), debug-signed release configuration. SHA-256 `798fe773ec0b920cfc7c9fc5966f0943d6e1cbd50f0ec3eba819959f537dd80a` |
| `TapeCut-0.1.0-release-unsigned-e2922ffb447e.aab` | SHA-256 `e2922ffb447eef87d22a2e3661f8c4e1f1c3cdcd8481f36d90ff8b991da3b467` |

The hashes identify the tested local builds. The verification checkout retains both files in `mobile/cook/android/artifacts/`. Reviewers can generate the APK and AAB with the Gradle commands below. The APK and AAB have identical bundled Hermes bytecode and 16 native libraries for each of four ABIs. Both 64-bit ABIs have 16 KiB alignment for every ELF load segment. The four APK splits produced from the AAB pass Android's 16 KiB ZIP alignment check. Neither package requests Internet, microphone, camera or broad storage access. The build targets API 36 and supports API 29 onward. [Final artifact audit](qa/release/final-audit.log)

From `mobile/`, run `npm ci`. From `mobile/android/`, set `ANDROID_HOME` to an SDK with platform and build tools 36, CMake 3.22.1 and NDK 27.1.12297006. Set `JAVA_HOME` to JDK 17. Run `./gradlew :app:assembleOffline :app:bundleRelease :app:lintOffline -PreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64`. Install with `adb -s DEVICE install -r PATH_TO_APK`. React Native 0.85.3, JavaScript and iOS integration notes are in the [shared contract](../ios/INTEGRATION.md).

## Try the tested project

Open [Night bus.tapecut](qa/audition/outputs/Night%20bus.tapecut) using Import project to load the same 12-second, three-track arrangement shown below. The archive contains three original source WAVs and three clips. Each import creates an independent project. To reproduce the sampler capture, open Station.wav and enter Start 00:03.000 and End 00:06.000. The portable format carries arrangement edits. The current sampler selection and playhead belong to the local editor session. The normalized WAV saved by Android matched the production Apple host render byte for byte across all 576,000 stereo frames. [Parity receipt](qa/audition/outputs/night-bus-wav-parity.txt) [Listen to the Android MP3 export](qa/audition/outputs/Night%20bus.mp3)

## Original 0.1.0 visual comparison

All five gallery captures below came from APK `798fe773ec0b` on Android 17/API 37. The separate [editing-control verification](qa/control-fixes/) covers the 0.1.1 update.

[Five-screen overview](compare/final/overview.jpg) · [Full-resolution PNGs, profile and hashes](stills/final/README.md)

| Screen | Raw capture | Approved reference alongside the app |
| --- | --- | --- |
| Projects | [Projects](stills/final/projects.png) | [R02](compare/final/projects.jpg) |
| Populated Arrange | [Night bus](stills/final/arrange.png) | [R09](compare/final/arrange.jpg) |
| Sampler | [Station.wav, 3–6 s](stills/final/sampler.png) | [R15](compare/final/sampler.jpg) |
| Mix | [Three tracks, transport paused](stills/final/mix.png) | [R20](compare/final/mix.jpg) |
| Export | [Ready, 192 kbps MP3](stills/final/export.png) | [R20](compare/final/export.jpg) |

The fresh final visual review scored the five screens 7–9 across composition, contrast, palette, surface and detail. It scored sampler motion 9/10 and verified the return to Preview in the final video frame. The largest differences from the boards were the vertical space above the pinned controls and the short portrait Mix faders. [Review scores and remaining differences](ROUNDS.md)

## Android verification

| Area | Observed result |
| --- | --- |
| Import and precision | System document picker copied generated WAV into immutable app storage. Exact 3–6 s audition/placement produced a 144,000-frame selection. Placing it at 6 s produced a 9 s project, with every interior sample within 1.48 PCM16 steps of the expected signal. Mute, solo, gain, Undo, Redo, process kill and cold reopen retained committed edits. [Rounds](ROUNDS.md) |
| Portable exchange | Android's exported archive preserved source bytes, checksums and frame offsets. Apple's production code on macOS imported it, returned an archive and rendered byte-identical PCM. Android reopened that archive through SAF. The actual Mac Catalyst app also wrote an archive that Android opened through SAF and rendered to 432,000 frames. That output matched both reference WAVs byte for byte. [Catalyst exchange](qa/audition/catalyst-android-audio.txt) Both sides retained AAC container stream 1 in MP4 and rejected an incorrect video stream index. [Cross-platform fixtures](qa/README.md) |
| Render, share and save | WAV and MP3 use the native renderer. An independent Sharesheet target read the temporary content URI. The system save provider completed a retry after a simulated provider write/close failure. Rendering continued after Home under a real mediaProcessing service. A real quota expiry preserved 1,251,328 WAV frames, and the same-job retry matched an uninterrupted 46,080,044-byte render. [Provider checks](qa/provider/README.md) · [Quota test](qa/fgs/README.md) |
| Persistence and recovery | SQLite retains the previous valid snapshot. A missing original could be relinked by hash and size. Undo, Trash, pending export and incoming receipts protect referenced media from reclamation. After actual process death on the final APK, the resumed 46,080,044-byte WAV and restarted 2,881,152-byte MP3 each matched a fresh render byte for byte. The same run passed SQLite recovery, relinking, cache protection, concurrency and locked remote transport. [Final recovery run](qa/performance/recovery-798fe773.log) · [Repeat the probe](qa/recovery/README.md) |
| Codecs | The VBR MP3 source decoded to 144,000 project frames, with impulses exactly at 4,800, 72,000 and 143,520. All four MP3 export rates preserved a non-packet-aligned 31,871-frame interval on reimport, and all four durable export receipts were reusable. [Final APK codec results](qa/recovery/codecs-api37-798fe773.txt) |
| Long media | A one-hour WAV was imported through SAF and its last second rendered to 48,000 stereo frames. For qualified 48 kHz mono/stereo AAC-LC in MP4 on verified API 36+ AOSP decoders, native import tests measured 229 ms for a one-hour original and no full disk PCM copy. A one-hour AAC also opened through the actual Android document picker, auditioned 3–6 s and exported a 48,000-frame final-second WAV containing its 739 Hz marker. Five minutes of seekable output differed from full decode by at most three PCM16 steps. Other compressed media and resampled sources can require full disk preparation. [Long-media tests](qa/long-audio/aac-seek.txt) |
| Playback and focus | Oboe uses AAudio with AudioTrack fallback. The user can opt into background music. A real system interruption paused playback. The locked media session resumed the committed project revision and loop, and explicit Stop cleared remote ownership. [System transport](qa/recovery/remote-api36.log) |
| Layout and accessibility | API 29 phone startup, real picker, render and save passed on an earlier build. The 16 KiB API 36 emulator ran native playback/export. The folding API 37 profile moved content around real OS-reported hinges in both orientations and retained state when folded. On the API 37 phone, stock TalkBack stayed bound while standard accessibility commands moved both sampler boundaries by 10 ms and restored them. The 200% font layout provided precise edits through labeled controls. [Device runs](qa/devices/README.md) · [TalkBack probe](qa/accessibility/README.md) |

Remote Play now prepares on a dedicated serial transport executor. A blocked provider no longer delays remote resume. When source preparation exceeds its time allowance, paused controls stay available and releasing the blocked source never silently resumes playback. Stop and focus loss cancel a cold AAC decode, and a track meter is published with its presented audio revision. On the new APK, cancelling 32 cold AAC offsets and advancing a new audible source took 327, 406 and 705 ms in three runs. [Cold AAC and meters](qa/performance/audio-review-798fe773.log) · [Transport contention](qa/recovery/remote-contention-api36.txt)

On the final API 37 phone build, the 3–6 s Station.wav audition requested AAudio Stop after 3.086 s. The mounted sampler returned to Preview 3.336 s after the input action and retained both boundaries. An emulator output recording contained a nonzero signal. The Android system save provider wrote the whole-project MP3. Its gapless decode produced exactly 576,000 stereo frames at 48 kHz, with a nonzero peak of 26,497 PCM16 steps. [Night bus MP3](qa/audition/outputs/Night%20bus.mp3) · [Saved file measurements](qa/audition/outputs/night-bus-mp3.txt) [Audition probe](qa/audition/outputs/probe.txt) · [Output measurement](qa/audition/outputs/measurement.txt) · [Display and sound recording](qa/audition/outputs/night-bus-preview.webm)

The generated standard fixture has four tracks, 40 clips, two stereo sources and a 60-second loop. The stress fixture has eight tracks, 128 clips, a ten-minute arrangement and 32 simultaneous source offsets. On the final APK, the three-second stress render completed in 238 ms and matched the mathematical sum of all 32 voices within 1.475 PCM16 steps. Over 20 seconds of real-time 32-voice playback, AAudio reported zero additional driver underruns across 970,496 submitted frames. Maximum sampled PSS was 115,274 KiB. [Final stress test](qa/performance/stress-798fe773.log) The decoder and renderer also passed host AddressSanitizer/UndefinedBehaviorSanitizer checks, including forced worker death during both WAV passes. All 16 shared repository/session tests and TypeScript checks passed. [Local test summary](qa/release/tests.txt)

On the final `798fe773ec0b` APK, AAudio played the standard four-track project for 902.424 s on the API 36 ARM64 emulator with 16 KiB pages. The driver reported zero additional underruns across 43,317,504 frames and all 15 checkpoints. Peak sampled process PSS was 121,553 KiB. The prior build also completed 903.192 s on the API 37 phone with zero additional underruns. [Final 16 KiB playback](qa/performance/playback-900s-798fe773.log) · [Prior API 37 playback](qa/performance/playback-900s-api37-2e0d8372.log)

On the earlier 2e0d83720a9a APK, a temporary Android profile held 50 local projects. Across 12 process-cold launches on API 36, p95 to visibly usable Projects was 1.991 s, and p95 to open the populated arrangement was 444 ms. The tested pan and pinch gestures changed the ruler, but 21.0% of pan frames and 16.1% of pinch frames missed their Android HWUI deadlines. Both exceed the proposed 5% target on this emulator. [Interaction trace](qa/performance/results.txt)

## Release checks still open

The emulator runs establish application behavior. Physical speaker, wired/USB and Bluetooth latency, AudioTrack fallback on an affected device, OEM power and transfer behavior, sustained thermal load and low-memory recovery on minimum-tier hardware need device testing. A complete human TalkBack/switch-navigation task, first-time usability study, verified cloud-provider matrix, store signing, store privacy declarations and release license review remain open. The OS quota and notification tests covered granted and denied access. Enabling ordinary export notifications currently uses Android Settings. The native module provides independent stereo meter values. The shared Mix still displays a single scalar in both columns. A live Android range change can leave the SVG waveform tint at its previous range until remount, while the handles, time fields, selection wash and rendered samples use the updated range. [Shared integration findings](INTEGRATION.md)
