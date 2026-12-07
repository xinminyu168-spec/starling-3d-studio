#!/usr/bin/env bash
set -euo pipefail
mkdir -p diagnostic
adb shell wm size 480x800
adb shell wm density 160
# Force software IME even on emulator hardware-keyboard configurations.
adb shell settings put secure show_ime_with_hard_keyboard 1
adb logcat -c
adb logcat -v threadtime > diagnostic/live-logcat.txt &
logger=$!
collect() {
  adb devices -l > diagnostic/adb-final.txt || true
  free -m > diagnostic/host-memory.txt || true
  sudo dmesg | tail -100 > diagnostic/host-kernel.txt || true
  adb pull /sdcard/Android/data/com.xs.character.viewer/files/model-test-evidence diagnostic/ || true
  kill "$logger" 2>/dev/null || true
}
trap collect EXIT
apk_dir=native-v3/app/build/outputs/apk
adb install -r "$apk_dir/debug/app-debug.apk"
adb install -r -t "$apk_dir/androidTest/debug/app-debug-androidTest.apk"
runner=com.xs.character.viewer.test/androidx.test.runner.AndroidJUnitRunner
for test_class in ModelLibraryTest ModelLodTest ModelDirectRenderTest; do
  adb shell am instrument -w -e class "com.starling.filament.$test_class" "$runner" | tee "diagnostic/$test_class.txt"
  grep -E '^OK \([1-9][0-9]* tests?\)' "diagnostic/$test_class.txt"
done
