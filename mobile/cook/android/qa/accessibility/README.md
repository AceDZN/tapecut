# TalkBack sampler probe

Verified on the API 37 ARM64 emulator with the stock Android Accessibility Suite service bound and touch exploration enabled. TapeCut stayed in its existing process. The instrumentation targets the probe package and connects using `UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES`.

The start and end were exposed as SeekBars with their current times. Android's standard accessibility scroll actions moved the start from 03.000 to 03.010 and restored 03.000, then moved the end from 06.000 to 06.010 and restored 06.000. The separate exact Start time Button opened an EditText containing 03.000. Dismissing the input preserved the range. Both scroll actions returned `false` to UiAutomation even as the range changed. React Native 0.85.3 dispatches the adjustable action to JavaScript and returns the Android superclass response. The probe checks the actual field values.

With TapeCut open to Station.wav and a 03.000–06.000 selection, enable TalkBack and resolve its setup UI before running:

```sh
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/sdk \
  bash mobile/cook/android/qa/accessibility/run.sh emulator-5554
```

The probe requires that initial range, exercises both directions for both fields, and restores it. See [the probe result](talkback-result.txt) and [the restored sampler](restored-range.png). The full editing task, spoken output and physical interaction remain unverified.
