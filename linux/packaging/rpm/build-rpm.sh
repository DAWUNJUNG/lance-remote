#!/usr/bin/env bash
set -euo pipefail

usage() {
    cat <<'EOF'
Usage: build-rpm.sh --binary PATH --version VERSION --arch ARCH --out-dir DIR [--source-dir DIR]

Builds the .rpm package for RHEL / Rocky / AlmaLinux 9+ and Fedora. Build the binary on the oldest
of them so that it runs on all.
  --binary PATH      Path to compiled lance-remote ELF binary
  --version VERSION  Package version (e.g. 2.5.101)
  --arch ARCH        Target RPM architecture (x86_64 or aarch64)
  --out-dir DIR      Output directory for the .rpm
  --source-dir DIR   Repository root (defaults to auto-detected)
EOF
}

BINARY=""
VERSION=""
ARCH=""
OUT_DIR=""
SOURCE_DIR=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --binary)     BINARY="$2"; shift 2 ;;
        --version)    VERSION="$2"; shift 2 ;;
        --arch)       ARCH="$2"; shift 2 ;;
        --out-dir)    OUT_DIR="$2"; shift 2 ;;
        --source-dir) SOURCE_DIR="$2"; shift 2 ;;
        -h|--help)    usage; exit 0 ;;
        *)            echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
    esac
done

if [[ -z "$BINARY" || -z "$VERSION" || -z "$ARCH" || -z "$OUT_DIR" ]]; then
    echo "Error: --binary, --version, --arch, and --out-dir are required." >&2
    usage >&2
    exit 2
fi

if [[ -z "$SOURCE_DIR" ]]; then
    SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    SOURCE_DIR="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
fi

if [[ ! -f "$BINARY" ]]; then
    echo "Error: binary not found: $BINARY" >&2
    exit 1
fi

VERSION="${VERSION#v}"
# RPM versions cannot contain '-'; '~' sorts a pre-release below its release.
RPM_VER="${VERSION//-/\~}"
RPM_REL="1"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

TOPDIR="${WORK_DIR}/rpmbuild"
STAGE="${WORK_DIR}/stage"
mkdir -p "${TOPDIR}"/{BUILD,RPMS,SOURCES,SPECS,SRPMS} "${STAGE}"
# Distribution Node versions (< 22) only syntax-check the web modules when a package says so.
echo '{"type":"module"}' > "${WORK_DIR}/package.json"

# Stage web assets (minified in-place with Python minifier)
WEB_STAGE="${STAGE}/web"
mkdir -p "$WEB_STAGE"
cp -a "${SOURCE_DIR}/web/." "$WEB_STAGE/"
if command -v python3 >/dev/null 2>&1 && [[ -f "${SOURCE_DIR}/scripts/minify-web.py" ]]; then
    python3 "${SOURCE_DIR}/scripts/minify-web.py" --no-esbuild "$WEB_STAGE"
fi

cp "$BINARY" "${STAGE}/lance-remote"
chmod 0755 "${STAGE}/lance-remote"
if command -v strip >/dev/null 2>&1; then
    strip --strip-unneeded "${STAGE}/lance-remote" 2>/dev/null || true
fi

# Libraries the host opens with dlopen are invisible to rpm's dependency generator.
LIB_SUFFIX="()(64bit)"
cat > "${TOPDIR}/SPECS/lance-remote-host.spec" <<EOF
Name:           lance-remote-host
Version:        ${RPM_VER}
Release:        ${RPM_REL}
Summary:        Remote desktop host over Tailscale for X11 and Wayland (unofficial fork)
License:        AGPL-3.0-only
URL:            https://github.com/DAWUNJUNG/lance-remote
# dnf refuses to install beside these and never removes them on its own.
Conflicts:      tailremote
Conflicts:      tailremotex11
Conflicts:      lance-version-host
Requires:       curl
Requires:       libcurl.so.4${LIB_SUFFIX}
Requires:       libwayland-cursor.so.0${LIB_SUFFIX}
Requires:       libxkbcommon.so.0${LIB_SUFFIX}
Requires:       libcairo.so.2${LIB_SUFFIX}
Requires:       libpango-1.0.so.0${LIB_SUFFIX}
Requires:       libpangocairo-1.0.so.0${LIB_SUFFIX}
# H.264 in software comes from EPEL (RHEL family) or the Cisco repository (Fedora).
Recommends:     openh264
Recommends:     libXss.so.1${LIB_SUFFIX}
Recommends:     libva
Recommends:     xclip
Recommends:     wl-clipboard
Recommends:     xdg-desktop-portal
Suggests:       xorg-x11-server-Xvfb
Suggests:       xfwm4
Suggests:       xterm
Suggests:       tailscale

%define _build_id_links none
%define debug_package %{nil}

%description
Streams this computer's screen to a browser or viewer app over WebRTC. The X11
or Wayland backend is chosen from the running session. Unofficial fork of
TailRemote, not affiliated with its author.

