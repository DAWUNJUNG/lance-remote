// A packaged app updates itself from one version to the next, and refuses everything that is
// not a newer package signed by us. Both versions are built here with a throwaway key.
//   node test/e2e/update.mjs [mac|nsis|appimage|deb|rpm]
// nsis, deb and rpm install the app on this computer: only for a computer nobody uses.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { certificate, fakeTailscale, leaveNothing, serve } from './hosts.mjs';

const work = mkdtempSync(path.join(os.tmpdir(), 'viewer-update-'));
leaveNothing(work);
const said = path.join(work, 'stderr.txt');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
const NAME = 'Lance Remote Viewer.app';
const [OLD, NEW] = ['9.0.0', '9.0.1'];
const kind = process.argv[2] ?? { darwin: 'mac', win32: 'nsis', linux: 'appimage' }[process.platform];
const cpu = process.arch;
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

// Without our certificate the builds are signed ad-hoc and must not ask for it.
const certified = /^[0-9a-f]{40}$/.test(process.env.SIGN_IDENTITY ?? '');
const designated = () => execFileSync('codesign', ['-d', '-r-', path.join(apps, NAME)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function build(version, target) {
  const out = path.join(work, version);
  const root = path.join(import.meta.dirname, '../..');
  const os_ = { darwin: '--mac', win32: '--win', linux: '--linux' }[process.platform];
  // electron-builder tells what went wrong on stdout.
  try { execFileSync(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), '--config', 'electron-builder.yml', os_, target, `--${cpu}`, '--publish', 'never',
    `-c.extraMetadata.version=${version}`, `-c.extraMetadata.updateKey=${raw}`, '-c.extraMetadata.debugPort=true', `-c.directories.output=${out}`, ...(certified ? [] : ['-c.extraMetadata.macCertificate=']), '-c.compression=store'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1e8 }); } catch (e) { console.error(e.stdout); process.exit(1); }
  return out;
}

const apps = path.join(work, 'apps');
mkdirSync(apps);
/** How each kind of package is installed, and what it looks like afterwards. */
const KINDS = {
  mac: {
    target: 'dmg', key: `viewer-macos-${cpu}`, file: `mac-${cpu}.dmg`,
    exe: path.join(apps, NAME, 'Contents/MacOS/Lance Remote Viewer'),
    install() { run('ditto', path.join(build(OLD, 'dir'), cpu === 'arm64' ? 'mac-arm64' : 'mac', NAME), path.join(apps, NAME)); },
    version: () => run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', path.join(apps, NAME, 'Contents/Info.plist')),
  },
  nsis: {
    target: 'nsis', key: `viewer-windows-${cpu}`, file: `win-${cpu}.exe`,
    get exe() {
      const all = path.join(process.env.LOCALAPPDATA, 'Programs');
      return readdirSync(all).map((d) => path.join(all, d, 'Lance Remote Viewer.exe')).find(existsSync);
    },
    install() { run(path.join(build(OLD, 'nsis'), `LanceRemote-Viewer-${OLD}-win-${cpu}.exe`), '/S'); },
    version() { return run('powershell', '-NoProfile', '-Command', `(Get-Item '${this.exe}').VersionInfo.ProductVersion`).split('.').slice(0, 3).join('.'); },
  },
  appimage: {
    target: 'AppImage', key: `viewer-linux-${cpu}-appimage`, file: `linux-${cpu === 'x64' ? 'x86_64' : 'arm64'}.AppImage`,
    exe: path.join(apps, 'viewer.AppImage'),
    install() { copyFileSync(path.join(build(OLD, 'AppImage'), `LanceRemote-Viewer-${OLD}-${this.file}`), this.exe); chmodSync(this.exe, 0o755); },
    version() { return createHash('sha256').update(readFileSync(this.exe)).digest('hex') === sha256 ? NEW : OLD; },
  },
  deb: {
    target: 'deb', key: `viewer-linux-${cpu}-deb`, file: `linux-${cpu === 'x64' ? 'amd64' : 'arm64'}.deb`,
    exe: '/opt/Lance Remote Viewer/lance-remote-viewer',
    install() { run('sudo', 'apt-get', 'install', '-y', '-qq', '--allow-downgrades', path.join(build(OLD, 'deb'), `LanceRemote-Viewer-${OLD}-${this.file}`)); },
    // The version changes once the files are there; the app may only start after the package's own script (AppArmor).
    version: () => run('dpkg-query', '-W', '-f', '${db:Status-Status} ${Version}', 'lance-remote-viewer').replace(/^installed /, ''),
  },
  rpm: {
    target: 'rpm', key: `viewer-linux-${cpu}-rpm`, file: `linux-${cpu === 'x64' ? 'x86_64' : 'aarch64'}.rpm`,
    exe: '/opt/Lance Remote Viewer/lance-remote-viewer',
    install() { run('sudo', 'dnf', 'install', '-y', '-q', path.join(build(OLD, 'rpm'), `LanceRemote-Viewer-${OLD}-${this.file}`)); },
    // As above: the new version counts once dnf has finished.
    version: () => (run('ps', 'axo', 'comm=').split('\n').includes('dnf') ? 'installing' : run('rpm', '-q', '--qf', '%{VERSION}', 'lance-remote-viewer')),
  },
};
const it = KINDS[kind];
const file = `LanceRemote-Viewer-${NEW}-${it.file}`;
const selfInstalls = !['deb', 'rpm'].includes(kind);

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

