// Fake TailRemote hosts behind one TLS port, plus a fake `tailscale` command.
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';

const display = (id, name, width, height, primary = false) => ({ id, name, width, height, pixelWidth: width, pixelHeight: height, refreshRate: 60, primary, modes: [] });
export const HOSTS = {
  counter: { name: '매장 계산대', platform: 'windows', hue: 210, displays: [display('w1', '삼성 27인치', 1920, 1080, true), display('w2', 'LG 세로', 1080, 1920)] },
  office: { name: '사무실 맥', platform: 'macos', hue: 265, displays: [display('m1', 'Studio Display', 2560, 1440, true)] },
  storage: { name: '창고 리눅스', platform: 'linux', hue: 150, displays: [display('x1', 'HDMI-1', 1920, 1080, true)] },
};
const SUFFIX = 'fake.test';

export function certificate(dir) {
  mkdirSync(dir, { recursive: true });
  const [key, crt] = [path.join(dir, 'key.pem'), path.join(dir, 'crt.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', crt,
    '-days', '30', '-subj', '/CN=fake.test', '-addext', `subjectAltName=DNS:*.${SUFFIX}`], { stdio: 'ignore' });
  const cert = readFileSync(crt);
  const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  return { key: readFileSync(key), cert, spki };
}

/** `answer(body, display)` and `hang(id)` reach the WebRTC peer; `seen` collects every request. */
export function serve({ key, cert }, { answer, hang }, seen) {
  return new Promise((ok) => {
    const srv = https.createServer({ key, cert }, async (q, r) => {
      const id = (q.headers.host ?? '').split('.')[0];
      const host = HOSTS[id];
      const chunks = [];
      for await (const c of q) chunks.push(c);
      seen.push({ host: id, method: q.method, path: q.url, origin: q.headers.origin });
      const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }); r.end(JSON.stringify(o)); };
      if (!host) return json(404, { error: 'no such host' });
      if (q.url === '/api/status') {
        return json(200, { name: host.name, platform: host.platform, displays: host.displays, codecs: ['H264'], sessions: [], connections: 0, screenRecording: true, accessibility: true, update: { state: 'idle', current: '2.5.1' }, sameDevice: false });
      }
      // Real hosts refuse changes that do not come from their own page.
      if (q.method !== 'GET' && q.headers.origin !== `https://${q.headers.host}`) return json(403, { error: 'bad origin' });
      if (q.url === '/api/offer') {
        const body = JSON.parse(Buffer.concat(chunks));
        const d = host.displays.find((x) => x.id === body.displayID);
        return d ? json(200, await answer(body.sdp, { ...d, host: id, hue: host.hue })) : json(404, { error: 'no display' });
      }
      const session = /^\/api\/sessions\/([\w-]+)$/.exec(q.url);
      if (session && q.method === 'DELETE') { hang(session[1]); return json(200, {}); }
      if (q.url.startsWith('/api/')) return json(200, {});
      r.writeHead(200, { 'content-type': 'text/html' });
      r.end('<h1>THE HOST PAGE</h1>');
    });
    srv.listen(0, '127.0.0.1', () => ok(srv));
  });
}

export function fakeTailscale(dir) {
  const peer = (id, OS, Online = true) => ({ HostName: HOSTS[id]?.name ?? id, DNSName: `${id}.${SUFFIX}.`, OS, Online });
  const status = { BackendState: 'Running', MagicDNSSuffix: SUFFIX, Self: peer('this-computer', 'macOS'), Peer: {
    a: peer('counter', 'windows'), b: peer('office', 'macOS'), c: peer('storage', 'linux'), d: peer('old-laptop', 'windows', false), e: peer('phone', 'iOS'), f: peer('nas', 'linux') } };
  writeFileSync(path.join(dir, 'status.json'), JSON.stringify(status));
  if (process.platform === 'win32') {
    writeFileSync(path.join(dir, 'tailscale.cmd'), `@type "%~dp0status.json"\r\n`);
    return path.join(dir, 'tailscale.cmd');
  }
  const f = path.join(dir, 'tailscale');
  writeFileSync(f, `#!/bin/sh\ncat "$(dirname "$0")/status.json"\n`);
  chmodSync(f, 0o755);
  return f;
}
