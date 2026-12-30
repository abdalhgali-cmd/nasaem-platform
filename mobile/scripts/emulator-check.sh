#!/usr/bin/env bash
# Runs inside android-emulator-runner: $1 is the release APK that testers get.
set -euo pipefail
APK="$1"
PACKAGE=com.nasaemalharamain.app
OUT="$GITHUB_WORKSPACE/emulator-screens"
mkdir -p "$OUT"
cd "$GITHUB_WORKSPACE/mobile/android"
./gradlew :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=com.nasaemalharamain.app.FileViewerInstrumentedTest
adb uninstall "$PACKAGE" >/dev/null 2>&1 || true

adb install -r "$APK"
adb shell dumpsys package "$PACKAGE" | grep -m1 versionName
adb logcat -c
adb shell am start -W -n "$PACKAGE/.MainActivity"
screen() { adb exec-out screencap -p > "$OUT/$1.png"; }
dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml || true; }
tap() { # centre of the last element whose whole text is $1 (the tab bar comes last)
  local b
  b="$(dump | tr '>' '\n' | grep -F -e "text=\"$1\"" -e "content-desc=\"$1\"" | tail -1 | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1 | grep -oE '[0-9]+' | tr '\n' ' ')" || true
  [ -n "$b" ] || return 1
  # shellcheck disable=SC2086
  set -- $b
  adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2))
}
# In the log, for whoever cannot open the artifacts: what is on the screen.
explain() {
  screen "missing"
  echo "--- focus"; adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" || true
  echo "--- uiautomator"; adb shell uiautomator dump /sdcard/ui.xml 2>&1 || true
  echo "--- texts"; adb shell cat /sdcard/ui.xml 2>/dev/null | tee "$OUT/missing.xml" | grep -oE '(text|content-desc)="[^"]+"' | head -60 || true
  echo "--- app log"; adb logcat -d | grep -E "Capacitor|chromium|AndroidRuntime" | tail -40 || true
  if command -v convert >/dev/null; then echo "--- picture"; convert "$OUT/missing.png" -resize 300x -quality 45 jpg:- | base64 -w 0; echo; fi
}
# A slow emulator's own launcher can stop responding and cover the app. Only
# that dialog is dismissed; the same one about our app still fails the check.
wait_for() { for _ in $(seq 1 45); do
  local ui; ui="$(dump)"
  grep -qF "$1" <<<"$ui" && return 0
  if grep -qF "Pixel Launcher isn't responding" <<<"$ui"; then echo "emulator launcher dialog dismissed"; tap "Wait" || true; fi
  sleep 2; done; echo "::error::«$1» never appeared"; explain; return 1; }

wait_for "المتابعة كزائر"
screen "1-start"
tap "المتابعة كزائر"
# The home screen shows a service as open only when the catalogue answers; the
# country visas exist only in QA: opening one proves the app reached it.
wait_for "خدماتنا"
screen "2-home"
tap "التأشيرات"
wait_for "تأشيرة أوغندا"
screen "2-visas"
tap "تأشيرة أوغندا"
wait_for "المطلوب منك"
screen "3-services-from-qa"
if dump | grep -qF "لا يوجد اتصال بالإنترنت"; then echo "::error::the app says it is offline"; explain; exit 1; fi
if adb logcat -d | grep -E "FATAL EXCEPTION|AndroidRuntime: Process: $PACKAGE"; then echo "::error::the app crashed"; exit 1; fi
echo "Release APK runs and shows the QA catalogue."
