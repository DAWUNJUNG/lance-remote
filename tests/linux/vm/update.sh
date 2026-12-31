# shellcheck shell=bash disable=SC2154,SC2024
# Part of guest.sh. Installs 2.5.101, then updates it from a local copy of our release page, signed
# with a throwaway key. Every damaged release must leave the running host alone.
service=lance-version-headless rel=~/fake-release tls=/root/tr-fake-release
unit=lance-version-autoupdate.service
cleanup() {
    sudo pkill -f fake-release-server.mjs || true
    pkill -f http.server || true
    sudo sed -i '/# tr-test$/d' /etc/hosts
    sudo systemctl revert "$unit" 2>/dev/null || true
    sed -i '/^TAILREMOTE_UPDATE_/d' ~/.config/tailremote/host.env
}
trap cleanup EXIT
mkdir -p ~/broken; cp /usr/bin/false ~/broken/lance-version
old=$(package 2.5.101) broken=$(package 2.5.102 ~/broken/lance-version)
cp "$broken" ~/broken/; broken=~/broken/$(basename "$broken") new=$(package 2.5.102)
only "$service"; install_package "$old"; systemctl --user restart "$service"; wait_status

next=$rel/v2.5.102 last=$rel/v2.5.101
mkdir -p "$next" "$last"; find "$rel" -type f -delete; ln -sf v2.5.102/latest.json "$rel/latest.json"
file=$next/$(basename "$new"); cp "$new" "$file"
openssl genpkey -algorithm ed25519 -out ~/throwaway.pem; openssl genpkey -algorithm ed25519 -out ~/stranger.pem
sudo mkdir -p "$tls"
sudo openssl req -x509 -newkey rsa:2048 -nodes -keyout "$tls/key.pem" -out "$tls/cert.pem" -days 30 -subj /CN=github.com \
    -addext subjectAltName=DNS:github.com 2>/dev/null
if debian; then sudo cp "$tls/cert.pem" /usr/local/share/ca-certificates/tr-test.crt; sudo update-ca-certificates >/dev/null 2>&1
else sudo cp "$tls/cert.pem" /etc/pki/ca-trust/source/anchors/tr-test.pem; sudo update-ca-trust; fi
echo '127.0.0.1 github.com # tr-test' | sudo tee -a /etc/hosts >/dev/null
sudo node ~/src/scripts/fake-release-server.mjs "$rel" "$tls/cert.pem" "$tls/key.pem" >"$out/server.log" 2>&1 &
sleep 1

