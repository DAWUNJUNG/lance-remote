"""Prints the keys and buttons in a log of `xinput test-xi2 --root` or `wev`: +down -up."""
import re, subprocess, sys

names, out, event = {}, [], None
if __import__("shutil").which("xmodmap"):
    keymap = subprocess.run(["xmodmap", "-pke"], capture_output=True, text=True).stdout
    names = dict(re.findall(r"keycode +(\d+) = *(\S+)", keymap))
for line in sys.stdin:
    if m := re.search(r"EVENT type \d+ \((\w+)\)", line):  # xinput
        event = m[1]
    elif (m := re.search(r"detail: (\d+)", line)) and event and re.fullmatch(r"Raw(Key|Button)(Press|Release)", event):
        out.append("+-"["Release" in event] + (names.get(m[1], m[1]) if "Key" in event else "button" + m[1]))
        event = None
    elif m := re.search(r"\bkey: \d+; state: \d \((\w+)\)", line):  # wev: the name follows on the next line
        out.append("+-"[m[1] == "released"])
    elif (m := re.search(r"\bsym: *(\w+)", line)) and out and len(out[-1]) == 1:
        out[-1] += m[1]
    elif m := re.search(r"button: \d+ \((\w+)\), state: \d \((\w+)\)", line):
        out.append("+-"[m[2] == "released"] + m[1])
print("observed:", " ".join(out) or "nothing")