%install
install -Dm755 "${STAGE}/lance-remote" %{buildroot}/usr/bin/lance-remote
install -dm755 %{buildroot}/usr/share/lance-remote/web
cp -a "${WEB_STAGE}/." %{buildroot}/usr/share/lance-remote/web/
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-remote-host.service" %{buildroot}/usr/lib/systemd/user/lance-remote-host.service
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-remote-headless.service" %{buildroot}/usr/lib/systemd/user/lance-remote-headless.service
install -Dm644 -t %{buildroot}/usr/lib/systemd/system "${SOURCE_DIR}/linux/packaging/lance-remote-autoupdate.service" "${SOURCE_DIR}/linux/packaging/lance-remote-autoupdate.timer" "${SOURCE_DIR}/linux/packaging/lance-remote-update-finish.service"
install -Dm755 "${SOURCE_DIR}/linux/packaging/session-start.sh" %{buildroot}/usr/share/lance-remote/session-start.sh
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-remote-autostart.desktop" %{buildroot}/etc/xdg/autostart/lance-remote-host.desktop
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-remote.desktop" %{buildroot}/usr/share/applications/lance-remote.desktop
install -dm755 %{buildroot}/usr/share/icons/hicolor/scalable/apps
ln -s /usr/share/lance-remote/web/icon.svg %{buildroot}/usr/share/icons/hicolor/scalable/apps/lance-remote.svg
install -Dm644 "${SOURCE_DIR}/LICENSE" %{buildroot}/usr/share/licenses/lance-remote-host/LICENSE
install -Dm644 "${SOURCE_DIR}/THIRD_PARTY_LICENSES.md" %{buildroot}/usr/share/licenses/lance-remote-host/THIRD_PARTY_LICENSES.md

%files
/usr/bin/lance-remote
/usr/share/lance-remote
/usr/lib/systemd/user/lance-remote-host.service
/usr/lib/systemd/user/lance-remote-headless.service
/usr/lib/systemd/system/lance-remote-autoupdate.service
/usr/lib/systemd/system/lance-remote-autoupdate.timer
/usr/lib/systemd/system/lance-remote-update-finish.service
%config(noreplace) /etc/xdg/autostart/lance-remote-host.desktop
/usr/share/applications/lance-remote.desktop
/usr/share/icons/hicolor/scalable/apps/lance-remote.svg
%license /usr/share/licenses/lance-remote-host/LICENSE
%license /usr/share/licenses/lance-remote-host/THIRD_PARTY_LICENSES.md

%post
if [ "\$1" -eq 1 ]; then
    case "\${LC_ALL:-\${LC_MESSAGES:-\$LANG}}" in
    ko*)
        echo "lance-remote-host: 관리자(root)가 아니라 평소 쓰는 계정으로 시작해 주세요:"
        echo "    systemctl --user enable --now lance-remote-host.service && lance-remote status"
        echo "모니터나 로그인 화면이 없는 컴퓨터라면 아래에서 lance-remote-headless.service를 찾아보세요:"
        echo "    https://github.com/DAWUNJUNG/lance-remote/blob/main/linux/README.md"
        ;;
    *)
        echo "lance-remote-host: start it as your desktop user (not root):"
        echo "    systemctl --user enable --now lance-remote-host.service && lance-remote status"
        echo "No monitor or graphical login: see lance-remote-headless.service in"
        echo "    https://github.com/DAWUNJUNG/lance-remote/blob/main/linux/README.md"
        ;;
    esac
    if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
        case "\${LC_ALL:-\${LC_MESSAGES:-\$LANG}}" in
        ko*)
            echo "firewalld가 켜져 있어요. Tailscale로 이 컴퓨터에 연결하려면 이렇게 허용해 주세요:"
            echo "    sudo firewall-cmd --permanent --zone=trusted --add-interface=tailscale0 && sudo firewall-cmd --reload"
            ;;
        *)
            echo "firewalld is running. To let your tailnet reach this computer:"
            echo "    sudo firewall-cmd --permanent --zone=trusted --add-interface=tailscale0 && sudo firewall-cmd --reload"
            ;;
        esac
    fi
fi

%preun
if [ "\$1" -eq 0 ]; then
    [ -d /run/systemd/system ] && systemctl disable --now lance-remote-autoupdate.timer lance-remote-update-finish.service >/dev/null 2>&1 || :
    for dir in /run/user/[0-9]*; do
        [ -S "\$dir/systemd/private" ] || continue
        systemctl --user --machine="\${dir##*/}@.host" stop lance-remote-host.service lance-remote-headless.service >/dev/null 2>&1 || :
    done
fi
EOF

rpmbuild --define "_topdir ${TOPDIR}" --target "${ARCH}" -bb "${TOPDIR}/SPECS/lance-remote-host.spec"

mkdir -p "$OUT_DIR"
RPM_FILE="$(find "${TOPDIR}/RPMS" -name '*.rpm' | head -n 1)"
if [[ -z "$RPM_FILE" || ! -f "$RPM_FILE" ]]; then
    echo "Error: rpmbuild produced no .rpm file" >&2
    exit 1
fi
OUT_RPM="${OUT_DIR}/$(basename "$RPM_FILE")"
cp "$RPM_FILE" "$OUT_RPM"
echo "Built ${OUT_RPM} ($(wc -c < "$OUT_RPM" | tr -d ' ') bytes)"
