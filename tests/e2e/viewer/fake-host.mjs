// A Lance Version host small enough to read: static files with the macOS host's rules (flat names,
// known extensions only), the JSON API, and a WebRTC peer that lives in the page and records
// every input frame in window.__wire.
import { createReadStream, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startLink } from './link.mjs';

const MIME = {
  '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp',
};
const display = (id, name, primary, at) => ({
  id, name, primary, width: 1920, height: 1080, pixelWidth: 1920, pixelHeight: 1080, refreshRate: 60, isVirtual: false, place: [at * 1920, 0, 1920, 1080],
});

export async function startHost({ webDir, platform = 'windows', displays = 3, frameOptions = 'SAMEORIGIN', statusCode = 0, slots = 8, link = null }) {
  const host = {
    platform,
    statusCode,
    link,
    offers: [],
    offeredAt: [],
    streams: [],
    shrink: 1,
    lines: 720,
    // A busy host: how many ms its answer and the first packets of its picture take.
    answerAfter: 0,
    pictureAfter: 0,
    // Answers of its own per path: { status, body }.
    answers: {},
    // Takes the request and never answers it, as a computer that falls asleep.
    silent: '',
    // What stands for the addresses in its answer: nothing at all, or one where nobody is.
    unreachable: '',
    slots,
    refusedAt: [],
    sessions: [],
    statusCalls: 0,
    deleted: [],
    status: {},
    displays: ['Left', 'Center', 'Right', 'Side'].slice(0, displays).map((name, i) => display(`d${i + 1}`, name, i === 0, i)),
  };
  const pictureOf = (displayId) => {
    const index = host.displays.findIndex((d) => d.id === displayId);
    return { label: host.displays[index]?.name, index };
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://host');
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let body = '';
    for await (const chunk of req) body += chunk;
    const silent = host.silent && url.pathname === host.silent;
    const own = host.answers[url.pathname];
    if (own) return json(own.body, own.status);
    if (url.pathname === '/api/status') {
      host.statusCalls++;
      if (silent) return;
      if (host.statusCode) return json({ error: 'down' }, host.statusCode);
      if (host.locked) return json({ error: 'auth', authRequired: true }, 401);
      return json({
        name: 'Studio PC', platform: host.platform, displays: host.displays, codecs: ['H264'],
        virtualDisplays: true, screenRecording: true, accessibility: true, ...host.status,
      });
    }
    if (url.pathname === '/api/offer') {
      if (host.offerStatus) host.refusedAt.push(Date.now());
      if (host.offerStatus) return json({ error: host.offerError || 'unreachable' }, host.offerStatus);
      const { clientId = '', displayID } = JSON.parse(body);
      if (!host.displays.some((d) => d.id === displayID)) return json({ error: 'Display unavailable' }, 404);
      // As the real hosts do: 8 places, and a clientId ends every session of another one.
      const staying = clientId ? host.sessions.filter((s) => s.clientId === clientId) : host.sessions;
      if (staying.length >= host.slots) return json({ error: 'Host session limit reached' }, 429);
      host.offers.push(JSON.parse(body));
      host.offeredAt.push(Date.now());
      const id = `s${host.offers.length}`;
      host.sessions = [...staying, { id, clientId }];
      if (silent) return;
      if (host.answerAfter) await new Promise((resolve) => setTimeout(resolve, host.answerAfter));
      return json({ sessionID: id, picture: pictureOf(displayID), linked: Boolean(link), shrink: host.shrink, lines: host.lines, pictureAfter: host.pictureAfter, unreachable: host.unreachable });
    }
    if (url.pathname === '/fake/link') return json({ port: await startLink(link, url.searchParams.get('ip'), Number(url.searchParams.get('port'))) });
    if (/^\/api\/sessions\/[^/]+\/display$/.test(url.pathname)) return json({ picture: pictureOf(JSON.parse(body).displayId) });
    if (/^\/api\/sessions\/[^/]+\/stream$/.test(url.pathname)) {
      host.streams.push(JSON.parse(body));
      return json({ maxSizeApplied: true });
    }
    if (req.method === 'DELETE') {
      host.deleted.push(url.pathname);
      host.sessions = host.sessions.filter((s) => !url.pathname.endsWith(`/${s.id}`));
    }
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
  // What the page has put on the wire and what has come out: a busy machine takes its time in between.
  window.__sent = window.__came = 0;
  const { send } = RTCDataChannel.prototype;
  RTCDataChannel.prototype.send = function (data) { send.call(this, data); window.__sent++; };
  const decoder = new TextDecoder();
  const record = ({ data }) => {
    window.__came++;
    if (typeof data === 'string') {
      if (data === 'sas') window.__wire.push({ op: 'sas' });
      if (data === 'request-keyframe') window.__sendPicture?.();
      return;
    }
    const u8 = new Uint8Array(data);
    if (u8[0] === 5 || u8[0] === 6) {
      window.__wire.push({
        op: u8[0] === 5 ? 'down' : 'up', mods: u8[1], repeat: u8[2], code: decoder.decode(u8.subarray(4, 4 + u8[3])),
      });
    } else window.__wire.push({ op: 'raw', bytes: [...u8] });
  };
  // The bar at the bottom has a colour of its own per display.
  let picture;
  function paint(canvas) {
    // A GPU canvas delivers its first captured frames seconds late, past the viewer's own retry.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let n = 0;
    // Chromium's encoder throws the next pictures away for seconds after a heavy one, a real host does not:
    // so a session that starts with a moving picture turns heavy only when it is asked for one.
    const heavy = Boolean(window.__still);
    const draw = (text = heavy) => {
      const { label, index } = picture;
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
      // Body text of a 1920-pixel-wide desktop: 16 px there.
      ctx.font = '10.7px sans-serif';
      ctx.fillText('The quick brown fox jumps over the lazy dog. 다람쥐 헌 쳇바퀴에 타고파.', 480, 364);
      // As heavy to send as a real desktop full of text.
      if (text) {
        ctx.font = '11px monospace';
        for (let y = 12; y < 672; y += 12) ctx.fillText(Array.from({ length: 24 }, () => Math.random().toString(36).slice(2, 10)).join(' '), 0, y);
      }
      ctx.fillStyle = ['#e02020', '#20a020', '#2040e0', '#e0c020'][index] || '#e8e8e8';
      ctx.fillRect(0, 672, 1280, 48);
    };
    // Every session starts with a moving picture.
    setInterval(() => (window.__still && n > 30) || draw(), 66);
    return draw;
  }
  const realFetch = window.fetch;
  window.fetch = async (input, init) => {
    const response = await realFetch(input, init);
    if (/\/api\/sessions\/[^/]+\/display$/.test(input)) picture = (await response.clone().json()).picture;
    if (!String(input).endsWith('/api/offer') || !response.ok) return response;
    const offer = JSON.parse(init.body);
    const answer = await response.json();
    const pc = new RTCPeerConnection();
    pc.ondatachannel = ({ channel }) => { channel.binaryType = 'arraybuffer'; channel.onmessage = record; if (channel.label === 'input') window.__hostChannel = channel; };
    const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: answer.lines });
    picture = answer.picture;
    const draw = paint(canvas);
    const candidates = /^a=candidate:.*\r\n/gm;
    await pc.setRemoteDescription({ type: 'offer', sdp: answer.linked || answer.unreachable ? offer.sdp.replace(candidates, '') : offer.sdp });
    const sender = pc.addTrack(canvas.captureStream(15).getVideoTracks()[0]);
    // Hosts send a smaller picture to a small screen or a weak codec, and change it on the way.
    window.__shrink = (by) => {
      const parameters = sender.getParameters();
      parameters.encodings[0].scaleResolutionDownBy = by;
      return sender.setParameters(parameters);
    };
    if (answer.pictureAfter) {
      const { track } = sender;
      sender.replaceTrack(null);
      setTimeout(() => sender.replaceTrack(track).catch(() => {}), answer.pictureAfter);
    }
    if (answer.shrink > 1) await window.__shrink(answer.shrink);
    // A still desktop sends nothing until it is asked.
    window.__sendPicture = () => {
      if (!window.__still) return;
      draw(true);
      const parameters = sender.getParameters();
      sender.setParameters(parameters, { encodingOptions: parameters.encodings.map(() => ({ keyFrame: true })) });
    };
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const out = audio.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    window.__hostTone = tone;
    pc.addTrack(out.stream.getAudioTracks()[0]);
    await pc.setLocalDescription();
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') resolve();
      else pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && resolve();
    });
    window.__hostPeer = pc;
    let { sdp } = pc.localDescription;
    if (answer.linked) {
      const [, ip, port] = sdp.match(/^a=candidate:\S+ 1 udp \d+ ([\d.]+) (\d+) typ host/m);
      const link = await (await realFetch(`/fake/link?ip=${ip}&port=${port}`)).json();
      let first = true;
      sdp = sdp.replace(candidates, () => (first && !(first = false) ? `a=candidate:1 1 udp 2122260223 127.0.0.1 ${link.port} typ host\r\n` : ''));
    }
    if (answer.unreachable) sdp = sdp.replace(candidates, answer.unreachable === 'dead' ? 'a=candidate:1 1 udp 2122260223 192.0.2.1 9 typ host\r\n' : '');
    return new Response(JSON.stringify({ ...answer, sdp }), {
      headers: { 'content-type': 'application/json' },
    });
  };
}
