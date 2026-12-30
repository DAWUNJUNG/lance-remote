# Development, Packaging & Testing

Building the hosts from source, making a release, and running end-to-end tests.

---

## Build from Source

### macOS
Requires Xcode Command Line Tools (Swift 5.10+) and macOS 13.0+:

```sh
./macos/install.sh
open ~/Applications/TailRemote.app
```

This builds `TailRemote.app`, installs it to `~/Applications/TailRemote.app`, and symlinks the CLI to `/opt/homebrew/bin/tailremote`.

Settings are persisted in `~/Library/Application Support/com.dawunjung.tailremote/settings.json`.

### Windows
Requires CMake 3.24+ and Visual Studio 2022 Build Tools. See [windows/README.md](../windows/README.md) for full Windows setup and build instructions:

```powershell
.\windows\build.ps1 -Architecture x64
```

### Linux
See [linux/README.md](../linux/README.md#build-from-source).

### Slim WebRTC Source Build (macOS Benchmark / Receiver Harness Only)
Production macOS, Windows, and Linux builds use the in-tree C `tailrtc/` engine. If you want to run the macOS head-to-head `MediaTransport` benchmark against libwebrtc M158 as a reference receiver:

```sh
# macOS: build slim WebRTC.xcframework for the reference receiver / benchmark harness
./scripts/webrtc/build-macos.sh
TAILREMOTE_WEBRTC_LOCAL_PATH=/path/to/WebRTC.xcframework swift test --package-path macos
```

---

## Versions

`MAJOR.MINOR.PATCH`, where `PATCH` is the upstream patch number times 100 plus the number of this fork's release. Based on upstream 2.5.1 the first release is `2.5.101`, then `2.5.102`; after merging upstream 2.5.2 it is `2.5.201`. The result sorts above the upstream version it contains and stays three plain numbers, which every package format accepts. Builds outside a release are `2.5.100`.

## Release

`.github/workflows/release.yml` builds every host, collects the desktop viewers (`viewer.yml`) and the Android app (`android.yml`), writes `latest.json` and `SHA256SUMS`, and publishes them.

1. Run the workflow by hand with `publish` off: it builds and checks everything with the version you enter.
2. Push the tag `vX.Y.Z`, or run the workflow again with `publish` on.

Installed hosts read `releases/latest/download/latest.json`, so a draft or pre-release does not reach them.

### How updates are authenticated

There is no commercial code-signing certificate. Instead `latest.json` is signed with Ed25519 and names the SHA-256 of every package.

- The file ends with `,"signature":"<base64>"}` and a newline. The signed bytes are everything before that suffix.
- The public key is compiled into the hosts: `shared/update_trust.h` and `macos/Sources/TailRemote/UpdaterTypes.swift`.
- The private key is the repository secret `UPDATE_SIGNING_KEY` (PEM). Keep an offline copy: **without it, installed hosts can no longer be updated**, and whoever has it can update every host.
- Hosts refuse a manifest without a valid signature, downloads from outside this repository's releases, and packages whose SHA-256 differs.

`scripts/generate-latest-json.mjs` makes the file; `tests/release_manifest.test.mjs` covers it.

### macOS signature

Without a certificate, `SIGN_IDENTITY=- ./macos/release.sh` signs ad hoc. macOS then ties the Screen Recording and Accessibility permissions to that exact build, so **they have to be granted again after each update**. Any certificate that stays the same avoids that, even a self-signed one; `tests/macos/signing_identity_check.sh` shows the difference. To use one, set `SIGN_IDENTITY` to its name in the keychain of the building machine.

With an Apple `Developer ID Application` certificate the release can also be notarized:

```sh
xcrun notarytool store-credentials tailremote --apple-id <your-apple-id> --team-id <YOUR_TEAM_ID> --password <app-specific-password>
NOTARY_PROFILE=tailremote ./macos/release.sh
```

---

## Viewer Checks

These drive `web/` in the installed Google Chrome, headless, against a fake host. Node.js 22+:

```sh
npm ci --prefix tests/e2e/viewer
node tests/e2e/viewer/run.mjs                       # everything
ONLY="split view" node tests/e2e/viewer/run.mjs     # by name
for i in 1 2 3; do SHARD=$i/3 node tests/e2e/viewer/run.mjs & done; wait   # in parallel
```

`run.mjs [web-dir] [shots-dir]` also takes a minified copy of `web/` and a directory for screenshots.
`CHROMIUM=<path>` selects another browser.

---

## End-to-End Tests

With a virtual display active on macOS, run the visual input fixture on the host:

```sh
swift tests/e2e/input-fixture.swift
```

On the viewer machine (Chrome + Node.js 22+):

```sh
HEADED=1 node tests/e2e/viewer.mjs "$HOST_URL/display/virtual" --fixture
```
