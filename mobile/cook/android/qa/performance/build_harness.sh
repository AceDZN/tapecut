#!/usr/bin/env bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")" && pwd)"
build_dir="${1:?Pass an empty or prior harness build directory}"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
tools="$sdk/build-tools/36.0.0"
android_jar="$sdk/platforms/android-36/android.jar"

mkdir -p "$build_dir/classes" "$build_dir/dex"
build_dir="$(cd "$build_dir" && pwd)"
"$JAVA_HOME/bin/javac" -encoding UTF-8 -source 8 -target 8 -classpath "$android_jar" \
  -d "$build_dir/classes" "$source_dir/Measure.java"
"$tools/d8" --lib "$android_jar" --min-api 29 --output "$build_dir/dex" \
  "$build_dir/classes/com/tapecut/measure/"*.class
"$tools/aapt2" link --manifest "$source_dir/AndroidManifest.xml" -I "$android_jar" \
  -o "$build_dir/harness-unsigned.apk"
(cd "$build_dir/dex" && "$tools/aapt" add "$build_dir/harness-unsigned.apk" classes.dex >/dev/null)
"$tools/zipalign" -f 4 "$build_dir/harness-unsigned.apk" "$build_dir/harness-aligned.apk"
if [[ ! -f "$build_dir/audit.p12" ]]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore "$build_dir/audit.p12" -storetype PKCS12 \
    -alias audit -keyalg RSA -keysize 2048 -validity 1 -dname 'CN=TapeCut performance harness' \
    -storepass audit-only -keypass audit-only
fi
"$tools/apksigner" sign --ks "$build_dir/audit.p12" --ks-pass pass:audit-only \
  --ks-key-alias audit --out "$build_dir/harness.apk" "$build_dir/harness-aligned.apk"
