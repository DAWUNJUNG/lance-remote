"""Test VM only: click at absolute positions through GNOME's own remote desktop API."""
import sys, time
from gi.repository import Gio, GLib
b = Gio.bus_get_sync(Gio.BusType.SESSION); N = "org.gnome.Mutter.RemoteDesktop"; S = N + ".Session"
def c(i, m, a=None, p="/org/gnome/Mutter/RemoteDesktop"): return b.call_sync(N, p, i, m, a, None, 0, 5000, None)
s = c(N, "CreateSession").unpack()[0]; c(S, "Start", None, s); time.sleep(.5)
def mv(x, y): c(S, "NotifyPointerMotionRelative", GLib.Variant("(dd)", (x, y)), s); time.sleep(.2)
for a in sys.argv[1:]:
    if a == "super":
        for d in (True, False): c(S, "NotifyKeyboardKeycode", GLib.Variant("(ub)", (125, d)), s); time.sleep(.1)
        time.sleep(1.5); continue
    x, y = map(float, a.split(",")); mv(4000, 4000); mv(x - 1023, y - 767)
    for d in (True, False): c(S, "NotifyPointerButton", GLib.Variant("(ib)", (272, d)), s); time.sleep(.1)
    time.sleep(.4)
c(S, "Stop", None, s)
