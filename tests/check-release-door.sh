#!/usr/bin/env bash
# The door for emulators (-PtestHost, see android/app/build.gradle.kts) is never in a release, even when asked for.
set -eu
cd "$(dirname "$0")/../android"
address=198.51.100.77
./gradlew assembleDebug assembleRelease -PtestHost="$address"
holds() { unzip -p "app/build/outputs/apk/$1/app-$1.apk" 'classes*.dex' | LC_ALL=C grep -aqF "$address"; }
# First that the search finds it where it is.
holds debug || { echo "the door is not even in the debug build: this check sees nothing" >&2; exit 1; }
if holds release; then echo "the release build has the door for emulators" >&2; exit 1; fi
echo "ok: the door is in the debug build only"