const pkg = readFileSync(path.join(build(NEW, it.target), file));
const sha256 = createHash('sha256').update(pkg).digest('hex');
it.install();
assert.equal(it.version(), OLD);
const signer = kind === 'mac' && designated();
const beside = readdirSync(apps);

// --- A stand-in for GitHub: `manifest` and `send` are what the next request gets --------------
const signed = (m, key = privateKey) => { const body = JSON.stringify(m).slice(0, -1); return `${body},"signature":"${sign(null, Buffer.from(body), key).toString('base64')}"}\n`; };
const manifest = (o = {}) => ({ version: NEW, notes: 'English', notesI18n: { ko: '화면이 더 빨리 열려요.' }, platforms: { [it.key]: {
  version: NEW, urls: [`https://github.com/DAWUNJUNG/lance-version/releases/download/v${NEW}/${file}`], sha256, ...o } } });
let latest = signed(manifest({ version: OLD })); // 20 s after its start the app looks by itself: nothing new until the cases begin
let send = (r) => r.end(pkg);
let downloads = 0;
const tls = certificate(work);
const github = https.createServer(tls, (q, r) => { if (q.url.endsWith('/latest.json')) return r.end(latest); downloads++; send(r); });
await new Promise((ok) => github.listen(0, '127.0.0.1', ok));
const hosts = await serve(tls, { answer: () => { throw new Error('no picture here'); }, hang() {} }, []).then((s) => s);
process.on('uncaughtException', (e) => { console.error('FAILED', e); if (existsSync(said)) console.error(readFileSync(said, 'utf8').slice(-3000)); if (process.platform === 'linux') console.error(run('ps', 'axo', 'pid,ppid,stat,args').split('\n').filter((l) => /viewer/i.test(l)).map((l) => l.slice(0, 200)).join('\n')); finish(1); });
process.on('unhandledRejection', (e) => { if (e?.message !== 'no picture here') { console.error('FAILED', e); finish(1); } });

