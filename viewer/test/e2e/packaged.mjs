// Smoke test of a built app:  electron test/e2e/packaged.mjs <executable> [--show]
// Starts it against one set of fake hosts and drives it over the DevTools protocol.
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { certificate, fakeTailscale, serve } from './hosts.mjs';

const exe = process.argv.find((a, i) => i > 1 && !a.startsWith('-') && !a.endsWith('packaged.mjs'));
const show = process.argv.includes('--show');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 40000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { if ((last = await fn())) return last; } catch (e) { last = e; }
    await wait(150);
  }
  throw new Error(`timed out: ${what} (last: ${last?.message ?? JSON.stringify(last)})`);
}
let id = 0;
function evaluate(target, expression) {
  return new Promise((ok, no) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    ws.onopen = () => ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    ws.onmessage = ({ data }) => { ws.close(); const m = JSON.parse(data); m.result?.exceptionDetails ? no(new Error(m.result.exceptionDetails.exception?.description)) : ok(m.result?.result?.value); };
    ws.onerror = () => no(new Error('no DevTools connection'));
  });
}

const work = mkdtempSync(path.join(tmpdir(), 'trp-'));
app.setPath('userData', path.join(work, 'driver'));
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('allow-loopback-in-peer-connection');
app.setActivationPolicy?.('accessory');
let child;

async function run() {
  const peer = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await peer.loadFile(path.join(import.meta.dirname, 'peer.html'));
  const inPeer = (fn, ...a) => peer.webContents.executeJavaScript(`(${fn})(${a.map((x) => JSON.stringify(x)).join(',')})`);
  const tls = certificate(path.join(work, 'tls'));
  const seen = [];
  const srv = await serve(tls, { answer: (sdp, d) => inPeer('answer', { sdp, d }), hang: (x) => inPeer('hang', x).catch(() => {}) }, seen);
  const port = 9300 + Math.floor(Math.random() * 600);
  child = spawn(exe, [
    `--user-data-dir=${path.join(work, 'data')}`, `--remote-debugging-port=${port}`, `--ignore-certificate-errors-spki-list=${tls.spki}`,
    `--host-resolver-rules=MAP *.fake.test:7443 127.0.0.1:${srv.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    '--allow-loopback-in-peer-connection', '--lang=ko', ...(show ? [] : ['--background']), ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []),
  ], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, TAILREMOTE_VIEWER_TAILSCALE: fakeTailscale(work) } });
  child.on('error', (e) => { console.error(e); app.exit(1); });

  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const shell = await until('the app', async () => (await targets()).find((x) => x.url.startsWith('file:') && x.url.includes('index.html')));
  await until('the list', async () => (await evaluate(shell, 'document.querySelectorAll(".card").length')) === 3);
  console.log('ok - packaged app lists the computers');
  await evaluate(shell, 'app.do("openAll"); 1');
  const tiles = await until('four screens', async () => { const l = (await targets()).filter((x) => x.url.startsWith('https:')); return l.length === 4 && l; });
  for (const x of tiles) {
    await until(`picture of ${x.url}`, () => evaluate(x, 'trViewer.state().phase === "connected" && document.querySelector("video").videoWidth > 0'));
    console.log(`ok - ${new URL(x.url).host.split('.')[0]}${new URL(x.url).pathname} shows its picture`);
  }
  assert.ok(!seen.some((r) => !r.path.startsWith('/api/')), 'the bundled viewer was used');
  console.log('ok - the bundled viewer was used');
  child.removeAllListeners('exit');
  const gone = new Promise((r) => child.once('exit', r));
  child.kill();
  await Promise.race([gone, wait(8000).then(() => { throw new Error('the app did not quit'); })]);
  console.log('ok - it quits');
}
app.whenReady().then(run).then(() => app.exit(0), (e) => { console.error('FAILED', e); child?.kill('SIGKILL'); app.exit(1); });
