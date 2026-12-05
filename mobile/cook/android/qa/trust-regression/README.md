# Android editing and long-source regression

The instrumentation opens new projects, chooses generated audio through Android's Files picker, and injects touches through the Android UI. The editing check uses a 10-second, 48 kHz mono PCM16 WAV. The long-source check uses a 3,600-second, 44.1 kHz stereo VBR MP3 with a 283 Hz tone up to 59:58 and a 739 Hz tone for the last two seconds. The output verifier checks the exact sample count, both frequencies, and the transition frame after Android Downloads saves the rendered selection.

## Verified on Android 10

Both cases ran on an ARM64 emulator with a 432 × 960 dp display. The installed 0.1.2 universal offline APK SHA-256 was `83e78fd04a2ab06895c6ed5b42d00ae38d0ceaa4b0da7922e21e8f238869ccdb`. [Installed APK and fixture hashes](build-and-fixtures.txt)

Sampler trim gestures selected 1.383–8.298 seconds of the WAV. Once placed, the right grip shortened the clip from 6.914 to 4.878 seconds and extended it to 6.131 seconds. The left grip shortened it to 5.035 seconds and extended it to 5.818 seconds. One Undo restored 5.035 seconds. Playback paused at 3.499 seconds, held that value, then resumed past it. [Gesture and transport log](short.txt) · [Arrangement capture](trim-and-transport.png)

Android Files selected the 14.3 MB MP3 and the sampler exposed enabled Preview after 3.768 seconds on this emulator. The waveform was visible. Exact-time fields selected 59:50.000–60:00.000, and preview returned naturally to its stopped state. Android's AudioTrack reported all 480,000 frames delivered. Speaker audibility was outside this emulator check. [Import waveform](hour-waveform.png) · [Tail audition](hour-tail-audition.png) · [AudioTrack log](hour-audio.txt)

Export selection rendered a 10-second PCM16 WAV. A manual tap completed the Downloads save after the test harness timed out waiting for the Saved status. The resulting 48 kHz stereo file had 480,000 frames, the expected 283 Hz and 739 Hz tones, and the marker transition at frame 384,000. The harness waits for the Downloads drawer to close and activates clickable document rows through Android accessibility. A later fully unattended rerun timed out while waiting for Projects on the busy emulator. An earlier rerun had timed out in the system picker. The retained successful device run used the manual Save tap described above. [Instrumentation log](hour.txt) · [Rendered export](hour-export-ready.png) · [Saved receipt](hour-saved.png) · [Spectral verification](hour-wav.txt)

## Replay

Install the final offline APK and use a dedicated test emulator with the normal phone display size and app font scale. Place the two fixtures in a temporary input directory. These FFmpeg commands make equivalent fixtures. Their binary hashes can vary with encoder versions.

```bash
ffmpeg -f lavfi -i 'sine=440:sample_rate=48000:duration=10' -c:a pcm_s16le /tmp/ControlTen.wav
ffmpeg -f lavfi -i 'aevalsrc=0.09*sin(2*PI*if(lt(t\,3598)\,283\,739)*t):s=44100:d=3600' \
  -ac 2 -c:a libmp3lame -q:a 7 /tmp/ControlHour.mp3
```

From this directory, set `JAVA_HOME` to a JDK compatible with Android SDK 36. The test runner leaves the resulting test projects and rendered audio on the emulator.

```bash
./build_harness.sh /tmp/tapecut-trust-harness
./run.sh emulator-5556 /tmp/tapecut-trust-harness/harness.apk /tmp /tmp/tapecut-trust-results
```
