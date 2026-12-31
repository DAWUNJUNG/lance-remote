#!/bin/sh
# Xfce, MATE, LXQt, i3, sway and most XRDP sessions never reach graphical-session.target, so the
# enabled user service would wait forever. Hand it this session's display and (re)start it.
# Desktops that do reach the target (GNOME, KDE) need nothing here.
unit=lance-version-host.service
systemctl --user is-enabled --quiet "$unit" || exit 0
systemctl --user is-active --quiet graphical-session.target && exit 0
for name in DISPLAY XAUTHORITY WAYLAND_DISPLAY SWAYSOCK XDG_SESSION_TYPE XDG_CURRENT_DESKTOP; do
    # A variable left over from the previous login would select the wrong backend.
    if printenv "$name" >/dev/null; then
        systemctl --user import-environment "$name"
    else
        systemctl --user unset-environment "$name"
    fi
done
exec systemctl --user restart "$unit"
