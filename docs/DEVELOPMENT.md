# Development, Packaging & Testing

Building the hosts from source, making a release, and running end-to-end tests.

---

## Build from Source

### macOS
Requires Xcode Command Line Tools (Swift 5.10+) and macOS 13.0+:

```sh
./macos/install.sh
open ~/Applications/"Lance Version.app"
```

This builds `Lance Version.app`, installs it to `~/Applications/Lance Version.app`, and symlinks the CLI to `/opt/homebrew/bin/lance-version`.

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

## Release

See [RELEASING.md](RELEASING.md). Builds outside a release have the version `2.5.100`. `SIGN_IDENTITY=- ./macos/release.sh` packages the Mac app without our certificate; such a build cannot update itself.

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
