# Linux host

One `.deb` and one `.rpm` for both Wayland and X11. The host looks at the running session and picks
the backend itself; `TAILREMOTE_BACKEND=x11` or `=wayland` overrides that.

## Install

Take the package from the [latest release](https://github.com/DAWUNJUNG/lance-remote/releases/latest)
and check it against `SHA256SUMS`.

| System | File |
| :--- | :--- |
| Ubuntu 24.04+, Debian 13+ | `lance-remote-host_VERSION_{amd64,arm64}.deb` |
| Ubuntu 22.04, Debian 12 | `lance-remote-host_VERSION_{amd64,arm64}_compat.deb` |
| RHEL / Rocky / Alma 9+, Fedora | `lance-remote-host-VERSION-1.{x86_64,aarch64}.rpm` |
| Arch / Omarchy | `.pkg.tar.zst` (x86_64) |

```sh
sudo apt install ./lance-remote-host_*.deb        # Debian, Ubuntu
sudo dnf install ./lance-remote-host-*.rpm        # RHEL family, Fedora

systemctl --user enable --now lance-remote-host.service    # as your desktop user, not root
lance-remote status
```

The package does not install beside the upstream `tailremote` or the `tailremotex11` package, which
use the same settings and ports. It says so and leaves them alone.

**H.264 without a supported GPU.** Hardware encoding uses NVENC or VA-API. Without either, the host
needs a software encoder: x264 or OpenH264, installed automatically on Debian and Ubuntu. On RHEL,
Rocky and Alma, OpenH264 comes with EPEL:
`sudo dnf install epel-release && sudo dnf install openh264`. Without any encoder there is no picture.

### Network

- **Tailscale** (recommended): install it, enable HTTPS certificates in the
  [admin console](https://login.tailscale.com/admin/dns) and allow your user to publish the page:
  `sudo tailscale set --operator=$USER`. The host then serves
  `https://<machine>.<tailnet>.ts.net:7443` to your tailnet only. If something else already uses local
  port 7442 or Serve port 7443, the host reports it and does not take it over.
- **LAN / VPN (Direct)**: plain HTTP on port 7444, protected by a token. It is **off** and the port is
  closed until you run `lance-remote direct on`. Use it only on a network you trust.

### New devices

Devices that are in your tailnet when the host starts for the first time may connect. One that joins later
gets only a page to ask from, until somebody says yes: in the Lance Remote window, on a device that is
allowed already, or here:

```sh
lance-remote devices                  # who may connect, who is asking, the last entries
lance-remote devices allow 42         # the number that the new device shows; or: refuse 42
lance-remote devices remove my-phone  # its name or ID; also ends its session
lance-remote devices off              # let in every device of the tailnet without asking
```

One device at a time uses the computer; another one is told so and can take over.

### Firewall

Packages never change the firewall. The page uses TCP; the picture uses UDP on a port the system picks.

```sh
# Tailscale: trust the tailnet interface
sudo firewall-cmd --permanent --zone=trusted --add-interface=tailscale0   # firewalld
sudo firewall-cmd --reload
sudo ufw allow in on tailscale0                                           # ufw

# Direct mode: allow your own network only (replace the address range)
NET=192.168.0.0/24
sudo firewall-cmd --permanent --add-rich-rule="rule family=ipv4 source address=$NET port port=7444 protocol=tcp accept"
sudo firewall-cmd --permanent --add-rich-rule="rule family=ipv4 source address=$NET port port=32768-60999 protocol=udp accept"
sudo firewall-cmd --reload
sudo ufw allow from $NET to any port 7444 proto tcp
sudo ufw allow from $NET to any port 32768:60999 proto udp
```

If the page opens but the picture never arrives, the UDP rule is usually what is missing.

## What works when nobody is logged in

A desktop belongs to a login session, so what can be shown depends on that session.

| Situation | Result |
| :--- | :--- |
| Logged in | Works. |
| Reboot with automatic login | Works; the service starts with the session. |
| Locked, GNOME on Wayland | The lock screen itself is not shown. The page asks for the password of the signed-in user, unlocks the computer and goes on. |
| Locked, X11 (seen with GNOME and XFCE) | The lock screen is shown. It can be black until you press a key; then type the password there. |
| Login screen (GDM, SDDM, LightDM) | **Not visible.** It belongs to another user, and your user services are not running yet. Log in at the machine or enable automatic login. |
| Server, or no monitor | Use the headless service below. You get a separate, empty desktop, not the one of a logged-in user. |

**Headless service**: a private virtual X11 desktop (Xvfb with XFWM4 and a terminal).

```sh
sudo apt install xvfb xfwm4 xterm dbus-x11             # Debian, Ubuntu
sudo dnf install xorg-x11-server-Xvfb xfwm4 xterm      # Fedora, RHEL family (xfwm4 is in EPEL)

systemctl --user disable --now lance-remote-host.service
systemctl --user enable --now lance-remote-headless.service
sudo loginctl enable-linger $USER      # start at boot, before any login
```

Programs left open on it end when the service stops.

GNOME and KDE on **Wayland** ask on their own screen whether to share it and allow input. The question
comes up when the host first starts and stays until it is answered: select the screen, the keyboard and
the pointer, leave "Remember" checked and press Share. Viewers wait until then. Desktops with an older
portal (RHEL 9, Ubuntu 22.04) do not remember the answer and ask at every login; use an X11 session on a
machine nobody sits at. X11, Sway and Hyprland do not ask.

## Settings

Extra options go in `~/.config/tailremote/host.env`, read by both services:

```sh
TAILREMOTE_UP_ARGS=--no-serve
DISPLAY=:10
```

More about X11, XRDP and virtual desktops: [docs/X11.md](../docs/X11.md).

## Updates

`lance-remote update` (or the button in the viewer, which opens a terminal on the host) reads the release
manifest, checks its signature, downloads the package, checks its SHA-256 and installs it with the
system's package manager. That step asks for your sudo password.

To let it happen by itself, turn on the system timer. Every few hours it does the same as root, but only
while nobody is connected, and restarts the host afterwards:

```sh
sudo systemctl enable --now lance-remote-autoupdate.timer    # off again: disable --now
journalctl -u lance-remote-autoupdate                        # what it did
```

Do not count on it with GNOME on RHEL 9 or Ubuntu 22.04 (Wayland): after every restart of the host their
portal asks on the computer's own screen before it shares the desktop again, which nobody can answer from
afar. The timer therefore updates nothing there; run `lance-remote update` while somebody is at the computer,
or use an X11 session.

If a download, a signature or the installation fails, the running version stays. If the new version does
not answer within a minute, the previous one is installed again from its own signed release, and the viewer
says so. The timer does not try such a version twice, and it updates nothing when the running version's
package is not among the releases. Both packages are kept in `/var/lib/lance-remote/update` meanwhile, so an
update that a power cut or a full disk interrupts is finished or undone at the next start of the computer
(`journalctl -u lance-remote-update-finish`). A version that was installed while nobody was logged in is
checked when a host starts. The work happens in a system service (`journalctl -u lance-remote-update`),
so it also finishes when the terminal it started from ends with the host.

## Support

| Environment | Capture and input | Status |
| :--- | :--- | :--- |
| X11 (Xorg, XRDP) | MIT-SHM, XTest | Tested on Ubuntu 24.04 and Rocky 9 |
| Sway and other wlroots compositors | wlroots protocols | Sway tested on Ubuntu 24.04 |
| Hyprland | Native | From upstream, not retested here |
| GNOME (Wayland) | `xdg-desktop-portal`, PipeWire | Tested on Rocky 9 (GNOME 40) |
| KDE Plasma 6 (Wayland) | `xdg-desktop-portal`, PipeWire | From upstream, not retested here |

The `.rpm` and the `_compat.deb` are built without `libei`, which their base distributions lack. Portal
input then uses the portal's D-Bus calls instead.

## Build from source

```sh
cmake -S linux -B linux/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build linux/build
ctest --test-dir linux/build --output-on-failure
```

The build dependencies per distribution are listed in
[`build-linux.yml`](../.github/workflows/build-linux.yml). The packages are made by
`linux/packaging/deb/build-deb.sh` and `linux/packaging/rpm/build-rpm.sh`.
