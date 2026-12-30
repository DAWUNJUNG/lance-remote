#!/bin/bash
# usage: update_check.sh <older.zip> <release dir with packages and signed latest.json> <new version>
# CI only: installs the older app and lets it update itself, with the release served locally under
# the real GitHub address.
set -euo pipefail
[[ -n "${CI:-}" ]] || { echo "CI only: this changes the hosts file and the trusted certificates" >&2; exit 1; }
old=$1 release=$2 version=$3
root=$(cd "$(dirname "$0")/../.." && pwd)
tls=$(mktemp -d)
app=/Applications/TailRemote.app
bin=$app/Contents/MacOS/TailRemote
installed() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null || true; }
answers() { curl -s -o /dev/null http://127.0.0.1:17581/; }
wait_for() { for _ in $(seq 60); do "$@" && return; sleep 1; done; echo "FAIL: timed out: $*"; exit 1; }

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=github.com -addext subjectAltName=DNS:github.com \
    -addext extendedKeyUsage=serverAuth -keyout "$tls/key.pem" -out "$tls/cert.pem" 2>/dev/null
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "$tls/cert.pem"
echo "127.0.0.1 github.com" | sudo tee -a /etc/hosts >/dev/null
sudo "$(command -v node)" "$root/scripts/fake-release-server.mjs" "$release" "$tls/cert.pem" "$tls/key.pem" &

ditto -x -k "$old" /Applications
"$bin" >"$tls/host.log" 2>&1 &
wait_for answers
key="$HOME/Library/Application Support/com.dawunjung.tailremote/local.key"
curl -sf -H "X-TailRemote-Local: $(cat "$key")" http://127.0.0.1:17581/i18n-ko.js | grep -q '[가-힣]' || { echo "FAIL: no language files"; exit 1; }
echo "PASS: the language files are served"
before=$(installed)
# What macOS stores with a granted permission, to recognize the app again
requirement=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^.*designated => //p')

cp "$release/latest.json" "$tls/latest.json"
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
wait_for answers
running() { pgrep -f "$bin" >/dev/null; }
wait_for running
echo "PASS: updated $before -> $(installed) and the new app answers"
