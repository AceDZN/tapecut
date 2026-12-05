# Android APK performance observations

The current startup harness seeds Trust the Process through Try a demo. It opens five tracks, fifteen clips and five bundled MP3s. The historical results below retain the identity and size of the Night bus fixture used for those measurements.


The UI responsiveness and earlier audio stress measurements used universal APK SHA-256 `2e0d83720a9a903b2ecd9e08ca026154b267a74c8b54466ce34073966b3f6cd2`, verified against the installed base APK. Measurements ran on an ARM64 Android API 36 emulator with 16 KiB pages and a 60 Hz, 1,080 × 2,400 display.

## Projects and Arrange

A fresh temporary Android user started with an empty TapeCut library. The harness created 49 empty projects and one populated Night bus demo through the app. A separate scroll found 50 distinct project menu labels. Night bus had three tracks, three clips, and three generated source files.

| Measurement | Samples | Median | Indicative p95 |
| --- | ---: | ---: | ---: |
| Process-cold launch to a captured, usable Projects frame | 12 | 1,499 ms | 1,991 ms |
| Tap Night bus to a captured arrangement frame | 12 | 281.5 ms | 444 ms |

Cold launch starts before issuing Android's activity start command after a force-stop. The harness checks that the target control is enabled, finds the expected label through the accessibility tree, and takes a real screen capture whose matching bounds contain the rendered text. The interval includes polling and capture overhead. Android's filesystem cache stayed warm. The nearest-rank p95 is the maximum of these twelve samples.

See the [raw launch samples](startup.log), [50-project inventory](inventory.log), [Projects capture](projects-profile.png), and [Night bus capture](night-bus.png).

## Timeline pan and pinch

The harness injected actual one- and two-pointer touchscreen events. Four pans and four pinches changed the timeline ruler. An unmeasured pinch set the initial pan viewport. Android HWUI `gfxinfo framestats` supplied the frame deadlines and completion timestamps.

| Gesture | Valid frames | Missed app deadlines | p95 frame completion |
| --- | ---: | ---: | ---: |
| Pinch | 124 | 20 (16.1%) | 50.16 ms |
| Pan | 119 | 25 (21.0%) | 44.08 ms |

Frame completion is elapsed time since intended vsync. The parser counts a miss when `FrameCompleted` exceeds `FrameDeadline`. It excludes flagged or incomplete frames and deduplicates identical intended-vsync timestamps. The trace included the first pinch, which had 12 misses in 20 frames. These are app frame deadlines, and the test did not measure compositor presentation or physical-device refresh. Both gesture traces exceeded the proposed 5% budget in this emulator run. The small Night bus demo and emulator timing leave the physical-device performance gates open.

See the [raw frame samples](gestures.log) and [recomputed summary](results.txt).

## Repeat

Use the [harness builder](build_harness.sh) with JDK 17 and Android SDK Build-Tools 36.0.0. Install the generated helper alongside the exact TapeCut APK in a new, empty test user on a dedicated emulator, switch that user to the foreground, and run the modes in order.

```sh
adb -s emulator-5556 shell am instrument --user "$test_user" -w \
  -e user "$test_user" -e mode setup -e generated 49 com.tapecut.measure/.Measure
adb -s emulator-5556 shell am instrument --user "$test_user" -w \
  -e user "$test_user" -e mode inventory -e generated 49 com.tapecut.measure/.Measure
adb -s emulator-5556 shell am instrument --user "$test_user" -w \
  -e user "$test_user" -e mode sample -e samples 12 com.tapecut.measure/.Measure > startup.log
adb -s emulator-5556 shell am instrument --user "$test_user" -w \
  -e user "$test_user" -e mode gesture com.tapecut.measure/.Measure > gestures.log
python3 summarize.py startup.log gestures.log
```

Each instrumentation command should report `MEASUREMENT COMPLETE`. We switched back to owner user 0, removed the test user and helper, and verified restoration of the prior APK before the subsequent final-APK audio probes. See the [restore log](restore.log).

## Audio stress and recovery on APK 2e0d83720a9a

The stress probe ran on the same APK with the test user removed. It imported eight tracks, 128 clips, and a one-hour generated PCM source, rendered a three-second interval containing 32 simultaneous voices, and played the 32-voice arrangement for 20 seconds through AAudio.

| Run | Import | Render | Rendered frames | Maximum interior error | AAudio frames written | Underrun delta | Maximum sampled playback PSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [1](stress-final-1.log) | 2,334 ms | 255 ms | 144,000 | 1.475 PCM16 LSB | 970,496 | 0 | 118,554 KiB |
| [2](stress-final-2.log) | 2,406 ms | 279 ms | 144,000 | 1.475 PCM16 LSB | 970,496 | 0 | 118,964 KiB |
| [3](stress-final-3.log) | 2,253 ms | 247 ms | 144,000 | 1.475 PCM16 LSB | 970,496 | 0 | 119,878 KiB |

All stress runs passed preparation, render/playback validation, and cleanup with exit status 0. The [full recovery probe](recovery-final.log) also exited 0. It verified SQLite fallback, waveform tiles, relinking, protected-source cleanup, WAV and MP3 output byte parity after forced interruption and recovery, concurrent cancellation, and Android media keys. The [installed base APK at the end of those runs](audio-probe-device.log) matched the `2e0d83720a9a…` universal artifact.

## Audio validation on APK 798fe773ec0b

The updated immutable APK has SHA-256 `798fe773ec0b920cfc7c9fc5966f0943d6e1cbd50f0ec3eba819959f537dd80a`. On the API 36 emulator with 16 KiB pages, the [audio review probe](audio-review-798fe773.log) cancelled 32 cold AAC decode windows and advanced non-silent single-voice playback in 327, 406, and 705 ms. It also verified that a committed mute changed the presented revision and track meter together. Preparation, review, and cleanup all passed with exit status 0.

The [900-second standard playback probe](playback-900s-798fe773.log) used the four-track, 40-clip, 60-second Standard study. It rendered the complete WAV in 285 ms and the 192 kbps MP3 in 1,515 ms. AAudio wrote 43,317,504 frames over 902,424 ms of measured looping playback. The underrun counter stayed at 0 across all fifteen sampled intervals and at completion. Maximum sampled PSS was 121,553 KiB. Playback and cleanup passed with exit status 0.

The [32-voice repeat](stress-798fe773.log) imported the hour-long fixture in 2,514 ms and rendered exactly 144,000 stereo frames in 238 ms. Maximum interior error was 1.475 PCM16 LSB. The twenty-second AAudio playback wrote 970,496 frames with zero underruns and 115,274 KiB maximum sampled PSS. Preparation, stress, and cleanup passed with exit status 0. The [installed base APK hash](audio-probe-798fe773-device.log) matched the updated immutable file.

The [full recovery probe on the updated APK](recovery-798fe773.log) verified SQLite snapshot fallback, waveform tiles, matching-source relink, protected-source cleanup, WAV resume and MP3 restart with byte-identical outputs, concurrent export cancellation, and media-session controls. Remote Play completed while the general I/O executor was blocked. A source preparation timeout restored retryable controls and did not resume late when the source was released. Every phase, including cleanup, passed with exit status 0. The installed owner-user APK still matched SHA-256 `798fe773ec0b…`.
