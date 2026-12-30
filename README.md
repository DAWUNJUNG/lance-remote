# TailRemote (multi-platform fork)

Self-hosted remote desktop over [Tailscale](https://tailscale.com), for macOS, Windows,
Debian/Ubuntu and RHEL/Fedora hosts, with desktop and Android viewer apps.

> **Work in progress, no release yet.** Unofficial, modified fork. Not affiliated with or
> endorsed by the upstream author.

Based on:

- [LewisOrton/tailremote](https://github.com/LewisOrton/tailremote) v2.5.1: hosts, protocol, web viewer
- [iamcheyan/tailremotex11](https://github.com/iamcheyan/tailremotex11): X11 backend and RPM packaging

What this fork adds is described in [DESIGN.md](DESIGN.md).

## Install

Take the file for the computer you want to control from [Releases](https://github.com/DAWUNJUNG/tailremote/releases):

| System | File |
| --- | --- |
| macOS 13+ | `TailRemote-<version>-arm64.dmg` (Apple silicon) or `-x86_64.dmg` (Intel) |
| Windows 10/11 | `TailRemote-<version>-windows-x64-setup.exe` or `-arm64-setup.exe` |
| Debian 12+, Ubuntu 22.04+ | `tailremote-host_<version>_amd64.deb` or `_arm64.deb`; Ubuntu 22.04 and Debian 12 need the `_compat.deb` |
| RHEL, Rocky, Alma 9+, Fedora | `tailremote-host-<version>-1.x86_64.rpm` or `.aarch64.rpm`; details in [linux/README.md](linux/README.md) |

There is no commercial certificate behind these builds, so the first installation shows a warning:

- **macOS** says that the developer cannot be verified. Open the app once, then allow it under System Settings → Privacy & Security → "Open Anyway". Screen Recording and Accessibility are asked once; later updates keep them.
- **Windows** SmartScreen shows "Windows protected your PC": More info → Run anyway.

Later updates come from this repository's releases and are only installed when their signature is right. Installing by itself while nobody is connected is off unless you turn it on.

A host is reachable over your tailnet only. Direct mode (plain HTTP in the local network, with an access token) is off unless you turn it on.

## License

[AGPL-3.0](LICENSE), as upstream. Modified from December 2026 on; see the commit history.

---

이 저장소는 TailRemote를 바탕으로 macOS·Windows·Linux·안드로이드를 함께 지원하도록 고친
비공식 포크입니다. 아직 배포판은 없습니다.
