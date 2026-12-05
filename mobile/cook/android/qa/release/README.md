# Android artifact audit

Run from the repository root with Python 3.11+, JDK 17, Android SDK Build-Tools 36.0.0, and the standalone [bundletool 1.18.3](https://github.com/google/bundletool/releases/tag/1.18.3) JAR. Pass the immutable handoff paths. Each artifact's SHA-256 appears before its checks.

```sh
python3 mobile/cook/android/qa/release/verify_android_release.py \
  --apk /absolute/path/to/tapecut-offline.apk \
  --aab /absolute/path/to/tapecut-release.aab \
  --sdk /absolute/path/to/android-sdk \
  --java-home /absolute/path/to/jdk-17 \
  --bundletool /absolute/path/to/bundletool-all-1.18.3.jar
```

The verifier checks the merged permissions and API levels, local signing status, Hermes bytecode, ABI inventory, ELF architecture and load-segment alignment, and APK ZIP alignment. It validates the AAB and creates throwaway ABI split APKs in a temporary directory using an ephemeral key. It compares each split's native payload against the AAB and checks the split with Android's `zipalign -P 16`. The verifier reads the inputs without modifying them, and detects artifact changes during a successful check.

The ELF minimum is 16 KiB for ARM64 and x86-64 and 4 KiB for the two 32-bit ABIs. Android's 16 KiB kernels target ARM64, with x86-64 simulation available. All APK library ZIP offsets are checked at 16 KiB, including the 32-bit splits. [AOSP page-size documentation](https://source.android.com/docs/core/architecture/16kb-page-size/16kb)

The [initial audit](initial-audit.log) detected an ARM64-only APK at the mutable build output path. That APK passed the signature, manifest, bytecode, and ARM64 packaging checks. The AAB passed all four ABI and delivery-split checks. An APK that passes this audit is signed for local installation with an Android Debug certificate. The AAB remains unsigned for later release signing.

The [final audit](final-audit.log) passed on the named APK `798fe773ec0b…` and AAB `e2922ffb447e…`. Both contain the same 64 native libraries and the same Hermes bytecode. The [earlier audit](audit-2e0d83720a9a.log) records the previous immutable APK `2e0d83720a9a…` and AAB `3f0b8947e657…`.
