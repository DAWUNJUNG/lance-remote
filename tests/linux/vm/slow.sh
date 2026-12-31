#!/bin/bash
# Runs inside a test VM; see vm.sh. slow [kbit/s ...]: time to the first picture over a slow link.
# The viewer gets its own network namespace, so the limits touch nothing else. Only UDP (picture and
# input) is slowed, because the page itself is normally in the browser's cache.
set -euo pipefail
out=~/out
delay=${DELAY:-300ms} packets=${QUEUE:-100}
ns() { sudo ip netns exec viewer "$@"; }
cleanup() {
    sudo ip link del trslow0 2>/dev/null || true
    sudo ip netns del viewer 2>/dev/null || true
    lance-version direct off >/dev/null || true
}
cleanup; trap cleanup EXIT
sudo ip netns add viewer
sudo ip link add trslow0 type veth peer name trslow1 netns viewer
sudo ip addr add 10.99.0.1/24 dev trslow0; sudo ip link set trslow0 up
ns ip addr add 10.99.0.2/24 dev trslow1; ns ip link set trslow1 up; ns ip link set lo up
limit() { # limit <device> <kbit/s>, in the namespace of $1
    "${@:3}" tc qdisc replace dev "$1" root handle 1: prio bands 3 priomap 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
    "${@:3}" tc qdisc replace dev "$1" parent 1:3 handle 30: netem rate "$2kbit" delay "$delay" limit "$packets"
    "${@:3}" tc filter replace dev "$1" parent 1: protocol ip prio 1 handle 800::1 u32 match ip protocol 17 0xff flowid 1:3
}
sudo podman image exists tr-client || podman save tr-client | sudo podman load -q
sudo modprobe sch_netem
lance-version direct on >/dev/null
token=$(lance-version direct token | grep -oE '[A-Z0-9]{6}' | tail -1)
for rate in "${@:-60 100 300}"; do for kbit in $rate; do
    limit trslow0 "$kbit" sudo; limit trslow1 "$kbit" sudo ip netns exec viewer
    printf '%s kbit/s, %s, %s packets: ' "$kbit" "$delay" "$packets"
    sudo podman run --rm --network ns:/run/netns/viewer --security-opt label=disable --shm-size=512m -e CHROME_PATH=/usr/bin/chromium \
        -v ~/src:/src:ro -v "$out:/out" tr-client python3 -B /src/tests/linux/vm/observe.py "http://10.99.0.1:7444/?token=$token" --slow || true
    sudo tc -s qdisc show dev trslow0 | grep -A1 netem | tail -1
done; done
