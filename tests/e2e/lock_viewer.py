"""Test machines only: one viewer that goes through a lock and back, as a person in front of the page would.
lock_viewer.py <viewer url> <folder> <step> ...
  open            load the page and wait for a picture or a message
  wait=<seconds>  only wait
  await=<text>    wait up to 60 s until the card of the page says this
  again           press Reconnect, if it is shown, and wait for a picture or a message
  shot=<name>     store the picture of the host and the page around it
  key=<code>      press a key (Enter, Escape, KeyA, Meta+KeyL, ...)
  type=<variable> type the letters and digits in this environment variable, key by key
  form=<variable> put it into the card's own password field and send it
  click=<x>,<y>   click there, in percent of the picture
  sas             Ctrl+Alt+Del
  run=<command>   run a command on this computer (to lock it)
Every step prints one line with what the page shows afterwards. A step that fails is reported and the rest goes on."""
import base64, json, os, subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_smoke as rs
from smoke.cdp import CDPClient
from smoke.web_harness import find_chrome, launch_chrome

NAMED = {"Enter": 13, "Escape": 27, "Backspace": 8, "Tab": 9, "Space": 32}
HELD = {"Alt": 1, "Control": 2, "Meta": 4}
STATE = """(async()=>{const v=document.querySelector('video'),c=document.getElementById('connection'),s=window.__smoke;
const n=v?.getVideoPlaybackQuality?.().totalVideoFrames||0;const seen=e=>e&&!e.hidden;
return {card:seen(c)?document.getElementById('connectionTitle').innerText:null,
unlockForm:!!seen(c)&&!!seen(document.getElementById('unlockForm')),
unlockError:seen(document.getElementById('unlockError'))?document.getElementById('unlockError').innerText:null,
reconnect:!!seen(c)&&!!seen(document.getElementById('reconnect')),
peer:s?.peer?.connectionState,input:s?.channels?.input?.readyState,width:v?.videoWidth||0,height:v?.videoHeight||0,frames:n}})()"""


class Viewer:
    def __init__(self, url: str, out: Path):
        self.url, self.out = url, out
        self.proc, ws = launch_chrome(find_chrome(None), Path(tempfile.mkdtemp()), headed=False,
                                      extra_flags=rs.RELEASE_CHROME_FLAGS, startup_timeout=40.0)
        self.cdp = CDPClient(ws)
        target = self.cdp.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        self.sid = self.cdp.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        for domain in ("Page", "Runtime"): self.call(domain + ".enable")
        self.call("Emulation.setFocusEmulationEnabled", {"enabled": True})
        self.call("Page.addScriptToEvaluateOnNewDocument", {"source": rs.PRELOAD_SCRIPT})

    def call(self, method, params=None): return self.cdp.call(method, params or {}, session_id=self.sid)
    def js(self, code): return self.cdp.evaluate(code, self.sid)
    def state(self): return self.js(STATE) or {}

    def until(self, ok, seconds=60):
        end = time.time() + seconds
        while time.time() < end:
            if ok(self.state()): return
            time.sleep(.25)
        raise TimeoutError(f"not within {seconds} s")

    def settled(self):
        """A moving picture, or a card that asks for something."""
        self.until(lambda s: (s.get("width") and s.get("input") == "open" and not s.get("card")) or s.get("reconnect") or s.get("unlockForm"))

    def press(self, code, text="", modifiers=0):
        vk = NAMED.get(code) or ord(code[-1])
        key = text or ("\r" if code == "Enter" else code)
        for kind in ("rawKeyDown", "keyUp"):
            self.call("Input.dispatchKeyEvent", {"type": kind, "code": code, "key": "Enter" if code == "Enter" else key,
                                                 "windowsVirtualKeyCode": vk, "modifiers": 8 if text.isupper() else modifiers})
            time.sleep(.04)

    def type(self, text):
        for c in text:
            if c.isupper(): self.call("Input.dispatchKeyEvent", {"type": "rawKeyDown", "code": "ShiftLeft", "key": "Shift", "windowsVirtualKeyCode": 16, "modifiers": 8})
            self.press(("Digit" if c.isdigit() else "Key") + c.upper(), c)
            if c.isupper(): self.call("Input.dispatchKeyEvent", {"type": "keyUp", "code": "ShiftLeft", "key": "Shift", "windowsVirtualKeyCode": 16})

    def step(self, name, value):
        if name == "open": self.call("Page.navigate", {"url": self.url}); time.sleep(1); self.settled()
        elif name == "wait": time.sleep(float(value))
        elif name == "await": self.until(lambda s: value.lower() in (s.get("card") or "").lower())
        elif name == "again":
            if self.state().get("reconnect"): self.js("document.getElementById('reconnect').click()"); time.sleep(1)
            self.settled()
        elif name == "key":
            held, _, code = value.rpartition("+")
            if held: self.call("Input.dispatchKeyEvent", {"type": "rawKeyDown", "code": held + "Left", "key": held, "modifiers": HELD[held]})
            self.press(code, modifiers=HELD.get(held, 0))
            if held: self.call("Input.dispatchKeyEvent", {"type": "keyUp", "code": held + "Left", "key": held})
        elif name == "type": self.type(os.environ[value])
        elif name == "form":
            self.js("(()=>{const i=document.getElementById('unlockInput');i.value=" + json.dumps(os.environ[value]) + ";document.getElementById('unlockSubmit').click()})()")
            time.sleep(4)
        elif name == "click":
            x, y = (float(part) / 100 for part in value.split(","))
            box = self.js("(()=>{const r=document.querySelector('video').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()")
            at = {"x": box[0] + box[2] * x, "y": box[1] + box[3] * y}
            self.call("Input.dispatchMouseEvent", {"type": "mouseMoved", **at})
            for kind in ("mousePressed", "mouseReleased"):
                self.call("Input.dispatchMouseEvent", {"type": kind, "button": "left", "clickCount": 1, **at}); time.sleep(.05)
        elif name == "sas": self.js("window.__smoke.channels.input.send('sas')")
        elif name == "run": print(subprocess.run(value, shell=True, capture_output=True, text=True, timeout=60), flush=True)
        elif name == "shot":
            (self.out / f"{value}-page.png").write_bytes(base64.b64decode(self.call("Page.captureScreenshot")["data"]))
            picture = self.js("(()=>{const v=document.querySelector('video');if(!v?.videoWidth)return null;const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);return c.toDataURL('image/png')})()")
            if picture: (self.out / f"{value}-host.png").write_bytes(base64.b64decode(picture.split(",", 1)[1]))
        else: raise ValueError("unknown step")


def main():
    url, out, steps = sys.argv[1], Path(sys.argv[2]), sys.argv[3:]
    out.mkdir(parents=True, exist_ok=True)
    viewer = Viewer(url, out)
    try:
        for step in steps:
            name, _, value = step.partition("=")
            line = {"clock": time.strftime("%H:%M:%S"), "step": step}
            try: viewer.step(name, value)
            except Exception as error: line["FAILED"] = f"{type(error).__name__}: {error}"
            try: line |= viewer.state()
            except Exception as error: line["page"] = f"{type(error).__name__}: {error}"
            print(json.dumps(line, ensure_ascii=False), flush=True)
    finally:
        viewer.proc.kill()


if __name__ == "__main__": main()
