# Lance Version Viewer for the desktop

Shows the screens of several Lance Version computers side by side. For macOS, Windows and Linux (deb, rpm, AppImage).

## Which Linux package

Take the deb on Debian and Ubuntu and the rpm on Fedora, RHEL and Rocky Linux: the app then always runs its
pages in Chromium's sandbox. The AppImage is for other systems. Where a system does not let programs create
user namespaces, as Ubuntu does since 24.04, the AppImage starts without that sandbox (`--no-sandbox`, added
by its start script), because a single file cannot install the AppArmor profile that the deb brings along.

## Development

| Command | |
|---|---|
| `npm ci && npm run native` | dependencies and the key helper of this system ([native/README.md](native/README.md)) |
| `npm start` | the app |
| `npm test` | unit tests and the key helper |
| `npm run e2e` | the app against fake hosts; its windows stay invisible |
| `npm run dist -- --mac` (`--win`, `--linux`) | packages in `dist/` |

The tests in `test/e2e` with `--show`, and the update tests for Windows and Linux, use the real keyboard and mouse or
install the app: only for a computer that nobody uses. `.github/workflows/viewer.yml` runs all of them.

A packaged app does not start with `--remote-debugging-port` or `--remote-debugging-pipe`. The tests that need one build
their own with `-c.extraMetadata.debugPort=true`; such a build is never published.
