#!/usr/bin/env bash
set -euo pipefail

usage() {
    cat <<'EOF'
Usage: build-rpm.sh --binary PATH --version VERSION --arch ARCH --out-dir DIR [--source-dir DIR]

Builds a TailRemoteX11 .rpm package for Fedora / RHEL / openSUSE.
  --binary PATH      Path to compiled tailremote ELF binary
  --version VERSION  Package version (e.g. 2.5.1-x11.1)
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

# RPM Version cannot contain '-' (replace '-' with '~' or '_'; use '_' to match Arch pkgver).
RPM_VER="${VERSION//-/_}"
RPM_REL="1"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

TOPDIR="${WORK_DIR}/rpmbuild"
STAGE="${WORK_DIR}/stage"
mkdir -p "${TOPDIR}"/{BUILD,RPMS,SOURCES,SPECS,SRPMS} "${STAGE}"

# Stage web assets (minified if esbuild/terser available)
WEB_STAGE="${STAGE}/web"
mkdir -p "$WEB_STAGE"
if command -v python3 >/dev/null 2>&1 && [[ -f "${SOURCE_DIR}/scripts/minify-web.py" ]]; then
    python3 "${SOURCE_DIR}/scripts/minify-web.py" --out "$WEB_STAGE"
else
    cp -a "${SOURCE_DIR}/web/." "$WEB_STAGE/"
fi

cp "$BINARY" "${STAGE}/tailremote"
chmod 0755 "${STAGE}/tailremote"
if command -v strip >/dev/null 2>&1; then
    strip --strip-unneeded "${STAGE}/tailremote" 2>/dev/null || true
fi

cat > "${TOPDIR}/SPECS/tailremotex11.spec" <<EOF
Name:           tailremotex11
Version:        ${RPM_VER}
Release:        ${RPM_REL}
Summary:        Native Linux remote desktop host over Tailscale (X11 + Wayland)
License:        AGPL-3.0-only
URL:            https://tailremotex11.iamcheyan.com
Provides:       tailremote = ${RPM_VER}-${RPM_REL}
Conflicts:      tailremote
Recommends:     xclip
Recommends:     wl-clipboard
Suggests:       xorg-x11-server-Xvfb
Suggests:       xfwm4
Suggests:       xterm

%define _build_id_links none
%define debug_package %{nil}

%description
TailRemoteX11 is a community maintained fork of TailRemote adding native
Linux X11 (Xorg / Xfce / XRDP) capture, XTest input, XDND drag-and-drop,
XFixes clipboard/cursor sync, and isolated Xvfb virtual desktops alongside
the full upstream Wayland backend.

%install
rm -rf %{buildroot}
install -Dm755 "${STAGE}/tailremote" %{buildroot}/usr/bin/tailremote
install -dm755 %{buildroot}/usr/share/tailremote/web
cp -a "${WEB_STAGE}/." %{buildroot}/usr/share/tailremote/web/
install -Dm644 "${SOURCE_DIR}/linux/packaging/tailremote-host.service" %{buildroot}/usr/lib/systemd/user/tailremote-host.service
install -Dm644 "${SOURCE_DIR}/linux/packaging/tailremote-x11.service" %{buildroot}/usr/lib/systemd/user/tailremote-x11.service
install -Dm644 "${SOURCE_DIR}/linux/packaging/tailremote.desktop" %{buildroot}/usr/share/applications/tailremote.desktop
install -dm755 %{buildroot}/usr/share/icons/hicolor/scalable/apps
ln -s /usr/share/tailremote/web/icon.svg %{buildroot}/usr/share/icons/hicolor/scalable/apps/tailremote.svg
install -Dm644 "${SOURCE_DIR}/LICENSE" %{buildroot}/usr/share/licenses/tailremotex11/LICENSE

%files
/usr/bin/tailremote
/usr/share/tailremote/web
/usr/lib/systemd/user/tailremote-host.service
/usr/lib/systemd/user/tailremote-x11.service
/usr/share/applications/tailremote.desktop
/usr/share/icons/hicolor/scalable/apps/tailremote.svg
%license /usr/share/licenses/tailremotex11/LICENSE

%post
echo "TailRemoteX11 installed. For X11: systemctl --user enable --now tailremote-x11.service"
echo "For Wayland: systemctl --user enable --now tailremote-host.service"
EOF

rpmbuild --define "_topdir ${TOPDIR}" --target "${ARCH}" -bb "${TOPDIR}/SPECS/tailremotex11.spec"

mkdir -p "$OUT_DIR"
RPM_FILE="$(find "${TOPDIR}/RPMS" -name '*.rpm' | head -n 1)"
if [[ -z "$RPM_FILE" || ! -f "$RPM_FILE" ]]; then
    echo "Error: rpmbuild produced no .rpm file" >&2
    exit 1
fi
OUT_RPM="${OUT_DIR}/tailremotex11-${VERSION}-${ARCH}.rpm"
cp "$RPM_FILE" "$OUT_RPM"
echo "Built ${OUT_RPM} ($(wc -c < "$OUT_RPM" | tr -d ' ') bytes)"
