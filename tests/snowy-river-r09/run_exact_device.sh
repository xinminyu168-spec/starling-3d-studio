#!/usr/bin/env bash
set -euo pipefail
# Run only against the isolated debug preview. Never uninstall or touch the production package.
APK=${1:?preview app APK}
TEST=${2:?preview instrumentation APK}
PROJECT=${3:?exact R08 or R09 .starling.zip}
PKG=com.xs.character.viewer.snowypreview
adb get-state
adb install -r "$APK"
adb install -r -t "$TEST"
adb shell "run-as $PKG mkdir -p files"
adb shell -T "run-as $PKG sh -c 'cat > files/r09-input.starling.zip'" < "$PROJECT"
mkdir -p r09-evidence
set +e
adb shell am instrument -w -e class com.starling.filament.SnowyRiverFullR09Test "$PKG.test/androidx.test.runner.AndroidJUnitRunner" | tee r09-evidence/instrumentation.txt
rc=${PIPESTATUS[0]}
set -e
adb pull "/sdcard/Android/data/$PKG/files/r09-evidence" r09-evidence/ || true
adb shell dumpsys meminfo "$PKG" > r09-evidence/meminfo-after.txt || true
test "$rc" = 0
grep -E '^OK \(1 test\)' r09-evidence/instrumentation.txt
