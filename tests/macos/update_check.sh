#!/bin/bash
# usage: update_check.sh <older.zip> <release dir with packages and signed latest.json> <new version>
# CI only: installs the older app and lets it update itself, with the release served locally under
# the real GitHub address.
set -euo pipefail # so never "| grep -q": it stops reading at once, and the writer then fails at times
[[ -n "${CI:-}" ]] || { echo "CI only: this changes the hosts file and the trusted certificates" >&2; exit 1; }
old=$1 release=$2 version=$3
root=$(cd "$(dirname "$0")/../.." && pwd)
tls=$(mktemp -d)
app="/Applications/Lance Version.app"
bin=$app/Contents/MacOS/LanceVersion
installed() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null || true; }
answers() { curl -s -o /dev/null http://127.0.0.1:17581/; }
wait_for() { for _ in $(seq "${WAIT:-60}"); do "$@" && return; sleep 1; done; echo "FAIL: timed out: $*"; exit 1; }

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=github.com -addext subjectAltName=DNS:github.com \
    -addext extendedKeyUsage=serverAuth -keyout "$tls/key.pem" -out "$tls/cert.pem" 2>/dev/null
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$tls/cert.pem"
echo "127.0.0.1 github.com" | sudo tee -a /etc/hosts >/dev/null
sudo "$(command -v node)" "$root/scripts/fake-release-server.mjs" "$release" "$tls/cert.pem" "$tls/key.pem" &

ditto -x -k "$old" /Applications
"$bin" >"$tls/host.log" 2>&1 &
wait_for answers
key="$HOME/Library/Application Support/com.dawunjung.tailremote/local.key"
curl -sf -H "X-TailRemote-Local: $(cat "$key")" http://127.0.0.1:17581/i18n-ko.js | grep '[가-힣]' >/dev/null || { echo "FAIL: no language files"; exit 1; }
echo "PASS: the language files are served"
before=$(installed)
# What macOS stores with a granted permission, to recognize the app again
requirement=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^.*designated => //p')

cp "$release/latest.json" "$tls/latest.json"

# A signed update that does not run: the older app has to come back and say so.
broken=$tls/broken bad="$tls/app/Lance Version.app" arch=$(lipo -archs "$bin")
mkdir "$broken" "$tls/app"
ditto "$app" "$bad"
/usr/libexec/PlistBuddy -c 'Set :CFBundleShortVersionString 1.0.1' "$bad/Contents/Info.plist"
echo 'int main(void) { return 0; }' | cc -arch "$arch" -x c -o "$bad/Contents/MacOS/LanceVersion" -
codesign --force --sign "$SIGN_IDENTITY" --timestamp=none "$bad"
ditto -c -k --norsrc --noextattr --keepParent "$bad" "$broken/LanceVersion-1.0.1-$arch.zip"
node "$root/scripts/generate-latest-json.mjs" --version 1.0.1 --artifacts-dir "$broken" --allow-missing
cp "$broken"/*.zip "$broken/latest.json" "$release/"
"$bin" update
undone() {
    [[ "$(installed)" == "$before" ]] && curl -sf -H "X-TailRemote-Local: $(cat "$key")" http://127.0.0.1:17581/api/status |
        grep 'Version 1\.0\.1 did not start' >/dev/null
}
WAIT=150 wait_for undone
echo "PASS: an update that does not start is undone and reported"

sed "s/\"$version\"/\"99.0.0\"/" "$tls/latest.json" >"$release/latest.json"
if out=$("$bin" update 2>&1); then echo "FAIL: a changed manifest was accepted: $out"; exit 1; fi
echo "PASS: a changed manifest is refused: $out"
cp "$tls/latest.json" "$release/latest.json"

"$bin" update
is_new() { [[ "$(installed)" == "$version" ]]; }
wait_for is_new
codesign --verify --deep --strict "$app"
new_requirement=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^.*designated => //p')
[[ "$requirement" == *"certificate leaf"* && "$new_requirement" == "$requirement" ]] || { echo "FAIL: $requirement became $new_requirement"; exit 1; }
codesign --verify -R="$requirement" "$app"
echo "PASS: the identity that permissions are tied to stays the same: $requirement"
swap_done() { ! ls -d "$(dirname "$app")"/.LanceVersion-update-* >/dev/null 2>&1; } # the older app goes once the new one has answered
wait_for swap_done
answers || { echo "FAIL: no answer"; exit 1; }
running() { pgrep -f "$bin" >/dev/null; }
wait_for running
echo "PASS: updated $before -> $(installed) and the new app answers"

host() { pgrep -f "^$bin( |\$)"; }
watcher() { pgrep -f lance-version-restart; }
gone() { ! answers; }
pkill -KILL -f "^$bin( |\$)"; wait_for gone
wait_for answers
echo "PASS: it starts again after it was killed"
pkill -KILL -f "^$bin( |\$)"; until open "$app"; do sleep 1; done # it can refuse right after the end
sleep 40 # longer than the watcher waits after a short run
[[ "$(host | wc -l)" -eq 1 && "$(watcher | wc -l)" -eq 1 ]] || { echo "FAIL: not one app and one watcher"; ps -axo pid,ppid,command | grep -i lance; exit 1; }
echo "PASS: opened by hand meanwhile, it runs once"
pkill -TERM -f "^$bin( |\$)"; wait_for gone
no_watcher() { ! watcher; }
WAIT=5 wait_for no_watcher
sleep 35
gone || { echo "FAIL: it came back after SIGTERM"; exit 1; }
echo "PASS: ended with SIGTERM it stays away, and nothing waits for it"
