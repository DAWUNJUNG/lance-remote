#!/bin/bash
# Runs inside a test VM; see vm.sh.
set -euo pipefail
step=$1; shift
. /etc/os-release
vm=~/src/tests/linux/vm out=~/out
XDG_RUNTIME_DIR=/run/user/$(id -u); export XDG_RUNTIME_DIR
mkdir -p "$out" ~/dist
debian() { [[ $ID == ubuntu ]]; }
arch=$(uname -m)

package() { # package <version> [program]: prints the package path
    local binary=${2:-~/rel/tailremote}
    [[ -n "${2:-}" ]] || cmake -S ~/src/linux -B ~/rel -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF -DTAILREMOTE_VERSION="$1" >/dev/null
    [[ -n "${2:-}" ]] || nice ninja -j2 -C ~/rel tailremote >/dev/null
    if debian; then
        local deb_arch; deb_arch=$(dpkg --print-architecture)
        bash ~/src/linux/packaging/deb/build-deb.sh --binary "$binary" --version "$1" --arch "$deb_arch" --out-dir ~/dist >/dev/null
        echo ~/dist/lance-version-host_"$1"_"$deb_arch".deb
    else
        bash ~/src/linux/packaging/rpm/build-rpm.sh --binary "$binary" --version "$1" --arch "$arch" --out-dir ~/dist >/dev/null
        echo ~/dist/lance-version-host-"$1"-1."$arch".rpm
    fi
}
install_package() { # this very file, whatever version is there
    if debian; then sudo DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -o DPkg::Lock::Timeout=300 install -y -qq --allow-downgrades --reinstall "$1" >/dev/null
    elif rpm -q lance-version-host >/dev/null; then sudo rpm -U --oldpackage --replacepkgs "$1"
    else sudo dnf -q -y install "$1"; fi
    systemctl --user daemon-reload; sudo systemctl daemon-reload
}
status() {
    curl -fs -H "X-TailRemote-Local: $(cat ~/.config/tailremote/local.key)" http://127.0.0.1:7442/api/status |
        python3 -c 'import json,sys; d=json.load(sys.stdin); print("host answers, displays:", [(x["id"], x["width"], x["height"]) for x in d["displays"]], "connections:", d["connections"])'
}
wait_status() {
    for _ in $(seq 40); do status 2>/dev/null && return; sleep 1; done
    echo "The host does not answer"; journalctl --user -u 'lance-version-*' -n 20 --no-pager; exit 1
}
only() { # run exactly this user service, also after the next start
    systemctl --user disable --now lance-version-host lance-version-headless 2>/dev/null || true
    systemctl --user enable "$1" 2>/dev/null
}
login_session() { # the desktop that logs in by itself: xfce, gnome or gnome-xorg
    if debian; then
        printf '[Seat:*]\nautologin-user=%s\nautologin-session=%s\n' "$USER" "$1" | sudo tee /etc/lightdm/lightdm.conf.d/50-auto.conf >/dev/null
    else
        printf '[daemon]\nAutomaticLoginEnable=True\nAutomaticLogin=%s\nWaylandEnable=true\n' "$USER" | sudo tee /etc/gdm/custom.conf >/dev/null
        printf '[User]\nSession=%s\nXSession=%s\nSystemAccount=false\n' "$1" "$1" | sudo tee "/var/lib/AccountsService/users/$USER" >/dev/null
    fi
    sudo systemctl set-default graphical.target 2>/dev/null
}

