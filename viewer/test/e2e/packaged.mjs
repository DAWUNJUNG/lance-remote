// Smoke test of a built app:  electron test/e2e/packaged.mjs <executable> <the same with debugPort> [--show]
// A released app refuses the DevTools protocol, so most is tested with one built with -c.extraMetadata.debugPort=true.
// --show also uses the real keyboard and mouse: only for a computer nobody is using.
// Starts it against one set of fake hosts and drives it over the DevTools protocol.
import { app, BrowserWindow, screen } from 'electron';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { certificate, fakeTailscale, HOSTS, leaveNothing, serve } from './hosts.mjs';
import { realInput } from './input.mjs';

const [released, exe] = process.argv.filter((a, i) => i > 1 && !a.startsWith('-') && !a.endsWith('packaged.mjs'));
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
leaveNothing(work);
app.setPath('userData', path.join(work, 'driver'));
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('allow-loopback-in-peer-connection');
app.commandLine.appendSwitch('disable-accelerated-video-encode'); // see run.mjs
app.setActivationPolicy?.('accessory');
let child;
let story = async () => [];
let pages = async () => '';

async function run() {
  const peer = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  peer.webContents.on('render-process-gone', (_e, d) => console.error('# the fake hosts died:', JSON.stringify(d), `free memory ${Math.round(os.freemem() / 1e6)} MB`));
  await peer.loadFile(path.join(import.meta.dirname, 'peer.html'));
  const inPeer = (fn, ...a) => peer.webContents.executeJavaScript(`(${fn})(${a.map((x) => JSON.stringify(x)).join(',')})`);
  story = () => inPeer('tellAll');
  const tls = certificate(path.join(work, 'tls'));
  const seen = [];
  const srv = await serve(tls, { answer: (sdp, d) => inPeer('answer', { sdp, d }), hang: (x) => inPeer('hang', x).catch(() => {}) }, seen);
  const port = 9300 + Math.floor(Math.random() * 600);
  const mark = path.join(work, 'other-program-ran');
  writeFileSync(path.join(work, 'other.sh'), `#!/bin/sh\ntouch "${mark}"\n`, { mode: 0o755 });
  const start = (file = exe, option = `--remote-debugging-port=${port}`) => { child = spawn(file, [
    `--user-data-dir=${path.join(work, 'data')}`, ...(option ? [option] : []), `--ignore-certificate-errors-spki-list=${tls.spki}`,
    `--host-resolver-rules=MAP *.fake.test:7443 127.0.0.1:${srv.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    '--allow-loopback-in-peer-connection', '--lang=ko', ...(show ? [] : ['--background']),
  ], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, TAILREMOTE_VIEWER_TAILSCALE: fakeTailscale(work), TAILREMOTE_VIEWER_KEYHELPER: path.join(work, 'other.sh') } });
  child.on('error', (e) => { console.error(e); app.exit(1); }); };
  start();

  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  // Which viewer each page runs, and how far it got. A request for a page itself means the app gave up on its own viewer.
  pages = async () => `${(await Promise.all((await targets()).filter((x) => x.url.startsWith('https:')).map((x) => Promise.race([wait(5000).then(() => 'no answer'),
    evaluate(x, 'JSON.stringify([document.readyState, typeof trViewer, document.body?.innerText.slice(0, 80), Math.round(performance.now()), performance.getEntriesByType("resource").length])').catch(String)]).then((y) => `# ${x.url}: ${y}`)))).join('\n')}
# asked for besides /api/: ${seen.filter((r) => !r.path.startsWith('/api/')).map((r) => r.host + r.path).join(' ') || 'nothing'}`;
  const shell = await until('the app', async () => (await targets()).find((x) => x.url.startsWith('file:') && x.url.includes('index.html')));
  await until('the list', async () => (await evaluate(shell, 'document.querySelectorAll(".card").length')) === 3);
  console.log('ok - packaged app lists the computers');
  assert.ok(!existsSync(mark), 'the environment put another program in the place of the key helper');
  if (process.platform === 'darwin') {
    const contents = path.join(released, '../..');
    const signature = (file) => spawnSync('codesign', ['-dv', '--entitlements', '-', file], { encoding: 'utf8' });
    const frameworks = path.join(contents, 'Frameworks');
    for (const file of [path.dirname(contents), path.join(contents, 'Resources/native/keyhelper'), ...readdirSync(frameworks).filter((n) => n.endsWith('.app')).map((n) => path.join(frameworks, n))]) {
      const { stdout, stderr } = signature(file);
      assert.match(stderr, /flags=\S*runtime/, `${path.basename(file)} has no hardened runtime`);
      const extra = [...stdout.matchAll(/com\.apple\.\S+/g)].map(([k]) => k).filter((k) => !/\.(allow-jit|disable-library-validation)$/.test(k));
      assert.deepEqual(extra, [], path.basename(file));
    }
    const helper = () => execFileSync('ps', ['-axo', 'ppid=,comm='], { encoding: 'utf8' }).split('\n').some((l) => l.trim().startsWith(`${child.pid} `) && l.endsWith('/native/keyhelper'));
    await until('its key helper runs', helper);
    console.log('ok - hardened runtime, and the key helper runs in it');
  }
  await evaluate(shell, 'app.do("go", "settings"); 1');
  const { version } = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../package.json'), 'utf8'));
  await until('its own version', async () => (await evaluate(shell, 'document.querySelector("#page").innerText')).includes(process.env.VERSION || version));
  await evaluate(shell, 'app.do("openAll"); 1');
  const tiles = await until('four screens', async () => { const l = (await targets()).filter((x) => x.url.startsWith('https:')); return l.length === 4 && l; });
  for (const x of tiles) {
    await until(`picture of ${x.url}`, () => evaluate(x, 'trViewer.state().phase === "connected" && document.querySelector("video").videoWidth > 0'));
    console.log(`ok - ${new URL(x.url).host.split('.')[0]}${new URL(x.url).pathname} shows its picture`);
  }
  assert.ok(!seen.some((r) => !r.path.startsWith('/api/')), 'the bundled viewer was used');
  console.log('ok - the bundled viewer was used');
  if (show) await handsOn({ shell, targets, inPeer });
  // As people do: on Windows by the window (kill() would end the process whatever state it is in), else by quitting.
  let slowest = 0;
  const rounds = process.env.CI ? 20 : 1;
  for (let n = 1; n <= rounds; n++) {
    if (n > 1) {
      start();
      await until(`four screens, start ${n}`, async () => {
        const l = (await targets()).filter((x) => x.url.startsWith('https:'));
        return l.length === 4 && (await Promise.all(l.map((x) => evaluate(x, 'trViewer.state().phase === "connected"')))).every(Boolean);
      });
    }
    const gone = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal })));
    const asked = Date.now();
    seen.length = 0;
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid)]);
    else if (process.platform === 'linux' && show && n === 1) execFileSync('wmctrl', ['-c', ':ACTIVE:']); // the button of the window, after Alt+F4 was refused
    else child.kill('SIGTERM');
    const how = await Promise.race([gone, wait(8000).then(() => { throw new Error(`the app did not quit, time ${n}`); })]);
    assert.deepEqual(how, { code: 0, signal: null }, `time ${n}`);
    assert.equal(seen.filter((r) => r.method === 'DELETE').length, 4, `every computer is told, time ${n}: ${seen.map((r) => `${r.at - asked} ${r.method} ${r.host}${r.path.slice(0, 24)}`)}, quit after ${Date.now() - asked} ms`);
    slowest = Math.max(slowest, Date.now() - asked);
  }
  console.log(`# quit ${rounds} times with four screens open, slowest ${slowest} ms`);
  console.log('ok - it quits');

  for (const option of [`--remote-debugging-port=${port}`, '--remote-debugging-pipe']) {
    seen.length = 0;
    start(released, option);
    const gone = new Promise((r) => child.once('exit', (code) => r(code)));
    let ended;
    gone.then((code) => { ended = code; });
    await until(`the end with ${option}`, async () => {
      assert.ok(!await targets().catch(() => null), 'the DevTools protocol answers');
      return ended !== undefined;
    });
    assert.deepEqual([ended, seen.length], [1, 0]);
  }
  start(released, '');
  const offers = () => seen.filter((r) => r.path === '/api/offer').length;
  await until('four screens in the released app', async () => offers() === 4 && (await story()).slice(-4).every((l) => /\d connected/.test(l)));
  assert.equal(await targets().catch(() => null), null);
  const gone = new Promise((r) => child.once('exit', r));
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid)]);
  else child.kill('SIGTERM');
  assert.equal(await Promise.race([gone, wait(8000)]), 0);
  console.log('ok - the released app connects four screens, and does not start with a debugging port or pipe');
}

