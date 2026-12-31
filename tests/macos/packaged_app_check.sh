#!/bin/bash
# usage: packaged_app_check.sh <Lance Version.app>
# CI only: the packaged app has the hardened runtime, and still shows the screen and takes input.
# It is started from the shell of the runner, which already has the permissions a person would grant.
set -euo pipefail
[[ -n "${CI:-}" ]] || { echo "CI only: this opens Direct mode and presses a key" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
app=$1 bin=$1/Contents/MacOS/LanceVersion work=$(mktemp -d)
check() { if "${@:2}"; then echo "PASS: $1"; else echo "FAIL: $1"; exit 1; fi; }

hardened() { codesign -dv "$app" 2>&1 | grep 'flags=.*runtime' >/dev/null; }
if [[ "${SIGN_IDENTITY:--}" == - ]]; then
    echo "::notice::Signed ad-hoc: without the hardened runtime"
else # that it keeps foreign code out does not show here: the runners have System Integrity Protection off
    csrutil status
    check "the app is signed with the hardened runtime" hardened
fi

# opened while another host has the port, which is quit later
python3 -m http.server 17581 --bind 127.0.0.1 --directory "$work" >/dev/null 2>&1 & other=$!
until curl -s -o /dev/null http://127.0.0.1:17581/; do sleep 0.2; done
"$bin" --headless >"$work/host.log" 2>&1 & host=$!
trap 'kill $host 2>/dev/null || true; wait $host || true; tail -20 "$work/host.log"' EXIT
sleep 5
check "it runs without the port" kill -0 $host
kill $other; wait $other || true
key_file="$HOME/Library/Application Support/com.dawunjung.tailremote/local.key"
answers() { for _ in $(seq 120); do [[ -s "$key_file" ]] && curl -s -o /dev/null http://127.0.0.1:17581/ && return; sleep 0.5; done; return 1; }
check "the host answers once the port is free" answers
key=$(cat "$key_file")
curl -sf -H "X-TailRemote-Local: $key" http://127.0.0.1:17581/api/status |
    python3 -c 'import json, sys; s = json.load(sys.stdin); print({k: s.get(k) for k in ("screenRecording", "accessibility")})'
url=$("$bin" direct on | grep -oE 'http://[0-9.]+:7444/t/[A-Za-z0-9]+' | grep -v '//127\.' | head -1)
echo '#include <ApplicationServices/ApplicationServices.h>
int main(void) { return !CGEventSourceKeyState(kCGEventSourceStateCombinedSessionState, 59); }' |
    cc -x c -framework ApplicationServices -o "$work/ctrl-is-down" -
python3 -B "$root/tests/linux/vm/observe.py" "$url" --kill-held | tee "$work/viewer.log"
check "the viewer shows a picture of the screen" grep -qE '"v": [1-9]' "$work/viewer.log"
check "a key pressed in the viewer is down here" "$work/ctrl-is-down"
let_go() { # before the session itself ends, which takes 7.5 s
    local since=$SECONDS
    while ((SECONDS - since < 6)); do "$work/ctrl-is-down" || { echo "after $((SECONDS - since)) s"; return 0; }; sleep 0.1; done
    return 1
}
check "the key is let go when its viewer is gone" let_go
"$bin" direct off >/dev/null
