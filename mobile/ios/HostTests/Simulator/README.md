# TapeCut iPhone Simulator verification

This journey builds the shared TapeCut workspace against the iPhone Simulator SDK. It runs on a single dedicated iPhone that the coordinator has already booted. The release configuration bundles JavaScript and Hermes in TapeCut.app. The build uses local ad hoc signing and a verification-only copy of the app Info.plist that exposes its Documents folder to the system Files picker. The normal app keeps its existing Info.plist, bundle identifier and signing settings.

## Build

From the checkout root, with the coordinator’s full Xcode selected, run:

```sh
python3 mobile/ios/HostTests/Simulator/run.py pods
python3 mobile/ios/HostTests/Simulator/run.py build
```

When necessary, set `DEVELOPER_DIR` to the installed Xcode’s `Contents/Developer`. The Pods command picks up the prepared CocoaPods 1.15.2 bundle under `~/Library/Caches/TapeCut/ios-build-tools` and Homebrew portable Ruby. The build uses a generic iPhone Simulator destination, so it can finish before the runtime boots. The default build directory is `mobile/ios/build/SimulatorVerification`. An existing host architecture simulator slice, Node dependencies under `mobile`, Python and ffmpeg/ffprobe are required.

## Run and capture

Set `TAPECUT_SIMULATOR_ID` to the UDID supplied by the coordinator. Use a fresh capture directory on each attempt.

```sh
python3 mobile/ios/HostTests/Simulator/run.py test "$TAPECUT_SIMULATOR_ID" mobile/cook/ios/stills/iphone-simulator-r01
```

The runner verifies that the identified device is an already-booted iPhone, installs the app, and stages two files in its Documents folder. The precision test imports both through the system Files picker. Parallel testing is disabled to keep the test and captures on that device. The runner uses a fresh scratch fixture directory and preserves existing files. Reproducing the entire journey assumes a dedicated test library without earlier First cut or Trust the Process projects/exports.

| Raw PNG | Live app state | Board |
| --- | --- | --- |
| arrange-night-bus.png | Imported Night bus, selected Platform call, playhead 6 s | R01 left |
| sampler-station-3s-6s.png | Imported Station.wav, paused after native preview, source frames 144000–288000 | R01 right |
| placement-result.png | First cut, selected three-second clip on Voice at timeline frame 288000 | R22 left |
| mix.png | Night bus, Voice/Music/FX, paused | R05 left |
| export-ready.png | Night bus.mp3 after the native encoder completes | R06 right |
| projects.png | Populated Projects after both projects were edited, Night bus most recently edited | R02 right |

XCUITest waits at each named state while the host executes `xcrun simctl io <UDID> screenshot --type=png`. Original PNGs include the simulator’s system chrome. On a failed capture the XCTest result can contain a diagnostic screenshot. Only original simctl PNGs are accepted as gallery inputs.

The test also toggles and undoes Mute, undoes and redoes placement, terminates and relaunches the app, saves First cut.wav through Files, and presents and dismisses the system share sheet. The host independently checks the SQLite clip coordinates, the saved nine-second PCM WAV (six seconds of silence followed by the exact selected audio), and the decoded twelve-second MP3. Output includes SHA-256 receipts, the saved files, a build/device manifest, and the XCTest log. The full xcresult path is recorded in host.json. Tablet Catalyst originals remain in the separate catalyst-final capture directory.


## Combined Release demo verification

Set `TAPECUT_SIM_BUILD_DIR` to a new build directory to compile both the simulator app and its UI tests from the checked-out sources. The default `test` command runs the existing precision journey followed by the offline Trust the Process journey. To run only one, pass `--journey precision` or `--journey demo`. Each run needs a fresh evidence directory.

```sh
export TAPECUT_SIM_BUILD_DIR="$PWD/mobile/ios/build/TrustTheProcessRelease"
python3 mobile/ios/HostTests/Simulator/run.py pods
python3 mobile/ios/HostTests/Simulator/run.py build
python3 mobile/ios/HostTests/Simulator/run.py test "$TAPECUT_SIMULATOR_ID" mobile/cook/ios/stills/iphone-simulator-trust-new
```

The demo test opens Try a demo, inspects all five bundled sources and 15 clips, samples the live native master meter during playback, previews the vocal verse, cold-reopens the saved project, and renders and saves the full 64-second WAV through Files. Its five `demo-*.png` captures and the precision journey’s `placement-result.png` form the gallery. The host verifier checks the persisted score, original MP3 hashes and decoded full mix against the repository stems. Its receipt is `trust-the-process-verification.json`.
