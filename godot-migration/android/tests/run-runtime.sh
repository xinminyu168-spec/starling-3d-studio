#!/usr/bin/env bash
set -euo pipefail
mkdir -p godot-diagnostic
adb shell wm size 480x800
adb shell wm density 160
adb logcat -c
adb logcat -v threadtime > godot-diagnostic/logcat.txt &
logger=$!
collect() {
  adb pull /sdcard/Android/data/com.xs.character.viewer/files/godot-evidence godot-diagnostic/ || true
  adb shell dumpsys activity activities > godot-diagnostic/activities.txt || true
  kill "$logger" 2>/dev/null || true
}
trap collect EXIT
apk_dir=native-v3/app/build/outputs/apk
adb install -r "$apk_dir/debug/app-debug.apk"
adb install -r -t "$apk_dir/androidTest/debug/app-debug-androidTest.apk"
class_name="${1:-GodotEmbeddingTest}"
count="${2:-9}"
adb shell am instrument -w -e class "com.starling.filament.$class_name" com.xs.character.viewer.test/androidx.test.runner.AndroidJUnitRunner | tee godot-diagnostic/instrumentation.txt
noun=tests
if [[ "$count" == 1 ]]; then noun=test; fi
# AndroidJUnitRunner uses the singular for exactly one test.
tr -d '\r' < godot-diagnostic/instrumentation.txt | grep -Fx "OK ($count $noun)"
