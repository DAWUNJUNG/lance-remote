// A TailRemote host small enough to read: static files with the macOS host's rules (flat names,
// known extensions only), the JSON API, and a WebRTC peer that lives in the page and records
// every input frame in window.__wire.
import { createReadStream, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const MIME = {
  '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp',
};
const display = (id, name, primary) => ({
  id, name, primary, width: 1920, height: 1080, pixelWidth: 1920, pixelHeight: 1080, refreshRate: 60, isVirtual: false,
});

export async function startHost({ webDir, platform = 'windows', displays = 3, frameOptions = 'SAMEORIGIN', statusCode = 0 }) {
  const host = {
    platform,
    statusCode,
    offers: [],
    statusCalls: 0,
    deleted: [],
    status: {},
    displays: ['Left', 'Center', 'Right', 'Side'].slice(0, displays).map((name, i) => display(`d${i + 1}`, name, i === 0)),
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://host');
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let body = '';
    for await (const chunk of req) body += chunk;
    if (url.pathname === '/api/status') {
      host.statusCalls++;
      if (host.statusCode) return json({ error: 'down' }, host.statusCode);
      if (host.locked) return json({ error: 'auth', authRequired: true }, 401);
      return json({
        name: 'Studio PC', platform: host.platform, displays: host.displays, codecs: ['H264'],
        virtualDisplays: true, screenRecording: true, accessibility: true, ...host.status,
      });
    }
    if (url.pathname === '/api/offer') {
      if (host.offerStatus) return json({ error: host.offerError || 'unreachable' }, host.offerStatus);
      host.offers.push(JSON.parse(body));
      return json({ sessionID: `s${host.offers.length}` });
    }
    if (req.method === 'DELETE') host.deleted.push(url.pathname);
    if (url.pathname.startsWith('/api/')) return json({ ok: true });
    const file = url.pathname === '/' || url.pathname.startsWith('/display/') ? 'index.html' : url.pathname.slice(1);
    const type = file === 'index.html' ? 'text/html; charset=utf-8' : MIME[path.extname(file)];
    if (!type || file.includes('/') || !existsSync(path.join(webDir, file))) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-frame-options': frameOptions });
    createReadStream(path.join(webDir, file)).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  host.url = `http://127.0.0.1:${server.address().port}`;
  host.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return host;
}

/** Runs in the page before any of its scripts. */
export function pagePeer({ clientPlatform }) {
  if (clientPlatform) Object.defineProperty(Navigator.prototype, 'platform', { get: () => clientPlatform });
  window.__wire = [];
  const decoder = new TextDecoder();
  const record = ({ data }) => {
    if (typeof data === 'string') {
      if (data === 'sas') window.__wire.push({ op: 'sas' });
      return;
    }
    const u8 = new Uint8Array(data);
    if (u8[0] === 5 || u8[0] === 6) {
      window.__wire.push({
        op: u8[0] === 5 ? 'down' : 'up', mods: u8[1], repeat: u8[2], code: decoder.decode(u8.subarray(4, 4 + u8[3])),
      });
    } else window.__wire.push({ op: 'raw', bytes: [...u8] });
  };
  function paint(canvas, label) {
    // A GPU canvas delivers its first captured frames seconds late, past the viewer's own retry.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let n = 0;
    setInterval(() => {
      const g = ctx.createLinearGradient(0, 0, 1280, 720);
      g.addColorStop(0, '#3b6ea5');
      g.addColorStop(1, '#9cc3e6');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 1280, 720);
      ctx.fillStyle = '#f7f7f7';
      ctx.fillRect(160, 110, 720, 440);
      ctx.fillStyle = '#222';
      ctx.font = '600 44px sans-serif';
      ctx.fillText(`${label}  ${n++ % 100}`, 200, 190);
      ctx.fillStyle = '#e8e8e8';
      ctx.fillRect(0, 672, 1280, 48);
    }, 66);
  }
  const realFetch = window.fetch;
  window.fetch = async (input, init) => {
    const response = await realFetch(input, init);
    if (!String(input).endsWith('/api/offer') || !response.ok) return response;
    const offer = JSON.parse(init.body);
    const answer = await response.json();
    const pc = new RTCPeerConnection();
    pc.ondatachannel = ({ channel }) => { channel.binaryType = 'arraybuffer'; channel.onmessage = record; };
    const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    paint(canvas, offer.displayId || offer.display || 'screen');
    await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    pc.addTrack(canvas.captureStream(15).getVideoTracks()[0]);
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const out = audio.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    pc.addTrack(out.stream.getAudioTracks()[0]);
    await pc.setLocalDescription();
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') resolve();
      else pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && resolve();
    });
    window.__hostPeer = pc;
    return new Response(JSON.stringify({ ...answer, sdp: pc.localDescription.sdp }), {
      headers: { 'content-type': 'application/json' },
    });
  };
}
