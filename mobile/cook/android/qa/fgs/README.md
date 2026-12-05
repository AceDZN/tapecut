# Android media-processing foreground service

Both probes shorten the real Android 15+ media-processing quota through the system's `device_config` key, preserve the previous value, and restore it on exit. Run them on a dedicated emulator or device. [Android Developers foreground service timeout testing](https://developer.android.com/develop/background-work/services/fgs/timeout).

## Production service in an isolated APK

The script packages the compiled `TapeCutExportService` and uses a small test Activity and ticket callbacks. Android handles service promotion, notifications, the quota, the timeout callback, and the actual Cancel export PendingIntent. No audio renderer is used in this probe. On the API 36 emulator, the service had foreground type `0x2000`, published an Export in progress notification at 42%, received the background quota timeout, stopped without changing PID, and allowed retry after the Activity returned to the foreground. The retry's real notification action delivered cancellation. With notification permission denied the service reached foreground state with no shade notification. [Runtime log](os-timeout-api36.txt).

```sh
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk \
  bash mobile/cook/android/qa/fgs/run.sh emulator-5556
```

The standalone probe defaults to the classes from `:app:assembleOffline` and reads Kotlin stdlib from the local Gradle cache. Override either input with `TAPECUT_QA_KOTLIN_CLASSES` or `TAPECUT_QA_KOTLIN_STDLIB`. It refuses to replace an existing copy of its package.

## Production TurboModule and WAV renderer

The second script targets an already-installed, debug-signed TapeCut build. The app's actual MainActivity provides the foreground eligibility. A separate device-protected test directory holds the synthetic source, project, checkpoint and outputs. The probe calls the actual module's render action, waits for both the media-processing service and written WAV data, presses Home using Android automation, verifies the OS interruption leaves a retryable checkpoint, and compares the retry to a native uninterrupted render. [Runtime log](production-timeout-api36.txt).

On API 36, Android interrupted a real 240-second, 32-voice WAV export. TapeCut reported 1,251,328 recoverable checkpoint frames. A foreground retry with the same job ID produced a 46,080,044-byte WAV identical to an uninterrupted native render. Both files had SHA-256 `b783b49c96067ab8d419aab785cbdaf72e8a3fdc2fa2ab073eec57e143c9c27e`. The 800 ms quota override was restored to its previously unset value after the run.

```sh
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk \
  bash mobile/cook/android/qa/fgs/run-full.sh emulator-5556 240 800
```

The optional arguments are arrangement seconds and the quota length in milliseconds. Use `--build-only` as the first argument to compile without accessing a device. The test workload begins with a full peak scan and needs a long enough active render to allow time for Android's callback after Home.
