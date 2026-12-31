# shellcheck shell=bash disable=SC2154
# Part of update.sh. Cuts updates short, as a power cut does, and fills the disk. Afterwards there always has to
# be a host that answers, and the next good version has to install.
finish=lance-version-update-finish.service state=/var/lib/lance-version third=$rel/v2.5.103
trap 'cleanup; sudo rm -f /fill-tr-test /fill-tr-test2 "$state/update/pending"' EXIT
mkdir -p "$third"; cp "$(package 2.5.103)" "$third"; manifest ~/throwaway.pem '' 2.5.103 "$third"
cat >~/broken/hang.c <<'C'
#include <string.h>
#include <unistd.h>
int main(int c, char **v) { if (c > 1 && !strcmp(v[1], "up")) for (;;) pause(); return 1; }
C
cc -O2 -o ~/broken/hang ~/broken/hang.c
cp "$new" ~/broken/good; new=~/broken/good
cp "$(package 2.5.102 ~/broken/hang)" ~/broken/hangs; hangs=~/broken/hangs

offer() { # offer <package of 2.5.102>
    cp "$1" "$file"; manifest ~/throwaway.pem; ln -sf v2.5.102/latest.json "$rel/latest.json"
}
fresh() {
    sudo systemctl stop "$finish" 2>/dev/null || true
    sudo rm -f "$state/failed-update" "$state/update/pending" /usr/bin/lance-version[.\;]* # rpm leaves a file behind
    install_package "$old"; systemctl --user reset-failed "$service" 2>/dev/null || true; systemctl --user restart "$service"
    wait_status >/dev/null
}
until_true() { # until_true <seconds> <command>...
    local end=$((SECONDS + $1)); shift
    until "$@"; do ((SECONDS < end)) || return 1; sleep 0.002; done
}
package_files() { if debian; then dpkg -L lance-version-host; else rpm -ql lance-version-host; fi; }
power_cut() { # nothing gets to end properly; then the computer starts again
    sudo systemctl kill -s KILL --kill-whom=all "$unit" "$finish" 2>/dev/null || true
    systemctl --user kill -s KILL --kill-whom=all "$service" 2>/dev/null || true
    systemctl --user stop "$service"; systemctl --user reset-failed "$service" 2>/dev/null || true
    # what was just written is not on the disk yet: the files are there, but empty (dpkg syncs them, and keeps an empty configuration file)
    [[ ${1:-} != lost ]] || package_files | while read -r f; do
        [[ ! -f $f ]] || { debian && [[ $f == /etc/* ]]; } || sudo truncate -s 0 "$f"
    done
    systemctl --user daemon-reload; sudo systemctl daemon-reload
    [[ ${1:-} == logged-out ]] || systemctl --user start "$service" || true
    ! sudo test -e "$state/update/pending" || sudo systemctl start --no-block "$finish"
}
installed() { # as the package manager sees it
    if debian; then dpkg-query -W -f '${Version} ${db:Status-Abbrev}\n' lance-version-host; else rpm -q --qf '%{VERSION} ii \n' lance-version-host; fi
}
settled() { # settled <version>: installed whole, answers, nothing left to do
    [[ $(installed) == "$1 ii " && $(version 2>/dev/null) == "$1" ]] && status >/dev/null 2>&1 && ! sudo test -e "$state/update"
}
settled_soon() { settled "$1" || { sleep 2; false; }; }
settles() { # settles <what> <version>
    until_true 420 settled_soon "$2" || { journalctl -u "$finish" -n 20 -o cat --no-pager; fail "$1: $(installed)"; }
    [[ $(systemctl is-enabled "$finish" || true) == disabled ]] || fail "$1: $finish stays enabled"
    ! debian || [[ -z $(sudo dpkg --audit; sudo ls /var/lib/dpkg/updates) ]] || fail "$1: dpkg is still interrupted"
    [[ -z $(package_files | while read -r f; do [[ ! -f $f || -s $f ]] || echo "$f"; done) ]] || fail "$1: empty files are left"
    ln -sf v2.5.103/latest.json "$rel/latest.json"
    sudo systemctl start "$unit" || fail "$1: the next good version does not install"
    wait_status >/dev/null; settled_soon 2.5.103 || fail "$1: the next good version: $(installed)"
    echo "PASS $1: $2, and the next good version installs"
}
unpacking() { compgen -G '/usr/bin/lance-version[.;]*' >/dev/null; }
waits_for_answer() { [[ $(installed) == "2.5.102 ii " ]] && sudo grep -q check "$state/update/pending" 2>/dev/null; }

fresh; offer "$new"
sudo systemctl start --no-block "$unit"; until_true 90 unpacking || fail "never saw it unpack"; power_cut
settles "power cut while it unpacks" 2.5.102

fresh; offer "$new"
sudo systemctl start --no-block "$unit"; until_true 90 unpacking || fail "never saw it unpack"; power_cut lost
settles "power cut while it unpacks, files empty" 2.5.102

fresh; offer "$new"
sudo systemctl start --no-block "$unit"; until_true 90 waits_for_answer || fail "never installed"; power_cut
settles "power cut before the good version answered" 2.5.102

fresh; offer "$hangs"
sudo systemctl start --no-block "$unit"; until_true 90 waits_for_answer || fail "never installed"; sleep 3; power_cut
settles "power cut while a version was tried that hangs" 2.5.101

fresh; offer ~/broken/"$(basename "$broken")"
sudo systemctl start --no-block "$unit"; until_true 90 waits_for_answer || fail "never installed"; sleep 3; power_cut
settles "power cut while a version was tried that does not start" 2.5.101

fresh; offer "$new"; systemctl --user stop "$service"
sudo systemctl start "$unit"; [[ $(installed) == "2.5.102 ii " ]] || fail "not installed while nobody is logged in: $(installed)"
systemctl --user start "$service"
settles "good version installed while nobody was logged in" 2.5.102

fresh; offer ~/broken/"$(basename "$broken")"; systemctl --user stop "$service"
sudo systemctl start "$unit"; [[ $(installed) == "2.5.102 ii " ]] || fail "not installed while nobody is logged in: $(installed)"
power_cut logged-out; sleep 5; systemctl --user start "$service"
settles "broken version installed while nobody was logged in" 2.5.101

fresh; offer "$new"; systemctl --user stop "$service"
sudo systemctl start "$unit"; install_package "$old"; systemctl --user start "$service"
until_true 240 settled_soon 2.5.101 && ! sudo test -e "$state/failed-update" || fail "another version installed by hand: $(installed)"
settles "another version installed by hand before the check" 2.5.101

free_kb() { df --output=avail -k / | tail -1; }
fresh; offer "$new"
sudo fallocate -l $(($(free_kb) - 3000))K /fill-tr-test
sudo systemctl start "$unit" && fail "installed on a full disk"
sudo rm /fill-tr-test
[[ $(installed) == "2.5.101 ii " ]] && status >/dev/null || fail "disk full: $(installed)"
echo "PASS disk full: $(said 'Not enough free space')"

sudo systemctl start --no-block "$unit"; until_true 90 sudo test -e "$state/update/pending" || fail "never began"
sudo sh -c "fallocate -l $(free_kb)K /fill-tr-test; cat /dev/zero >/fill-tr-test2" 2>/dev/null || true
while [[ $(systemctl is-active "$unit" || true) == activating ]]; do sleep 1; done
wait_status >/dev/null; echo "the disk filled up during the installation: $(installed), $(journalctl -u "$unit" -n 4 -o cat --no-pager | grep -E 'Error|Updated' || true)"
sudo rm -f /fill-tr-test /fill-tr-test2
settles "disk full from the installation on" "$(version)"
