# Lance Version

English · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

Lance Version, an unofficial modified fork of [TailRemote](https://github.com/LewisOrton/tailremote).

Self-hosted remote desktop over [Tailscale](https://tailscale.com), for macOS, Windows,
Debian/Ubuntu and RHEL/Fedora hosts, with desktop and Android viewer apps. An Android phone can be controlled too.

> Not affiliated with or endorsed by the author of TailRemote.

Based on:

- [LewisOrton/tailremote](https://github.com/LewisOrton/tailremote) v2.5.1: hosts, protocol, web viewer
- [iamcheyan/tailremotex11](https://github.com/iamcheyan/tailremotex11): X11 backend and RPM packaging

What this fork adds is described in [DESIGN.md](DESIGN.md).

## Install

Every computer and phone needs [Tailscale](https://tailscale.com/download), signed in to the same tailnet. All files are under [Releases](https://github.com/DAWUNJUNG/lance-version/releases).

**On the computer you want to control:**

| System | File |
| --- | --- |
| macOS 13+ | `LanceVersion-<version>-arm64.dmg` (Apple silicon) or `-x86_64.dmg` (Intel) |
| Windows 10/11 | `LanceVersion-<version>-windows-x64-setup.exe` or `-arm64-setup.exe` |
| Debian 12+, Ubuntu 22.04+ | `lance-version-host_<version>_amd64.deb` or `_arm64.deb`; Ubuntu 22.04 and Debian 12 need the `_compat.deb` |
| RHEL, Rocky, Alma 9+, Fedora | `lance-version-host-<version>-1.x86_64.rpm` or `.aarch64.rpm`; details in [linux/README.md](linux/README.md) |
| Android 13+ | `LanceVersion-Android-<version>.apk`, then Settings → Control this phone; see [below](#controlling-an-android-phone) |

**On the computer or phone you control it from:**

| System | File |
| --- | --- |
| macOS | `LanceVersion-Viewer-<version>-mac-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel) |
| Windows | `LanceVersion-Viewer-<version>-win-<arch>.exe` |
| Linux | `LanceVersion-Viewer-<version>-linux-<arch>.deb` or `.rpm`. The AppImage is for other systems: on Ubuntu it runs without the browser sandbox ([why](viewer/README.md)) |
| Android 9+ | `LanceVersion-Android-<version>.apk` |
| iPhone, iPad, anything else | open the address of the host in a browser |

There is no commercial certificate behind these builds, so the first installation shows a warning:

- **macOS** says that the developer cannot be verified. Open the app once, then allow it under System Settings → Privacy & Security → "Open Anyway". Screen Recording and Accessibility are asked once; later updates keep them.
- **Windows** SmartScreen shows "Windows protected your PC": More info → Run anyway.
- **Android** asks whether this source may install apps.

Later updates come from this repository's releases and are only installed when their signature is right. Installing by itself while nobody is connected is off unless you turn it on.

A host is reachable over your tailnet only. Direct mode (plain HTTP in the local network, with an access token) is off unless you turn it on.

If the upstream TailRemote was installed before: this build keeps Direct mode off until you turn it on again, on the computer itself or with `lance-version direct on`. Do that before you leave if it is your only way in.

## Several screens at once

Put screens where you want them: on Android hold a tab and drag it to a side of another screen, or to the edge for a whole row or column; in the desktop app drag the bar above a screen. Drop it in the middle to change places. Drag the short line between two screens to change their sizes.

A computer with several monitors can show all of them, in equal parts or as they stand on the desk. The real positions need 2.5.105 or later on that computer. Everything is as you left it when you open the app again. An Android phone shows up to six screens at once, fewer if it cannot decode so many.

## One tap from the Home screen

On Android, press ⋮ beside a computer → Make a Home screen widget, or add the "Open screens" widget from the Home screen. Choose up to six computers and monitors and drag them into place; one tap opens them like that. Split view → Make a widget of this view takes what is on screen now. Hold the widget to change it later.

## Controlling an Android phone

Off until you turn it on. In the app open Settings → Control this phone, flip the switch, allow Lance Version under Android's Accessibility settings and allow its notifications. Then pick the phone in the list on your other device and press "Ask the phone". The phone shows who asks and a number; if the other device shows the same number, press "Allow" on the phone. That is needed once per device.

A phone finds other phones through a Mac with Lance Version that is in its list. Without one, scan the QR code under Settings → Control this phone, or open the link shown there. The link holds the access code: whoever has it and is in your tailnet can use the phone. A new code ends the old link and every permission given before.

| | |
| --- | --- |
| See, tap, swipe and type, Korean included | yes |
| Smooth picture | yes, after one press on "Allow screen sharing". Until then, and on the lock screen of some Android versions, about three pictures a second |
| Unlock with a PIN or password | yes, on a number pad in the viewer. The phone locks again when the one who unlocked it is gone |
| Unlock with a pattern | no, use a PIN |
| After the phone restarted | unlock it once by hand; before that Android starts neither Tailscale nor this app |
| Bank apps, password fields and other protected screens | stay black |
| Sound, files to the phone | no |

Tailscale has to run on the phone. Open the link only while Tailscale is on. Older versions of Android (9 to 12) can control other devices, not be controlled.

## Keys

- **Use the app, not a browser tab, if shortcuts matter.** In the app ⌘W, ⌘Q, ⌘Tab, Alt+F4, Alt+Tab, Ctrl+W and the Windows key go to the remote computer and close nothing here. In a browser some of them belong to the browser and close its tab.
- On a Mac the app needs the Accessibility permission for that. It says so while the permission is missing.
- **Ctrl+Alt+Shift+F12** lets this computer have its own keys again: ⌘Tab and ⌘Space on a Mac, Alt+Tab and the Windows key on Windows and Linux. Press it again to send them to the remote computer. Keys that close something (⌘Q, ⌘W, Alt+F4, Ctrl+W) keep going to the remote computer all the time. The one exception is Alt+F4 on Linux: while these keys belong to this computer, it closes the app.
- **Ctrl+Alt+Shift+M** leads to the bars of the app.
- From a Mac to Windows or Linux, ⌘C and ⌘V arrive as Ctrl+C and Ctrl+V. In a Linux terminal use ⇧⌘C and ⇧⌘V, because Ctrl+C stops the running program there.

## Contributing

Report faults and ideas as an [issue](https://github.com/DAWUNJUNG/lance-version/issues). This repository takes no pull requests.

## License

[AGPL-3.0](LICENSE), as upstream. Modified from December 2026 on; see the commit history.
