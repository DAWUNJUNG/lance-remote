"""Test machines only (VM: inside the tr-client container): open the viewer and send raw input frames.
observe.py <url> [viewers] [--drop-held: close one viewer with keys down | --stay <seconds>: only stay connected |
--kill-held: disappear with the left Ctrl key down |
--freeze-held: the link stops for 6 s with Shift and Backspace down, comes back with Shift still down, and then is gone for good |
--vanish: one device that loses its connection [viewers] times and comes back at once]"""
import atexit, contextlib, json, signal, sys, tempfile, time, os
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "e2e"))
import release_smoke as rs
from smoke.cdp import CDPClient
from smoke.web_harness import find_chrome, launch_chrome
url = sys.argv[1]; n = int(sys.argv[2]) if sys.argv[2:] and sys.argv[2].isdigit() else 1; hold = "--drop-held" in sys.argv
target, restore = rs.resolve_viewer_target(url)
atexit.register(restore) # it switched Direct mode on; put that back after a failure too
if "--vanish" in sys.argv: # killed browsers say no goodbye, like a phone that leaves the network
    start = time.time(); missing = 0
    for i in range(1, n + 1):
        proc, ws = launch_chrome(find_chrome(None), Path(tempfile.mkdtemp()), headed=False, extra_flags=rs.RELEASE_CHROME_FLAGS, startup_timeout=20.0)
        cdp = CDPClient(ws)
        sid = cdp.call("Target.attachToTarget", {"targetId": cdp.call("Target.createTarget", {"url": target})["targetId"], "flatten": True})["sessionId"]
        for _ in range(120):
            r = cdp.evaluate("(()=>({width:document.querySelector('video')?.videoWidth||0,takeOver:document.getElementById('takeOver')?.hidden===false,says:document.getElementById('connection')?.innerText||''}))()", sid) or {}
            if r.get("width") or r.get("takeOver"): break
            time.sleep(.25)
        print(f"{time.time() - start:5.1f} s, connection {i}:", "picture" if r.get("width") else "NO PICTURE: " + json.dumps(r, ensure_ascii=False), flush=True)
        missing += not r.get("width")
        proc.kill(); proc.wait()
    sys.exit(1 if missing else 0)
prof = Path(tempfile.mkdtemp())
proc, ws = launch_chrome(find_chrome(None), prof, headed=False, extra_flags=rs.RELEASE_CHROME_FLAGS, startup_timeout=20.0)
cdp = CDPClient(ws)
NOID = "" if "--client-id" in sys.argv else """;(()=>{const f=window.fetch.bind(window);window.fetch=(u,o)=>{if(String(u?.url||u).includes("/api/offer")&&o?.body){const b=JSON.parse(o.body);window.__hadClientId="clientId" in b;delete b.clientId;o={...o,body:JSON.stringify(b)}}return f(u,o)}})();"""
if "--slow" in sys.argv: # the page as it is, its offers only counted
    NOID = """;(()=>{const f=window.fetch.bind(window);window.__offers=0;window.fetch=(u,o)=>{if(String(u?.url||u).includes("/api/offer"))window.__offers++;return f(u,o)};
const P=window.RTCPeerConnection;window.__pcs=[];window.RTCPeerConnection=class extends P{constructor(...a){super(...a);window.__pcs.push(this);const t=Date.now();this.addEventListener('connectionstatechange',()=>{if(this.connectionState==='connected')window.__connected??=Date.now()-t})}}})();"""
    STATS = """(async()=>{const v=document.querySelector('video'),o={offers:window.__offers||0,connectedMs:window.__connected,width:v?.videoWidth||0,frames:v?.getVideoPlaybackQuality?.().totalVideoFrames||0};
for(const p of (window.__pcs||[]).slice(-1))for(const s of (await p.getStats()).values())if(s.type==='inbound-rtp'&&s.kind==='video')Object.assign(o,{kB:Math.round(s.bytesReceived/1000),lost:s.packetsLost,nack:s.nackCount,pli:s.pliCount,keyFrames:s.keyFramesDecoded,decoded:s.framesDecoded});return o})()"""
    cdp_tab = cdp.call("Target.attachToTarget", {"targetId": cdp.call("Target.createTarget", {"url": "about:blank"})["targetId"], "flatten": True})["sessionId"]
    for d in ("Page", "Runtime"): cdp.call(d + ".enable", session_id=cdp_tab)
    cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": rs.PRELOAD_SCRIPT + NOID}, session_id=cdp_tab)
    cdp.call("Page.navigate", {"url": target}, session_id=cdp_tab); start = time.time(); r = {}
    while time.time() - start < 200:
        time.sleep(.5); r = cdp.evaluate(STATS, cdp_tab) or {}
        if r.get("decoded"): break
    first = round(time.time() - start, 1) if r.get("decoded") else None
    time.sleep(20); print("first picture:", f"{first} s" if first else "NEVER in 200 s", json.dumps(r), "20 s later", json.dumps(cdp.evaluate(STATS, cdp_tab)), flush=True)
    proc.terminate(); sys.exit(0 if first else 1)
