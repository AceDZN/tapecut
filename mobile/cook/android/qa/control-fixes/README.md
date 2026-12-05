# Android editing controls QA

Runtime is on the dedicated Android 10 API 29 ARM64 AVD with a 432 × 960 dp test display. The retained API 36 AVD twice failed to finish Android boot under host memory pressure, before app testing. Its profile and data were preserved. [Boot observations](boot.txt).

## Original APK

Tested the frozen 798fe773 release APK. A fresh project imported the generated 10-second ControlTen.wav through Android Files. The initial sampler exposed both edge controls and the full 0–10-second range. After placing the full clip, ordinary arrangement play advanced to 00:00.594, paused at 00:02.533 and resumed past 00:03.086. The simple transport failure did not reproduce in that run. [Sampler](baseline-sampler.png), [play](baseline-ten-playing.png), [pause](baseline-ten-paused.png), [resume](baseline-ten-replayed.png).

A real wide-clip end drag shrank the source range to 00:03.353, making the clip 92 dp wide. Both orange side bars remained visible. Dragging left from the right bar and right from the left bar did not change either boundary. The narrow clip exposed no trim actions in Android’s hierarchy. Playback requested from the old 00:10.000 playhead returned to the new arrangement start and advanced. [Visible bars](baseline-narrow-before.png), [range after both drags](baseline-narrow-after.txt), [restart](baseline-play-beyond-end.png).

In a separate old-build project, the real system Downloads picker returned the 44.1 kHz VBR one-hour MP3. The final bounded capture (15.501–15.657 s after the Android input command returned) still showed “Reading audio · 10%” and no sampler or waveform. The picker tap command itself took 1.729 s. The test cancelled that item rather than waiting for its full-source decode. An hour of 48 kHz stereo float PCM would occupy 1.382 GB, before temporary decode storage. [Capture](baseline-hour-reading.png), [timing record](baseline-hour-times.tsv).

## ARM64 candidate df1c657acf35

The editing instrumentation dispatched real sampler gestures and read Start 1.314 s and End 8.298 s, but the start gesture settled at 1.383 s before placement. Its strict duration assertion caught that difference between the live reading and committed clip. The subsequent manual run used only settled values. A real end drag yielded a 90-dp, 3.253 s clip. Dragging the narrow right grip shortened it to 2.745 s. Dragging the narrow left grip then advanced its timeline start to 0.508 s, advanced its source start from 1.383 s to 1.891 s, and shortened its duration to 2.238 s. One Undo restored 2.745 s. Arrange paused at 0.314 s and resumed to 0.689 s. [Settled device hierarchy](candidate-arrange.txt), [narrow clip](candidate-narrow.png).

## One-hour compressed MP3

The 14,333,718-byte 44.1 kHz stereo VBR fixture arrived via Android's Files picker. The listing was populated in the capture ending 0.480 s after the Files tap command returned (0.608 s including command overhead). From selecting the actual file, the first capture of the populated waveform finished at 0.700 s (0.880 s including the selection command), versus no waveform at 15.657 s once the original-build tap command had returned. These are capture intervals, not precise paint timestamps or standalone MP3 header-scan timing. [Picker timings](candidate-picker-times.tsv), [waveform timings](candidate-hour-times.tsv), [first waveform](candidate-hour-first-waveform.png).

Exact 59:58.000–60:00.000 source preview advanced its cursor and naturally completed. The AAudio stream started successfully, then the actual AudioTrack recorded 96,000 delivered frames. This headless emulator did not verify speaker audibility. [Playing near the hour](candidate-hour-preview.png), [timings](candidate-hour-preview-times.tsv), [native audio receipt](candidate-hour-preview-native.txt).

An exact 59:50.000–60:00.000 source range was added at 0 in Arrange. Real Play advanced to 0.469 s, Pause held at 0.708 s, and Play resumed to 1.265 s. Export Audio → WAV → Save file went through Android Downloads and wrote 480,000 stereo PCM16 frames at 48 kHz. The saved output measured a clear 283 Hz tone at 7.25 s and a clear 739 Hz tone at 8.25 and 9.25 s, confirming the tail seek actually selected the intended audio. [Play](candidate-hour-arrange-playing.png), [pause](candidate-hour-arrange-pause.png), [hold](candidate-hour-arrange-hold.png), [resume](candidate-hour-arrange-resume.png), [export receipt](candidate-hour-export-ready.png), [SHA and spectral proof](candidate-hour-wav-proof.txt).

The final universal APK 317f67e4388f was installed without clearing app data, and the Android PM took the emulator on the fresh ControlTen.wav sampler for the corrected automation and additional corpus. [Universal test starting state](final-harness-start.png).


## Installed universal 0.1.1

The installed base APK matched the retained four-ABI APK byte for byte. In the fresh 10-second source the sampler drags selected 1.383–8.298 s. After placement, the right grip shortened the clip to 4.878 s and lengthened it to 6.131 s. The left grip shortened it to 5.035 s and lengthened it to 5.818 s. One Undo restored 5.035 s. Playback paused at 0.852 s, held there, and resumed beyond that point. [Installed digest](final-installed.txt) · [Touch test](final-editing.txt) · [Build audit](universal-build.txt)

Two more one-hour fixtures exercised the installed native library. A 44.1 kHz constant-bitrate file (43.2 MB) and a 48 kHz variable-bitrate file (14.4 MB) each resolved to 172,800,000 project frames. Both played, sought from head to tail and back, and exported the expected 24,000-frame late tone without writing a decoded PCM cache. After earlier seeks and playback the overview poll observed a real prefix in about 50 ms and complete peaks after about 2 s. These timings begin at the poll, after import. The independent picker-to-waveform timing above measures the user interaction. [Native results](hour-native.txt)

The broader codec suite also exposed a separate Android 10 AAC-in-MP4 duration discrepancy. Its 0.800 s fixture yielded 39,010 project frames instead of 38,400. Its assertion remains active in the full suite. The MP3-only probe can be repeated with `TAPECUT_MP3_ONLY=true TAPECUT_ANDROID_VARIANT=offline bash packages/native-audio/tests/android/run.sh emulator-5556` after installing the matching signed APK and compiling its Kotlin sources. [AAC observation](api29-aac-probe.txt)
