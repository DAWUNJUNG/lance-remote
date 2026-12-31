"""Test machines only (VM: inside the tr-client container, see guest.sh): copy and paste both ways between a
browser that views the desktop and another browser on that desktop, with keys alone."""
import atexit, sys, tempfile, time, urllib.parse
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "e2e"))
import release_smoke as rs
from smoke.cdp import CDPClient
from smoke.web_harness import find_chrome, launch_chrome

target, restore = rs.resolve_viewer_target(sys.argv[1])
atexit.register(restore)
# Browsers give the clipboard to https and to this computer only
target = target.replace(urllib.parse.urlsplit(target).hostname, "127.0.0.1", 1)
procs = []


def browser(url, headed):
    flags = ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--kiosk"] if headed else rs.RELEASE_CHROME_FLAGS
    proc, ws = launch_chrome(find_chrome(None), Path(tempfile.mkdtemp()), headed=headed, extra_flags=flags, startup_timeout=60.0)
    procs.append(proc)
    cdp = CDPClient(ws)
    tab = next(t for t in cdp.call("Target.getTargets")["targetInfos"] if t["type"] == "page")
    sid = cdp.call("Target.attachToTarget", {"targetId": tab["targetId"], "flatten": True})["sessionId"]
    if not headed:
        cdp.call("Browser.grantPermissions", {"permissions": ["clipboardReadWrite", "clipboardSanitizedWrite"]})
        cdp.call("Emulation.setFocusEmulationEnabled", {"enabled": True}, session_id=sid)
    cdp.call("Page.enable", session_id=sid)
    cdp.call("Page.navigate", {"url": url}, session_id=sid)
    return lambda js: cdp.evaluate(js, sid), cdp, sid


def until(what, read, wanted, seconds=20.0):
    end = time.monotonic() + seconds
    while (got := read()) != wanted and time.monotonic() < end:
        time.sleep(.2)
    print("PASS" if got == wanted else "FAIL", what, "" if got == wanted else repr(got), flush=True)
    return got == wanted


try:
    desktop, _, _ = browser("data:text/html;charset=utf-8,<body contenteditable style='white-space:pre-wrap'><script>document.body.focus()</script>", True)
    viewer, cdp, tab = browser(target, False)
    ok = until("picture", lambda: bool(viewer("document.querySelector('video')?.videoWidth || 0")), True, 60)

    def press(*letters):  # with Ctrl held
        def key(kind, name, code, vk, mods):
            cdp.call("Input.dispatchKeyEvent", {"type": kind, "key": name, "code": code, "windowsVirtualKeyCode": vk, "modifiers": mods}, session_id=tab)
        key("rawKeyDown", "Control", "ControlLeft", 17, 2)
        for letter in letters:
            key("rawKeyDown", letter, "Key" + letter.upper(), ord(letter.upper()), 2)
            time.sleep(.1)  # not so long that the desktop repeats it
            key("keyUp", letter, "Key" + letter.upper(), ord(letter.upper()), 2)
        key("keyUp", "Control", "ControlLeft", 17, 0)

    for point in ("mousePressed", "mouseReleased"):  # into the text field
        cdp.call("Input.dispatchMouseEvent", {"type": point, "x": 900, "y": 500, "button": "left", "clickCount": 1}, session_id=tab)
    time.sleep(2)
    for name, text in ("text", "plain text 1"), ("Korean", "한글 붙여넣기, 두 번째"):
        viewer(f"navigator.clipboard.writeText({text!r})")
        desktop("document.body.textContent = ''")
        press("v")
        ok &= until(f"paste {name}", lambda: desktop("document.body.innerText"), text)
    # The page sends HTML for its pictures only, other rich text goes as text
    viewer("""navigator.clipboard.write([new ClipboardItem({'text/html': new Blob(['<b>굵은</b> <img alt="그림" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'], {type: 'text/html'}),
        'text/plain': new Blob(['굵은'], {type: 'text/plain'})})])""")
    desktop("document.body.textContent = ''")
    press("v")
    ok &= until("paste HTML", lambda: desktop("(document.querySelector('b')?.innerText || '') + '|' + (document.querySelector('img')?.alt || '')"), "굵은|그림")

    for name, html, text in ("text", "copied there", "copied there"), ("Korean", "거기서 복사한 글", "거기서 복사한 글"), ("HTML (as its text)", "<b>굵게</b> 복사", "굵게 복사"):
        desktop(f"document.body.innerHTML = {html!r}")
        press("a", "c")
        ok &= until(f"copy {name}", lambda: viewer("navigator.clipboard.readText()"), text)
finally:
    for proc in procs:
        proc.terminate()
sys.exit(0 if ok else 1)
