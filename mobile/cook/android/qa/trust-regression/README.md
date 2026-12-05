# Android editing and long-source regression

The instrumentation opens new projects, chooses generated audio through Android's Files picker, and injects touches through the Android UI. The editing check uses a 10-second, 48 kHz mono PCM16 WAV. The long-source check uses a 3,600-second, 44.1 kHz stereo VBR MP3 with a 283 Hz tone up to 59:58 and a 739 Hz tone for the last two seconds. The output verifier checks the exact sample count, both frequencies, and the transition frame after Android Downloads saves the rendered selection.

## Verified on Android 10

Both cases ran on an ARM64 emulator with a 432 × 960 dp display. The installed 0.1.2 universal offline APK SHA-256 was `83e78fd04a2ab06895c6ed5b42d00ae38d0ceaa4b0da7922e21e8f238869ccdb`. [Installed APK and fixture hashes](build-and-fixtures.txt)

Sampler trim gestures selected 1.383–8.298 seconds of the WAV. Once placed, the right grip shortened the clip from 6.914 to 4.878 seconds and extended it to 6.131 seconds. The left grip shortened it to 5.035 seconds and extended it to 5.818 seconds. One Undo restored 5.035 seconds. Playback paused at 3.499 seconds, held that value, then resumed past it. [Gesture and transport log](short.txt) · [Arrangement capture](trim-and-transport.png)

Android Files selected the 14.3 MB MP3 and the sampler exposed enabled Preview after 3.768 seconds on this emulator. The waveform was visible. Exact-time fields selected 59:50.000–60:00.000, and preview returned naturally to its stopped state. Android's AudioTrack reported all 480,000 frames delivered. Speaker audibility was outside this emulator check. [Import waveform](hour-waveform.png) · [Tail audition](hour-tail-audition.png) · [AudioTrack log](hour-audio.txt)

Two consecutive unattended replays cold-launched TapeCut and opened the one-hour fixture through Android Files. Both selected 59:50.000–60:00.000, auditioned the exact range to natural completion, rendered WAV and saved through Downloads. AudioTrack reported 480,000 delivered frames. The saved 48 kHz stereo WAV contained 480,000 frames and changed from 283 Hz to 739 Hz at frame 384,000. It was byte-identical to the earlier manually saved result, SHA-256 `93c93000966d7f16f0dd2b48d471826731f2e95d4c9ad768ac3080e74aab4b26`. [Unattended transcript](../trust-build/automation-replay.txt) · [Native output](unattended/hour-audio.txt) · [Saved receipt](unattended/saved.png) · [Spectral verification](unattended/hour-wav.txt)

The harness checks the active window after cold launch. It can select Android's Wait action for an emulator Quickstep or System UI timeout. The system picker uses its current Downloads location and scrolls to the named fixture when necessary. The audition assertion uses the native count of delivered frames because the observed UI interval includes polling and screenshot time.

## Replay

Install the final offline APK and use a dedicated test emulator with the normal phone display size and app font scale. Place the two fixtures in a temporary input directory. These FFmpeg commands make equivalent fixtures. Their binary hashes can vary with encoder versions.

```bash
ffmpeg -f lavfi -i 'sine=440:sample_rate=48000:duration=10' -c:a pcm_s16le /tmp/ControlTen.wav
ffmpeg -f lavfi -i 'aevalsrc=0.09*sin(2*PI*if(lt(t\,3598)\,283\,739)*t):s=44100:d=3600' \
  -ac 2 -c:a libmp3lame -q:a 7 /tmp/ControlHour.mp3
```

Use the 432 × 960, 160 dpi phone profile for this replay. The driver addresses the separate Start and End time fields. At 320 dp the app presents a compact boundary selector. On a dedicated test emulator, set the profile before launching the tests.

```bash
adb -s emulator-5556 shell wm size 432x960
adb -s emulator-5556 shell wm density 160
```

From this directory, set `JAVA_HOME` to a JDK compatible with Android SDK 36. The test runner leaves the resulting test projects and rendered audio on the emulator.

```bash
./build_harness.sh /tmp/tapecut-trust-harness
./run.sh emulator-5556 /tmp/tapecut-trust-harness/harness.apk /tmp /tmp/tapecut-trust-results
```
