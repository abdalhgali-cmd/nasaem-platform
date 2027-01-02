#!/usr/bin/env bash
# Runs inside android-emulator-runner: $1 is the release APK that testers get.
set -euo pipefail
APK="$1"
PACKAGE=com.nasaemalharamain.app
# The emulator can die under a page; adb then waits for it for ever. Say so,
# with what the machine knows, instead of hanging.
adb() {
  if timeout 60 "$(type -P adb)" "$@"; then return 0; fi
  local code=$?
  if [ "$code" = 124 ] && ! timeout 5 "$(type -P adb)" get-state >/dev/null 2>&1; then
    { echo "::error::the emulator itself stopped (adb $*)"; free -m; sudo dmesg | tail -15; pgrep -fa qemu-system | cut -c1-160 || echo "no emulator process"; ls -la /tmp/android-runner 2>/dev/null; } >&2
    kill $$
  fi
  return "$code"
}
OUT="$GITHUB_WORKSPACE/emulator-screens"
mkdir -p "$OUT"
cd "$GITHUB_WORKSPACE/mobile/android"
./gradlew :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=com.nasaemalharamain.app.FileViewerInstrumentedTest
# The build's daemon would keep taking the processor the emulator needs.
./gradlew --stop >/dev/null || true
adb uninstall "$PACKAGE" >/dev/null 2>&1 || true

timeout 240 "$(type -P adb)" install -r "$APK"
adb shell dumpsys package "$PACKAGE" | grep -m1 versionName
# The launcher re-reads its icons after an install and can hang on a small
# machine: it gets time to finish, and its «isn't responding» window may not
# cover the app. Our own app hanging or crashing is read from the log (failed).
adb shell settings put global hide_error_dialogs 1
adb shell input keyevent KEYCODE_HOME
sleep 25
adb logcat -b all -c || adb logcat -c
adb shell am start -W -n "$PACKAGE/.MainActivity"
screen() { echo "at: $1"; adb exec-out screencap -p > "$OUT/$1.png"; }
dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml || true; }
# Bounds of the last element whose whole text is $1 (the tab bar comes last),
# or else of the one whose text begins with it (a card with a line under its name).
where() {
  local all found; all="$(dump | tr '>' '\n')"
  found="$(grep -F -e "text=\"$1\"" -e "content-desc=\"$1\"" <<<"$all" || grep -F -e "text=\"$1 " <<<"$all" || true)"
  tail -1 <<<"$found" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1 | grep -oE '[0-9]+' | tr '\n' ' ' || true
}
tap() { # its centre, once two readings agree: a screen still settling moves its buttons
  local b before=""
  for _ in 1 2 3 4 5 6; do b="$(where "$1")"; [ -n "$b" ] && [ "$b" = "$before" ] && break; before="$b"; sleep 1; done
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
  echo "--- app process: $(adb shell pidof "$PACKAGE" || echo none)"
  echo "--- crashes"; adb logcat -b crash -d | tail -60 || true
  echo "--- what Android did with the app"
  adb logcat -d | grep -E "$PACKAGE|Capacitor|chromium|ActivityTaskManager|lmkd|lowmemorykiller" | grep -vE "uiautomator|AndroidRuntime: (Calling|Using|Leaving)" | tail -80 | cut -c1-300 || true
}
# grep reads to the end (no -q): with pipefail, an early exit would hide a match.
crashed() { adb logcat -b crash -d | grep -F "Process: $PACKAGE" >/dev/null || adb logcat -d | grep -E "ANR in $PACKAGE" >/dev/null; }
# A slow emulator's own launcher can stop responding or restart and take the
# screen. Its dialog is dismissed and the app, still running, is brought back
# once (and that is said). A crash of the app, or the same dialog about it,
# still fails the check.
BROUGHT_BACK=0
wait_for() { for _ in $(seq 1 45); do
  local ui; ui="$(dump)"
  grep -qF "$1" <<<"$ui" && return 0
  if crashed; then echo "::error::the app crashed or stopped responding"; explain; return 1; fi
  if grep -qF "Pixel Launcher isn't responding" <<<"$ui"; then echo "emulator launcher dialog dismissed"; tap "Wait" || true; fi
  if [ "$BROUGHT_BACK" = 0 ] && adb shell pidof "$PACKAGE" >/dev/null && adb shell dumpsys window | grep "mCurrentFocus" | grep -F "NexusLauncherActivity" >/dev/null; then
    BROUGHT_BACK=1
    echo "::warning::the emulator's launcher took the screen while the app was running; the app is opened again once"
    adb logcat -d | grep -E "ActivityTaskManager|ActivityManager" | tail -25 | cut -c1-260 || true
    adb shell am start -n "$PACKAGE/.MainActivity" || true
  fi
  sleep 2; done; echo "::error::«$1» never appeared"; explain; return 1; }

# Waits for $1 and presses it; a screen that changed in between is read again.
press() { local n; for n in 1 2 3; do wait_for "$1" || return 1; tap "$1" && return 0; sleep 2; done
  echo "::error::«$1» is written on the screen but could not be pressed"; explain; return 1; }

wait_for "المتابعة كزائر"
screen "1-start"
press "المتابعة كزائر"
# The home screen shows a service as open only when the catalogue answers; the
# country visas exist only in QA: opening one proves the app reached it.
wait_for "خدماتنا"
screen "2-home"
press "التأشيرات"
wait_for "تأشيرة أوغندا"
screen "2-visas"
press "تأشيرة أوغندا"
wait_for "المطلوب منك"
screen "3-services-from-qa"
if dump | grep -F "لا يوجد اتصال بالإنترنت" >/dev/null; then echo "::error::the app says it is offline"; explain; exit 1; fi
if crashed || adb logcat -d | grep -E "FATAL EXCEPTION|AndroidRuntime: Process: $PACKAGE"; then echo "::error::the app crashed"; exit 1; fi
echo "Release APK runs and shows the QA catalogue."
