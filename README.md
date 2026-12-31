# Lance Version

Lance Version, an unofficial modified fork of [TailRemote](https://github.com/LewisOrton/tailremote).

Self-hosted remote desktop over [Tailscale](https://tailscale.com), for macOS, Windows,
Debian/Ubuntu and RHEL/Fedora hosts, with desktop and Android viewer apps.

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

## Keys

- **Use the app, not a browser tab, if shortcuts matter.** In the app ⌘W, ⌘Q, ⌘Tab, Alt+F4, Alt+Tab, Ctrl+W and the Windows key go to the remote computer and close nothing here. In a browser some of them belong to the browser and close its tab.
- On a Mac the app needs the Accessibility permission for that. It says so while the permission is missing.
- **Ctrl+Alt+Shift+F12** lets this computer have its own keys again: ⌘Tab and ⌘Space on a Mac, Alt+Tab and the Windows key on Windows and Linux. Press it again to send them to the remote computer. Keys that close something (⌘Q, ⌘W, Alt+F4, Ctrl+W) keep going to the remote computer all the time. The one exception is Alt+F4 on Linux: while these keys belong to this computer, it closes the app.
- **Ctrl+Alt+Shift+M** leads to the bars of the app.
- From a Mac to Windows or Linux, ⌘C and ⌘V arrive as Ctrl+C and Ctrl+V. In a Linux terminal use ⇧⌘C and ⇧⌘V, because Ctrl+C stops the running program there.

## License

[AGPL-3.0](LICENSE), as upstream. Modified from December 2026 on; see the commit history.

---

## 한국어 안내

Lance Version은 TailRemote를 바탕으로 macOS·Windows·Linux·안드로이드에서 모두 쓸 수 있게 만든 비공식 버전이에요. TailRemote를 만든 분과는 관계가 없어요.

1. 모든 컴퓨터와 휴대폰에 [Tailscale](https://tailscale.com/download)을 설치하고 같은 계정으로 로그인하세요.
2. [Releases](https://github.com/DAWUNJUNG/lance-version/releases)에서 파일을 받아 설치하세요. **멀리서 쓰고 싶은 컴퓨터(원격 컴퓨터)** 에는 위의 첫 번째 표에 있는 파일을, **지금 앞에 두고 쓰는 컴퓨터나 휴대폰**에는 두 번째 표에 있는 파일을 설치하면 돼요.
3. 유료 인증서가 없어서 처음 설치할 때 경고가 나와요. macOS에서는 시스템 설정 → 개인정보 보호 및 보안 → 「그래도 열기」를, Windows에서는 「추가 정보」 → 「실행」을 누르세요.
4. 원격 컴퓨터가 Mac이면 화면 기록과 손쉬운 사용을 허용해 주세요. 앞에 두고 쓰는 Mac에서는 손쉬운 사용만 허용하면 돼요.

- **창을 닫거나 앱을 끝내는 단축키(⌘W, ⌘Q, Alt+F4, Ctrl+W)는 앱에서 쓰면 원격 컴퓨터로만 가요.** 브라우저에서 쓰면 브라우저 탭이 닫힐 수 있으니 앱을 쓰세요.
- ⌘Tab, ⌘Space, Alt+Tab, Windows 키를 잠시 이 컴퓨터에서 쓰려면 Ctrl+Alt+Shift+F12를 누르세요. 한 번 더 누르면 다시 원격 컴퓨터로 가요. 창을 닫거나 앱을 끝내는 단축키(⌘Q, ⌘W, Alt+F4, Ctrl+W)는 그동안에도 원격 컴퓨터로 가요. 다만 Linux에서는 이때 Alt+F4를 누르면 앱이 닫혀요.
- Mac에서 Linux 터미널을 쓸 때 복사는 ⇧⌘C, 붙여넣기는 ⇧⌘V예요.
