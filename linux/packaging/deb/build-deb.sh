#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
BINARY=""
VERSION=""
ARCH=""
OUT_DIR="."
SUFFIX=""

usage() {
    cat <<'EOF'
Usage: build-deb.sh --binary <path> --version <ver> [--arch <amd64|arm64>] [--compat] [--out-dir <dir>] [--source-dir <dir>]

  --compat  Name the package for Ubuntu 22.04 / Debian 12 (the binary must be built there with
            -DTAILREMOTE_DEB_COMPAT=ON so that it follows the matching update channel)
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --binary)
            BINARY="${2:-}"
            shift 2
            ;;
        --version)
            VERSION="${2:-}"
            shift 2
            ;;
        --arch)
            ARCH="${2:-}"
            shift 2
            ;;
        --compat)
            SUFFIX="_compat"
            shift
            ;;
        --out-dir)
            OUT_DIR="${2:-}"
            shift 2
            ;;
        --source-dir)
            SOURCE_DIR="${2:-}"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Error: unknown argument: $1" >&2
            usage >&2
            exit 1
            ;;
    esac
done

if [[ -z "$BINARY" || ! -f "$BINARY" ]]; then
    echo "Error: --binary must point to an existing file." >&2
    exit 1
fi

VERSION="${VERSION#v}"
if [[ -z "$VERSION" || ! "$VERSION" =~ ^[0-9][A-Za-z0-9.+:~-]*$ ]]; then
    echo "Error: --version must be a valid Debian version (got '${VERSION}')." >&2
    exit 1
fi

if [[ -z "$ARCH" ]]; then
    if command -v dpkg >/dev/null 2>&1; then
        ARCH="$(dpkg --print-architecture)"
    else
        case "$(uname -m)" in
            x86_64|amd64) ARCH="amd64" ;;
            aarch64|arm64) ARCH="arm64" ;;
            *)
                echo "Error: unsupported host architecture: $(uname -m)" >&2
                exit 1
                ;;
        esac
    fi
fi

if [[ "$ARCH" != "amd64" && "$ARCH" != "arm64" ]]; then
    echo "Error: --arch must be 'amd64' or 'arm64' (got '${ARCH}')." >&2
    exit 1
fi

if ! command -v dpkg-deb >/dev/null 2>&1; then
    echo "Error: dpkg-deb is required." >&2
    exit 1
fi

if command -v ldd >/dev/null 2>&1; then
    LDD_OUT="$(ldd "$BINARY" 2>&1 || true)"
    if printf '%s\n' "$LDD_OUT" | grep -qiE 'libgtk|libgdk|libQt[0-9]|libwebkit'; then
        echo "Error: unexpected GUI toolkit dependency in ${BINARY}:" >&2
        printf '%s\n' "$LDD_OUT" >&2
        exit 1
    fi
fi

WORK_DIR="$(mktemp -d)"
STAGE_DIR="${WORK_DIR}/pkg"
SHLIB_DIR="${WORK_DIR}/shlib"
trap 'rm -rf "$WORK_DIR"' EXIT
mkdir -p "$STAGE_DIR" "$SHLIB_DIR"
# Distribution Node versions (< 22) only syntax-check the web modules when a package says so.
echo '{"type":"module"}' > "${WORK_DIR}/package.json"

install -Dm755 "$BINARY" "${STAGE_DIR}/usr/bin/lance-version"
if command -v strip >/dev/null 2>&1; then
    strip --strip-all -R .comment -R .note.gnu.gold-version -R .note.ABI-tag \
        "${STAGE_DIR}/usr/bin/lance-version"
fi

install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-version-host.service" \
    "${STAGE_DIR}/usr/lib/systemd/user/lance-version-host.service"
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-version-headless.service" \
    "${STAGE_DIR}/usr/lib/systemd/user/lance-version-headless.service"
for unit in lance-version-autoupdate.service lance-version-autoupdate.timer lance-version-update-finish.service; do
    install -Dm644 "${SOURCE_DIR}/linux/packaging/$unit" "${STAGE_DIR}/usr/lib/systemd/system/$unit"
done
install -Dm755 "${SOURCE_DIR}/linux/packaging/session-start.sh" \
    "${STAGE_DIR}/usr/share/lance-version/session-start.sh"
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-version-autostart.desktop" \
    "${STAGE_DIR}/etc/xdg/autostart/lance-version-host.desktop"
install -Dm755 "${SOURCE_DIR}/linux/packaging/waybar-lance-version.sh" \
    "${STAGE_DIR}/usr/share/lance-version/waybar-lance-version.sh"
install -Dm644 "${SOURCE_DIR}/linux/packaging/lance-version.desktop" \
    "${STAGE_DIR}/usr/share/applications/lance-version.desktop"

