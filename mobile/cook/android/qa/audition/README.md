# Final sampler audition

The separate instrumentation app controls the mounted TapeCut UI on a dedicated test AVD. It requires the generated Night bus Station.wav source, start 03.000, end 06.000, and Loop selection off. It activates Preview, timestamps both the active Pause preview button and the natural return to Preview in device uptime, and keeps the exact range intact. Android AAudio log entries and a live output-mixer snapshot are collected alongside the UI result. No microphone is used.

```sh
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk TAPECUT_QA_RECORD=1 \
  bash mobile/cook/android/qa/audition/run.sh emulator-5554 mobile/cook/android/qa/audition/outputs
```

Set `TAPECUT_QA_RECORD=1` only on an emulator showing the generated TapeCut fixture. The optional emulator-console WebM is display/audio-output capture from the virtual device. A guest shell `screenrecord` captures the display with no audio. [Emulator recording](https://developer.android.com/studio/run/emulator-record-screen) and [ADB screenrecord limitations](https://developer.android.com/tools/adb).

## Final APK measurement

On the API 37 emulator, the installed APK SHA-256 was `798fe773ec0b920cfc7c9fc5966f0943d6e1cbd50f0ec3eba819959f537dd80a`. For the 03.000–06.000 selection, Pause preview appeared 184 ms after activation and Preview returned naturally after 3,336 ms. One Android AAudio stream opened on the 48 kHz output mixer and ran for 3.086 seconds between the native start and stop requests. The sampler retained the original start and end. [Timed UI log](outputs/probe.txt), [native stream log](outputs/aaudio.txt), and [restored Preview control](outputs/preview-returned.png).

The emulator-console recording carried a nonzero stereo Vorbis speaker mix at 44.1 kHz. When decoded to PCM16, its peak was 286 LSB and the measured nonzero signal above 16 LSB spanned 0.828–2.451 seconds of the capture. The recording demonstrates loopback signal, and the UI and AAudio logs measure playback through completion. Physical output, latency and volume were outside this emulator check. [Loopback recording](outputs/night-bus-preview.webm) and [analysis](outputs/measurement.txt).

## Public Night bus export

On the final APK, Save file transferred the ready Night bus MP3 from TapeCut to Android’s Downloads document provider. The retained 289,152-byte file is MPEG Layer III, 48 kHz stereo, 192 kbps, with a duration of 12.000 seconds. FFmpeg gapless decode returned 576,000 frames with a 26,497 LSB PCM16 peak. The SHA-256 was `709a12565009ec27341994862bb9da87b074df8a970a26c9a083a7dcd9f56918`. [Saved MP3](<outputs/Night bus.mp3>), [receipt](outputs/night-bus-mp3-saved.png), and [verification](outputs/night-bus-mp3.txt).

## Portable Night bus project and native WAV parity

Export project from the Night bus project menu created a v1 archive, then Save file wrote it through the Android Downloads provider. ZIP CRCs, original media SHA-256 and lengths, project references, and clip bounds passed. The portable project has three sources, three tracks and three clips, with a 576,000-frame arrangement and a null loop. The editor reopened with the playhead at 00:06.000. Playhead, viewport, and source-selection state are absent from the portable manifest. [Saved project](<outputs/Night bus.tapecut>), [provider receipt](outputs/night-bus-project-saved.png), and [manifest audit](outputs/night-bus-project-audit.txt).

The production Apple host accepted that Android bundle and rendered it. A fresh normalized Night bus WAV from the final Android APK was saved through the real document provider and matched the Apple host WAV byte for byte. Both are 2,304,044 bytes, 48 kHz stereo PCM16, 576,000 frames and 12.000 seconds. SHA-256 for each is `68c8322b47f26588ae573d081a6726e8612c45c1d94653112b2060fb08357221`. The audio comparison files remain in temporary local test storage. Android was returned to Projects. [WAV parity receipt](outputs/night-bus-wav-parity.txt).

## Actual Catalyst archive on Android

Imported the Mac Catalyst-produced `Apple-first-cut.tapecut` through Android’s system document picker on API 36. TapeCut showed Call on Voice starting at 00:06.000 for 00:03.000 with Station.wav. The in-app normalized WAV completed and saved through the document provider. It has 432,000 stereo frames at 48 kHz, starts the clip at the expected frame, and samples the expected original range. The maximum PCM error against the known signal was 1.48 LSB with −1 dBFS normalization and dither. Its bytes match both the previously retained Android WAV and the production Apple host reference. [Arrangement](catalyst-android-arrange.png), [saved result](catalyst-android-saved.png), and [audio result](catalyst-android-audio.txt).
