---
name: lance-version
description: Autonomously install, configure networking, start, inspect, and troubleshoot the Lance Version remote desktop host via CLI.
---

# Lance Version Agent Skill

Lance Version is a self-hosted remote desktop host (AGPL-3.0) without a relay server, for macOS 13+ (Apple Silicon and Intel), Windows 10/11 (x64, Arm) and Linux (Wayland and X11; Debian/Ubuntu, RHEL/Rocky/Fedora, Arch). It is an unofficial, modified fork at `https://github.com/DAWUNJUNG/lance-version`, based on TailRemote, `https://github.com/LewisOrton/tailremote`. Its packages carry no commercial code signature; every release ships `SHA256SUMS`. Only controlled hosts install it.

## Principles
- **Reply in the user's language.** Detect OS, CPU arch, and Linux display server first; fail fast only on truly unsupported environments (32-bit OS). Without a prebuilt package, offer to build locally from source (`./macos/install.sh` or `linux/README.md`) if build tools are present and they agree.
- **Never replace upstream TailRemote.** If its app or package is installed, say so and let the user decide; both use the same ports.
- **Be fully agentic**: Install, configure, verify, and troubleshoot autonomously. Ask the user only for account login, OS permission/UAC prompts, network choice, or system network changes.
- **ELI5 when needed**: Explain in one sentence that Lance Version has no relay server, so access outside Wi-Fi uses a free private "virtual LAN cable".

## 1. Network Choice
- Reuse any active VPN/mesh (Tailscale -> Tailscale mode; others -> Direct Network).
- Otherwise, **ask the user to choose**: (1) **Local LAN only** (Direct Network, no VPN) or (2) **Remote access via Tailscale** (free personal tier, automatic HTTPS).
- Configure the host and remind the user to join their viewing device to the same network.

## 2. Install & Configure
- Take the package matching OS/arch from `https://api.github.com/repos/DAWUNJUNG/lance-version/releases/latest`, and verify it against `SHA256SUMS` from the same release before installing; abort immediately if verification fails. If `gh` is available, also run `gh attestation verify FILE --repo DAWUNJUNG/lance-version`:
  - **macOS**: `LanceVersion-VERSION-{arm64,x86_64}.zip` (`ditto -x -k`) or `.dmg` (macOS 14+). Install `Lance Version.app` to `/Applications` and symlink `Lance Version.app/Contents/MacOS/LanceVersion` onto `PATH` as `lance-version`. The app is not notarized: the user has to allow it once in System Settings -> Privacy & Security, and grants its permissions again after an update.
  - **Windows**: run `LanceVersion-VERSION-windows-{x64,arm64}-setup.exe /VERYSILENT` (may prompt UAC; adds `lance-version` to `PATH` and creates the firewall rule for `LanceVersion.exe`).
  - **Linux**: pick the file as described in `linux/README.md`, install it with `apt`, `dnf` or `pacman`, then enable the user service `lance-version-host.service`, or `lance-version-headless.service` without a monitor or login. The firewall is left untouched; GNOME/KDE Wayland asks once for approval on the machine's own screen.
- Discover commands via `lance-version --help` and read plain-text `Key: Value` output; never hand-edit `settings.json`.
- Start host, enable `direct` mode if not using Tailscale, add a HiDPI virtual display on headless macOS if `Displays` is `0` (or `--headless` on Hyprland/Sway), and verify `lance-version status`. On macOS/Windows, `lance-version wake <peer|mac>` wakes sleeping peers locally or via any online Tailscale peer on the target's LAN.

## 3. Handoff
- **Open the desktop window** (`open -a "Lance Version"` / `LanceVersion.exe` / `lance-version`) so the user sees the QR code, status, and built-in `Grant` / `Open Console` buttons.
- Share the URL/QR and explain viewer requirements: viewers need **no Lance Version app** (just a browser on the same LAN/VPN, or Tailscale signed into the same account in Tailscale mode).
- Briefly note: launch-at-login is automatic; viewer stream modes are **`Maxxing`** and **`Data Saver`**; optional **Remote Unlock** in the app window enables Lock Screen / UAC control (macOS, Windows, and Linux GNOME).
- **Windows Remote Unlock over Tailscale**: Always check and offer to enable Tailscale **Unattended Mode** (`tailscale set --unattended` or Preferences -> Run unattended) together with Remote Unlock so Tailscale stays online before Windows login after a reboot.

## 4. Troubleshooting (Diagnostics / Lag / Relay / Direct)
- **Start with `lance-version status`**: Read its self-describing `Key: Value` output (OS/codecs, capture/encoder/ICE/frame state, errors, `Hints`, `Sessions`, `Peers`, and log commands) before hunting OS logs. The viewer's **Copy for AI** button also includes redacted WebRTC transport stats.
- **Browser extensions**: Lance Version opens Chromium in `--app=` mode. If shortcuts (e.g. `Ctrl+A/C/V`) or rendering break, test in Incognito or a clean profile first; extensions (translation, Vimium, Dark Reader) can intercept keys before the page sees them (`chrome://extensions` -> Details -> Site access -> On click, or exclude `*.ts.net` / LAN IP).
- **Page loads but ICE stalls at `checking`**: Web UI uses `tcp:7443`, while WebRTC media uses ephemeral UDP (`udp:*`). Check restrictive Tailscale ACLs/grants or host firewalls (including Linux `ufw`/`nftables`) to allow viewer-to-host `tcp:7443` + `udp:*` (or Direct TCP + WebRTC UDP).
- **Lag / DERP relay**: A split top grab-handle (`━━━ • ━━━`) or `DERP (<region>)` means relayed traffic. Run `tailscale status` and `tailscale netcheck` (or `wg show`, `easytier-cli peer`, `netbird status -d`, `zerotier-cli peers` for other VPNs). On metered/constrained links, suggest **`Data Saver`**.
- **Network safety**: Ask before changing firewall, proxy/VPN routing, or router settings; only modify personal/home networks (never corporate/managed policies), scope firewall rules narrowly, note prior values, and revert immediately if anything breaks.
- Fix in order (local before router):
  1. **Proxy / TUN / VPN conflict**: Bypass the mesh/VPN process and route its virtual subnet + UDP port directly (Tailscale: `100.64.0.0/10`, `fd7a:115c:a1e0::/48`, UDP `41641`, may float).
  2. **IPv6**: Enable locally if off; if no LAN IPv6 prefix, help enable IPv6 on the home router to bypass double NAT/CGNAT.
  3. **Router UPnP / NAT-PMP**: If still Hard NAT without IPv6, share gateway URL + host LAN IP (`UDP 41641` or VPN port) and help enable UPnP / NAT-PMP.
- Re-run `lance-version status` and the VPN CLI to confirm direct P2P.

## 5. Escalating Suspected Code Bugs
- If environment, network, firewall, and OS permissions all pass and it still looks like a Lance Version bug:
  1. **Ask first**: offer to look at the source or to file the redacted report immediately.
  2. **Redact everything sensitive**: Replace all IPs, Tailnet DNS names, emails, and Direct `?token=` values with `<redacted>`. **Never** attach `.dmp` dumps or public cloud-drive dump links to GitHub issues (use redacted stack traces).
  3. **Submit**: search existing issues first (`https://github.com/DAWUNJUNG/lance-version/issues`) and comment if a match exists, else file via `https://github.com/DAWUNJUNG/lance-version/issues/new?template=bug_report.yml`. Report bugs of this fork here, not upstream.
