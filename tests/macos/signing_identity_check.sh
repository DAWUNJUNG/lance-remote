#!/bin/bash
# macOS stores a granted permission together with the app's designated requirement. For an ad-hoc
# and a self-signed identity, check whether a second build still satisfies that of the first.
# CI only: it adds a temporary keychain to the search list.
set -euo pipefail
[[ -n "${CI:-}" ]] || { echo "CI only: this changes the keychain search list" >&2; exit 1; }
work=$(mktemp -d)

make_app() { # <dir> <exit code, to make the builds differ> <identity>
    mkdir -p "$1/T.app/Contents/MacOS"
    printf 'int main(void){return %s;}' "$2" | clang -x c - -o "$1/T.app/Contents/MacOS/T"
    plutil -create xml1 "$1/T.app/Contents/Info.plist"
    plutil -insert CFBundleIdentifier -string com.dawunjung.tailremote "$1/T.app/Contents/Info.plist"
    plutil -insert CFBundleExecutable -string T "$1/T.app/Contents/Info.plist"
    codesign --force --sign "$3" --timestamp=none "$1/T.app"
}
requirement() { codesign -d -r- "$1/T.app" 2>/dev/null | sed -n 's/^.*designated => //p'; }
survives() { codesign --verify -R="$(requirement "$1")" "$2/T.app"; }

make_app "$work/adhoc1" 1 -
make_app "$work/adhoc2" 2 -
echo "ad-hoc:      $(requirement "$work/adhoc1")"
if survives "$work/adhoc1" "$work/adhoc2"; then echo "unexpected: ad-hoc survives"; exit 1; fi
echo "             the update does not satisfy it: permissions are lost"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=TailRemote CI throwaway" \
    -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" \
    -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
# "security import" only reads the older PKCS#12 algorithms.
openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/cert.pem" -out "$work/id.p12" -passout pass:ci \
    -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
keychain="$work/ci.keychain-db"
security create-keychain -p ci "$keychain"
security unlock-keychain -p ci "$keychain"
security import "$work/id.p12" -P ci -f pkcs12 -k "$keychain" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple: -s -k ci "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
identity=$(security find-identity -p codesigning "$keychain" | awk '/[0-9A-F]{40}/ {print $2; exit}')
make_app "$work/self1" 1 "$identity"
make_app "$work/self2" 2 "$identity"
echo "self-signed: $(requirement "$work/self1")"
survives "$work/self1" "$work/self2"
echo "             the update satisfies it: permissions are kept"
