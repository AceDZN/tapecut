# Failing document provider and Sharesheet recipient

Install this debug-only test app on a dedicated emulator. It publishes a Storage Access Framework destination that deliberately returns a preexisting document ID and fails writes, and an Android Sharesheet recipient that reads the granted URI through `ContentResolver`. The recipient records the exact byte count, SHA-256, media signature, and URI permissions.

```sh
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/sdk
mobile/cook/android/qa/provider/install.sh emulator-5554
```

1. In TapeCut, render a generated fixture as WAV or MP3. Open **Save file**, select **TapeCut QA Failing Destination** from the Files drawer, and tap **Save**. Verify TapeCut reports retry and still shows the completed export.
2. Tap **Done** and reopen **Export** to return to the finished file. Tap **Share** and select **TapeCut QA Receiver** from the real Android Sharesheet. The receipt should show a positive size, a read grant, and no write grant.
3. Return to TapeCut and retry **Save file**. Select **Downloads** from the Files drawer and save the same export under a unique filename. Do not render again between the failed save, sharing, and the successful save.
4. Collect the receipt, logs, witness file, and saved audio. Run the verifier, then remove the test app and fixture export from Downloads.

```sh
adb -s emulator-5554 exec-out run-as com.tapecut.providerqa cat files/share-report.json > /tmp/tapecut-share.json
adb -s emulator-5554 exec-out run-as com.tapecut.providerqa cat files/protected-original > /tmp/tapecut-witness
adb -s emulator-5554 logcat -d -s TapeCutProviderQA > /tmp/tapecut-provider.log
adb -s emulator-5554 exec-out cat /sdcard/Download/TapeCut-QA-Retry.wav > /tmp/tapecut-saved.wav
python3 mobile/cook/android/qa/provider/verify.py /tmp/tapecut-share.json /tmp/tapecut-saved.wav /tmp/tapecut-provider.log /tmp/tapecut-witness
adb -s emulator-5554 uninstall com.tapecut.providerqa
```

## Recorded result

Both generated 60-second exports on the API 37 emulator survived the rejected destination write. The preexisting witness remained byte-for-byte intact, and the app never sent a delete request. The receiving activity opened a read-only content grant, and each independent retry through Downloads matched its Sharesheet digest.

| Format | Bytes | Evidence |
| --- | ---: | --- |
| WAV | 11,520,044 | [Failed destination](wav-save-failure.png), [recipient](wav-share-receipt.json), [successful retry](wav-retry-saved.png) |
| MP3 | 1,441,152 | [Failed destination](mp3-save-failure.png), [recipient](mp3-share-receipt.json), [successful retry](mp3-retry-saved.png) |

[Provider trace and digest verification](verification.log)
