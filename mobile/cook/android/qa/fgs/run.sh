#!/bin/bash
set -euo pipefail

: "${JAVA_HOME:?Set JAVA_HOME to JDK 17}"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
serial="${1:?Pass a dedicated Android API 35+ device serial}"
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../../.." && pwd)"
scratch="$(mktemp -d)"
adb=("$ANDROID_HOME/platform-tools/adb" -s "$serial")
android_jar="$ANDROID_HOME/platforms/android-36/android.jar"
build_tools="$ANDROID_HOME/build-tools/36.0.0"
compiled="${TAPECUT_QA_KOTLIN_CLASSES:-$root/mobile/android/app/build/tmp/kotlin-classes/offline}"
stdlib="${TAPECUT_QA_KOTLIN_STDLIB:-$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib" -name 'kotlin-stdlib-*.jar' | sort | tail -1)}"
package=com.tapecut.fgsprobe
property=media_processing_fgs_timeout_duration
previous=''
configured=false
installed=false

restore() {
    if "$configured"; then
        if [[ "$previous" == null ]]; then
            "${adb[@]}" shell device_config delete activity_manager "$property"
        else
            "${adb[@]}" shell device_config put activity_manager "$property" "$previous"
        fi
        restored=$("${adb[@]}" shell device_config get activity_manager "$property" | tr -d '\r')
        if [[ "$restored" != "$previous" ]]; then
            printf 'Could not restore %s to %s; read %s\n' "$property" "$previous" "$restored" >&2
            exit 1
        fi
        printf 'RESTORED %s=%s\n' "$property" "$restored"
    fi
    if "$installed"; then "${adb[@]}" uninstall "$package"; fi
    rm -rf "$scratch"
}
trap restore EXIT
trap 'exit 130' INT TERM HUP

sdk=$("${adb[@]}" shell getprop ro.build.version.sdk | tr -d '\r')
[[ "$sdk" -ge 35 ]]
[[ -f "$compiled/com/tapecut/storage/TapeCutExportService.class" && -f "$stdlib" ]]
mkdir -p "$scratch/classes/com/tapecut/storage" "$scratch/dex"
cp "$compiled/com/tapecut/storage/TapeCutExportService"*.class "$scratch/classes/com/tapecut/storage/"
"$JAVA_HOME/bin/javac" --release 11 -classpath "$android_jar:$stdlib:$scratch/classes" \
    -d "$scratch/classes" "$here/MainActivity.java"
"$JAVA_HOME/bin/jar" cf "$scratch/probe.jar" -C "$scratch/classes" .
"$build_tools/d8" --lib "$android_jar" --min-api 35 --output "$scratch/dex" "$scratch/probe.jar" "$stdlib"
"$build_tools/aapt2" link --manifest "$here/AndroidManifest.xml" -I "$android_jar" \
    --min-sdk-version 35 --target-sdk-version 36 -o "$scratch/unsigned.apk"
zip -jq "$scratch/unsigned.apk" "$scratch/dex/classes.dex"
"$build_tools/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
    --out "$scratch/probe.apk" "$scratch/unsigned.apk"

before=$("${adb[@]}" shell pm path "$package" || true)
[[ -z "$before" ]]
"${adb[@]}" install --no-incremental "$scratch/probe.apk"
installed=true
previous=$("${adb[@]}" shell device_config get activity_manager "$property" | tr -d '\r')
configured=true
"${adb[@]}" shell device_config put activity_manager "$property" 5000
[[ "$("${adb[@]}" shell device_config get activity_manager "$property" | tr -d '\r')" == 5000 ]]
"${adb[@]}" shell pm grant "$package" android.permission.POST_NOTIFICATIONS
start_time=$("${adb[@]}" shell "date '+%m-%d %H:%M:%S.000'" | tr -d '\r')

test_log() {
    "${adb[@]}" logcat -d -T "$start_time" -s TapeCutFgsProbe:I ActivityManager:I AndroidRuntime:E
}
await_log() {
    for _ in {1..32}; do
        log=$(test_log)
        if [[ "$log" == *'TapeCutFgsProbe: FAIL'* ]]; then printf '%s\n' "$log"; return 1; fi
        if [[ "$log" == *"$1"* ]]; then printf '%s\n' "$log" | awk -v phrase="$1" 'index($0, phrase) {print}'; return 0; fi
        sleep .35
    done
    printf 'Did not observe %s\n%s\n' "$1" "$log" >&2
    return 1
}

start_phase() {
    "${adb[@]}" shell am start -W -n "$package/com.tapecut.MainActivity" --es mode "$1"
}
service() { "${adb[@]}" shell dumpsys activity services "$package"; }
foreground() {
    service | awk '/isForeground=true/ && /types=0x00002000/'
}
stopped() {
    for _ in {1..12}; do
        if [[ "$(service)" != *'ServiceRecord'* ]]; then echo 'Service removed'; return 0; fi
        sleep .4
    done
    service
    return 1
}

start_phase first
await_log 'FOREGROUND_WITH_PROGRESS first'
foreground | tee "$scratch/foreground.txt"
test -s "$scratch/foreground.txt"
pid=$("${adb[@]}" shell pidof "$package" | tr -d '\r')
"${adb[@]}" shell input keyevent HOME
await_log 'OS_TIMEOUT first'
stopped
[[ "$("${adb[@]}" shell pidof "$package" | tr -d '\r')" == "$pid" ]]
start_phase retry
await_log 'FOREGROUND_WITH_PROGRESS retry'
await_log 'CANCEL retry'
stopped
if [[ "$(test_log)" == *"did not stop within its timeout: $package"* ]]; then
    echo 'The system reported a foreground service timeout crash' >&2
    exit 1
fi

"${adb[@]}" shell pm revoke "$package" android.permission.POST_NOTIFICATIONS
start_phase no-notification
await_log 'FOREGROUND_WITHOUT_SHADE_NOTIFICATION no-notification'
stopped
echo 'PASS actual Android mediaProcessing timeout, foreground retry, Cancel action, and denied notification'