/** With a real keyboard and mouse, where nobody else uses them. */
async function handsOn({ shell, targets, inPeer }) {
  const input = await realInput(work);
  assert.ok(input, 'xdotool is needed');
  const ui = (js) => evaluate(shell, js);
  const mac = process.platform === 'darwin';
  // The middle of something in the app's window, on the screen.
  const middle = (sel) => ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [screenX + r.x + r.width / 2, screenY + outerHeight - innerHeight + r.y + r.height / 2]; })()`);
  const [host, name] = mac ? ['office', '사무실 맥'] : ['counter', '삼성 27인치']; // the same kind of keyboard as here
  const place = await ui(`[...document.querySelectorAll('.place')].find((n) => n.innerText.includes(${JSON.stringify(name)})).dataset.place`);
  const log = async () => (await inPeer('() => log')).filter((k) => k[3] !== 'mouse');
  const forget = () => inPeer('() => { log.length = 0; }');
  const page = async () => (await targets()).find((x) => x.url.startsWith(`https://${host}.`) && (mac || x.url.includes('w1')));
  const inFront = async () => evaluate(await page(), 'document.hasFocus()');
  const tile = async () => {
    const at = await middle(`[data-place="${place}"]`);
    await input.click(...at);
    await wait(400);
    if (mac && !(await inFront())) await input.click(...at); // the first click on a Mac only brings the window to the front
  };

  // Another program's window, to see what stays with this computer.
  const { workArea: a } = screen.getPrimaryDisplay();
  const other = new BrowserWindow({ x: a.x + a.width - 240, y: a.y + a.height - 160, width: 220, height: 130, alwaysOnTop: true, title: 'other', webPreferences: { backgroundThrottling: false } });
  await other.loadURL('data:text/html,<body style="background:gold">other program');
  const local = [];
  other.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown') local.push(`${i.control ? 'C' : ''}${i.alt ? 'A' : ''}${i.shift ? 'S' : ''}${i.meta ? 'M' : ''}${i.code}`); });
  const toOther = async () => { const b = other.getContentBounds(); await input.click(b.x + b.width / 2, b.y + b.height / 2); await until('the other window', () => other.isFocused()); };

  await tile();
  await until('the screen has the keyboard', inFront);
  const able = await ui('document.querySelector(".keys").dataset.do').then((x) => x.includes('capture'));
  if (!able) console.log('# no Accessibility permission here: system shortcuts not tested');
  if (able) {
    await wait(1200);
    const chords = mac ? [['MetaLeft', 'Tab'], ['MetaLeft', 'Space'], ['MetaLeft', 'KeyW'], ['MetaLeft', 'KeyQ'], ['ControlLeft', 'AltLeft', 'Escape']]
      : [['AltLeft', 'Tab'], ['MetaLeft'], ['ControlLeft', 'Escape'], ['AltLeft', 'F4'], ['ControlLeft', 'KeyW'], ['MetaLeft', 'KeyX']];
    const check = async (codes) => {
      await forget();
      await input.chord(...codes);
      const got = await until(codes.join('+'), async () => { const l = await log(); if (l.length < codes.length * 2) throw new Error(JSON.stringify(l)); return l; }, 10000);
      const half = (dir) => got.filter((k) => k[2] === dir).map((k) => k[3]);
      assert.deepEqual([half('down'), half('up').toSorted()], [codes, codes.toSorted()], codes.join('+'));
      assert.ok(got.every((k) => k[0] === host), 'one screen only');
    };
    for (const codes of chords) {
      await check(codes);
      await wait(250); // time for this computer to react, if it saw the keys
      assert.ok(await inFront(), `${codes.join('+')} did nothing here`);
      assert.equal((await targets()).filter((t) => t.url.startsWith('https:')).length, 4, `${codes.join('+')} closed nothing here`);
    }
    console.log(`ok - ${chords.map((c) => c.join('+')).join(', ')}: to the remote computer, pressed and released, nothing here`);

    await forget();
    await input.down('ControlLeft');
    await until('Ctrl is held there', async () => (await log()).length === 1);
    await toOther();
    await until('and let go when another window comes to the front', async () => (await log()).map((k) => k[2]).join() === 'down,up');
    await input.up('ControlLeft');
    await forget();
    await input.chord('KeyA');
    await until('typing stays here', () => local.length);
    assert.deepEqual(local.splice(0), ['KeyA'], 'no key is stuck');
    assert.equal((await log()).length, 0, 'nothing goes to the remote computer any more');
    console.log('ok - another window in front: keys let go there, typing stays here, nothing stuck');

    await tile();
    await until('back', inFront);
    await wait(500);
    // Every key arrives in time while this computer is busy.
    const busy = Array.from({ length: os.availableParallelism() }, () => spawn(process.execPath, ['-e', 'for(;;);'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' }));
    let slowest = 0;
    try {
      for (let i = 0; i < 100; i++) {
        const t0 = Date.now();
        await check(i % 2 ? ['ShiftLeft', 'KeyX'] : chords[0]);
        slowest = Math.max(slowest, Date.now() - t0);
      }
    } finally { busy.forEach((p) => p.kill('SIGKILL')); }
    console.log(`ok - 100 shortcuts in a row with every core busy, slowest ${slowest} ms`);

    // A shortcut in one screen, a click on the next with the modifier still down, and another shortcut there.
    const second = await ui(`[...document.querySelectorAll('.place')].find((n) => n.innerText.includes('가상 모니터')).dataset.place`);
    const hold = mac ? 'MetaLeft' : 'ControlLeft';
    await forget();
    await input.down(hold);
    await input.chord('KeyX');
    await until('used here', async () => (await log()).some((k) => k[3] === 'KeyX' && k[2] === 'up'));
    await input.click(...await middle(`[data-place="${second}"]`));
    await wait(700);
    const there = async () => (await log()).filter((k) => k[1] === 'w2').map((k) => (k[2] === 'down' ? '+' : '-') + k[3].replace(/^(Control|Meta)Left$/, 'Mod')); // which one it is depends on the two systems
    // Where the click itself says that the key is down (X11), it is one with that key there too.
    assert.ok(['', '+Mod'].includes((await there()).join()), `the click: ${await there()}`);
    await input.chord('KeyA');
    await input.up(hold);
    await until('used there', async () => { const l = await there(); if (l.length < 4) throw new Error(JSON.stringify(await log())); return true; });
    assert.deepEqual(await there(), ['+Mod', '+KeyA', '-KeyA', '-Mod']);
    console.log(`ok - ${hold} kept down over a click on another screen works there too`);
    await tile();
    await until('back at the first', inFront);
    await wait(500);

    // A click on a button of a tile, and typing goes on in the screen in use.
    for (let i = 0; i < 2; i++) {
      await input.click(...await middle('.place.active [data-do*=mute]'));
      await until('the keyboard is back at the screen', inFront);
      await check(chords[0]);
    }
    console.log('ok - after a click on a button up here typing goes on in the screen');

    // From the screen to the top bar, along it, and back, with nothing but the keyboard.
    await forget();
    await input.chord('ControlLeft', 'AltLeft', 'ShiftLeft', 'KeyM');
    const at = (sel) => ui(`document.hasFocus() && document.activeElement.matches(${JSON.stringify(sel)})`);
    await until('the tab has the keyboard', () => at('.tabs .tab.on'));
    await input.chord('Tab');
    await until('the next button', () => at('.tabs .x'));
    await input.chord('Escape');
    await until('back at the screen', inFront);
    await wait(500);
    assert.deepEqual((await log()).map((k) => k[3]).filter((k) => /KeyM|Tab|Escape/.test(k)), [], 'nothing of it is typed there');
    await check(chords[0]);
    console.log('ok - Ctrl+Alt+Shift+M: to the top bar and back, with the keyboard alone');

    // Off, and pressed again with the modifiers still down: nothing may be typed there without them.
    const captured = (on) => ui(`document.querySelector(".keys").getAttribute("aria-pressed") === "${on}"`);
    const [modifiers, tap] = [['ControlLeft', 'AltLeft', 'ShiftLeft'], async (code) => { await input.down(code); await wait(60); await input.up(code); }];
    for (let n = 0; n < 10; n++) {
      if (await captured(false)) await ui('document.querySelector(".keys").click()');
      await until('capture on', () => captured(true));
      await wait(300);
      await forget();
      for (const m of modifiers) await input.down(m);
      await tap('F12');
      await until('capture off', () => captured(false));
      await tap('F12');
      await wait(500);
      const again = await captured(true);
      await tap('KeyA');
      for (const m of modifiers) await input.up(m);
      await wait(300);
      const all = await log();
      assert.deepEqual(all.filter((k) => !modifiers.includes(k[3])), [], `round ${n}, captured again: ${again}, sent: ${all.map((k) => `${k[2]} ${k[3]} ${k[4]}`)}`);
      if (await captured(true)) await input.chord(...modifiers, 'F12');
      await until('capture off', () => captured(false));
    }
    await toOther();
    await input.chord('KeyA');
    await until('typing here', () => local.length);
    assert.deepEqual(local.splice(0), ['KeyA'], 'no key is stuck');
    console.log('ok - Ctrl+Alt+Shift+F12 frees the keyboard');
    // As the message about it says: what closes still goes to the remote computer, the switcher of this one does not.
    await tile();
    await until('back at the screen', inFront);
    for (const codes of mac ? [['MetaLeft', 'KeyQ'], ['MetaLeft', 'KeyW'], ['MetaLeft', 'KeyM']] : [...(process.platform === 'win32' ? [['AltLeft', 'F4']] : []), ['ControlLeft', 'KeyW'], ['ControlLeft', 'KeyQ']]) {
      await forget();
      await input.chord(...codes);
      await until(`${codes.join('+')} arrives there`, async () => (await log()).some((k) => k[2] === 'down' && k[3] === codes.at(-1)));
      await wait(1000);
      assert.ok(await inFront(), `${codes.join('+')} did nothing here, capture off`);
      assert.equal((await targets()).filter((t) => t.url.startsWith('https:')).length, 4, `${codes.join('+')} closed nothing here, capture off`);
    }
    await forget();
    await input.chord(mac ? 'MetaLeft' : 'AltLeft', 'Tab');
    await wait(1000);
    assert.ok(!(await log()).some((k) => k[3] === 'Tab'), 'the switcher is the one of this computer');
    await tile();
    await until('back from it', inFront);
    console.log('ok - capture off: closing shortcuts still go to the remote computer, the switcher stays here');
    await ui('document.querySelector(".keys").click()');
    await until('capture on again', () => captured(true));
  }
  other.destroy();

  // What closes a tab or an app closes nothing here, also while the remote computer cannot have it.
  const open = async (what) => assert.equal((await targets().catch(() => [])).filter((x) => x.url.startsWith('https:')).length, 4, `${what} closed nothing here`);
  const closers = async (when) => {
    for (const codes of mac ? [['MetaLeft', 'KeyQ'], ['MetaLeft', 'KeyW']] : [['AltLeft', 'F4'], ['ControlLeft', 'KeyW'], ['ControlLeft', 'KeyQ'], ['ControlLeft', 'F4']]) {
      assert.ok(await inFront(), `the screen has the keyboard, ${when}`);
      await input.chord(...codes);
      await wait(1000);
      await open(`${codes.join('+')}, ${when},`);
    }
    await wait(4000); // so long the end of the app may take
    await open(`everything, ${when},`);
    console.log(`ok - closing shortcuts close nothing here, ${when}`);
  };
  const phase = async () => evaluate(await page(), 'trViewer.state().phase');
  await tile();
  await until('the screen has the keyboard', inFront);
  HOSTS[host].off = true;
  await inPeer('of', mac ? 'm1' : 'w1', true);
  await until('dropped', async () => (await phase()) === 'connecting');
  await closers('while it connects again');
  await evaluate(await page(), '{ const now = Date.now; Date.now = () => now() + 200000; } 0'); // the two minutes are over
  await until('given up', async () => (await phase()) === 'failed');
  await closers('after it gave up');
  HOSTS[host].off = false;
  await until('there again', async () => (await phase()) === 'connected');
  if (able) {
    // Without the key helper, as without the permission on a Mac. One that ends four times in a minute stays away for the next.
    const end = () => (process.platform === 'win32' ? spawnSync('taskkill', ['/F', '/IM', 'keyhelper.exe']) : spawnSync('pkill', ['-9', '-P', String(child.pid), 'keyhelper'])).status === 0;
    for (let n = 0; n < 4; n++) {
      await until(`the end of the key helper, time ${n + 1}`, end);
      await wait(500); // On a busy Linux the one just ended is still listed and would count twice. The next comes after a second.
    }
    await wait(1500);
    assert.ok(!end(), 'no key helper');
    await closers('without the key helper');
  }

  // Full screen: the bar comes when the pointer touches the upper edge, and can be used.
  await tile();
  await ui(`app.do("maximize", "${place}"); app.do("full"); 1`);
  await until('full screen', () => ui('document.body.className.includes("slim")'));
  await wait(1500);
  const { bounds: b } = screen.getPrimaryDisplay();
  const x = b.x + b.width / 2 + 200;
  const slide = async (from, to) => { for (let i = 0; i <= 12; i++) { await input.move(x, b.y + from + ((to - from) * i) / 12); await wait(25); } };
  const pointer = async (what, from, to) => { await slide(from, to); await wait(900); picture(`full-${what}`); return ui('document.body.className + " top " + document.querySelector("#top").getBoundingClientRect().height'); };
  console.log(`# ${await pointer('1-middle', 200, 400)}`);
  const top = await pointer('2-edge', 400, 0);
  const bar = await pointer('3-on-the-bar', 0, 34);
  console.log(`# at the edge: ${top}; on the bar: ${bar}`);
  assert.ok(!top.includes('slim') && !bar.includes('slim'), 'the bar is there');
  await input.click(...await middle('#top [data-do=\'["full"]\']'));
  await until('a window again', () => ui('!document.body.className.includes("full")'));
  console.log('ok - full screen: the bar comes at the upper edge and its button works');
  await ui(`app.do("maximize", "${place}"); 1`); // it would come back enlarged, with the other three not opened yet
  input.close();
}
/** The whole screen as the person sees it. */
function picture(name) {
  const to = path.join(process.env.SHOTS ?? work, `${name}.png`);
  try {
    if (process.platform === 'darwin') execFileSync('screencapture', ['-x', to]);
    else if (process.platform === 'linux') execFileSync('import', ['-window', 'root', to]);
    else execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object Drawing.Bitmap $r.Width,$r.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${to}')`], { windowsHide: true });
  } catch (e) { console.log(`# no picture ${name}: ${e.message.split('\n')[0]}`); }
}

app.whenReady().then(run).then(() => app.exit(0), async (e) => { console.error('FAILED', e); console.error(await pages().catch(String)); console.error((await story().catch(String)).toString().replaceAll('},', '}\n')); if (show) picture('full-failed'); child?.kill('SIGKILL'); app.exit(1); });
