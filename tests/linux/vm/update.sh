# shellcheck shell=bash disable=SC2154,SC2024
# Part of guest.sh. Installs 2.5.101, then updates it from a local copy of our release page, signed
# with a throwaway key. Every damaged release must leave the running host alone.
service=tailremote-headless rel=~/fake-release tls=/root/tr-fake-release
unit=tailremote-autoupdate.service
cleanup() {
    sudo pkill -f fake-release-server.mjs || true
    sudo sed -i '/# tr-test$/d' /etc/hosts
    sudo systemctl revert "$unit" 2>/dev/null || true
}
trap cleanup EXIT
old=$(package 2.5.101) new=$(package 2.5.102)
only "$service"; install_package "$old"; systemctl --user restart "$service"; wait_status

mkdir -p "$rel"; find "$rel" -type f -delete; cp "$new" "$rel"; file=$rel/$(basename "$new")
openssl genpkey -algorithm ed25519 -out ~/throwaway.pem; openssl genpkey -algorithm ed25519 -out ~/stranger.pem
sudo mkdir -p "$tls"
sudo openssl req -x509 -newkey rsa:2048 -nodes -keyout "$tls/key.pem" -out "$tls/cert.pem" -days 30 -subj /CN=github.com \
    -addext subjectAltName=DNS:github.com 2>/dev/null
if debian; then sudo cp "$tls/cert.pem" /usr/local/share/ca-certificates/tr-test.crt; sudo update-ca-certificates >/dev/null 2>&1
else sudo cp "$tls/cert.pem" /etc/pki/ca-trust/source/anchors/tr-test.pem; sudo update-ca-trust; fi
echo '127.0.0.1 github.com # tr-test' | sudo tee -a /etc/hosts >/dev/null
sudo node ~/src/scripts/fake-release-server.mjs "$rel" "$tls/cert.pem" "$tls/key.pem" >"$out/server.log" 2>&1 &
sleep 1

manifest() { # manifest <key.pem> [JavaScript that changes the manifest `m`]
    (cd ~/src && node --input-type=module -e "
import { buildRelease, signManifest } from './scripts/generate-latest-json.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
const m = buildRelease({ version: '2.5.102', dir: '$rel', notes: 'test', allowMissing: true }).manifest;
${2:-}
writeFileSync('$rel/latest.json', signManifest(m, readFileSync('$1', 'utf8')));")
}
export TAILREMOTE_UPDATE_URL=https://github.com/DAWUNJUNG/tailremote/releases/latest/download/latest.json TAILREMOTE_UPDATE_PUBKEY
TAILREMOTE_UPDATE_PUBKEY=$(openssl pkey -in ~/throwaway.pem -pubout -outform DER | tail -c 32 | base64)
version() { tailremote --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+'; }
fail() { echo "FAIL: $*"; journalctl -u "$unit" -n 20 -o cat --no-pager; exit 1; }
refused() { # neither the user's command nor the timer's may change anything
    local a b; a=$(tailremote update </dev/null 2>&1 || true); b=$(sudo -E tailremote update --unattended </dev/null 2>&1 || true)
    [[ $(version) == 2.5.101 ]] && status >/dev/null || fail "$1: $a / $b"
    echo "PASS refused, $1: $(grep -hoE '[^ ]*: FAILED|^(Error|Up to date).*' <<<"$a"$'\n'"$b" | sort -u | cut -c1-80 | head -2 | paste -sd '|' -)"
}
each='for (const p of Object.values(m.platforms))'
manifest ~/stranger.pem; refused "signed by another key"
manifest ~/throwaway.pem; sed -i 's/"notes":"test"/"notes":"tesT"/' "$rel/latest.json"; refused "manifest changed after signing"
manifest ~/throwaway.pem "m.version = '2.5.100'; $each p.version = '2.5.100';"; refused "older version"
manifest ~/throwaway.pem "$each p.urls = [p.urls[0].replace('github.com', 'example.com')];"; refused "package on another server"
manifest ~/throwaway.pem
truncate -s -1000 "$file"; refused "truncated package"
cp "$new" "$file"; printf x | dd of="$file" bs=1 seek=5000 conv=notrunc status=none; refused "changed package"
cp "$new" "$file"

[[ $(systemctl is-enabled tailremote-autoupdate.timer || true) == disabled ]] || fail "the timer is on by default"
sudo mkdir -p "/etc/systemd/system/$unit.d"
printf '[Service]\nEnvironment=TAILREMOTE_UPDATE_URL=%s TAILREMOTE_UPDATE_PUBKEY=%s\n' "$TAILREMOTE_UPDATE_URL" "$TAILREMOTE_UPDATE_PUBKEY" |
    sudo tee "/etc/systemd/system/$unit.d/test.conf" >/dev/null
sudo systemctl daemon-reload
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
tailremote update </dev/null >"$out/update.log" 2>&1 || { tail -5 "$out/update.log"; fail "tailremote update"; }
sleep 2; wait_status; [[ $(version) == 2.5.102 ]] || fail "tailremote update: $(version)"
echo "PASS tailremote update: $(version)"
