#!/bin/bash
# usage: packaged_app_check.sh <TailRemote.app>
# CI only: the packaged app refuses foreign code, and still shows the screen and takes input. It is
# started from the shell of the runner, which already has the permissions a person would grant.
set -euo pipefail
[[ -n "${CI:-}" ]] || { echo "CI only: this opens Direct mode and presses a key" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
app=$1 bin=$1/Contents/MacOS/TailRemote work=$(mktemp -d)
check() { if "${@:2}"; then echo "PASS: $1"; else echo "FAIL: $1"; exit 1; fi; }

if codesign -dv "$app" 2>&1 | grep '^Signature=adhoc' >/dev/null; then
    echo "::notice::Signed ad-hoc: no hardened runtime to check"
else
    arch=$(lipo -archs "$bin")
    echo '#include <stdio.h>
__attribute__((constructor)) static void in(void) { puts("FOREIGN CODE"); fflush(stdout); }' |
        cc -arch "$arch" -dynamiclib -x c -o "$work/foreign.dylib" -
    ditto "$app" "$work/open.app"
    codesign --force --sign - "$work/open.app"
    foreign() { DYLD_INSERT_LIBRARIES=$work/foreign.dylib "$1/Contents/MacOS/TailRemote" --version | grep 'FOREIGN CODE' >/dev/null; }
    refused() { ! foreign "$app"; }
    check "without the hardened runtime, foreign code gets in (so the next check means something)" foreign "$work/open.app"
    check "the packaged app does not load foreign code" refused
fi

"$bin" --headless >"$work/host.log" 2>&1 & host=$!
trap 'kill $host 2>/dev/null || true; wait $host || true; tail -20 "$work/host.log"' EXIT
answers() { for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:17581/ && return; sleep 0.5; done; return 1; }
check "the host answers" answers
key=$(cat "$HOME/Library/Application Support/com.dawunjung.tailremote/local.key")
curl -sf -H "X-TailRemote-Local: $key" http://127.0.0.1:17581/api/status |
    python3 -c 'import json, sys; s = json.load(sys.stdin); print({k: s.get(k) for k in ("screenRecording", "accessibility")})'
url=$("$bin" direct on | grep -oE 'http://[0-9.]+:7444/t/[A-Za-z0-9]+' | grep -v '//127\.' | head -1)
echo '#include <ApplicationServices/ApplicationServices.h>
int main(void) { return !CGEventSourceKeyState(kCGEventSourceStateCombinedSessionState, 59); }' |
    cc -x c -framework ApplicationServices -o "$work/ctrl-is-down" -
python3 -B "$root/tests/linux/vm/observe.py" "$url" --kill-held | tee "$work/viewer.log"
check "the viewer shows a picture of the screen" grep -qE '"v": [1-9]' "$work/viewer.log"
check "a key pressed in the viewer is down here" "$work/ctrl-is-down"
let_go() { for i in $(seq 60); do "$work/ctrl-is-down" || { echo "after about $((i / 10)) s"; return 0; }; sleep 0.1; done; return 1; }
check "the key is let go when its viewer is gone" let_go
"$bin" direct off >/dev/null
