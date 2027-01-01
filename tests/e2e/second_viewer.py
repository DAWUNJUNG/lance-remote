"""Test machines only: how long a viewer waits for its first picture when another one is, or was just, connected.
second_viewer.py <viewer url> join|killed <times>
  join    one viewer stays; others come and go. Also prints the longest time the first one got no frame
          around each join, and the sizes of its picture.
  killed  every viewer is killed without a goodbye, and the next one comes at once
Keep the screen of the host still, or let it change slowly, to see the difference. Fails above 3 s."""
import json, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from lock_viewer import Viewer

RECORD = """(()=>{const v=document.querySelector('video');if(window.__frames){__frames.length=0;return}window.__frames=[];
const on=(now,m)=>{__frames.push([now,m.width,m.height]);v.requestVideoFrameCallback(on)};v.requestVideoFrameCallback(on)})()"""


def connect(url):
    viewer = Viewer(url, Path(tempfile.gettempdir()))
    start = time.time()
    viewer.call("Page.navigate", {"url": url})
    while time.time() < start + 90:
        if viewer.js("(()=>{const v=document.querySelector('video');return !!v?.videoWidth&&v.getVideoPlaybackQuality().totalVideoFrames>0})()"):
            return viewer, round(time.time() - start, 1)
        time.sleep(.05)
    return viewer, 90.0


def main():
    url, how, times = sys.argv[1], sys.argv[2], int(sys.argv[3])
    first, seconds = connect(url)
    print(json.dumps({"first": seconds}), flush=True)
    waits = []
    for number in range(1, times + 1):
        line = {"viewer": number}
        if how == "killed":
            first.proc.kill(); first.proc.wait()
            first, seconds = connect(url)
        else:
            first.js(RECORD)
            begin = first.js("performance.now()")
            other, seconds = connect(url)
            time.sleep(2)
            frames = first.js("__frames"); end = first.js("performance.now()")
            at = [begin] + [frame[0] for frame in frames] + [end]
            line["first viewer"] = {"frames": len(frames), "longest gap": round(max(b - a for a, b in zip(at, at[1:])) / 1000, 2),
                                    "sizes": sorted({tuple(frame[1:]) for frame in frames}), "peer": first.js("__smoke.peer.connectionState")}
            other.call("Page.navigate", {"url": "about:blank"}); time.sleep(1); other.proc.kill(); other.proc.wait()
        waits.append(seconds)
        print(json.dumps(line | {"picture after": seconds, "clock": time.strftime("%H:%M:%S")}), flush=True)
    first.call("Page.navigate", {"url": "about:blank"}); time.sleep(1); first.proc.kill()
    print(json.dumps({"waits": waits, "longest": max(waits)}))
    sys.exit(max(waits) > 3)


if __name__ == "__main__": main()
