#!/usr/bin/env bash
# The door for emulators (-PtestHost, see android/app/build.gradle.kts) is never in a release, even when asked for.
set -eu
cd "$(dirname "$0")/../android"
address=198.51.100.77
./gradlew assembleControlDebug assembleRelease -PtestHost="$address"
holds() { unzip -p "app/build/outputs/apk/$1/$2/app-$1-$2.apk" 'classes*.dex' | LC_ALL=C grep -aqF "$address"; }
# First that the search finds it where it is.
holds control debug || { echo "the door is not even in the debug build: this check sees nothing" >&2; exit 1; }
for kind in view control; do
  if holds "$kind" release; then echo "the release build ($kind) has the door for emulators" >&2; exit 1; fi
done
echo "ok: the door is in the debug build only"

# The release build drops and renames what Kotlin does not call, and rtc_jni.c finds these two by name.
for method in 'void onEvent(int,long)' 'void onMessage(byte[])'; do
  grep -qF "com.dawunjung.tailremote.android.Rtc: $method" app/build/outputs/mapping/controlRelease/seeds.txt ||
    { echo "the release build does not keep $method: no viewer could connect" >&2; exit 1; }
done
echo "ok: what the native code calls is in the release build"

# Play Protect blocks the app from a browser for this one declaration, which only the other kind may have.
aapt=$(ls "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/*/aapt2 | tail -1)
declares() { "$aapt" dump xmltree --file AndroidManifest.xml "app/build/outputs/apk/$1/release/app-$1-release.apk" | grep -q BIND_ACCESSIBILITY_SERVICE; }
declares control || { echo "no accessibility service in the build that needs it" >&2; exit 1; }
if declares view; then echo "the view-only build declares an accessibility service" >&2; exit 1; fi
echo "ok: only the build that controls the phone declares an accessibility service"
