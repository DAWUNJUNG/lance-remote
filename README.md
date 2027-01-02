# Lance Remote

English · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

Lance Remote, an unofficial modified fork of [TailRemote](https://github.com/LewisOrton/tailremote).

Self-hosted remote desktop over [Tailscale](https://tailscale.com), for macOS, Windows,
Debian/Ubuntu and RHEL/Fedora hosts, with desktop and Android viewer apps. An Android phone can be controlled too.

> Not affiliated with or endorsed by the author of TailRemote.

Based on:

- [LewisOrton/tailremote](https://github.com/LewisOrton/tailremote) v2.5.1: hosts, protocol, web viewer
- [iamcheyan/tailremotex11](https://github.com/iamcheyan/tailremotex11): X11 backend and RPM packaging

What this fork adds is described in [DESIGN.md](DESIGN.md).

## Install

Every computer and phone needs [Tailscale](https://tailscale.com/download), signed in to the same tailnet. Once per tailnet, turn on MagicDNS and HTTPS Certificates in the [Tailscale admin console](https://login.tailscale.com/admin/dns). All files are under [Releases](https://github.com/DAWUNJUNG/lance-remote/releases).

**On the computer you want to control:**

| System | File |
| --- | --- |
| macOS 13+ | `LanceRemote-<version>-arm64.dmg` (Apple silicon) or `-x86_64.dmg` (Intel) |
| Windows 10/11 | `LanceRemote-<version>-windows-x64-setup.exe` or `-arm64-setup.exe` |
| Debian 12+, Ubuntu 22.04+ | `lance-remote-host_<version>_amd64.deb` or `_arm64.deb`; Ubuntu 22.04 and Debian 12 need the `_compat.deb`; details in [linux/README.md](linux/README.md) |
| RHEL, Rocky, Alma 9+, Fedora | `lance-remote-host-<version>-1.x86_64.rpm` or `.aarch64.rpm`; details in [linux/README.md](linux/README.md) |
| Android 13+ | `LanceRemote-Android-PhoneControl-<version>.apk`, then Settings → Control this phone; see [below](#controlling-an-android-phone) |

**On the computer or phone you control it from:**

| System | File |
| --- | --- |
| macOS | `LanceRemote-Viewer-<version>-mac-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel) |
| Windows | `LanceRemote-Viewer-<version>-win-<arch>.exe` |
| Linux | `LanceRemote-Viewer-<version>-linux-<arch>.deb` or `.rpm`. The AppImage is for other systems: on Ubuntu it runs without the browser sandbox ([why](viewer/README.md)) |
| Android 9+ | `LanceRemote-Android-<version>.apk` |
| iPhone, iPad, anything else | open the address of the host in a browser |

`<version>` is the newest number on the releases page. `<arch>`: most PCs are `x64` / `amd64` / `x86_64`; take `arm64` / `aarch64` only for a computer with an ARM processor.

There is no commercial certificate behind these builds, so the first installation shows a warning:

- **macOS** says that the developer cannot be verified. Open the app once, then allow it under System Settings → Privacy & Security → "Open Anyway". Screen Recording and Accessibility are asked once; later updates keep them.
- **Windows** SmartScreen shows "Windows protected your PC": More info → Run anyway.
- **Android** asks whether this source may install apps. On a Samsung phone "Auto Blocker" (Settings → Security and privacy) may refuse it until it is turned off.
- **Two files for Android**: the plain one can only connect to other devices. `PhoneControl` lets the phone be controlled as well, and for that it contains the Accessibility permission. Google Play Protect blocks any app with that permission that does not come from a store, in some countries without a way to go on. That is a rule about the permission, not a find of something harmful; the source is all here. Most people need only the plain file. If you do want to control this phone, install `PhoneControl` over it (your list stays); where Play Protect refuses it, that works only while "Scan apps with Play Protect" is paused in the Play Store. Turn it on again afterwards.

Later updates come from this repository's releases and are only installed when their signature is right. The desktop and Android apps update by themselves while you don't use them; Android asks once for permission to do so; on Android 9 to 11 you confirm each update. On a computer that is controlled, installing by itself while nobody is connected is off unless you turn it on in the menu of its Lance Remote icon (Linux: [linux/README.md](linux/README.md)). The Linux packages of the desktop app (`.deb`, `.rpm`) only tell you about a new version.

A host is reachable over your tailnet only. Direct mode (plain HTTP in the local network, with an access token) is off unless you turn it on.

If the upstream TailRemote was installed before: this build keeps Direct mode off until you turn it on again, on the computer itself or with `lance-remote direct on` (on a Mac: `"/Applications/Lance Remote.app/Contents/MacOS/LanceRemote" direct on`). Do that before you leave if it is your only way in.

## First connection

1. Start Lance Remote on the computer you want to control. A Mac asks for Screen Recording and Accessibility. On Linux, start it as your own user: `systemctl --user enable --now lance-remote-host.service`
2. Start Lance Remote Viewer on this computer and pick the other one in the list. On a phone, scan the QR code in the Lance Remote window of the computer, or type its address.

There is no password in between. The devices in your tailnet at the first start can control the computer; one that joins later has to be let in once. One device uses a computer at a time, and another one can take over with a press. [SECURITY.md](SECURITY.md) says what that means and what the person at the computer sees. For the computers of several people, read [In a company](docs/COMPANIES.md) first.

## Only watching

"View only" in the toolbar (desktop app: also in the ⋮ menu of a screen, or for all screens of a tab under "Arrange screens") shows the screen and sends nothing you press, so that a slip of the hand changes nothing there. It stays on until you turn it off: the apps remember it per monitor, a browser for the whole computer. It protects against slips, not against people: see [SECURITY.md](SECURITY.md).

## Several screens at once

Put screens where you want them: on Android hold a tab and drag it to a side of another screen, or to the edge for a whole row or column; in the desktop app drag the bar above a screen. Drop it in the middle to change places. Drag the short line between two screens to change their sizes.

A computer with several monitors can show all of them, in equal parts or as they stand on the desk. The real positions need 2.5.105 or later on that computer. Everything is as you left it when you open the app again. An Android phone shows up to six screens at once, fewer if it cannot decode so many.

## One tap from the Home screen

On Android, press ⋮ beside a computer → Make a Home screen widget, or add the "Open screens" widget from the Home screen. Choose up to six computers and monitors and drag them into place; one tap opens them like that. Split view → Make a widget of this view takes what is on screen now. Hold the widget to change it later.

## Controlling an Android phone

Off until you turn it on. In the app open Settings → Control this phone, flip the switch, allow Lance Remote under Android's Accessibility settings and allow its notifications. Then pick the phone in the list on your other device and press "Ask the phone". The phone shows who asks and a number; if the other device shows the same number, press "Allow" on the phone. That is needed once per device.

An Android phone cannot ask Tailscale itself which devices there are. It learns them from a computer with Lance Remote that is in its list (a Mac from 2.5.107 on, Windows and Linux from 2.5.108 on), and shows those that are not ready too, with the reason. Without such a computer, scan the QR code under Settings → Control this phone, or open the link shown there. The link holds the access code: whoever has it and is in your tailnet can use the phone. A new code ends the old link and every permission given before.

| | |
| --- | --- |
| See, tap, swipe and type, Korean included | yes |
| Smooth picture | yes, after one press on "Allow screen sharing". Until then, and on the lock screen of some Android versions, about three pictures a second |
| Unlock with a PIN or password | yes, on a number pad in the viewer. The phone locks again when the one who unlocked it is gone |
| Unlock with a pattern | no, use a PIN |
| After the phone restarted | unlock it once by hand; before that Android starts neither Tailscale nor this app |
| Bank apps, password fields and other protected screens | stay black. Where such a screen tells Android its buttons, they are drawn on the black picture with their names, and can be pressed. After a page that asks for the PIN, Android 16 may hide everything until you have changed the app once or twice |
| Questions that Android 16 reserves for a hand at the phone: installing an app, permissions, Play Protect | seen, but not pressed. The viewer says so, and the key Back closes them |
| Spread two fingers, on the phone or on a trackpad | zooms what the phone shows |
| Sound, files to the phone | no |

Tailscale has to run on the phone. Open the link only while Tailscale is on. Older versions of Android (9 to 12) can control other devices, not be controlled.

## Fingers on a phone that controls a computer

The first button of the bar at the bottom opens the choice between a trackpad (the finger moves the pointer) and touch (you press right on the picture), the size of the mouse buttons (hidden, small, large) and the list of all gestures. On the trackpad two fingers scroll and spread to enlarge the picture, two fingers tapped are a right click, and three fingers up, down or sideways show all windows, show the desktop or change it, as far as the system at the other end has that.

## Keys

- **Use the app, not a browser tab, if shortcuts matter.** In the app ⌘W, ⌘Q, ⌘Tab, Alt+F4, Alt+Tab, Ctrl+W and the Windows key go to the remote computer and close nothing here. In a browser some of them belong to the browser and close its tab. In "View only" the keys belong to this computer.
- On a Mac the app needs the Accessibility permission for that. It says so while the permission is missing.
- **Ctrl+Alt+Shift+F12** lets this computer have its own keys again: ⌘Tab and ⌘Space on a Mac, Alt+Tab and the Windows key on Windows and Linux. Press it again to send them to the remote computer. Keys that close something (⌘Q, ⌘W, Alt+F4, Ctrl+W) keep going to the remote computer all the time. The one exception is Alt+F4 on Linux: while these keys belong to this computer, it closes the app.
- **Ctrl+Alt+Shift+M** leads to the bars of the app.
- From a Mac to Windows or Linux, ⌘C and ⌘V arrive as Ctrl+C and Ctrl+V. In a Linux terminal use ⇧⌘C and ⇧⌘V, because Ctrl+C stops the running program there.

## Turning it off, removing it

- **macOS**: Quit in the menu of the icon stops every access. To remove it, turn off Remote Unlock in the window first, quit, and move the app to the Trash.
- **Windows**: if Remote Unlock is on, turn it off in the window first; then Quit in the menu of the icon. Remove it under Settings → Apps.
- **Linux**: `systemctl --user disable --now lance-remote-host.service`; remove the package with `apt remove` or `dnf remove`.
- `tailscale serve --https=7443 off` takes back the address in your tailnet, if it is still listed by `tailscale serve status`.

## Contributing

Report faults and ideas as an [issue](https://github.com/DAWUNJUNG/lance-remote/issues). This repository takes no pull requests.

## License

[AGPL-3.0](LICENSE), as upstream. Modified from December 2026 on; see the commit history.
