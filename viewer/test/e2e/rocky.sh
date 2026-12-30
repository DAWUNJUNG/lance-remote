#!/bin/bash
# Runs a command in viewer/ on Rocky Linux 9, in a virtual machine with its own kernel and SELinux:
#   bash test/e2e/rocky.sh node test/e2e/update.mjs rpm
# For GitHub's Linux x64 runners (KVM, passwordless sudo); needs qemu-system-x86, qemu-utils and cloud-image-utils.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "GitHub Actions only" >&2; exit 1; }
repo=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$(mktemp -d)"
from=https://dl.rockylinux.org/pub/rocky/9/images/x86_64
image=Rocky-9-GenericCloud-Base.latest.x86_64.qcow2
curl -fsSL --retry 3 -O "$from/$image" -O "$from/$image.CHECKSUM"
sha256sum -c --ignore-missing "$image.CHECKSUM"
qemu-img create -q -f qcow2 -b "$image" -F qcow2 disk.qcow2 20G
ssh-keygen -q -t ed25519 -N '' -f key
printf '#cloud-config\nssh_authorized_keys: ["%s"]\n' "$(cat key.pub)" > user-data
cloud-localds seed.img user-data
sudo qemu-system-x86_64 -enable-kvm -cpu host -smp 4 -m 8G -display none -daemonize -serial file:console.txt \
    -drive file=disk.qcow2,if=virtio -drive file=seed.img,if=virtio,format=raw -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22
vm() { ssh -q -i key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 rocky@127.0.0.1 "$@"; }
for ((n = 0; n < 60; n++)); do vm true && break; sleep 3; done
vm true || { sudo tail -50 console.txt; exit 1; }
vm 'cat /etc/rocky-release; uname -r; getenforce; sudo dnf install -y -q tar xorg-x11-server-Xvfb rpm-build libxcrypt-compat openssl procps-ng shared-mime-info'
tar -C "$repo" --exclude=viewer/dist --exclude=viewer/shots -cf - viewer web LICENSE | vm tar -xf -
tar -C "$HOME" -cf - .cache/electron .cache/electron-builder | vm tar -xf -
tar -C "$(dirname "$(command -v node)")/.." -cf - bin/node bin/npm lib/node_modules/npm | vm sudo tar -C /usr/local --no-same-owner -xf -
vm "cd viewer && CI=true xvfb-run -a -s '-screen 0 1600x1000x24' $*"