install -dm755 "${STAGE_DIR}/usr/share/lance-version/web"
cp -a "${SOURCE_DIR}/web/." "${STAGE_DIR}/usr/share/lance-version/web/"
python3 "${SOURCE_DIR}/scripts/minify-web.py" "${STAGE_DIR}/usr/share/lance-version/web"

install -dm755 "${STAGE_DIR}/usr/share/icons/hicolor/scalable/apps"
ln -s /usr/share/lance-version/web/icon.svg \
    "${STAGE_DIR}/usr/share/icons/hicolor/scalable/apps/lance-version.svg"

install -dm755 "${STAGE_DIR}/usr/share/doc/lance-version-host"
install -m644 "${SOURCE_DIR}/LICENSE" "${STAGE_DIR}/usr/share/doc/lance-version-host/LICENSE"
install -m644 "${SOURCE_DIR}/THIRD_PARTY_LICENSES.md" "${STAGE_DIR}/usr/share/doc/lance-version-host/THIRD_PARTY_LICENSES.md"
cat > "${STAGE_DIR}/usr/share/doc/lance-version-host/copyright" <<'EOF'
Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: tailremote
Source: https://github.com/DAWUNJUNG/lance-version

Files: *
Copyright: 2025-2026 Lewis Orton and contributors
License: AGPL-3.0-only
 This program is free software: you can redistribute it and/or modify
 it under the terms of the GNU Affero General Public License version 3
 as published by the Free Software Foundation.
 .
 See https://www.gnu.org/licenses/agpl-3.0.en.html for the full license text.
EOF
chmod 0644 "${STAGE_DIR}/usr/share/doc/lance-version-host/copyright"

INSTALLED_SIZE="$(du -sk "${STAGE_DIR}" | awk '{print $1}')"

DLOPEN_DEPENDS="curl, libxss1, libcurl4t64 | libcurl4, libwayland-cursor0, libxkbcommon0, libcairo2, libpango-1.0-0, libpangocairo-1.0-0"
LIBEI_DEPENDS=""
if command -v ldd >/dev/null 2>&1 && ldd "${STAGE_DIR}/usr/bin/lance-version" 2>/dev/null | grep 'libei\.so' >/dev/null; then
    LIBEI_DEPENDS=", libei1"
fi
SHLIBS_DEPENDS=""
if command -v dpkg-shlibdeps >/dev/null 2>&1; then
    mkdir -p "${SHLIB_DIR}/debian"
    cat > "${SHLIB_DIR}/debian/control" <<EOF
Source: lance-version

Package: lance-version-host
Architecture: ${ARCH}
EOF
    SHLIBS_OUT="$(cd "$SHLIB_DIR" && dpkg-shlibdeps -O "${STAGE_DIR}/usr/bin/lance-version" 2>/dev/null || true)"
    SHLIBS_DEPENDS="$(printf '%s\n' "$SHLIBS_OUT" | sed -n 's/^shlibs:Depends=//p' | head -n 1)"
fi

if [[ -n "$SHLIBS_DEPENDS" ]]; then
    DEPENDS="${SHLIBS_DEPENDS}, ${DLOPEN_DEPENDS}"
else
    DEPENDS="libc6, libssl3t64 | libssl3, libwayland-client0, libpipewire-0.3-0t64 | libpipewire-0.3-0, libsystemd0${LIBEI_DEPENDS}, ${DLOPEN_DEPENDS}"
fi

SW_CODEC_RECOMMENDS="libx264-165 | libx264-164 | libx264-163 | libopenh264-8 | libopenh264-7 | libopenh264-6"
if [[ "$ARCH" == "amd64" ]]; then
    RECOMMENDS="libva2, libva-drm2, mesa-va-drivers, intel-media-va-driver, ${SW_CODEC_RECOMMENDS}, xdg-desktop-portal, wl-clipboard, xclip, xvfb, xfwm4, xterm, dbus-x11"
else
    RECOMMENDS="libva2, libva-drm2, mesa-va-drivers, ${SW_CODEC_RECOMMENDS}, xdg-desktop-portal, wl-clipboard, xclip, xvfb, xfwm4, xterm, dbus-x11"
fi

install -dm755 "${STAGE_DIR}/DEBIAN"
cat > "${STAGE_DIR}/DEBIAN/control" <<EOF
Package: lance-version-host
Version: ${VERSION}
Section: net
Priority: optional
Architecture: ${ARCH}
Maintainer: DAWUNJUNG <DAWUNJUNG@users.noreply.github.com>
Homepage: https://github.com/DAWUNJUNG/lance-version
Installed-Size: ${INSTALLED_SIZE}
Depends: ${DEPENDS}
Recommends: ${RECOMMENDS}
Suggests: tailscale, libnotify-bin
Description: Remote desktop host over Tailscale for X11 and Wayland (unofficial fork)
 Streams this computer's screen to a browser or viewer app over WebRTC. The
 X11 or Wayland backend is chosen from the running session. Unofficial fork of
 TailRemote, not affiliated with its author.
