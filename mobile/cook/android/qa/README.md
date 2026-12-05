# Android independent verification

Android 16 API 36, ARM64, 16,384-byte pages. Device fingerprint `google/sdk_gphone16k_arm64/emu64a16k:16/BE2A.250530.026.F3/13894323:userdebug/dev-keys`. The first pass on 5 December 2026 used the debug-signed offline build `0.1.0` with the bundled React Native app. Its APK SHA-256 was `91de9ba383de9c93395762fd8b76f619145d84f7d1bd782c08e530e231834a43`.

| Check | Runtime result |
| --- | --- |
| Project exchange | Real SAF round trips preserved original bytes and exact clip frames. The Catalyst-produced bundle rendered an identical Android WAV. [Exchange output](audition/README.md) |
| Import and relink | Stock Files and Photo Picker worked. Checksums blocked malformed bundles or a wrong replacement. Warm and cold shares staged app-owned media. [Import and source recovery](#source-relink-and-import-cancellation) |
| Long sources | Exact final-second WAV on one-hour PCM16 and indexed AAC. The large sources did not create full decoded PCM files. [Indexed AAC](#indexed-one-hour-aac) |
| Playback | Android background service, media pause, transient call focus, and source audition lifecycle exercised. [Android audio lifecycle](#android-audio-lifecycle) |
| Accessibility | Actual TalkBack service remained bound while both sampler controls moved by 10 ms and restored their initial values. [API 37 probe](accessibility/README.md) |
| Export recovery | Real Android media-processing timeout interrupted native WAV rendering. Same-job resume matched an uninterrupted output byte for byte. [Quota probe](fgs/README.md) |

## Project exchange and WAV output

- Imported the generated stored ZIP `First cut.tapecut` through TapeCut’s Import project and Android’s system document picker. The emulator restarted during the run, then the app reopened the saved project with clip Call at 00:06.000, for 00:03.000, against Station.wav.
- Exported a project ZIP from the app and saved it to Android’s public document provider. The output passed ZIP CRC and original SHA-256/length checks. The original WAV was byte-for-byte identical. The project, track, clip, and source had independent identifiers, and the track, clip ranges, source metadata and loop matched the fixture.
- Rendered the arrangement to WAV. Android's Sharesheet showed First cut.wav. Canceled the Sharesheet and saved that same render to the system document provider. The saved WAV contained 432,000 stereo PCM16 frames at 48 kHz. It had silence within one LSB up to project frame 288,000, then originated at source frame 144,000. Normalization to −1 dBFS, boundary gain, and every stereo sample matched the predicted output within 1.48 LSB including dither.
- Imported malformed bundles through the same picker. A duplicate clip identifier and an incorrect original checksum each produced its corresponding error. Closing the import sheet and reopening the existing First cut project preserved its clip and showed Saved on device. See [duplicate identifier](rejected-duplicate.png) and [checksum rejection](rejected-checksum.png).

### Repeat the checks

Run from the repository root with the offline build installed. Use an emulator or a dedicated test device with seeded test media. No pre-existing project data needs to be cleared.

```sh
export ANDROID_SERIAL=emulator-5556
qa_work=$(mktemp -d)
python3 packages/audio-fixtures/generate.py "$qa_work" --video
python3 mobile/cook/android/qa/verify_portable.py prepare "$qa_work"
adb shell mkdir -p /sdcard/Download/TapeCutQA
adb push "$qa_work"/*.tapecut "$qa_work/Door.wav" /sdcard/Download/TapeCutQA/
```

1. In TapeCut, choose Import project and Choose a .tapecut file. In the picker, open the internal device storage root and browse to Download → TapeCutQA. ADB-seeded files may be absent in the separate Downloads provider root.
2. Import First cut.tapecut. From its project menu choose Export project, Create project file, and Save file. Save to TapeCutQA as Android saved 1.tapecut.
3. Open the project, choose Export, select WAV, and leave Normalize on. Render audio, open Share, dismiss the Sharesheet, then choose Save file. Save First cut.wav under TapeCutQA and wait for the in-app Saved confirmation.
4. Back in Projects, attempt to import Duplicate clip ID.tapecut and Invalid original checksum.tapecut. Close the sheet and reopen First cut to check the existing clip and saved status.
5. Pull the two provider outputs and verify their contents. The archive checker also accepts multiple independent outputs from repeated imports.

```sh
adb pull '/sdcard/Download/TapeCutQA/Android saved 1.tapecut' "$qa_work/"
adb pull '/sdcard/Download/TapeCutQA/First cut.wav' "$qa_work/"
python3 mobile/cook/android/qa/verify_portable.py archives "$qa_work/First cut.tapecut" "$qa_work/Android saved 1.tapecut"
python3 mobile/cook/android/qa/verify_portable.py wav "$qa_work/Station.wav" "$qa_work/First cut.wav" --normalized
```

## Apple native exchange on macOS

The harness builds the app's Swift ZIP reader/writer, AVFoundation decoder, native persistence, and export implementation with the macOS SDK and shared C++ renderer. It uses one new store per invocation. This exercises Apple code on a Mac, with no iOS UI or device involved.

The Apple code imported Android saved 1.tapecut, wrote a new bundle with an independent project ID and the same clip and loop semantics, and preserved the original bytes. Its 432,000-frame WAV was byte-for-byte identical to the Android output. The Apple source ID was new. It preserved its project-scoped track and clip IDs.

The updated Android app imported the Apple ZIP through the system document picker and generated another ZIP. Both Android outputs passed the independent project, clip, track and source ID checks and matched the original media, arrangement and loop.

Run from the repository root on macOS with Xcode or Command Line Tools and LAME headers and library available. Override the LAME install path with `TAPECUT_QA_LAME_PREFIX` if needed.

```sh
sh mobile/cook/android/qa/run_apple_exchange.sh "$qa_work/Android saved 1.tapecut" "$qa_work/apple-wav"
python3 mobile/cook/android/qa/verify_portable.py archives "$qa_work/First cut.tapecut" \
  "$qa_work/Android saved 1.tapecut" "$qa_work/apple-wav/Apple host.tapecut" --project-ids-only
cmp "$qa_work/First cut.wav" "$qa_work/apple-wav/Apple host.wav"
```

## Video stream identity

`Station.mp4` puts video at container index 0 and stereo 48 kHz AAC audio at index 1. The updated Android app imported Video stream 1.tapecut through the system picker, then exported a bundle whose manifest preserved index 1, its 576,000-frame decoded extent, and the exact MP4 bytes. The Apple host harness imported and rendered the Android video bundle and wrote a second bundle whose video media and stream metadata also passed verification. The Android UI rejected Invalid video stream 0.tapecut with “The requested audio track is missing.” The Apple host decoder also rejected the invalid stream.

Use `verify_portable.py prepare` with the `--video` output of the fixture generator to create this positive and negative pair. Save the Android-generated video archive to your test output directory and run:

```sh
python3 mobile/cook/android/qa/verify_portable.py video "$qa_work/Station.mp4" "$qa_work/Android video stream 1.tapecut"
sh mobile/cook/android/qa/run_apple_exchange.sh "$qa_work/Android video stream 1.tapecut" "$qa_work/apple-video"
python3 mobile/cook/android/qa/verify_portable.py video "$qa_work/Station.mp4" "$qa_work/apple-video/Apple host.tapecut"
```

## Incoming content-URI grants

The latest offline build used here had APK SHA-256 `20896e9d856347ac811afa11057bfbf5acb86644772641d4539e5373a4a28eb4`. The two tests used Android’s Files app and its Sharesheet with the generated 3-second Door.wav.

- Warm delivery kept the existing TapeCut process. The sheet preselected the open Video stream 1 project. After the sheet appeared, temporarily renaming the file out of the provider path still allowed Continue to import it. The sampler showed the full three seconds and a ready waveform. The app-owned original matched the fixture SHA-256 and the provider fixture was restored afterward. See [warm transfer](warm-incoming.png) and [the app-owned source](incoming-owner-copy.png).
- Cold delivery started TapeCut after a force-stop. The same Android share opened the destination sheet and imported into New project. After a second force-stop and reopen, the project remained and the transfer sheet did not reappear.

## Android Photo Picker

Added a generated AAC-in-MP4 fixture to MediaStore as video ID 45 and selected it through Add audio → Videos on API 36. The actual `com.google.android.photopicker` Activity explained that TapeCut could access only the selected media. The source opened at 00:12.000 with stereo AAC on container stream 1. Its app-owned bytes matched the original MP4 SHA-256. The Photos UI supplied an opaque display name, so TapeCut showed 45.mp4. The installed app requested no microphone or broad media/storage permission. See [the system picker](photo-picker-system.png) and [the sampler after import](photo-picker-sampler.png).

## Android audio lifecycle

- With background playback off, starting the arrangement and pressing Home stopped its AAudio stream and left no playback service.
- With the setting enabled, the loop survived Home. `dumpsys activity services com.tapecut` reported a foreground media-playback service, and `dumpsys media_session` reported TapeCut as the active session in PLAYING state. The system Pause control stopped playback and removed the active service. See [the Quick Settings media session](background-media.png).
- A simulated inbound emulator call gave Telecom ringtone focus. Android reported TapeCut losing transient focus, then TapeCut abandoned focus, closed the service and returned paused. This evaluates Android’s actual audio focus lifecycle on an emulator. Speaker, wired and Bluetooth output and physical call behavior still need device checks.

## Accessibility smoke check

TalkBack bound with touch exploration enabled on the API 36 emulator. The clip was exposed with a semantic button label reading Call, Voice, start 00:06.000, duration 00:03.000, and Station.mp4. In the live UI with TalkBack enabled, the Undo control restored the generated clip. Test-only accessibility settings were restored. The emulator session had no host audio output, and the complete editing flow with spoken announcements remains unverified.

An independent API 37 probe kept stock TalkBack bound while exercising the actual sampler's increment, decrement and exact time controls. Both controls changed by 10 milliseconds and returned to the original range. [Probe and evidence](accessibility/README.md).

## Media-processing export quota

Android delivered a shortened background-export quota timeout during a real TapeCut WAV render. The same job resumed from a partial checkpoint and matched a fresh native render byte for byte. An isolated probe separately confirmed progress and cancellation in the system notification, foreground retry, and operation with notification permission denied. [Probes and evidence](fgs/README.md).

## Source relink and import cancellation

Used the later offline APK with SHA-256 `46d4d2fa63a97b5edab006aeb9804c503c2267ebf3233912f6011a77d3566c50`.

- Temporarily moved the generated Station.mp4 app-owned original aside and reopened the saved project. The missing-source sheet identified the affected source and exposed Locate original. Selecting Door.wav from the system picker produced a mismatch error. Selecting Station.mp4 through the same picker restored an original byte-for-byte identical to the displaced file, at the same source ID. The clip still started at 6 seconds and played for 3 seconds. See [the mismatch](relink-invalid-match.png) and [the restored arrangement](relinked-arrange.png).
- Selected Door.wav and the one-hour AAC fixture together from the Files picker. When Door.wav was Ready and the long fixture was Reading audio, tapped Cancel item for the long fixture. The Sampler opened with the ready 3-second Door.wav. Native staging had no leftover file and the canceled source had no original record. See [the actual batch progress](batch-import-progress.png).

The AAC test fixture has 3,599 seconds of 192 Hz followed by one second of 739 Hz. Use the marker to distinguish a late-range export from an earlier range of the same length.

```sh
ffmpeg -nostdin -v error \
  -f lavfi -i 'sine=frequency=192:sample_rate=48000:duration=3599' \
  -f lavfi -i 'sine=frequency=739:sample_rate=48000:duration=1' \
  -filter_complex '[0:a][1:a]concat=n=2:v=0:a=1[combined]' \
  -map '[combined]' -c:a aac -b:a 24k "$qa_work/One hour marker.m4a"
adb push "$qa_work/One hour marker.m4a" /sdcard/Download/TapeCutQA/
```

After importing, set the selection end to 60:00.000, then set the start to 59:59.000. Use Sampler options → Export selection and save WAV. Once the selected one-second render has been pulled back to the host, run `python3 mobile/cook/android/qa/verify_portable.py tail "$qa_work/One hour marker.wav"`.

Before the indexed AAC reader landed, a full AAC import was canceled after about three minutes as host storage headroom fell to roughly 2.55 GiB while other builds were active. The app had staged about 136 MiB of decoded PCM and was around 106 MiB PSS. Cancellation was visible in the UI and staged files returned to baseline.

### Indexed one-hour AAC

With the indexed decoder present, Android's system document picker imported the same 11.6 MB M4A and TapeCut opened the 60:00.000 sampler. Native metadata reported 172,800,000 decoded frames, access mode `aac-seek`, and 96,000 frames of initial preview while the coarse peak scan was preparing. The exact 03.000–06.000 selection auditioned on an actual AAudio stream. See [the ready source](one-hour-aac-ready.png) and [the three-second audition](one-hour-aac-head-preview.png).

Entering start frame 172,752,000 and end time 60:00.000 cut the final second. The system document provider saved a WAV identical to the app's completed export with 48,000 stereo frames and the expected 739 Hz marker. Both channels matched within dither tolerance. The private PCM cache stayed at 27,056 KiB before and after long-source audition and export, and contained no long decoded file. The installed offline APK SHA-256 was `db0a2b971aebcfebca213f4c2bb08afb6fe3cf83f0c6be2084142db213d07716`. See [the exact tail selection](one-hour-aac-tail-selection.png) and [the completed render](one-hour-aac-export.png).

### One-hour direct PCM runtime

The same APK read a generated 345,600,044-byte mono PCM16 WAV via the system picker. The sampler displayed 60:00.000 within 26 seconds including automation. The Android source record had 172,800,000 frames and the PCM cache footprint stayed at its pre-test 22,552 KiB. Set the end to 60:00.000 and entered start frame 172,752,000 using Advanced frame input. The last second audition opened an AAudio stream. Pressing Home stopped the audition even though background arrangement playback was enabled. See [the exact source selection](one-hour-selection.png).

With Normalize off, Source selection saved a WAV through Android's document provider. The output contained exactly 48,000 stereo frames. Both channels matched the original's last second and its 739 Hz marker at unity gain with the expected 5 ms boundary fades. The maximum error was 1.43 LSB with dither. See [the saved render](one-hour-export.png).

```sh
python3 mobile/cook/android/qa/verify_portable.py long-wav "$qa_work/One hour PCM16.wav"
adb push -z zstd "$qa_work/One hour PCM16.wav" /sdcard/Download/TapeCutQA/
# Import, use the exact frame range above, disable Normalize, render, and save.
adb pull '/sdcard/Download/TapeCutQA/One hour PCM16 cut.wav' "$qa_work/"
python3 mobile/cook/android/qa/verify_portable.py tail "$qa_work/One hour PCM16 cut.wav" \
  --reference-wav "$qa_work/One hour PCM16.wav"
```
