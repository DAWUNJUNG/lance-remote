#!/bin/bash
# GitHub Actions only: puts our self-signed signing certificate into a temporary keychain and sets
# SIGN_IDENTITY for the later steps. With it macOS recognizes an updated app as the same one and
# keeps its permissions. Without the secrets a test build is signed ad-hoc and a release fails.
#   MACOS_SIGNING_P12 (base64), MACOS_SIGNING_PASSWORD, RELEASE (not empty for a release)
# Afterwards, also when a step failed: security delete-keychain "$RUNNER_TEMP/signing.keychain-db"
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "GitHub Actions only: this changes the keychain search list" >&2; exit 1; }
if [[ -z "${MACOS_SIGNING_P12:-}" || -z "${MACOS_SIGNING_PASSWORD:-}" ]]; then
    [[ -z "${RELEASE:-}" ]] || { echo "::error::A release needs the secrets MACOS_SIGNING_P12 and MACOS_SIGNING_PASSWORD"; exit 1; }
    echo "::notice::No signing certificate here: ad-hoc signature"
    echo "SIGN_IDENTITY=-" >>"$GITHUB_ENV"
    exit 0
fi
pinned=$(sed -n 's/.*certificate leaf = H\\"\([0-9a-f]*\)\\".*/\1/p' "$(dirname "$0")/Sources/TailRemote/UpdaterInstall.swift")
keychain=$RUNNER_TEMP/signing.keychain-db p12=$RUNNER_TEMP/signing.p12
password=$(openssl rand -hex 24)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
(umask 077; base64 -D <<<"$MACOS_SIGNING_P12" >"$p12")
security import "$p12" -P "$MACOS_SIGNING_PASSWORD" -f pkcs12 -k "$keychain" -T /usr/bin/codesign >/dev/null
rm "$p12"
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" >/dev/null
# shellcheck disable=SC2046 # one word per keychain
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
identity=$(security find-identity -p codesigning "$keychain" | awk '/[0-9A-F]{40}/ {print tolower($2); exit}')
[[ -n "$pinned" && "$identity" == "$pinned" ]] || { echo "::error::The certificate ($identity) is not the one that installed apps accept ($pinned)"; exit 1; }
echo "SIGN_IDENTITY=$identity" >>"$GITHUB_ENV"
