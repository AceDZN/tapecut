# TapeCut iOS-style host presentation

This local harness mounts the production React Native `Surface` and injects a host bridge through `TapeProvider`. The application runs in Chromium through React Native Web, with the iOS style branch selected. It uses a 390×780 phone viewport, a 1024×768 tablet viewport and a simulated 200% font scale. Captures omit OS chrome. The ARIA snapshots describe Chromium's accessibility tree.

## Run

With the mobile dependencies installed, install the harness dependencies and run a numbered capture. The harness also needs a C++17 compiler, Python 3, ffmpeg and ffprobe in PATH, and Chrome. Set `TAPECUT_HOST_CHROME` to override the Chrome executable. Install Pillow to produce the side-by-side comparisons.

```sh
cd mobile/cook/ios/harness
npm ci
npm run capture -- r01
python3 compare.py r01
```

The server binds to an ephemeral localhost port, generates redistributable audio fixtures, and uses a temporary directory for source audio, the saved library and exports. `npm start` prints the URL and directory for a manual run. `TAPECUT_HOST_DIR` keeps the manual run's files for inspection when the process exits. Each automated run gets its own fresh directory.

## Runtime boundaries

- Opening a local file uses Chromium's file chooser. The host bridge decodes the selected audio into 48 kHz stereo PCM and measures the waveform from those bytes.
- Arrangement exports go through `packages/native-audio`'s C++ WAV renderer. The host asks ffmpeg with libmp3lame to encode MP3 when that encoder is available. The ready-state preview reads peaks from the encoded output.
- Browser AudioContext plays the real canonical WAV data for source preview and the real shared-engine mix for arrangement playback. Automation checks for a nonzero analyser sample and an in-range frame while previewing.
- The host's Files save action copies real output bytes to a disposable Downloads folder. The share action reports the iOS-device requirement. Photos, live plan updates, portable bundle transfer and iOS playback interruption are outside this host bridge.
- Reopen closes the page and opens the project in a new page against atomically saved JSON. Native process death, system-chrome layout, native pickers, Files destinations, AVAudioEngine, audio routing and VoiceOver require simulator or physical-device checks.