const port = 9300 + Math.floor(Math.random() * 600);
const downloads_ = path.join(work, 'Downloads');
const env = { ...process.env, TAILREMOTE_VIEWER_TAILSCALE: fakeTailscale(work) };
if (process.platform === 'linux') {
  // What "open this package" does on a desktop: here it installs without asking.
  const share = path.join(work, 'share');
  const TYPES = ['vnd.debian.binary-package', 'x-debian-package', 'x-rpm', 'x-redhat-package-manager'].map((x) => `application/${x}`);
  for (const d of [downloads_, path.join(share, 'applications'), path.join(work, 'config')]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(share, 'applications/install.desktop'), `[Desktop Entry]\nType=Application\nName=Install\nExec=sudo ${kind === 'rpm' ? 'dnf install -y -q' : 'apt-get install -y -qq'} %f\nMimeType=${TYPES.join(';')};\n`);
  writeFileSync(path.join(work, 'config/mimeapps.list'), `[Default Applications]\n${TYPES.map((x) => `${x}=install.desktop\n`).join('')}`);
  writeFileSync(path.join(work, 'config/user-dirs.dirs'), `XDG_DOWNLOAD_DIR="${downloads_}"\n`);
  Object.assign(env, { XDG_DATA_HOME: share, XDG_CONFIG_HOME: path.join(work, 'config') });
}
const start = () => spawn(it.exe, [
  `--user-data-dir=${path.join(work, 'data')}`, `--remote-debugging-port=${port}`, `--ignore-certificate-errors-spki-list=${tls.spki}`,
  `--host-resolver-rules=MAP github.com:443 127.0.0.1:${github.address().port}, MAP *.fake.test:7443 127.0.0.1:${hosts.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
  '--lang=ko', '--background',
], { stdio: ['ignore', 'ignore', process.platform === 'linux' ? openSync(said, 'a') : 'ignore'], env });
let child = start();

const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const screens = async () => (await targets()).filter((x) => x.url.startsWith('https:')).map((x) => x.url).sort();
async function ui(expression) {
  const page = (await targets()).find((x) => x.url.startsWith('file:') && x.url.includes('index.html'));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no page')); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  const { result } = JSON.parse((await new Promise((ok, no) => { ws.onmessage = ok; ws.onclose = () => no(new Error('the app went away')); })).data);
  ws.close();
  return result.result.value;
}
const shows = (text) => until(`"${text}"`, async () => (await ui('document.querySelector("#page").innerText')).includes(text));

function stop() {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/IM', 'Lance Remote Viewer.exe'], { stdio: 'ignore' });
    else execFileSync('pkill', ['-f', `user-data-dir=${path.join(work, 'data')}`]);
  } catch { /* already gone */ }
}
function finish(code) {
  stop();
  setTimeout(() => { rmSync(work, { recursive: true, force: true }); process.exit(code); }, 1500);
}

/** The app as people start it, without any option: are its pages kept apart from the computer? */
async function sandbox() {
  stop();
  const mine = () => run('ps', 'axo', 'pid=,args=').split('\n').map((l) => l.trim()).filter((l) => /^\d+ \S*(\/opt\/Lance Remote Viewer|\/\.mount_\S+)\/(lance-remote-viewer|chrome-sandbox)/.test(l) || /^\d+ \/opt\/Lance Remote Viewer\//.test(l));
  await until('the app has ended', () => mine().length === 0);
  spawn(it.exe, [], { stdio: 'ignore', env });
  const pages = await until('pages of the plain app', () => { const l = mine().filter((x) => x.includes('--type=renderer')); return l.length > 0 && l; });
  await wait(1000);
  const all = mine();
  console.log(`# started without options:\n${all.map((l) => l.slice(0, 160)).join('\n')}`);
  const flag = all.some((l) => l.includes('--no-sandbox'));
  let namespaces = true;
  try { execFileSync('unshare', ['-Ur', 'true'], { stdio: 'ignore' }); } catch { namespaces = false; }
  // seccomp 2: system calls are filtered; two process numbers: it lives in a process namespace of its own.
  const apart = pages.map((l) => {
    const status = readFileSync(`/proc/${l.split(' ')[0]}/status`, 'utf8');
    return { seccomp: Number(/^Seccomp:\s*(\d)/m.exec(status)[1]), numbers: /^NSpid:\s*(.*)$/m.exec(status)[1].split(/\s+/).length };
  });
  console.log(`# user namespaces for everyone: ${namespaces}, --no-sandbox: ${flag}, pages: ${JSON.stringify(apart)}`);
  process.kill(Number(all.find((l) => !/--type=|keyhelper/.test(l)).split(' ')[0])); // an AppImage is started by another process
  // Only the AppImage has nobody who could set up the sandbox where the system keeps namespaces from programs.
  assert.equal(flag, kind === 'appimage' && !namespaces);
  if (!flag) assert.ok(apart.every((x) => x.seccomp === 2 && x.numbers > 1));
  console.log(`ok - ${kind}: ${flag ? 'runs without the sandbox on this system, as its README says' : 'pages run in the sandbox'}`);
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
  ['a changed package', FAILED, () => { const bad = Buffer.from(pkg); bad[bad.length >> 1] ^= 1; send = (r) => r.end(bad); }],
  ['a download that breaks off', FAILED, () => { send = (r) => { r.writeHead(200, { 'content-length': pkg.length }); r.write(pkg.subarray(0, 1e6), () => r.destroy()); }; }],
  ['a short download', FAILED, () => { send = (r) => r.end(pkg.subarray(0, 1e6)); }],
];
if (certified) {
  // Our manifest, a newer version, but an app signed by nobody.
  const other = path.join(work, 'other');
  run('ditto', path.join(work, NEW, cpu === 'arm64' ? 'mac-arm64' : 'mac', NAME), path.join(other, NAME));
  run('codesign', '--force', '--deep', '--sign', '-', path.join(other, NAME));
  // Now and then another program of the Mac still has the folder in use.
  for (let left = 3; ; left--) {
    try { run('hdiutil', 'create', '-quiet', '-ov', '-srcfolder', other, path.join(work, 'other.dmg')); break; } catch (e) { if (!left) throw e; await new Promise((r) => setTimeout(r, 3000)); }
  }
  const dmg = readFileSync(path.join(work, 'other.dmg'));
  cases.push(['an app without our certificate', FAILED, () => { latest = signed(manifest({ sha256: createHash('sha256').update(dmg).digest('hex') })); send = (r) => r.end(dmg); }]);
}
for (const [what, message, set] of cases) {
  latest = signed(manifest());
  send = (r) => r.end(pkg);
  set();
  const had = downloads;
  // Every case starts from a different message than the one it waits for.
  await ui('document.querySelector("#page").innerText = ""');
  await ui('app.do("checkUpdate")');
  if (!selfInstalls && message === FAILED) { // here nothing is downloaded before the person asks
    await until('offered', () => ui('Boolean(document.querySelector("#page [data-do*=getUpdate]"))'));
    await ui('document.querySelector("#page [data-do*=getUpdate]").click()');
  }
  // The page may still be drawn once more with the message of the case before, which can be the same.
  if (message === FAILED) await until(`${what}: a download`, () => downloads > had);
  await shows(message);
  assert.equal(downloads > had, message === FAILED, `${what}: downloaded`);
  assert.deepEqual([it.version(), readdirSync(apps)], [OLD, beside], what);
  console.log(`ok - refused: ${what}`);
}

latest = signed(manifest());
send = (r) => r.end(pkg);
await ui('app.do("checkUpdate")');
const offer = selfInstalls ? 'applyUpdate' : 'getUpdate';
await until('offered', async () => {
  if (await ui(`Boolean(document.querySelector("#page [data-do*=${offer}]"))`)) return true;
  throw new Error(`${downloads} downloads, the page says: ${await ui('document.querySelector("#page").innerText')}`);
});
assert.equal(it.version(), OLD, 'nothing changes before the person agrees');
assert.deepEqual(await screens(), before, 'the open screens stay');
await ui('app.do("go", "home")');
await shows('화면이 더 빨리 열려요.');
console.log('ok - says what changed and waits for a click');

// The banner about a missing permission, once dismissed, must not come back with the new version.
const workspace = () => ui(`[...document.querySelectorAll('.tab[data-do]')].find((n) => !/"(home|settings)"/.test(n.dataset.do)).click()`);
const banner = () => ui('!document.querySelector("#notice").hidden');
let dismissed = false;
if (kind === 'mac') {
  await workspace();
  await wait(500);
  if ((dismissed = await banner())) await ui('document.querySelector("#notice [data-hide]").click()');
  else console.log('# this computer allows Accessibility: no banner to dismiss');
  await ui('app.do("go", "home")');
}

const gone = new Promise((r) => child.once('exit', r));
await ui(`document.querySelector("#page [data-do*=${offer}]").click()`).catch(() => {}); // it may quit before it answers
if (!selfInstalls) {
  // The system's installer does the rest; the running app stays until the person closes it.
  await until('installed by the system', () => it.version() === NEW);
  assert.equal(createHash('sha256').update(readFileSync(path.join(downloads_, file))).digest('hex'), sha256);
  stop();
}
await gone;
if (kind === 'nsis') {
  // The installer starts the new version itself, without the arguments of this test.
  await until('installed and started again', () => it.exe && it.version() === NEW && run('tasklist', '/FI', 'IMAGENAME eq Lance Remote Viewer.exe').includes('Viewer.exe'));
  console.log('ok - the installer started the new version');
  await wait(3000);
  stop();
  await wait(1000);
}
if (!selfInstalls || kind === 'nsis') child = start();
await until('the new version', async () => (await ui('app.do("go", "settings"), document.querySelector("#page").innerText')).includes(NEW));
assert.equal(it.version(), NEW);
if (kind === 'mac') {
  run('codesign', '--verify', '--deep', '--strict', path.join(apps, NAME));
  console.log(`# before: ${signer}\n# after:  ${designated()}`);
  if (certified) {
    assert.match(signer, /certificate leaf = H"[0-9a-f]{40}"/);
    assert.equal(designated(), signer);
    console.log('ok - macOS sees the same app as before and keeps its permissions');
  }
}
await workspace();
assert.deepEqual(await until('the same screens', async () => { const l = await screens(); return l.length === before.length && l; }), before);
if (dismissed) {
  assert.equal(await banner(), false);
  console.log('ok - the dismissed banner stays away after the restart');
}
await until('leftovers cleared', () => readdirSync(apps).length === beside.length && !existsSync(path.join(work, 'data/update')));
console.log(`ok - ${kind}: ${OLD} became ${NEW} and opened the same four screens`);
if (process.platform === 'linux') await sandbox();
finish(0);
