// A packaged Mac app updates itself from one version to the next, and refuses everything that is
// not a newer package signed by us. Both versions are built here with a throwaway key.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { certificate, fakeTailscale, serve } from './hosts.mjs';

const work = mkdtempSync(path.join(os.tmpdir(), 'viewer-update-'));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
const NAME = 'TailRemote Viewer.app';
const [OLD, NEW] = ['9.0.0', '9.0.1'];
const file = `TailRemote-Viewer-${NEW}-mac-${process.arch}.dmg`;

function build(version, target) {
  const out = path.join(work, version);
  execFileSync('nice', ['-n', '15', 'npx', 'electron-builder', '--config', 'electron-builder.yml', '--mac', target, `--${process.arch}`, '--publish', 'never',
    `-c.extraMetadata.version=${version}`, `-c.extraMetadata.updateKey=${raw}`, `-c.directories.output=${out}`, '-c.compression=store'], { cwd: path.join(import.meta.dirname, '../..'), stdio: ['ignore', 'ignore', 'inherit'] });
  return out;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { if ((last = await fn())) return last; } catch (e) { last = e; }
    await wait(200);
  }
  throw new Error(`timed out: ${what} (last: ${last?.message ?? JSON.stringify(last)})`);
}

const apps = path.join(work, 'apps');
const installed = path.join(apps, NAME);
mkdirSync(apps);
execFileSync('ditto', [path.join(build(OLD, 'dir'), process.arch === 'arm64' ? 'mac-arm64' : 'mac', NAME), installed]);
const dmg = readFileSync(path.join(build(NEW, 'dmg'), file));
const versionOf = (app) => execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
assert.equal(versionOf(installed), OLD);

// --- A stand-in for GitHub: `manifest` and `send` are what the next request gets --------------
const signed = (m, key = privateKey) => { const body = JSON.stringify(m).slice(0, -1); return `${body},"signature":"${sign(null, Buffer.from(body), key).toString('base64')}"}\n`; };
const manifest = (o = {}) => ({ version: NEW, notes: 'English', notesI18n: { ko: '화면이 더 빨리 열려요.' }, platforms: { [`viewer-macos-${process.arch}`]: {
  version: NEW, urls: [`https://github.com/DAWUNJUNG/tailremote/releases/download/v${NEW}/${file}`], sha256: createHash('sha256').update(dmg).digest('hex'), ...o } } });
let latest = signed(manifest());
let send = (r) => r.end(dmg);
let downloads = 0;
const tls = certificate(work);
const github = https.createServer(tls, (q, r) => { if (q.url.endsWith('/latest.json')) return r.end(latest); downloads++; send(r); });
await new Promise((ok) => github.listen(0, '127.0.0.1', ok));
const hosts = await serve(tls, { answer: () => { throw new Error('no picture here'); }, hang() {} }, []).then((s) => s);
process.on('uncaughtException', (e) => { console.error('FAILED', e); finish(1); });
process.on('unhandledRejection', (e) => { if (e?.message !== 'no picture here') { console.error('FAILED', e); finish(1); } });