tabs = []
for i in range(n):
    ctx = cdp.call("Target.createBrowserContext")["browserContextId"]
    t = cdp.call("Target.createTarget", {"url": "about:blank", "browserContextId": ctx})["targetId"]
    sid = cdp.call("Target.attachToTarget", {"targetId": t, "flatten": True})["sessionId"]
    for d in ("Page", "Runtime"): cdp.call(d + ".enable", session_id=sid)
    cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": rs.PRELOAD_SCRIPT + NOID}, session_id=sid)
    cdp.call("Page.navigate", {"url": target}, session_id=sid)
    for _ in range(80):
        r = cdp.evaluate("(()=>({s:window.__smoke?.channels?.input?.readyState,v:document.querySelector('video')?.videoWidth||0,h:document.querySelector('video')?.videoHeight||0}))()", sid) or {}
        if r.get("s") == "open" and r.get("v"): break
        time.sleep(.25)
    r['offeredClientId']=cdp.evaluate('window.__hadClientId',sid); print('viewer', i, json.dumps(r)); tabs.append((t, sid))
JS = """(async()=>{const c=window.__smoke.channels.input;const S=ms=>new Promise(r=>setTimeout(r,ms));
const key=(down,code,mods=0)=>{const e=new TextEncoder().encode(code);const b=new Uint8Array(4+e.length);b[0]=down?5:6;b[1]=mods;b[3]=e.length;b.set(e,4);c.send(b)};
let q=1000;const btn=(op,b,x,y)=>{const v=new DataView(new ArrayBuffer(11));v.setUint8(0,op);v.setUint8(2,b);v.setUint16(3,x,true);v.setUint16(5,y,true);v.setUint32(7,++q,true);c.send(v.buffer)};
%s; return c.readyState})()"""
CODES = ["KeyA","Lang1","Lang2","HangulMode","PrintScreen","MetaLeft","MetaRight","ContextMenu","IntlYen","IntlRo","Convert","NonConvert","KanaMode","AudioVolumeUp","AudioVolumeDown","AudioVolumeMute","MediaPlayPause","MediaTrackNext","MediaTrackPrevious","MediaStop","F13","Pause","ScrollLock","ControlRight","AltRight"]
if "--stay" in sys.argv:
    time.sleep(int(sys.argv[sys.argv.index("--stay") + 1])); proc.terminate(); sys.exit()
if "--kill-held" in sys.argv:
    print("channel", cdp.evaluate(JS % "key(1,'ControlLeft');await S(500)", tabs[0][1]), flush=True)
    proc.kill(); os._exit(0)
if "--freeze-held" in sys.argv: # a stopped browser is as silent as a dead link; nothing else runs in this container
    def browser(sig):
        for pid in filter(str.isdigit, os.listdir("/proc")):
            with contextlib.suppress(ProcessLookupError):
                if int(pid) not in (1, os.getpid()): os.kill(int(pid), sig)
    cdp.evaluate(JS % "key(1,'ShiftLeft',1);key(1,'Backspace',1);await S(300)", tabs[0][1])
    browser(signal.SIGSTOP); time.sleep(6); browser(signal.SIGCONT); time.sleep(1)
    print("back again, channel", cdp.evaluate(JS % "key(1,'KeyC',1);await S(30);key(0,'KeyC',1);key(0,'ShiftLeft');key(1,'Backspace');await S(300)", tabs[0][1]), flush=True)
    browser(signal.SIGKILL); time.sleep(6)
    os._exit(0)
if hold:
    cdp.evaluate(JS % "key(1,'ShiftLeft');key(1,'KeyB');btn(2,0,20000,20000);await S(500)", tabs[0][1])
    print("dropping viewer 0 with Shift, B and left button held", flush=True)
    cdp.call("Target.closeTarget", {"targetId": tabs[0][0]}); time.sleep(4)
    if n > 1:
        print("viewer 1 still", cdp.evaluate(JS % "key(1,'KeyC');await S(30);key(0,'KeyC');await S(300)", tabs[1][1]))
else:
    print("channel", cdp.evaluate(JS % ("for(const k of %s){key(1,k);await S(40);key(0,k);await S(60)} btn(2,0,32768,32768);await S(50);btn(3,0,32768,32768);await S(300)" % json.dumps(CODES)), tabs[-1][1]))
shot = cdp.evaluate("(()=>{const v=document.querySelector('video');const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);return c.toDataURL('image/png')})()", tabs[-1][1])
import base64; Path("/out/shot.png").write_bytes(base64.b64decode(shot.split(",",1)[1]))
proc.terminate()
