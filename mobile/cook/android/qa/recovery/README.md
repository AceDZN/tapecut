# Android recovery and concurrency probe

Run on a dedicated Android emulator or test device with a debug-signed TapeCut APK. The probe uses the app's device-protected storage on the test target. TapeCut's normal project storage uses separate credential-protected storage. Installing the APK replaces the installed code on the selected target. The probe deliberately terminates TapeCut while it writes WAV and MP3 output.

```sh
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk \
  mobile/cook/android/qa/recovery/run.sh emulator-5556 \
  mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

The probe calls the actual TapeCut TurboModule and checks SQLite fallback after checksum and project validation failures, matching-hash source relink after lost bytes and metadata, cold-start source cleanup with snapshot and sharing protections, WAV checkpoint recovery, MP3 restart from a completed WAV, byte parity with uninterrupted exports, audition during rendering, cache pinning, retry idempotency, and cancellation through a joined job ID. The relink probe supplies the selected bytes directly to the native relinker. Test Android’s document picker separately. A completed run removes the device-protected fixtures. Run with the bundled offline APK if Metro is unavailable. The tested emulator image is API 36 with 16 KiB pages.

Set `TAPECUT_CODECS=true` to decode the generated 44.1 kHz MP3 impulse corpus and check the duration and all three resampled marker positions. Set `TAPECUT_PLAYBACK_SECONDS=900` for a real-time 15-minute run of the four-track Standard study project. This variant generates two stereo sources and 40 clips, exports WAV and MP3 through the native renderer, loops the arrangement through the actual system audio stream, and reports backend, written frames, platform underruns and sampled process PSS. The APK must be debug-signed for instrumentation even when its React Native JavaScript and native libraries use release settings. These measurements describe the emulator or device on which the command ran.

## Remote arrangement playback

Use a dedicated emulator without a PIN or pattern. The remote phase temporarily enables an existing disabled lock screen, restores its state after the run, and sends real Android media key events while the display is off and Keyguard is locked. It checks live applied revisions, committed versus provisional paused updates, loop and playhead ownership, paused foreground-service shutdown, locked remote Play and promotion, explicit Stop, project changes, sampler foreground-only behavior, and user opt-in.

```sh
TAPECUT_PROBE_MODE=remote JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk \
  mobile/cook/android/qa/recovery/run.sh emulator-5556 \
  mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

The API 36 16 KiB emulator passed both a normal offline-app media-key run and the instrumented ownership checks. The harness drops its temporary shell permission immediately after discovering the MediaSession, so audio focus is tested under the installed app’s ordinary identity. [Recorded session and result](remote-api36.log)

The MP3 corpus mode also encodes a 31,871-frame interval at 128, 192, 256 and 320 kbps. Each completed file is reopened from its durable job, decoded with the Android media codec and checked for the same audible frame count. Set `TAPECUT_STRESS=true` for the eight-track, 128-clip, ten-minute project with a one-hour PCM original. The probe renders three seconds of 32 independently positioned voices, compares each interior stereo sample to a known sum, then measures real looping native output for 20 seconds. The generator uses about 346 MB of temporary host storage and the device needs room to stage and retain the original during import.

Set `TAPECUT_AUDIO_REVIEW=true` to import a generated 98-second AAC, start 32 cold seek windows, interrupt them, and check the following audible source advances. The phase also checks that live mute and the reported track meter reach the same presented revision. The output reports three observed stop-to-advance intervals. `TAPECUT_PROBE_MODE=remote` exercises accepted Android media keys and the paused retry state with general I/O and a source preparation lock held separately.

## Bundled demo integration

Run with `TAPECUT_PROBE_MODE=demo` to check the actual demo bridge, SQLite recovery, exact waveform tiles and missing-original relinking. The demo probe requires five distinct native source IDs, their exact filenames, 64-second stereo frame counts, seekable MP3 metadata, and durable bytes matching the recorded hashes. The waveform probe imports an independent generated PCM fixture so it can compare every reported peak to the source samples.