const port = 9300 + Math.floor(Math.random() * 600);
const child = spawn(path.join(installed, 'Contents/MacOS/TailRemote Viewer'), [
  `--user-data-dir=${path.join(work, 'data')}`, `--remote-debugging-port=${port}`, `--ignore-certificate-errors-spki-list=${tls.spki}`,
  `--host-resolver-rules=MAP github.com:443 127.0.0.1:${github.address().port}, MAP *.fake.test:7443 127.0.0.1:${hosts.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
  '--lang=ko', '--background',
], { stdio: 'ignore', env: { ...process.env, TAILREMOTE_VIEWER_TAILSCALE: fakeTailscale(work) } });

const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const screens = async () => (await targets()).filter((x) => x.url.startsWith('https:')).map((x) => x.url).sort();
async function ui(expression) {
  const page = (await targets()).find((x) => x.url.startsWith('file:') && x.url.includes('index.html'));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no page')); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  const { result } = JSON.parse((await new Promise((ok) => { ws.onmessage = ok; })).data);
  ws.close();
  return result.result.value;
}
const shows = (text) => until(`"${text}"`, async () => (await ui('document.querySelector("#page").innerText')).includes(text));

function finish(code) {
  try { execFileSync('pkill', ['-f', `user-data-dir=${path.join(work, 'data')}`]); } catch { /* already gone */ }
  setTimeout(() => { rmSync(work, { recursive: true, force: true }); process.exit(code); }, 1500);
}

await until('the list', async () => (await ui('document.querySelectorAll(".card").length')) === 3);
await ui('app.do("openAll")');
const before = await until('four screens', async () => { const l = await screens(); return l.length === 4 && l; });
await ui('app.do("go", "settings")');

const ERROR = '업데이트를 확인하지 못했어요';
const LATEST = '최신 버전이에요';
const FAILED = '받지 못했어요';
const cases = [
  ['a signature by someone else', ERROR, () => { latest = signed(manifest(), generateKeyPairSync('ed25519').privateKey); }],
  ['no signature', ERROR, () => { latest = JSON.stringify(manifest()); }],
  ['a manifest changed after signing', ERROR, () => { latest = signed(manifest()).replace(NEW, '9.9.9'); }],
  ['a package from elsewhere', ERROR, () => { latest = signed(manifest({ urls: [`https://example.com/${file}`] })); }],
  ['an older version', LATEST, () => { latest = signed(manifest({ version: '8.9.9' })); }],
  ['the same version', LATEST, () => { latest = signed(manifest({ version: OLD })); }],
  ['a changed package', FAILED, () => { const bad = Buffer.from(dmg); bad[bad.length >> 1] ^= 1; send = (r) => r.end(bad); }],
  ['a download that breaks off', FAILED, () => { send = (r) => { r.writeHead(200, { 'content-length': dmg.length }); r.write(dmg.subarray(0, 1e6), () => r.destroy()); }; }],
  ['a short download', FAILED, () => { send = (r) => r.end(dmg.subarray(0, 1e6)); }],
];
for (const [what, message, set] of cases) {
  latest = signed(manifest());
  send = (r) => r.end(dmg);
  set();
  const had = downloads;
  // Every case starts from a different message than the one it waits for.
  await ui('document.querySelector("#page").innerText = ""');
  await ui('app.do("checkUpdate")');
  await shows(message);
  assert.equal(downloads > had, message === FAILED, `${what}: downloaded`);
  assert.deepEqual([versionOf(installed), readdirSync(apps)], [OLD, [NAME]], what);
  console.log(`ok - refused: ${what}`);
}

latest = signed(manifest());
send = (r) => r.end(dmg);
await ui('app.do("checkUpdate")');
await until('downloaded', async () => (await ui('Boolean(document.querySelector("#page [data-do*=applyUpdate]"))')));
assert.equal(versionOf(installed), OLD, 'nothing changes before the person agrees');
assert.deepEqual(await screens(), before, 'the open screens stay');
await ui('app.do("go", "home")');
await shows('화면이 더 빨리 열려요.');
console.log('ok - downloaded quietly, says what changed, waits for a click');
const gone = new Promise((r) => child.once('exit', r));
await ui('document.querySelector("#page [data-do*=applyUpdate]").click()');
await gone;
await until('the new version', async () => (await ui('app.do("go", "settings"), document.querySelector("#page").innerText')).includes(NEW));
assert.equal(versionOf(installed), NEW);
execFileSync('codesign', ['--verify', '--deep', '--strict', installed]);
await ui(`[...document.querySelectorAll('.tab[data-do]')].find((n) => !/"(home|settings)"/.test(n.dataset.do)).click()`);
assert.deepEqual(await until('the same screens', async () => { const l = await screens(); return l.length === before.length && l; }), before);
await until('leftovers cleared', () => readdirSync(apps).length === 1 && !existsSync(path.join(work, 'data/update')));
console.log(`ok - ${OLD} became ${NEW} and opened the same four screens`);
finish(0);
