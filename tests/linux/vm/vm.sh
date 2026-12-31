#!/bin/bash
# Test VMs for the Linux host, with Lima (brew install lima). From the repository root:
#   tests/linux/vm/vm.sh ubuntu create      # Ubuntu 24.04 with Xfce and sway (rocky: Rocky 9 with GNOME)
#   tests/linux/vm/vm.sh ubuntu build       # copy this tree, build, ctest, package, install the package
#   tests/linux/vm/vm.sh ubuntu x11         # run the host on Xorg; ubuntu: also `sway`, rocky: also `gnome`
#   tests/linux/vm/vm.sh ubuntu headless    # run the host on its own Xvfb desktop
#   tests/linux/vm/vm.sh ubuntu view        # connect a browser, send keys and clicks, print what X or Wayland saw
#   tests/linux/vm/vm.sh ubuntu held        # a viewer whose link is gone must not keep a key down
#   tests/linux/vm/vm.sh ubuntu clipboard   # copy and paste both ways (after `headless`)
#   tests/linux/vm/vm.sh ubuntu update      # update an installed package, refusing every damaged release
#   tests/linux/vm/vm.sh ubuntu update interrupted # power cuts and a full disk in the middle of an update
#   tests/linux/vm/vm.sh ubuntu slow [kbit/s ...] # time to the first picture over a slow link (60 100 300)
# Any other command goes to the guest as it is. Stop with `limactl stop tr-ubuntu`.
set -euo pipefail
[[ $# -ge 2 ]] || { sed -n 2,12p "$0"; exit 1; }
os=$1 step=$2; shift 2
vm=tr-$os
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
case "$os" in ubuntu) template=ubuntu-24.04 ;; rocky) template=rocky-9 ;; *) sed -n 2,12p "$0"; exit 1 ;; esac

in_vm() { limactl shell --workdir / "$vm" "$@"; }
guest() { in_vm bash -c 'exec bash ~/src/tests/linux/vm/guest.sh "$@"' guest "$@"; }
# ._* files and xattrs: macOS tar would add files that the web packager refuses
copy_tree() {
    (cd "$root" && git ls-files -co --exclude-standard linux shared tailrtc web scripts tests LICENSE THIRD_PARTY_LICENSES.md README.md |
        COPYFILE_DISABLE=1 tar --no-xattrs -T - -cf -) | in_vm bash -c 'mkdir -p ~/src && tar -xf - -C ~/src'
}

if ! grep -qx "$vm" <<<"$(limactl list -q)"; then
    [[ $step == create ]] || { echo "No $vm yet: run '$0 $os create' first" >&2; exit 1; }
    # Without the rule Lima opens privileged guest ports on every interface of this computer.
    limactl create --tty=false --set '.portForwards = [{"guestIP": "0.0.0.0", "guestIPMustBeZero": false, "proto": "any", "ignore": true}]' --name "$vm" --cpus 2 --memory 3 --disk 20 --mount-none --containerd none "template:$template"
fi
[[ $(limactl list "$vm" --format '{{.Status}}') == Running ]] || limactl start --tty=false "$vm"
copy_tree
guest "$step" "$@"
# X11 and GNOME start with the machine, as on a real computer
case "$step" in x11 | gnome)
    limactl stop "$vm"; limactl start --tty=false "$vm"
    guest status
    [[ $step == x11 ]] || guest allow ;;
esac
