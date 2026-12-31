#!/usr/bin/env bash
# Installs the Android app on the phone at the USB cable, as soon as the phone allows it.
#   scripts/phone-install.sh LanceVersion-Android-X.Y.Z.apk
# Installs over an existing app and keeps its settings; it never uninstalls anything.
set -euo pipefail

app=com.dawunjung.tailremote.android
apk=${1:-}

# English, or Korean when the system language is Korean. A Mac keeps that apart from LANG.
language=${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}
[[ $(uname) != Darwin ]] || language=$(defaults read -g AppleLanguages 2>/dev/null | awk -F'"' 'NF > 1 { print $2; exit }') || true
tell() { if [[ $language == ko* ]]; then echo "$2"; else echo "$1"; fi; }

[[ -f $apk ]] || { tell "Usage: $0 LanceVersion-Android-X.Y.Z.apk" "사용법: $0 LanceVersion-Android-버전.apk"; exit 2; }
adb=$(command -v adb || true)
for sdk in "${ANDROID_HOME:-}" "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
  [[ -n $adb || ! -x $sdk/platform-tools/adb ]] || adb=$sdk/platform-tools/adb
done
[[ -n $adb ]] || { tell "adb is missing. Please install the Android platform-tools first." "adb가 없어요. Android platform-tools를 먼저 설치해 주세요."; exit 2; }

said=
say() { if [[ $said != "$1" ]]; then said=$1; tell "$@"; fi; }

# An emulator only counts when ANDROID_SERIAL names it.
phones() { "$adb" devices | awk -v only="${ANDROID_SERIAL:-}" 'NR > 1 && NF > 1 && (only ? $1 == only : $1 !~ /^emulator-/) { print $1, $2 }'; }

while :; do
  found=$(phones) || found=
  read -r serial state <<< "$found" || true
  if [[ -z $found ]]; then
    say "Waiting for the phone. Connect it with a USB cable and turn on 'USB debugging' in Settings › Developer options.
  If a Samsung phone does not let you, first turn off Settings › Security and privacy › 'Auto Blocker'." \
"폰을 기다리고 있어요. USB 케이블로 연결하고, 설정 › 개발자 옵션에서 'USB 디버깅'을 켜 주세요.
  삼성 폰에서 켤 수 없으면 설정 › 보안 및 개인정보 보호 › '보안 위험 자동 차단'을 먼저 꺼 주세요."
  elif [[ $found == *$'\n'* ]]; then
    say "More than one phone is connected. Leave only one, or name it in ANDROID_SERIAL.
$found" \
"폰이 여러 대 연결돼 있어요. 한 대만 남기거나 ANDROID_SERIAL로 정해 주세요.
$found"
  elif [[ $state == device ]]; then
    break
  elif [[ $state == unauthorized ]]; then
    say "Unlock the phone and tap 'Allow' when it asks 'Allow USB debugging?'.
  If it does not ask, unplug the cable and plug it in again." \
"폰 화면을 켜고 잠금을 푼 뒤, 'USB 디버깅을 허용하시겠습니까?' 창에서 '허용'을 눌러 주세요.
  창이 안 보이면 케이블을 뺐다가 다시 꽂아 주세요."
  else
    say "The phone is not ready yet (${state}). If this stays, unplug the cable and plug it in again." \
"폰이 아직 준비되지 않았어요(${state}). 계속 이러면 케이블을 뺐다가 다시 꽂아 주세요."
  fi
  sleep 1
done
export ANDROID_SERIAL=$serial

version() { "$adb" shell dumpsys package "$app" | tr -d '\r' | awk -F= '/^ *versionName=/ && !v { v = $2 } END { print v }'; }
before=$(version)
model=$("$adb" shell getprop ro.product.model | tr -d '\r')
tell "Installing on ${model}. If the phone asks, tap 'Install'." \
"${model}에 설치하고 있어요. 폰에 확인 창이 뜨면 '설치'를 눌러 주세요."
if ! result=$("$adb" install -r "$apk" 2>&1); then
  case $result in
    *INSTALL_FAILED_UPDATE_INCOMPATIBLE*) tell "Not installed. The phone already has this app (version ${before}) with another signature.
  It would have to be removed first, together with its saved computers and settings, so it was left alone." \
"설치하지 못했어요. 폰에 서명이 다른 앱(버전 ${before})이 이미 있어요.
  그 앱을 지워야 설치할 수 있는데, 저장한 컴퓨터와 설정도 함께 지워져요. 그래서 지우지 않았어요." ;;
    *INSTALL_FAILED_VERSION_DOWNGRADE*) tell "Not installed. The phone already has a newer version (${before})." "설치하지 않았어요. 폰에 더 새로운 버전(${before})이 이미 있어요." ;;
    *INSTALL_FAILED_USER_RESTRICTED*) tell "The phone refused. Run this again and tap 'Install' when the phone asks." "폰이 설치를 막았어요. 다시 실행하고 폰의 확인 창에서 '설치'를 눌러 주세요." ;;
    *) tell "Not installed." "설치하지 못했어요." ;;
  esac
  echo "$result" >&2
  exit 1
fi

"$adb" shell am start -S -W -n "$app/.MainActivity" > /dev/null
sleep 3
"$adb" shell pidof "$app" > /dev/null || { tell "Installed, but the app closed right away. 'adb logcat -b crash -d' shows why." "설치했지만 앱이 바로 꺼졌어요. 이유는 'adb logcat -b crash -d'로 볼 수 있어요."; exit 1; }
after=$(version)
tell "Installed, and the app is open. Version ${after}${before:+ (before: ${before})}" \
"설치했고 앱이 켜졌어요. 버전 ${after}${before:+ (이전 ${before})}"