manifest() { # manifest <key.pem> [JavaScript that changes the manifest `m`] [version] [folder]
    (cd ~/src && node --input-type=module -e "
import { buildRelease, signManifest } from './scripts/generate-latest-json.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
const m = buildRelease({ version: '${3:-2.5.102}', dir: '${4:-$next}', notes: 'test', allowMissing: true }).manifest;
${2:-}
writeFileSync('${4:-$next}/latest.json', signManifest(m, readFileSync('$1', 'utf8')));")
}
export TAILREMOTE_UPDATE_URL=https://github.com/DAWUNJUNG/lance-version/releases/latest/download/latest.json TAILREMOTE_UPDATE_PUBKEY
TAILREMOTE_UPDATE_PUBKEY=$(openssl pkey -in ~/throwaway.pem -pubout -outform DER | tail -c 32 | base64)
version() { lance-version --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+'; }
fail() { echo "FAIL: $*"; journalctl -u "$unit" -n 20 -o cat --no-pager; exit 1; }
refused() { # neither the user's command nor the timer's may change anything
    local a b; a=$(lance-version update </dev/null 2>&1 || true); b=$(sudo -E lance-version update --unattended </dev/null 2>&1 || true)
    [[ $(version) == 2.5.101 ]] && status >/dev/null || fail "$1: $a / $b"
    echo "PASS refused, $1: $(grep -hoE '[^ ]*: FAILED|^(Error|Up to date).*' <<<"$a"$'\n'"$b" | sort -u | cut -c1-80 | head -2 | paste -sd '|' -)"
}
each='for (const p of Object.values(m.platforms))'
manifest ~/stranger.pem; refused "signed by another key"
manifest ~/throwaway.pem; sed -i 's/"notes":"test"/"notes":"tesT"/' "$next/latest.json"; refused "manifest changed after signing"
manifest ~/throwaway.pem "m.version = '2.5.100'; $each p.version = '2.5.100';"; refused "older version"
manifest ~/throwaway.pem "$each p.urls = [p.urls[0].replace('github.com', 'example.com')];"; refused "package on another server"
manifest ~/throwaway.pem
truncate -s -1000 "$file"; refused "truncated package"
cp "$new" "$file"; printf x | dd of="$file" bs=1 seek=5000 conv=notrunc status=none; refused "changed package"
cp "$new" "$file"

sudo rm -f /var/lib/lance-version/failed-update
[[ $(systemctl is-enabled lance-version-autoupdate.timer || true) == disabled ]] || fail "the timer is on by default"
sudo mkdir -p "/etc/systemd/system/$unit.d"
printf '[Service]\nEnvironment=TAILREMOTE_UPDATE_URL=%s TAILREMOTE_UPDATE_PUBKEY=%s\n' "$TAILREMOTE_UPDATE_URL" "$TAILREMOTE_UPDATE_PUBKEY" |
    sudo tee "/etc/systemd/system/$unit.d/test.conf" >/dev/null
printf 'TAILREMOTE_UPDATE_URL=%s\nTAILREMOTE_UPDATE_PUBKEY=%s\n' "$TAILREMOTE_UPDATE_URL" "$TAILREMOTE_UPDATE_PUBKEY" >>~/.config/tailremote/host.env
sudo systemctl daemon-reload
said() { journalctl -u "$unit" -n 5 -o cat --no-pager | grep "$1"; }
sudo systemctl start "$unit" && fail "updated without a way back"
[[ $(version) == 2.5.101 ]] && echo "PASS without the running version's package: $(said 'could not be undone')" || fail "no way back"
cp "$old" "$last"; manifest ~/throwaway.pem '' 2.5.101 "$last"
if [[ ${1:-} == interrupted ]]; then . "$vm/interrupted.sh"; exit; fi

undone() { # undone <what>: the new version does not run, the old one has to answer again
    wait_status >/dev/null; [[ $(version) == 2.5.101 ]] || fail "$1: left at $(version)"
}
cp "$broken" "$file"; manifest ~/throwaway.pem
before=$(systemctl --user show -p MainPID --value "$service")
sudo systemctl start "$unit" && fail "a version that does not start counts as updated"
undone "timer"; [[ $(systemctl --user show -p MainPID --value "$service") != "$before" ]] || fail "the broken version was never tried"
echo "PASS broken version undone: $(said 'was put back')"
for _ in $(seq 20); do
    curl -fs -H "X-TailRemote-Local: $(cat ~/.config/tailremote/local.key)" http://127.0.0.1:7442/api/status |
        grep -o '"error":"Version 2.5.102 did not start[^"]*' && break; sleep 1
done | grep . || fail "the viewer does not hear of it"
before=$(systemctl --user show -p MainPID --value "$service")
sudo systemctl start "$unit"; [[ $(systemctl --user show -p MainPID --value "$service") == "$before" ]] || fail "tried the broken version again"
echo "PASS not again by itself: $(said 'did not start last time')"
lance-version update </dev/null >"$out/update.log" 2>&1 && fail "lance-version update: broken version counts as updated"
undone "lance-version update"; grep 'was put back' "$out/update.log" || { cat "$out/update.log"; fail "lance-version update says nothing"; }
sudo rm /var/lib/lance-version/failed-update
cp "$new" "$file"; manifest ~/throwaway.pem

# A stand-in for the host, to have somebody connect at the wrong moment
stand_in() { # stand_in <status>...: one per question, the last one from then on
    systemctl --user stop "$service"
    python3 -c '
import http.server, sys
answers = sys.argv[1:]
class Host(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = (answers.pop(0) if len(answers) > 1 else answers[0]).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
http.server.HTTPServer(("127.0.0.1", 7442), Host).serve_forever()' "$@" >"$out/stand-in.log" 2>&1 & fake=$!
    sleep 1
}
free='{"connections":0}' busy='{"connections":1}'
stand_in '{"connections":0,"restartAsksConsent":true}'
sudo systemctl start "$unit" && fail "updated a host that would ask for consent afterwards"
kill $fake; [[ $(version) == 2.5.101 ]] || fail "updated a host that would ask for consent afterwards"
echo "PASS consent would be lost: $(said 'asks on its own screen')"
stand_in "$free" "$busy"
sudo systemctl start "$unit"; kill $fake; [[ $(version) == 2.5.101 ]] || fail "installed under somebody who connected during the download"
echo "PASS connected during the download: $(said 'connected meanwhile')"
stand_in "$free" "$free" "$busy" "$busy" "$free"
sudo systemctl start "$unit"; kill $fake; [[ $(version) == 2.5.102 && $(grep -c GET "$out/stand-in.log") == 5 ]] ||
    fail "did not wait for somebody who connected during the installation: $(version), $(grep -c GET "$out/stand-in.log")"
echo "PASS waited for somebody who connected during the installation"
# That update still waits for its check. Another version that was installed by hand ends it, and is not restarted.
install_package "$old"; systemctl --user start "$service"; wait_status
before=$(systemctl --user show -p MainPID --value "$service")
for _ in $(seq 45); do sudo test -e /var/lib/lance-version/update || break; sleep 1; done
! sudo test -e /var/lib/lance-version/update && [[ $(systemctl --user show -p MainPID --value "$service") == "$before" ]] ||
    fail "another version was installed by hand: still pending, or restarted"
echo "PASS another version installed by hand ends the pending check"

bash "$vm/guest.sh" view 1 --stay 15 >"$out/view.log" 2>&1 & viewer=$!
for _ in $(seq 30); do status | grep 'connections: [1-9]' >/dev/null && break; sleep 1; done
sudo systemctl start "$unit"
[[ $(version) == 2.5.101 ]] && journalctl -u "$unit" -n 5 -o cat --no-pager | grep 'Trying again later' >/dev/null || fail "updated under a connected viewer"
echo "PASS waits while a viewer is connected"
wait $viewer || true
for _ in $(seq 60); do status | grep 'connections: 0' >/dev/null && break; sleep 1; done
settings=$(sha256sum ~/.config/tailremote/settings.json) before=$(systemctl --user show -p MainPID --value "$service")
sudo systemctl start "$unit" || fail "the service did not succeed"
sleep 2; wait_status
[[ $(version) == 2.5.102 && $(systemctl --user show -p MainPID --value "$service") != "$before" &&
    $(sha256sum ~/.config/tailremote/settings.json) == "$settings" ]] || fail "after the automatic update: $(version)"
echo "PASS the timer's service updated to $(version), restarted the host and kept the settings"
install_package "$old"; systemctl --user restart "$service"; wait_status
# As from a terminal on the remote screen, which the restart of the host ends as well
(sleep 2; exec lance-version update) </dev/null >"$out/update.log" 2>&1 & updater=$!
echo $updater | sudo tee "/sys/fs/cgroup$(systemctl --user show -p ControlGroup --value "$service")/cgroup.procs" >/dev/null
wait $updater && fail "the terminal survived: this tested nothing"
while systemctl is-active -q lance-version-update; do sleep 1; done
wait_status; [[ $(version) == 2.5.102 ]] || { tail -5 "$out/update.log"; fail "lance-version update: $(version)"; }
echo "PASS lance-version update from a terminal below the host: $(version)"