case "$step" in
create)
    if debian; then
        export DEBIAN_FRONTEND=noninteractive
        sudo apt-get update -qq
        sudo -E apt-get install -y -qq --no-install-recommends build-essential cmake ninja-build pkg-config libssl-dev libwayland-dev \
            wayland-protocols libpipewire-0.3-dev libsystemd-dev libei-dev libpam0g-dev libx11-dev libxext-dev libxfixes-dev libxdamage-dev \
            libxrandr-dev libxtst-dev libxss-dev libva-dev libdrm-dev libgbm-dev libx264-dev libxkbcommon-dev xz-utils nodejs python3 podman \
            lightdm lightdm-gtk-greeter xfce4 xfwm4 xterm xclip xvfb xauth xserver-xorg xserver-xorg-video-dummy xserver-xorg-input-libinput x11-utils \
            x11-xserver-utils xinput xdotool sway wev foot xwayland dbus-x11 dbus-user-session pipewire wireplumber xdg-desktop-portal-wlr
        sudo mkdir -p /etc/lightdm/lightdm.conf.d /etc/X11/xorg.conf.d
        # A screen without a graphics card
        printf '%s\n' 'Section "Device"' 'Identifier "d"' 'Driver "dummy"' 'VideoRam 256000' 'EndSection' \
            'Section "Monitor"' 'Identifier "m"' 'HorizSync 5-1000' 'VertRefresh 5-200' \
            'Modeline "1920x1080" 148.50 1920 2008 2052 2200 1080 1084 1089 1125' 'EndSection' \
            'Section "Screen"' 'Identifier "s"' 'Device "d"' 'Monitor "m"' 'DefaultDepth 24' \
            'SubSection "Display"' 'Depth 24' 'Modes "1920x1080"' 'EndSubSection' 'EndSection' |
            sudo tee /etc/X11/xorg.conf.d/10-dummy.conf >/dev/null
    else
        sudo dnf -q -y install epel-release dnf-plugins-core
        sudo dnf -q config-manager --set-enabled crb
        sudo dnf -q -y install gcc gcc-c++ cmake ninja-build pkgconf-pkg-config openssl-devel wayland-devel wayland-protocols-devel libdrm-devel \
            pipewire-devel systemd-devel pam-devel libva-devel mesa-libgbm-devel libX11-devel libXext-devel libXfixes-devel libXdamage-devel \
            libXrandr-devel libXtst-devel libXScrnSaver-devel rpm-build python3 nodejs podman xorg-x11-server-Xvfb xterm xclip dbus-x11 xinput \
            xorg-x11-utils xorg-x11-server-utils xdotool gdm gnome-session gnome-shell gnome-session-xsession xorg-x11-server-Xorg \
            xorg-x11-drv-libinput xdg-desktop-portal-gnome gnome-screenshot firewalld kernel-modules-extra
        echo vkms | sudo tee /etc/modules-load.d/vkms.conf >/dev/null # a screen without a graphics card
        sudo mkdir -p /var/lib/AccountsService/users; mkdir -p ~/.config
        echo yes >~/.config/gnome-initial-setup-done
        sudo systemctl enable -q firewalld gdm
        dbus-run-session gsettings set org.gnome.desktop.screensaver lock-enabled false
        dbus-run-session gsettings set org.gnome.desktop.session idle-delay 0
    fi
    sudo loginctl enable-linger "$USER"
    # The viewer: Chromium, which these distributions do not package
    printf 'FROM docker.io/library/debian:13\nRUN apt-get update && apt-get install -y --no-install-recommends chromium python3 ca-certificates\n' |
        podman build -q -t tr-client -
    ;;
build)
    cmake -S ~/src/linux -B ~/build -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DBUILD_TESTING=ON >/dev/null
    nice ninja -j2 -C ~/build | tail -1
    debian || { sudo systemctl stop firewalld; trap 'sudo systemctl start firewalld' EXIT; } # test_mdns listens on eth0
    ctest --test-dir ~/build -j2 --timeout 180 --output-on-failure | tail -8
    install_package "$(package "${1:-2.5.100}")"
    lance-version --version
    ;;
headless) only lance-version-headless; systemctl --user start lance-version-headless; wait_status ;;
x11)
    only lance-version-host
    if debian; then login_session xfce; else login_session gnome-xorg; fi ;;
gnome) only lance-version-host; login_session gnome ;;
sway)
    only lance-version-host
    pkill -x sway || true; sleep 1
    printf '%s\n' 'output HEADLESS-1 resolution 1920x1080' 'output HEADLESS-1 bg #225588 solid_color' \
        "exec stdbuf -oL wev > $out/wev.log 2>&1" 'for_window [app_id="wev"] fullscreen enable' >~/sway.conf
    env -u DISPLAY -u XAUTHORITY WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman XDG_CURRENT_DESKTOP=sway \
        setsid sway -c ~/sway.conf >"$out/sway.log" 2>&1 </dev/null &
    sleep 4
    export SWAYSOCK WAYLAND_DISPLAY XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=sway
    SWAYSOCK=$(ls -t "$XDG_RUNTIME_DIR"/sway-ipc.*.sock | head -1)
    WAYLAND_DISPLAY=$(basename "$(ls -t "$XDG_RUNTIME_DIR"/wayland-? | head -1)")
    # the way a sway login hands its session to user services
    systemctl --user unset-environment DISPLAY XAUTHORITY
    systemctl --user import-environment SWAYSOCK WAYLAND_DISPLAY XDG_SESSION_TYPE XDG_CURRENT_DESKTOP
    systemctl --user restart lance-version-host
    wait_status
    ;;
