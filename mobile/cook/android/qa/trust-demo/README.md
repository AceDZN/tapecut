# Trust the Process on Android

## Test build

TapeCut 0.1.2, version code 3, from combined source revision `5ab7e830a50d344ab2941cd108be46922ad6421f`. The offline universal APK SHA-256 was `83e78fd04a2ab06895c6ed5b42d00ae38d0ceaa4b0da7922e21e8f238869ccdb`. The installed base APK matched the retained build. The test ran on the `TapeCut_ControlQA_API29` Android 10 ARM64 AVD, `emulator-5556`, with 432 × 960 px at 160 dpi. The emulator presented Quickstep and System UI wait dialogs during initial launch. Both cleared before the demo run.

## Demo creation and saved score

Projects → Try a demo opened Trust the Process at 0.000 s with populated Lead vocals, Drums, Bass, Guitar, and Keys lanes. The five tracks expose native accessibility actions for track options, gain, mute, and solo. Projects displayed 64 s and five tracks. After a cold process restart, Continue editing restored the project and its saved 15.237 s playhead. [Arrange](arrange-ui.txt), [Mix](mix-ui.txt), [Projects after cold launch](projects-cold-ui.txt), and [reopened editor](reopened-ui.txt).

Export project → Create project file → Save file wrote `Trust the Process.tapecut` through Android Downloads. The audit checked ZIP integrity, exact original bytes, the five track gains, all 15 clip positions, source offsets, durations, and fades, and a 3,072,000-frame arrangement. The 6,413,959-byte archive SHA-256 was `4e7299e2e6e005cb2656c84af89f3d2aeba81814c58d29920fc6d8a1c3582b41`. [Save receipt](project-saved-ui.txt) and [portable audit](project-proof.txt).

## Arrange playback

Playback started at 0.000 s, paused at 12.069 s, held through a second UI read, and resumed to 15.237 s before pausing again. The active playback capture shows the live 13.451 s playhead. Android logged successful AAudio starts and identified the process's active stereo output track. The AVD ran headless with host audio disabled. [Playback capture](playing.png), [native log](playback-native.txt), [output mixer](playback-mixer.txt), [pause](paused-ui.txt), [hold](held-ui.txt), and [resume](resumed-ui.txt).

## Sampler and undo

The exact input selected 8.000–11.000 s of `0 Lead Vocals.mp3`. Preview entered its playing state and naturally returned with the 3.000 s range intact. Add to arrangement placed the source on Lead vocals at 15.237 s. The enabled Undo removed the new clip and restored the 15-clip arrangement. [Sampler](sampler-ui.txt), [active preview](preview-playing.png), [preview returned](preview-returned-ui.txt), [placement sheet](placement-ui.txt), [new clip](placed-ui.txt), and [undo](undo-placement-ui.txt).

For the visual comparison, the same project showed the full 8.000–24.000 s Verse in Sampler. The 8.000–11.000 s cut was then placed at exactly 6.000 s. Arrange showed the selected clip spanning 6.000–9.000 s with both trim grips. Undo removed the added clip again. [Verse sampler](verse-sampler-ui.txt) and [selected placement result](placement-final-ui.txt).

## WAV render and save

Whole project → WAV → Render audio produced a 64.000 s normalized stereo PCM16 WAV through the real render path. Save file wrote it through Android Downloads. The resulting 12,288,044-byte WAV held 3,072,000 frames at 48 kHz, measured −1.000 dBFS peak, and had audio signal in each eight-second interval. SHA-256 was `ce5dcc59715b48da87db345ed2b4509fd21147fee955e3a23ee72785f83b1a4f`. The WAV and portable archive are retained on the QA device under Downloads/TapeCutControls and were pulled into local test storage. [Ready UI](export-ready-ui.txt), [save receipt](wav-saved-ui.txt), and [PCM audit](wav-proof.txt).

From the repository root, run the auditors against files pulled from the Android Downloads destination.

```sh
python3 mobile/cook/android/qa/trust-demo/verify_project.py \
  "/path/to/Trust the Process.tapecut" public/demo/trust-the-process
python3 mobile/cook/android/qa/trust-demo/verify_wav.py \
  "/path/to/Trust the Process.wav"
```