EOF
chmod 0644 "${STAGE_DIR}/DEBIAN/control"
echo /etc/xdg/autostart/lance-version-host.desktop > "${STAGE_DIR}/DEBIAN/conffiles"

# No Conflicts/Replaces: apt would satisfy those by removing the other host. Refuse instead.
cat > "${STAGE_DIR}/DEBIAN/preinst" <<'EOF'
#!/bin/sh
set -e

for other in tailremote tailremotex11; do
    if [ "$(dpkg-query -W -f='${db:Status-Status}' "$other" 2>/dev/null)" = "installed" ]; then
        case "${LC_ALL:-${LC_MESSAGES:-$LANG}}" in
        ko*)
            echo "lance-version-host: 같은 포트와 설정을 쓰는 '$other' 패키지가 이미 있어서 그대로 두었어요." >&2
            echo "Lance Version을 쓰려면 먼저 제거해 주세요: sudo apt remove $other" >&2
            ;;
        *)
            echo "lance-version-host: the package '$other' is installed and uses the same ports and settings." >&2
            echo "It was left untouched. Remove it first if you want this version: sudo apt remove $other" >&2
            ;;
        esac
        exit 1
    fi
done
EOF
chmod 0755 "${STAGE_DIR}/DEBIAN/preinst"

cat > "${STAGE_DIR}/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e

if [ "$1" = "configure" ]; then
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database -q /usr/share/applications || true
    fi
    if command -v gtk-update-icon-cache >/dev/null 2>&1; then
        gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
    fi
    if [ -z "$2" ]; then
        case "${LC_ALL:-${LC_MESSAGES:-$LANG}}" in
        ko*)
            echo "lance-version-host: 관리자(root)가 아니라 평소 쓰는 계정으로 시작해 주세요:"
            echo "    systemctl --user enable --now lance-version-host.service && lance-version status"
            echo "모니터나 로그인 화면이 없는 컴퓨터라면 아래에서 lance-version-headless.service를 찾아보세요:"
            echo "    https://github.com/DAWUNJUNG/lance-version/blob/main/linux/README.md"
            ;;
        *)
            echo "lance-version-host: start it as your desktop user (not root):"
            echo "    systemctl --user enable --now lance-version-host.service && lance-version status"
            echo "No monitor or graphical login: see lance-version-headless.service in"
            echo "    https://github.com/DAWUNJUNG/lance-version/blob/main/linux/README.md"
            ;;
        esac
    fi
fi
EOF
chmod 0755 "${STAGE_DIR}/DEBIAN/postinst"

cat > "${STAGE_DIR}/DEBIAN/prerm" <<'EOF'
#!/bin/sh
set -e

if [ "$1" = "remove" ] && [ -d /run/systemd/system ]; then
    systemctl disable --now lance-version-autoupdate.timer lance-version-update-finish.service >/dev/null 2>&1 || true
fi
if [ "$1" = "remove" ] && command -v deb-systemd-invoke >/dev/null 2>&1; then
    deb-systemd-invoke --user stop lance-version-host.service lance-version-headless.service >/dev/null 2>&1 || true
fi
EOF
chmod 0755 "${STAGE_DIR}/DEBIAN/prerm"

cat > "${STAGE_DIR}/DEBIAN/postrm" <<'EOF'
#!/bin/sh
set -e

if [ "$1" = "remove" ] || [ "$1" = "purge" ]; then
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database -q /usr/share/applications || true
    fi
    if command -v gtk-update-icon-cache >/dev/null 2>&1; then
        gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
    fi
fi
EOF
chmod 0755 "${STAGE_DIR}/DEBIAN/postrm"

mkdir -p "$OUT_DIR"
DEB_PATH="${OUT_DIR}/lance-version-host_${VERSION}_${ARCH}${SUFFIX}.deb"
dpkg-deb --build --root-owner-group -Zxz -z9 -Sextreme "$STAGE_DIR" "$DEB_PATH"

if [[ "$ARCH" == "amd64" ]]; then
    DATA_FILTERS=(--x86 --lzma2=preset=9e,dict=1MiB,lc=4,lp=0,pb=0,mf=bt2,nice=128,depth=1024)
else
    DATA_FILTERS=(--lzma2=preset=9e,dict=1MiB,lc=1,lp=2,pb=2,mf=bt2,nice=64,depth=0)
fi
dpkg-deb --fsys-tarfile "$DEB_PATH" | xz -T1 -c "${DATA_FILTERS[@]}" > "${WORK_DIR}/data.tar.xz"
ar rD "$DEB_PATH" "${WORK_DIR}/data.tar.xz"

DEB_BYTES="$(wc -c < "$DEB_PATH" | tr -d ' ')"
echo "Built ${DEB_PATH} (${DEB_BYTES} bytes)"