status)
    wait_status; lance-version status | sed -n 1,8p
    for file in ~/src/web/i18n-*.js; do
        curl -sf -o /dev/null -H "X-TailRemote-Local: $(cat ~/.config/tailremote/local.key)" "http://127.0.0.1:7442/$(basename "$file")" ||
            { echo "not served: $file"; exit 1; }
    done
    echo "language files served" ;;
allow) # GNOME asks on its own screen before it shares: connect a viewer and press Share, as a person would
    export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
    timeout 60 bash "$vm/guest.sh" view 1 --stay 15 >"$out/allow.log" 2>&1 </dev/null &
    sleep 12
    for point in 512,384 512,345 512,497 512,545 720,222; do python3 "$vm/click.py" "$point"; done
    wait || true
    grep -h '^viewer' "$out/allow.log"
    # Keys reach X only through a window that has the focus
    systemd-run --user --collect -q -E "DISPLAY=$(systemctl --user show-environment | sed -n 's/^DISPLAY=//p')" xterm -maximized -e sleep infinity ;;
view) # view [viewers] [--drop-held | --freeze-held | --stay <seconds> | --vanish]; the picture lands in ~/out/shot.png
    log=$out/xi2.log
    if pgrep -x sway >/dev/null; then log=$out/wev.log
    else
        # Xorg from the login, or the Xvfb of the headless service
        xvfb=$(pgrep -x Xvfb | head -1 || true)
        if [[ -n $xvfb ]]; then
            XAUTHORITY=$(tr '\0' '\n' <"/proc/$xvfb/cmdline" | grep Xauthority); export XAUTHORITY
            for n in $(ls /tmp/.X11-unix | tr -d X); do DISPLAY=:$n xdpyinfo >/dev/null 2>&1 && export DISPLAY=:$n; done
        else
            export "$(systemctl --user show-environment | grep '^DISPLAY=')"
            auth=$(systemctl --user show-environment | grep '^XAUTHORITY=' || true); [[ -z $auth ]] || export "${auth?}"
        fi
        : >"$log"
        stdbuf -oL xinput test-xi2 --root >"$log" 2>&1 &
        trap 'pkill -x xinput || true' EXIT
        sleep 1
    fi
    from=$(wc -l <"$log")
    podman run --rm --network host --security-opt label=disable --shm-size=512m -e CHROME_PATH=/usr/bin/chromium \
        -e TAILREMOTE_SETTINGS_PATH=/cfg/settings.json -e TAILREMOTE_TEST_HOST=1 -v ~/.config/tailremote:/cfg:ro -v ~/src:/src:ro -v "$out:/out" \
        localhost/tr-client python3 -B /src/tests/linux/vm/observe.py http://127.0.0.1:7442 "$@"
    sleep 1
    tail -n +$((from + 1)) "$log" | python3 "$vm/observed.py"
    ;;
held) # a viewer that is gone holds no key down, and goes on when it comes back
    bash "$vm/guest.sh" view --freeze-held | tee "$out/held.log"
    grep -qixE 'observed: \+Shift_L \+BackSpace (-BackSpace -Shift_L|-Shift_L -BackSpace) \+Shift_L \+c (-c -Shift_L|-Shift_L -c) \+BackSpace -BackSpace' "$out/held.log" || { echo "FAIL: held keys"; exit 1; }
    echo "PASS: keys are let go when the viewer is silent, and Shift is down again when it goes on" ;;
clipboard) # copy and paste both ways between a viewer and a browser on the headless desktop
    xvfb=$(pgrep -x Xvfb | head -1)
    XAUTHORITY=$(tr '\0' '\n' <"/proc/$xvfb/cmdline" | grep Xauthority); export XAUTHORITY
    for n in $(ls /tmp/.X11-unix | tr -d X); do DISPLAY=:$n xdpyinfo >/dev/null 2>&1 && export DISPLAY=:$n; done
    podman run --rm --network host --security-opt label=disable --shm-size=512m -e CHROME_PATH=/usr/bin/chromium \
        -e DISPLAY -e XAUTHORITY=/xauth -v "$XAUTHORITY:/xauth:ro" -v /tmp/.X11-unix:/tmp/.X11-unix \
        -e TAILREMOTE_SETTINGS_PATH=/cfg/settings.json -e TAILREMOTE_TEST_HOST=1 -v ~/.config/tailremote:/cfg:ro -v "$(cd "$vm/../../.." && pwd):/src:ro" \
        localhost/tr-client python3 -B /src/tests/linux/vm/clipboard.py http://127.0.0.1:7442 ;;
update) . "$vm/update.sh" ;; # update [interrupted]
slow) systemctl --user restart lance-version-host; wait_status; bash "$vm/slow.sh" "$@" ;; # the installed version, not one from before
*) "$step" "$@" ;;
esac
