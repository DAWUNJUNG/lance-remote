# Key helpers

One small process per platform takes the keyboard while a remote screen has the focus, so that
shortcuts the operating system would act on (⌘Tab, Alt+Tab, the Windows key) reach the remote
computer. The app starts it with its own pid as the only argument.

| stdin | meaning |
|---|---|
| `arm <n>` / `disarm` | start / stop taking keys; `n` counts the times |
| `prompt` | macOS: ask for the Accessibility permission |
| end of file | exit; the keyboard is free again even if the app crashed |

| stdout | meaning |
|---|---|
| `trusted 0` / `trusted 1` | whether taking keys is possible at all |
| `k d <code> <caps>` / `k u <code> <caps>` | key down / up, W3C `KeyboardEvent.code`, CapsLock on (1) or off (0) |
| `h <code>` | this modifier is down: said when `arm` came and, as far as the system tells, again with every key; `k u` tells when it is let go |
| `escape` | the local escape chord was pressed; the helper has already let go |
| `lost <n>` | the helper let go by itself after `arm <n>` (the app is not in front, or the system refused) |

On macOS `keyhelper swap <a> <b>` exchanges two apps in one step and ends: an update that is
interrupted never leaves the place of the app empty.

Keys pressed before `arm` keep their release local. Keys taken while armed keep their release
away from this computer even after `disarm`. A release can get lost, so nothing is held back for long
without a sign that the key is down: on Windows a taken modifier counts for 1 s after `disarm`. Media and brightness keys always stay local.

Build: `node native/build.mjs` (Swift on macOS, zig for Windows and Linux from any system).
`macos.swift` is derived from CokacRemote Viewer (AGPL-3.0, github.com/kstost/cokactail-viewer).
