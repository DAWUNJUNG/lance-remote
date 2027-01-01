import { app, BrowserWindow, clipboard, Menu, nativeTheme, net, powerMonitor, screen, shell } from 'electron';
import assert from 'node:assert/strict';
import os from 'node:os';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import * as L from '../../src/layout.js';
import { certificate, fakeTailscale, HOSTS, IMPOSTOR, serve } from './hosts.mjs';

const { E2E_WORK: work, E2E_OUT: out } = process.env;
const unix = process.platform !== 'win32';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { if ((last = await fn())) return last; } catch (e) { last = e; }
    await wait(40);
  }
  throw new Error(`timed out: ${what} (last: ${last?.stack ?? JSON.stringify(last)})`);
}
const steps = [];
async function step(name, fn) {
  const t0 = Date.now();
  await fn();
  steps.push(name);
  console.log(`ok ${steps.length} - ${name} (${Date.now() - t0} ms)`);
}

// --- Fakes, set up before the app starts. The hosts' certificate is trusted by its key only.
const tls = certificate(path.join(work, 'tls'));
const seen = [];
let peerWin;
const inPeer = (fn, ...a) => peerWin.webContents.executeJavaScript(`(${fn})(${a.map((x) => JSON.stringify(x)).join(',')})`);
const srv = await serve(tls, { answer: (sdp, d) => inPeer('answer', { sdp, d: { ...d, slow: Number(process.env.E2E_SLOW ?? 0) } }), hang: (id) => inPeer('hang', id).catch(() => {}) }, seen);
const fooled = [];
const impostor = await serve(certificate(path.join(work, 'tls2')), {}, fooled, IMPOSTOR);
app.commandLine.appendSwitch('ignore-certificate-errors-spki-list', tls.spki);
app.commandLine.appendSwitch('host-resolver-rules', `MAP nas.fake.test:7443 127.0.0.1:${impostor.address().port}, MAP *.fake.test:7443 127.0.0.1:${srv.address().port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`);
app.setPath('userData', path.join(work, 'data'));
app.setPath('downloads', work);
app.commandLine.appendSwitch('lang', 'ko');
app.getVersion = () => '1.0.0'; // started from this file, the app has no version of its own
process.env.XDG_CONFIG_HOME = path.join(work, 'config');
process.env.TAILREMOTE_VIEWER_TAILSCALE = fakeTailscale(work);

const kb = { said: [], socket: null };
if (unix) {
  const sock = path.join(work, `kb${process.env.E2E_AGAIN ?? ''}.sock`);
  createServer((s) => { kb.socket = s; s.on('data', (d) => kb.said.push(...String(d).trim().split('\n'))); s.on('error', () => {}); }).listen(sock);
  process.env.FAKE_KEYBOARD = sock;
  process.env.TAILREMOTE_VIEWER_KEYHELPER = path.join(import.meta.dirname, 'keyhelper.mjs');
}
const helper = (...lines) => kb.socket.write(lines.map((l) => l + '\n').join(''));
const press = (...codes) => helper(...codes.map((c) => `k d ${c} 0`));
const letGo = (...codes) => helper(...codes.map((c) => `k u ${c} 0`));

// Never take the focus of the person using this computer: focus is only pretended.
app.setActivationPolicy?.('accessory');
// Which window is in front is up to the test: what the system says depends on who uses this computer meanwhile.
const alone = (x) => {
  const { emit } = x;
  x.emit = (name, ...a) => (/^(focus|blur)$/.test(name) && a.length ? false : emit.call(x, name, ...a));
};
const front = (w) => {
  for (const o of BrowserWindow.getAllWindows()) if (o !== w && o !== peerWin) o.emit('blur');
  w.emit('focus');
};
const began = Date.now();
const loads = []; // what every page went through, for trace()
const loadsOf = (wc) => loads.find((l) => l.wc === wc);
app.on('web-contents-created', (_e, wc) => {
  alone(wc);
  wc.focus = () => wc.emit('focus');
  const told = { wc, events: [`${Date.now() - began} created`] };
  loads.push(told);
  for (const e of ['did-start-navigation', 'did-navigate', 'dom-ready', 'did-finish-load', 'did-fail-load', 'render-process-gone', 'unresponsive']) wc.on(e, () => told.events.push(`${Date.now() - began} ${e}`));
});
app.on('browser-window-created', (_e, w) => { alone(w); w.focus = () => front(w); w.on('closed', () => { if (S()?.win && w !== S().win && !S().win.isDestroyed()) front(S().win); }); });
// The clipboard of the person using this computer is neither read nor changed.
let copied = 'copied text';
clipboard.readText = async () => copied;
clipboard.writeText = async (x) => { copied = x; };
const opened = [];
shell.openExternal = async (u) => void opened.push(u);
shell.openPath = async (u) => { opened.push(u); return ''; };

const repeating = []; // what the app does again and again
const { setInterval: every } = globalThis;
let still = false; // while the test itself decides when the app looks after its computers
globalThis.setInterval = (fn, ms, ...a) => { repeating.push(fn); return every((...x) => (still && ms === 15000) || fn(...x), ms, ...a); };
const tick = () => { for (const fn of repeating) fn(); };
const main = await import('../../src/main.js');
main.hooks.reveal = (w, quiet) => { w.setOpacity(0); w.setIgnoreMouseEvents(true); w.showInactive(); if (!quiet) front(w); };
const S = () => main.inspect();
const ui = (js) => S().win.webContents.executeJavaScript(js);
const click = (sel, n = 0) => until(`something to click at ${sel}`, () => ui(`(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${n}]; e?.click(); return Boolean(e); })()`));
const has = (sel) => ui(`Boolean(document.querySelector(${JSON.stringify(sel)}))`);
const act = (cmd) => `[data-do^='${JSON.stringify(cmd).slice(0, -1).replace(/'/g, '&#39;')}']`;
const tilesNow = () => [...S().tiles.values()];
const connected = (n) => until(`${n} connected screens`, () => { const all = tilesNow(); return all.length === n && all.every((x) => x.phase === 'connected') && all; });
const playing = (n) => until(`${n} moving pictures`, async () => {
  const all = tilesNow().filter((x) => x.view.getVisible());
  return all.length === n && (await Promise.all(all.map((x) => x.wc.executeJavaScript('document.querySelector("video").currentTime > 0.2')))).every(Boolean);
});
/** Every connection of every screen, with its times: why a picture came late, or not at all. */
const trace = async () => {
  console.log(`# connections, in ms after their offer:\n${(await inPeer('tellAll')).join('\n')}`);
  for (const x of tilesNow()) console.log(`# ${x.info.host}/${x.info.display}: ${x.phase}, ${x.view.getVisible() ? 'in view' : 'behind'}, page: ${loads.find((l) => l.wc === x.wc).events.join(', ')}`);
  console.log(`# asked, in ms since the start: ${seen.slice(-40).map((r) => `${r.at - began} ${r.host} ${r.path}${r.screen ? ` ${r.screen}` : ''}`).join(', ')}`);
};
const received = async () => (await inPeer('() => log')).filter((x) => x[3] !== 'mouse');
const forget = () => inPeer('() => { log.length = 0 }');
const wire = (list) => list.map(([host, , dir, code]) => `${host}${dir === 'down' ? '+' : '-'}${code}`);
const balanced = (list) => { const held = new Set(); for (const [h, d, dir, c] of list) { const k = h + d + c; if (dir === 'down') held.add(k); else held.delete(k); } return held.size === 0; };

/** One picture of a whole window: each view is captured and put back at its place.
 *  The system refuses one now and then, so there is a second try; in CI a missing picture is a failure. */
const missing = [];
const events = [];
app.on('child-process-gone', (_e, d) => events.push(`${Date.now()} ${d.type} ${d.reason}`));
app.on('browser-window-created', (_e, w) => w.on('resize', () => events.push(`${Date.now()} resize ${w.getContentSize()}`)));
async function shot(name, w) {
  for (const last of [false, true]) {
    const from = Date.now();
    try { return await picture(name, w); } catch (e) { console.log(`# picture ${name} refused: ${e.message}; asked ${from}, now ${Date.now()}, before that: ${events.slice(-4).join(' | ')}`); }
    if (last) missing.push(name);
    else await wait(1000);
  }
}
async function picture(name, w = S().win) {
  await wait(350);
  const [width, height] = w.getContentSize();
  const views = w.contentView.children.filter((v) => v.webContents && v.getVisible() && v.webContents !== w.webContents);
  const cap = async (wc, r) => { const i = await wc.capturePage(); return `<img src="${i.toDataURL()}" style="position:absolute;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;border-radius:${r.x ? 8 : 0}px">`; };
  const html = (await Promise.all([cap(w.webContents, { x: 0, y: 0, width, height }), ...views.map((v) => cap(v.webContents, v.getBounds()))])).join('');
  const sheet = new BrowserWindow({ width, height, useContentSize: true, frame: false, show: false, webPreferences: { sandbox: true } });
  sheet.setOpacity(0);
  sheet.setIgnoreMouseEvents(true);
  writeFileSync(path.join(work, 'sheet.html'), `<body style="margin:0;overflow:hidden">${html}`);
  await sheet.loadFile(path.join(work, 'sheet.html'));
  sheet.showInactive();
  await wait(300);
  writeFileSync(path.join(out, `${name}.png`), (await sheet.webContents.capturePage()).toPNG());
  sheet.destroy();
}

const banner = () => ui('!document.querySelector("#notice").hidden');

async function test() {
  peerWin = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await peerWin.loadFile(path.join(import.meta.dirname, 'peer.html'));
  await until('main window', () => S().win?.webContents && !S().win.webContents.isLoading());

  if (process.env.E2E_AGAIN) {
    await step('started again: the same screens, and the dismissed banner stays away', async () => {
      await until('key helper', () => kb.socket);
      helper('trusted 0');
      await ui(`app.do('go', '${S().tabs[0].id}')`);
      // As a person sees it: first the screens in view, then the one behind once its tab is chosen. Until then the
      // system gives a page behind hardly any time on a busy computer; it took 42 s to connect that way.
      const inView = () => { const all = tilesNow().filter((x) => x.view.getVisible()); return all.length && all.every((x) => x.phase === 'connected') && all.length; };
      const from = Date.now();
      assert.equal(await until('the screens in view', inView), 2);
      const first = Date.now();
      // One is enlarged and in use, one has a window of its own, though its tab is not in front.
      const [x, y] = S().tabs;
      const large = S().tiles.get(L.leaves(x.root)[1].id);
      assert.deepEqual([x.max, x.active], [large.id, large.id]);
      const own = S().tiles.get(L.leaves(y.root)[0].id).popout;
      const [px, py, w, h] = [140, 120, 640, 420];
      assert.ok(await until('its own window, where it was', () => { const b = own.getBounds(); return Math.abs(b.x - px) < 4 && Math.abs(b.y - py) < 4 && Math.abs(b.width - w) < 4 && Math.abs(b.height - h) < 4; }));
      assert.equal(S().target, large, 'it does not take the keyboard');
      own.close();
      await until('put back behind', () => tilesNow().filter((v) => v.view.getVisible()).length === 1);
      await ui(`app.do('maximize', '${large.id}')`);
      assert.equal(await until('both', async () => (await inView()) === 2 && 2), 2);
      await wait(1000);
      const behind = y;
      const before = tilesNow().find((v) => !v.view.getVisible()).phase;
      await ui(`app.do('go', '${behind.id}')`);
      const chosen = Date.now();
      assert.equal(await until('the screen behind, once in view', inView), 1);
      const workers = (x) => x.wc.executeJavaScript('navigator.serviceWorker.getRegistrations().then((l) => l.length)');
      assert.deepEqual(await Promise.all(tilesNow().map(workers)), [0, 0, 0]);
      await playing(1);
      console.log(`# in view after ${first - from} ms; the one behind was ${before}, its picture moved ${Date.now() - chosen} ms after its tab was chosen`);
      await trace();
      assert.equal(S().capture.trusted, false);
      assert.equal(await banner(), false);
      assert.ok(await has('.keys'), 'the keyboard button is the way back');
      S().settings.hideAccess = false; // had it not been dismissed, it would be here
      await ui(`app.do('set', 'theme', 'light')`);
      await until('banner', banner);
    });
    return;
  }

  await step('the list shows reachable computers and why others are not', async () => {
    await until('three computers', async () => (await ui('document.querySelectorAll(".card").length')) === 3);
    const text = await until('list settled', async () => { const x = await ui('document.querySelector("#page").innerText'); return x.includes('꺼져 있을 수 있어요') && x; });
    for (const s of ['매장 계산대', '사무실 맥', '창고 리눅스', '가상 모니터', 'old-laptop', '꺼져 있어요', 'nas', 'phone', 'iPhone과 iPad는 조종할 수 없어요']) assert.ok(text.includes(s), s);
    assert.ok(!text.includes('this-computer'));
    assert.equal(fooled.length, 0, 'nothing is sent to a host with an unknown certificate');
    await shot('1-list');
  });

  await step('one click opens a computer and shows its picture', async () => {
    await click(act(['open', 'office.fake.test', 'm1']));
    const [x] = await connected(1);
    await playing(1);
    assert.equal(new URL(x.wc.getURL()).href, 'https://office.fake.test:7443/display/m1');
    assert.equal(await x.wc.executeJavaScript('window.trNative.kind + typeof require + typeof process + isSecureContext'), 'desktopundefinedundefinedtrue');
    assert.ok(!seen.some((r) => !r.path.startsWith('/api/')), `the host was asked for a page or file: ${JSON.stringify(seen.find((r) => !r.path.startsWith('/api/')))}`);
    assert.equal(seen.find((r) => r.path === '/api/offer').origin, 'https://office.fake.test:7443');
  });

  await step('another computer beside it', async () => {
    await click(act(['go', 'home']));
    await until('beside button', () => has(act(['beside', 'counter.fake.test'])));
    await click(act(['beside', 'counter.fake.test']));
    await connected(2);
    await playing(2);
    const [a, b] = tilesNow().map((x) => x.view.getBounds());
    assert.ok(a.x + a.width < b.x && Math.abs(a.width - b.width) < 4 && a.height > 500, JSON.stringify([a, b]));
    await shot('2-two-computers');
  });

  await step('all monitors of all computers, four at once', async () => {
    await click(act(['go', 'home']));
    await until('all button', () => has(act(['openAll'])));
    const before = tilesNow().map((x) => x.id);
    const from = seen.length;
    await click(act(['openAll']));
    await connected(4);
    await playing(4);
    // Screens that were open already moved here with their connection.
    assert.equal(S().tabs.length, 1);
    assert.ok(before.every((id) => S().tiles.has(id)));
    const offers = seen.slice(from).filter((r) => r.path === '/api/offer').map((r) => r.screen);
    assert.deepEqual(offers.toSorted(), ['w2', 'x1'], JSON.stringify(seen.filter((r) => r.method !== 'GET')));
    assert.match(S().toast, /옮겼어요: .*사무실 맥/, 'and the person is told');
    await shot('3-four-screens');
    // Asked for again, they are shown where they are.
    const tab = S().tabs[0].id;
    await click(act(['go', 'home']));
    await click(act(['openMonitors', 'counter.fake.test']));
    await until('back at the same tab', () => S().page === tab && S().tabs.length === 1);
    assert.match(S().toast, /이미 열려 있는/);
    await click(act(['go', 'home']));
    await click(act(['beside', 'office.fake.test', 'm1']));
    await until('that screen is in use', () => S().page === tab && S().tiles.get(S().tabs[0].active).info.display === 'm1');
    assert.equal(tilesNow().length, 4);
    await connected(4);
  });
  const byDisplay = (id) => tilesNow().filter((x) => x.info.display === id).at(-1);
  const focus = (x) => x.wc.emit('focus');

  await step('sound: one voice per computer', async () => {
    focus(byDisplay('w1'));
    await wait(50);
    assert.deepEqual([byDisplay('w1').wc.isAudioMuted(), byDisplay('w2').wc.isAudioMuted(), byDisplay('m1').wc.isAudioMuted()], [false, true, false]);
    focus(byDisplay('w2'));
    await wait(50);
    assert.deepEqual([byDisplay('w1').wc.isAudioMuted(), byDisplay('w2').wc.isAudioMuted()], [true, false]);
  });

  await step('ordinary typing reaches only the screen in use', async () => {
    await forget();
    const type = (x, keyCode) => { for (const t of ['keyDown', 'keyUp']) x.wc.sendInputEvent({ type: t, keyCode }); };
    type(byDisplay('w1'), 'a');
    type(byDisplay('m1'), 'b');
    const list = await until('typed keys', async () => { const l = await received(); return l.length >= 4 && l; });
    // The two connections are independent, so only the order within each is fixed.
    const from = (h) => wire(list.filter((x) => x[0] === h));
    assert.deepEqual([from('counter'), from('office')], [['counter+KeyA', 'counter-KeyA'], ['office+KeyB', 'office-KeyB']]);
  });

  await step('dividers, swapping and enlarging', async () => {
    const before = byDisplay('w1').view.getBounds();
    await ui(`app.do('ratio', '', 0.3)`);
    await until('resized', () => byDisplay('w1').view.getBounds().height < before.height - 80);
    await ui(`app.do('ratio', '', 0.5)`);
    // A real drag through the page's own pointer handling.
    const d = await ui(`(() => { const r = document.querySelector('.div.row').getBoundingClientRect(); return { x: Math.round(r.x + 3), y: Math.round(r.y + r.height / 2) }; })()`);
    const mouse = (type, x, y) => S().win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [] });
    const wide = byDisplay('w1').view.getBounds().width;
    mouse('mouseDown', d.x, d.y); mouse('mouseMove', d.x + 60, d.y); mouse('mouseMove', d.x + 120, d.y); mouse('mouseUp', d.x + 120, d.y);
    await until('dragged', () => Math.abs(byDisplay('w1').view.getBounds().width - wide - 120) < 4);
    const [p, q] = [byDisplay('w1').id, byDisplay('m1').id];
    const at = (id) => tilesNow().find((x) => x.id === id).view.getBounds();
    const [bp, bq] = [at(p), at(q)];
    await ui(`app.do('swap', '${p}', '${q}')`);
    await until('swapped', () => at(p).x === bq.x && at(p).y === bq.y && at(q).x === bp.x);
    await ui(`app.do('maximize', '${p}')`);
    await until('enlarged', () => tilesNow().filter((x) => x.view.getVisible()).length === 1 && at(p).width > 1000);
    await ui(`app.do('maximize', '${p}')`);
    await until('back', () => tilesNow().filter((x) => x.view.getVisible()).length === 4);
  });

  await step('a screen goes where its bar is dragged, and monitors stand as on the desk', async () => {
    const x = S().tabs[0];
    const was = x.root;
    const at = (d) => byDisplay(d).view.getBounds();
    const mouse = (type, x, y) => S().win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [] });
    const drag = async (d, to, name) => {
      const r = await ui(`(() => { const r = document.querySelector('[data-drag="${byDisplay(d).id}"]').getBoundingClientRect(); return [r.x + 60, r.y + r.height / 2]; })()`);
      mouse('mouseDown', ...r); mouse('mouseMove', r[0] + 20, r[1] + 8);
      await until('the line', () => { mouse('mouseMove', ...to); return ui(`!document.querySelector('#aim').hidden`); }); // a hand keeps moving
      if (name) await shot(name);
      mouse('mouseUp', ...to);
    };
    let goal = at('m1');
    await drag('w1', [goal.x + goal.width - 20, goal.y + goal.height / 2], '4-where-it-goes');
    await until('right of it', () => at('w1').x > at('m1').x && at('w1').y === at('m1').y && at('w1').height === at('m1').height);
    goal = S().win.getContentSize();
    await drag('x1', [goal[0] / 2, goal[1] - 9]);
    await until('along the whole lower edge', () => at('x1').width > goal[0] - 20 && at('x1').y > at('w1').y);
    assert.equal(await ui(`document.querySelector('#aim').hidden`), true);
    x.root = was;
    await ui(`app.do('openPlaced', 'counter.fake.test')`);
    await until('a tab of their own', () => S().tabs.length === 2 && S().page === S().tabs[1].id);
    await until('the left one left, and narrower', () => at('w2').x < at('w1').x && at('w2').y === at('w1').y && Math.abs(at('w2').width / at('w1').width - 1080 / 1920) < 0.02);
    await shot('5-monitors-placed');
    // And back, for the steps that follow.
    S().tabs.pop();
    x.root = was;
    await ui(`app.do('go', '${x.id}')`);
    await connected(4);
  });

  await step('fewer places and then more bring the same screens back', async () => {
    const order = () => L.leaves(S().tabs[0].root).map((l) => l.id);
    const was = order();
    for (const [key, tabs] of [['3', 2], ['2h', 3], ['4', 1]]) {
      await ui(`app.do('layout', '${key}')`);
      await until(`layout ${key}`, () => S().tabs.length === tabs && L.leaves(S().tabs[0].root).length === Number(key[0]));
    }
    assert.deepEqual(order(), was);
    await connected(4);
  });

  await step('the second click of a double click closes nothing more, and what was closed comes back', async () => {
    const mouse = (wc, x, y) => { for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x, y, button: 'left', clickCount }); };
    const twice = async (id) => {
      const [x, y] = await ui(`(() => { const r = document.querySelector('[data-place="${id}"] [data-do*=closePlace]').getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
      mouse(S().win.webContents, x, y);
      await until('closed', () => tilesNow().length < 4);
      await wait(300);
    };
    const was = L.leaves(S().tabs[0].root);
    // Right: the button of its neighbour comes to lie under the pointer. Left: the title bar, where a double click enlarges.
    for (const { id, tile } of [was[1], was[0]]) {
      await twice(id);
      assert.equal(tilesNow().length, 3);
      assert.equal(S().tabs[0].max, null);
      // Or a remote screen comes to lie there: the second half is no click for it, a later one is.
      const x = byDisplay('x1');
      const at = { x: 200, y: 200, button: 'left', clickCount: 2 };
      const clicks = async () => (await inPeer('() => log')).filter((k) => k[3] === 'mouse' && k[2] === 'press').length;
      await forget();
      const press = () => { for (const type of ['mouseDown', 'mouseUp']) x.wc.sendInputEvent({ type, ...at }); };
      press();
      await wait(1100);
      assert.equal(await clicks(), 0);
      press();
      await until('a click', async () => (await clicks()) === 1);
      const note = S().win.contentView.children.at(-1);
      assert.ok(note.getVisible());
      assert.match(await until('the way back', () => note.webContents.executeJavaScript('document.body.innerText')), /닫았어요.*되돌리기/s);
      if (tile === was[1].tile) await shot('13-closed');
      note.webContents.emit('focus'); // what a click does
      await connected(4);
      assert.deepEqual(L.leaves(S().tabs[0].root), was);
    }
    // Once something else has changed, there is no way back any more.
    await twice(was[3].id);
    await ui(`app.do('ratio', '', 0.4)`);
    await until('the offer is gone', () => !S().toast);
    await ui(`app.do('go', 'home')`);
    await click(act(['beside', was[3].tile.host, was[3].tile.display]));
    await connected(4);
    await ui(`app.do('layout', '4')`);
    for (const [i, l] of was.entries()) { // as it was, for the steps that follow
      const now = L.leaves(S().tabs[0].root);
      const there = now.find((n) => n.tile.display === l.tile.display);
      if (there !== now[i]) await ui(`app.do('swap', '${there.id}', '${now[i].id}')`);
    }
    await until('in order', () => L.leaves(S().tabs[0].root).map((l) => l.tile.display).join() === was.map((l) => l.tile.display).join());
    // The last screen of a tab: also then, from the list of computers.
    await ui(`app.do('closeTab', '${S().tabs[0].id}')`);
    await until('all closed', () => !tilesNow().length && S().page === 'home');
    await click(act(['undo']));
    await connected(4);
    await playing(4);
  });

  if (unix) {
    await step('system shortcuts: captured only for a connected screen in front', async () => {
      await until('helper', () => kb.socket);
      helper('trusted 1');
      kb.said.length = 0;
      focus(byDisplay('w1'));
      await until('armed', () => S().capture.armed);
      await forget();
      press('ShiftLeft', 'KeyC'); letGo('KeyC', 'ShiftLeft');
      const list = await until('captured keys', async () => { const l = await received(); return l.length >= 4 && l; });
      assert.deepEqual(wire(list), ['counter+ShiftLeft', 'counter+KeyC', 'counter-KeyC', 'counter-ShiftLeft']);
      assert.ok(list[1][4] !== 0 && list[3][4] === 0, 'modifier mask');
      await forget();
      press('MetaLeft', 'Tab'); letGo('Tab', 'MetaLeft');
      const alt = await until('app switch', async () => { const l = await received(); return l.length >= 4 && balanced(l) && l; });
      assert.ok(wire(alt).includes('counter+Tab'), wire(alt).join(' '));
    });

    await step('losing the focus releases every key at once and ends capture', async () => {
      await until('nothing on its way', async () => { const n = (await received()).length; await wait(100); return n === (await received()).length; });
      await forget();
      press('ShiftLeft', 'KeyX');
      await until('held', async () => { const l = await received(); if (l.length !== 2) throw new Error(`${wire(l).join(' ')} armed ${S().capture.armed}`); return true; });
      S().win.emit('blur');
      await until('released', async () => balanced(await received()) && (await received()).length === 4);
      assert.equal(S().capture.armed, false);
      await until('helper told', () => kb.said.at(-1) === 'disarm');
      letGo('KeyX', 'ShiftLeft'); press('KeyQ');
      await wait(150);
      assert.equal((await received()).length, 4, 'nothing after the blur');
      front(S().win);
      await until('armed again', () => S().capture.armed);
      const times = Number((await until('told again', () => /^arm (\d+)$/.exec(kb.said.at(-1))))[1]);
      helper(`lost ${times - 1}`); // said before it was armed again
      await wait(150);
      assert.equal(S().capture.armed, true, 'an old message does not count');
      helper(`lost ${times}`);
      await until('lost', () => !S().capture.armed);
      S().win.emit('blur');
      front(S().win);
      await until('armed once more', () => S().capture.armed);
    });

    await step('switching screens with the keyboard leaves nothing pressed', async () => {
      await forget();
      const from = S().target.id;
      press('ControlLeft', 'AltLeft', 'ShiftLeft', 'ArrowRight');
      const to = await until('moved', () => S().target && S().target.id !== from && S().target);
      letGo('ArrowRight', 'ShiftLeft', 'AltLeft', 'ControlLeft');
      press('KeyZ'); letGo('KeyZ');
      const list = await until('typed in the new screen', async () => { const l = await received(); return l.at(-1)?.[2] === 'up' && l.at(-1)[3] === 'KeyZ' && l; });
      assert.ok(balanced(list), wire(list).join(' '));
      assert.deepEqual(list.filter((x) => x[1] === to.info.display).map((x) => x[3] + x[4]), ['KeyZ0', 'KeyZ0']);
      assert.ok(!list.some((x) => x[3] === 'ArrowRight'));

      // Ctrl+C here, a click there with Ctrl still down, and V: a paste there.
      const [a, b] = [byDisplay('w1'), byDisplay('w2')];
      focus(a);
      await until('armed', () => S().target === a && S().capture.armed);
      await forget();
      press('ControlLeft', 'KeyC'); letGo('KeyC');
      await until('copied', async () => (await received()).length === 3);
      kb.said.length = 0;
      focus(b);
      await until('chosen', () => S().target === b);
      await wait(150);
      assert.deepEqual([(await received()).filter((x) => x[1] === 'w2'), kb.said], [[], []], 'nothing there yet, and the capture did not end');
      press('KeyV'); letGo('KeyV', 'ControlLeft');
      const pasted = await until('pasted', async () => { const l = (await received()).filter((x) => x[1] === 'w2'); return l.length >= 4 && l; });
      assert.deepEqual(pasted.map((x) => (x[2] === 'down' ? '+' : '-') + x[3]), ['+ControlLeft', '+KeyV', '-KeyV', '-ControlLeft']);
      assert.ok(pasted[1][4], 'with Ctrl');
      focus(to);
    });

    await step('chords pressed again with the modifiers still down type nothing, and the next key goes with them', async () => {
      await forget();
      const x = S().tabs[0];
      const hit = (...keys) => { for (const k of keys) { press(k); letGo(k); } };
      press('ControlLeft', 'AltLeft', 'ShiftLeft');
      await until('modifiers there', async () => (await received()).length); // some wait for the key after them
      hit('Enter');
      await until('enlarged', () => x.max);
      hit('Enter');
      await until('back', () => !x.max);
      const from = S().target.id;
      hit('ArrowLeft');
      const left = await until('one to the left', () => S().target?.id !== from && S().target);
      hit('ArrowRight');
      await until('and back', () => S().target?.id === from);
      hit('ArrowLeft', 'KeyA');
      await until('left again', () => S().target === left);
      letGo('ShiftLeft', 'AltLeft', 'ControlLeft');
      hit('KeyZ');
      const list = await until('typed', async () => { const l = await received(); return l.at(-1)?.[2] === 'up' && l.at(-1)[3] === 'KeyZ' && l; });
      assert.ok(balanced(list), wire(list).join(' '));
      assert.deepEqual([...new Set(list.map((y) => y[3]))].filter((k) => !/^(Control|Alt|Shift)/.test(k)), ['KeyA', 'KeyZ'], wire(list).join(' '));
      const a = list.find((y) => y[3] === 'KeyA');
      assert.deepEqual([a[1], a[4]], [left.info.display, list.findLast((y) => /^(Control|Alt|Shift)/.test(y[3]) && y[2] === 'down')[4]], 'all three, in the new screen');
    });

    await step("with the page's settings open every key works in them", async () => {
      const x = S().target;
      const js = (code) => x.wc.mainFrame.executeJavaScript(code);
      await until('captured', () => S().capture.armed);
      const focused = (enabled) => x.wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled }); // the window never has it
      await focused(true);
      await js(`document.querySelector('#qualityButton').click(); 0`);
      await until('open', () => js(`document.querySelector('#panel').open`));
      await until('keys stay here', () => !S().capture.armed && kb.said.at(-1) === 'disarm');
      for (const type of ['keyDown', 'keyUp']) x.wc.sendInputEvent({ type, keyCode: 'Escape' });
      await until('closed', async () => !(await js(`document.querySelector('#panel').open`)));
      await until('captured again', () => S().capture.armed);
      await focused(false);
    });

    await step('the escape chord gives the keyboard back, and again takes it', async () => {
      helper('escape');
      await until('off', () => !S().capture.armed && S().settings.capture === false);
      const mods = ['control', 'alt', 'shift'];
      S().target.wc.sendInputEvent({ type: 'keyDown', keyCode: 'F12', modifiers: mods });
      await until('on', () => S().settings.capture && S().capture.armed);
      // Their modifiers are still down: what is pressed now must not arrive without them.
      await forget();
      helper('h ControlLeft', 'h AltLeft', 'h ShiftLeft');
      const x = S().tabs[0];
      press('Enter'); letGo('Enter');
      await until('enlarged', () => x.max);
      press('Enter'); letGo('Enter');
      await until('back', () => !x.max);
      press('KeyA'); letGo('KeyA', 'ShiftLeft', 'AltLeft', 'ControlLeft');
      press('KeyZ'); letGo('KeyZ');
      await until('typed', async () => (await received()).length === 2);
      assert.deepEqual((await received()).map((k) => k[3]), ['KeyZ', 'KeyZ']);
    });

    if (process.platform === 'darwin') await step('the permission banner stays away once dismissed; the keyboard button explains', async () => {
      helper('trusted 0');
      await until('banner', banner);
      await click('#notice [data-hide]');
      await until('gone', async () => !(await banner()));
      const tab = S().page;
      helper('trusted 1');
      await wait(150);
      helper('trusted 0');
      await wait(300);
      assert.equal(await banner(), false, 'also after it was allowed and lost again');
      assert.equal(JSON.parse(readFileSync(path.join(work, 'data/settings.json'))).hideAccess, true, 'and at the next start');
      await click('.keys');
      await until('explained', async () => S().page === 'settings' && (await has(act(['permission']))));
      assert.equal(S().settings.capture, true, 'nothing is switched off by asking');
      helper('trusted 1');
      await ui(`app.do('go', '${tab}')`);
      await until('captured again', () => /^arm \d+$/.test(kb.said.at(-1)) || Promise.reject(new Error(JSON.stringify([kb.said.slice(-6), S().capture.armed, S().capture.trusted, S().target?.info, S().target?.phase, S().target?.editing, S().target?.bridge, [...S().keyboards.values()].map((k) => [k.front, k.view?.info.display])]))));
    });

    await step('a crashed key helper frees the keyboard and comes back, however often; the permission is not blamed', async () => {
      const real = Date.now;
      S().settings.hideAccess = false;
      try {
        for (let n = 0; n < 6; n++) {
          const old = kb.socket;
          old.destroy();
          await until('let go', () => !S().capture.armed);
          await wait(80);
          assert.equal(await banner(), false, 'no word about a permission');
          await until(`restarted, time ${n + 1}`, () => kb.socket !== old);
          helper('trusted 1');
          await until('armed', () => S().capture.armed);
          Date.now = ((back) => () => real() + back)((n + 1) * 30000); // half a minute later
        }
      } finally { Date.now = real; S().settings.hideAccess = true; }
    });
  }

  await step('clipboard: only for the screen in use', async () => {
    const [a, b] = [byDisplay('w1'), byDisplay('m1')];
    const read = (x) => x.wc.executeJavaScript('window.trNative.clipboardRead().then((s) => "got:" + s, () => "refused")');
    focus(a);
    await wait(50);
    assert.equal(await read(a), 'got:copied text');
    assert.equal(await read(b), 'refused');
    assert.equal(await b.wc.executeJavaScript('window.trNative.clipboardWrite("stolen").then(() => "ok", () => "refused")'), 'refused');
    assert.equal(copied, 'copied text');
    await a.wc.executeJavaScript('window.trNative.clipboardWrite("from remote")');
    assert.equal(copied, 'from remote');
  });

  await step('a remote page cannot leave its host, open windows or get permissions', async () => {
    const x = byDisplay('m1');
    const url = x.wc.getURL();
    await x.wc.executeJavaScript('location.href = "https://counter.fake.test:7443/display/w1"; 0');
    await x.wc.executeJavaScript('window.open("https://example.com/help"); window.open("file:///etc/passwd"); 0');
    await wait(300);
    assert.equal(x.wc.getURL(), url);
    assert.deepEqual(opened, ['https://example.com/help']);
    assert.equal(await x.wc.executeJavaScript('navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "allowed", () => "refused")'), 'refused');
    assert.equal(await x.wc.executeJavaScript('new Promise((r) => navigator.geolocation.getCurrentPosition(() => r("allowed"), (e) => r(e.code)))'), 1);
    assert.equal(await x.wc.executeJavaScript('Notification.requestPermission()'), 'denied');
    assert.equal(await x.wc.executeJavaScript('fetch("https://counter.fake.test:7443/api/status").then(() => "reached", () => "blocked")'), 'blocked');
  });

  await step('nothing but the interface of a host is ever asked for', async () => {
    const x = byDisplay('m1');
    const ask = (p, o = {}) => x.wc.executeJavaScript(`fetch(${JSON.stringify(p)}, ${JSON.stringify(o)}).then((r) => r.status + ' ' + r.url.split('/').at(-1), () => 'refused')`);
    assert.deepEqual([await ask('/other.js'), await ask('/display/m1', { method: 'POST' }), await ask('/apis')], ['refused', 'refused', 'refused']);
    assert.equal(await ask('/api/status'), '200 status');
    assert.ok(!seen.some((r) => !/^\/api\//.test(r.path)));
  });

  await step('below /api/ a host answers neither with a page nor with a worker, but with files to download', async () => {
    const { wc } = tilesNow()[0];
    const before = seen.length;
    const js = (x) => wc.executeJavaScript(x, true);
    const told = await js(`(async () => {
      const f = document.createElement('iframe');
      f.src = '/api/page.html';
      await new Promise((r) => { f.onload = r; setTimeout(r, 3000); document.body.append(f); });
      let title; try { title = f.contentDocument.title; } catch { title = 'refused'; }
      f.remove();
      return [title, await navigator.serviceWorker.register('/api/worker.js', { scope: '/' }).then(() => 'registered', () => 'refused')];
    })()`);
    assert.deepEqual(told.map((x) => x || 'refused'), ['refused', 'refused']);
    // A posted form, in the main window and into a frame, and <object>.
    const url = wc.getURL();
    await js(`(async () => {
      window.stillHere = true;
      const made = [];
      const add = (tag, o) => { const e = Object.assign(document.createElement(tag), o); document.body.append(e); made.push(e); return e; };
      add('iframe', { name: 'inside' });
      add('object', { data: '/api/page.html', type: 'text/html' });
      add('embed', { src: '/api/page.html', type: 'text/html' });
      for (const action of ['/api/page.html', '/']) for (const target of ['inside', '_self']) {
        add('form', { method: 'post', action, target }).submit();
        await new Promise((r) => setTimeout(r, 300));
      }
      window.titles = [...document.querySelectorAll('iframe, object')].map((e) => { try { return e.contentDocument?.title ?? ''; } catch { return ''; } });
      for (const e of made) e.remove();
    })()`);
    assert.deepEqual([wc.getURL(), await js('[stillHere, titles.includes("theirs")]')], [url, [true, false]]);
    // The page's own rules (CSP) and the check of navigations stop those already. Without both, as the app itself loads a page:
    for (const to of ['/api/page.html', '/']) {
      await assert.rejects(wc.loadURL(new URL(to, url).href, { postData: [{ type: 'rawData', bytes: Buffer.from('a=1') }], extraHeaders: 'Content-Type: application/x-www-form-urlencoded' }), /ERR_BLOCKED_BY_CLIENT/);
    }
    assert.deepEqual(seen.slice(before).filter((r) => !r.path.startsWith('/api/') || /page|worker/.test(r.path)), []);
    tilesNow()[0].reload();
    await until('the page again', () => tilesNow()[0].phase === 'connected' && tilesNow()[0].bridge);
    await js(`(() => { const a = document.createElement('a'); a.href = '/api/files/download?token=1'; a.download = 'copied.html'; document.body.append(a); a.click(); a.remove(); })()`);
    await until('the file', () => existsSync(path.join(work, 'copied.html')) && readFileSync(path.join(work, 'copied.html'), 'utf8') === 'a copied file');
  });

  await step('a page that says no word: the person is told and can try again', async () => {
    const x = byDisplay('m1');
    const { bundle } = x;
    const with_ = (script) => { const { type, body } = bundle.get('/app.js'); return new Map(bundle).set('/app.js', { type, body: Buffer.from(script + Buffer.from(body, 'base64')).toString('base64') }); };
    const place = (id) => `[data-place="${id}"]`;
    const said = async () => (await ui(`document.querySelector('${place(x.id)}').innerText`)).includes('화면을 띄우지 못했어요');
    x.bundle = with_('throw new Error("broken on purpose");');
    x.reload();
    await until('told', said, 20000);
    assert.equal(x.view.getVisible(), false);
    await shot('10-not-opened');
    // One that is only slow is waited for.
    x.bundle = with_('{ const end = Date.now() + 14000; while (Date.now() < end); }');
    await click(`${place(x.id)} [data-do*=reload]`);
    await until('gone', async () => !(await said()));
    const saw = [];
    await until('it speaks', async () => { saw.push(await said()); return x.phase === 'connected'; }, 30000);
    assert.ok(!saw.includes(true) && x.view.getVisible());
    x.bundle = bundle;
    x.reload();
    await connected(4);
  });

  await step('a page that crashes comes back, but not for ever', async () => {
    const x = byDisplay('m1');
    const loads = () => told.events.filter((e) => e.endsWith('did-navigate')).length;
    const told = loadsOf(x.wc);
    const crash = async () => { const n = loads(); x.wc.forcefullyCrashRenderer(); await until('came back', () => loads() > n && x.bridge, 5000); };
    await crash();
    const n = loads();
    x.wc.forcefullyCrashRenderer();
    await until('given up', () => x.phase === 'failed' && !x.view.getVisible(), 5000);
    await wait(2500);
    assert.equal(loads(), n);
    await ui(`app.do('reload', '${x.id}')`);
    await connected(4);
    await crash();
    await connected(4);
    assert.ok(!seen.some((r) => !r.path.startsWith('/api/')));
  });

  const chordM = (wc) => wc.sendInputEvent({ type: 'keyDown', keyCode: 'M', modifiers: ['control', 'alt', 'shift'] });
  const inUse = (js) => ui(`((e) => ${js})(document.activeElement)`);
  await step('a chord leads from a screen to the top bar, on to the toolbar of the page, and Esc back', async () => {
    const x = byDisplay('m1');
    focus(x);
    await until('in use', () => S().target === x);
    await x.wc.executeJavaScript('window.trViewer.focusToolbar = () => { window.asked = (window.asked ?? 0) + 1; }; 0');
    await forget();
    chordM(x.wc);
    await until('the tab has the keyboard', () => !S().target && inUse('e.matches(".tabs .tab.on")'));
    const { debugger: dev } = S().win.webContents;
    dev.attach();
    await dev.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); // the window is not really in front
    assert.equal(await inUse('getComputedStyle(e).outlineStyle'), 'solid', 'and shows it');
    dev.detach();
    if (unix) assert.equal(S().capture.armed, false);
    S().win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await until('back at the screen', () => S().target === x);
    assert.equal(await x.wc.executeJavaScript('window.asked'), undefined);
    chordM(x.wc);
    await until('up again', () => !S().target);
    chordM(S().win.webContents);
    await until('the page is asked', () => x.wc.executeJavaScript('window.asked === 1'));
    assert.equal(S().target, x);
    assert.deepEqual(wire(await received()).filter((k) => /KeyM/.test(k)), [], 'nothing of it is typed there');
  });

  await step('a message covers neither the tabs nor the buttons', async () => {
    const { win, tiles } = S();
    S().target.wc.sendInputEvent({ type: 'keyDown', keyCode: 'F12', modifiers: ['control', 'alt', 'shift'] });
    const note = await until('message', () => win.contentView.children.find((v) => v.webContents?.getURL().endsWith('toast.html') && v.getVisible()));
    assert.equal(win.contentView.children.at(-1), note, 'above the screens');
    assert.match(await until('its text', () => note.webContents.executeJavaScript('document.body.textContent')), /M을 누르면 위쪽 막대로 가요/);
    const b = note.getBounds();
    const [w, h] = win.getContentSize();
    assert.ok(b.y > h / 2 && b.y + b.height < h && b.x > 0 && b.x + b.width < w, JSON.stringify(b));
    assert.ok(await note.webContents.executeJavaScript('document.body.scrollHeight <= innerHeight'), 'all of it is seen');
    await shot('10-message');
    note.webContents.emit('focus'); // what a click does
    await until('gone', () => !note.getVisible() && S().target);
    assert.equal(tiles.size, 4);
    await ui(`app.do('set', 'capture', true)`);
  });

  await step('the smallest window still shows the tab and every button', async () => {
    const { win } = S();
    const size = win.getContentSize();
    const { popup } = Menu.prototype;
    let menu;
    Menu.prototype.popup = function (o) { menu = { items: this.items, ...o }; o.callback(); };
    try {
      for (const [w, h] of [[640, 400], [480, 320]]) {
        win.setContentSize(w, h);
        await until('narrow', () => ui(`innerWidth <= ${w + 2}`));
        const seenAll = await ui(`(() => {
          const out = [...document.querySelectorAll('#top > *, #top button')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().width).map((e) => ({ r: e.getBoundingClientRect(), what: e.dataset.do ?? e.className }));
          return JSON.stringify([out.filter((x) => x.r.right > innerWidth - ${process.platform === 'win32' ? 138 : 0}).map((x) => x.what), document.querySelector('.tabs').getBoundingClientRect().width]);
        })()`);
        const [outside, tabs] = JSON.parse(seenAll);
        assert.deepEqual(outside, [], `at ${w}`);
        assert.ok(tabs >= 80, `${tabs} px for the tabs at ${w}`);
        const names = await ui(`[...document.querySelectorAll('.place .bar .dim')].map((e) => Math.min(e.getBoundingClientRect().width, e.scrollWidth))`);
        assert.ok(names.length === 4 && names.every((n) => n >= 44), `monitor names at ${w}: ${names}`);
        await shot(`11-narrow-${w}`);
      }
      await click(act(['layouts']));
      await until('the list of layouts', () => menu);
      assert.deepEqual(menu.items.map((i) => [i.label, i.checked]), [['한 화면', false], ['좌우로 두 화면', false], ['위아래로 두 화면', false], ['세 화면', false], ['네 화면', true], ['여섯 화면', false], ['아홉 화면', false], ['', false], ['여기 있는 화면 모두 보기만 하기', false]]);
      assert.ok(menu.x > 100 && menu.y > 30 && menu.y < 50, 'below its button');
      menu.items[5].click();
      await until('six', () => L.leaves(S().tabs[0].root).length === 6);
      menu.items[4].click();
      await until('four', () => L.leaves(S().tabs[0].root).length === 4);
    } finally { Menu.prototype.popup = popup; win.setContentSize(...size); }
    await until('wide again', () => ui(`innerWidth >= ${size[0] - 2} && (innerWidth <= 1080 || document.querySelector('#top [data-do*=layouts] span').checkVisibility())`)); // the words need room, and a small screen has none
  });

  await step('lists and fields have names that can be read out; a long name stays in its card', async () => {
    const tab = S().page;
    await ui(`app.do('go', 'settings')`);
    await until('settings', () => has('[data-set=keymap]'));
    assert.equal(await ui('[...document.querySelectorAll("select")].map((e) => e.ariaLabel).join()'), '언어,화면 색,단축키 맞추기');
    assert.equal(await ui('[...document.querySelectorAll("dialog, dialog input")].map((e) => e.ariaLabelledByElements[0].textContent).join()'), '컴퓨터 주소로 추가하기,컴퓨터 주소로 추가하기');
    await ui(`app.do('go', 'home')`);
    await until('monitors', () => has('.screen .cut'));
    assert.ok(await ui(`(() => { const e = document.querySelector('.screen .cut'); const was = e.textContent; e.textContent = '아주 긴 이름의 모니터 '.repeat(9); const ok = e.parentElement.getBoundingClientRect().right < e.closest('.card').getBoundingClientRect().right; e.textContent = was; return ok; })()`));
    await ui(`app.do('go', '${tab}')`);
  });

  await step('each language: nothing is cut off at usual widths, and the menu bar has our words', async () => {
    const { win, page } = S();
    const size = win.getContentSize();
    const labels = (menu) => menu.items.flatMap((i) => [...(i.type === 'separator' ? [] : [i.label]), ...(i.submenu ? labels(i.submenu) : [])]);
    for (const [lang, letters] of [['en', /[a-z]/i], ['ja', /[ぁ-んァ-ヶ一-鿿]/], ['zh-Hans', /[一-鿿]/], ['zh-Hant', /[一-鿿]/], ['ko', /[가-힣]/]]) for (const w of [1200, 800]) {
      await ui(`app.do('set', 'lang', '${lang}')`);
      await until(lang, () => ui(`document.documentElement.lang === '${lang}'`));
      if (process.platform === 'darwin') assert.deepEqual(labels(Menu.getApplicationMenu()).filter((l) => l !== app.name && !letters.test(l)), []);
      win.setContentSize(w, 780);
      await until('the width', () => ui(`Math.abs(innerWidth - ${w}) <= 2`));
      for (const [to, has_] of [['home', '.card'], ['settings', '[data-set=keymap]']]) {
        await ui(`app.do('go', '${to}')`);
        await until(to, () => has(has_));
        assert.deepEqual(await ui(`[...document.querySelectorAll('#top button, #page *')].filter((e) => e.checkVisibility() && !e.closest('svg, pre, .cut') && !e.querySelector('.cut') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.outerHTML.slice(0, 150))`), [], `${to} at ${w} in ${lang}`);
        await shot(`12-${lang}-${to}-${w}`);
      }
    }
    win.setContentSize(...size);
    await ui(`app.do('go', '${page}')`);
  });

  await step('view only: nothing pressed reaches the computer, and its keys stay here', async () => {
    const x = byDisplay('w2');
    await ui(`app.do('focus', '${x.id}')`);
    await until('its keyboard', () => S().target?.id === x.id);
    await ui(`app.do('watch', '${x.id}')`);
    await until('watching', () => x.watching);
    assert.ok(!S().capture.armed, 'system shortcuts stay on this computer');
    assert.equal(await x.wc.executeJavaScript('trViewer.state().watching'), true);
    await until('said on its bar', () => has(act(['watch', x.id])));
    await shot('4-view-only');
    await click(act(['watch', x.id]));
    await until('in control again', () => !x.watching);
  });

  await step('own window for one screen, and back', async () => {
    const x = byDisplay('w2');
    await ui(`app.do('popout', '${x.id}')`);
    const w = await until('own window', () => x.popout);
    await until('drawn', async () => (await w.webContents.executeJavaScript('document.querySelector("#top").innerText')).includes('매장 계산대'));
    assert.ok(x.view.getBounds().width >= w.getContentSize()[0] - 2);
    await until('keyboard follows', () => S().target?.id === x.id);
    assert.equal(x.phase, 'connected', 'the connection survives the move');
    await until('the window is there', () => w.isVisible()); // it takes the keyboard when it shows
    chordM(x.wc);
    await until('its own bar has the keyboard', () => !S().target && w.webContents.executeJavaScript('document.activeElement.matches("#top button")'));
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await until('and gives it back', () => S().target === x);
    await shot('4-own-window', w);
    w.close();
    await until('back in place', () => !x.popout && x.view.getVisible() && w.isDestroyed());
    assert.equal(x.phase, 'connected');
    // Taken out again it opens where it was.
    await ui(`app.do('popout', '${x.id}')`);
    const [a] = [await until('own window', () => x.popout)];
    a.setBounds({ x: 160, y: 130, width: 600, height: 400 });
    await wait(200);
    a.close();
    await until('back', () => !x.popout);
    await ui(`app.do('popout', '${x.id}')`);
    const b = (await until('own window', () => x.popout)).getBounds();
    assert.ok(Math.abs(b.x - 160) < 4 && Math.abs(b.y - 130) < 4 && Math.abs(b.width - 600) < 4 && Math.abs(b.height - 400) < 4, JSON.stringify(b));
    x.popout.close();
    await until('back', () => !x.popout);
  });

  await step('dark look, settings, and the narrow bar', async () => {
    nativeTheme.themeSource = 'dark';
    await click(act(['go', 'settings']));
    await until('settings', async () => (await ui('document.querySelector("#page").innerText')).includes('단축키 맞추기'));
    await shot('5-settings-dark');
    await click('#page details summary');
    assert.match(await ui('document.querySelector("#page details").innerText'), /AGPL|Affero[^]*Electron contributors[^]*mingw-w64/);
    await click(act(['chromium']));
    await until('the Chromium licences', () => opened.at(-1)?.endsWith('LICENSES.chromium.html') && existsSync(opened.pop()));
    await ui(`app.do('go', '${S().tabs[0].id}')`);
    await playing(4);
    await shot('6-four-dark');
    await ui(`app.do('set', 'lang', 'en')`);
    await until('English', async () => (await ui('document.querySelector("#top").innerText')).includes('My computers'));
    const { page } = S();
    await ui(`app.do('go', 'home')`);
    await until('a monitor the host named, in English', async () => (await ui('document.querySelector("#page").innerText')).includes('Virtual monitor'));
    await ui(`app.do('set', 'lang', 'ko')`);
    await until('and in Korean', async () => (await ui('document.querySelector("#page").innerText')).includes('가상 모니터'));
    await ui(`app.do('go', '${page}')`);
    nativeTheme.themeSource = 'light';
  });

  await step('an update is offered, checked and opened; a changed file is not', async () => {
    const real = net.fetch;
    const file = Buffer.from('new version');
    const url = 'https://github.com/DAWUNJUNG/lance-version/releases/download/v99.0.0/viewer.bin';
    const pkg = { version: '99.0.0', urls: [url], sha256: createHash('sha256').update('something else').digest('hex') };
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    main.hooks.updateKey = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
    const signed = (m) => { const body = JSON.stringify(m).slice(0, -1); return `${body},"signature":"${sign(null, Buffer.from(body), privateKey).toString('base64')}"}\n`; };
    const keys = ['macos-arm64', 'macos-x64', 'windows-x64', 'windows-arm64', ...['x64', 'arm64'].flatMap((c) => ['deb', 'rpm', 'appimage'].map((k) => `linux-${c}-${k}`))];
    net.fetch = async (u) => new Response(String(u).endsWith('latest.json') ? signed({ version: '99.0.0', platforms: Object.fromEntries(keys.map((k) => [`viewer-${k}`, pkg])) }) : file);
    const page = (text) => until(text, async () => (await ui('document.querySelector("#page").innerText')).includes(text) || Promise.reject(new Error(JSON.stringify(S().update))));
    try {
      await ui(`app.do('go', 'settings')`);
      await click(act(['checkUpdate']));
      if (unix) {
        await page('99.0.0');
        await click(act(['getUpdate']));
      }
      await until('refused', () => S().update.phase === 'failed');
      assert.ok(!existsSync(path.join(work, 'viewer.bin')));
      pkg.sha256 = createHash('sha256').update(file).digest('hex');
      await click(act(['checkUpdate']).replace('checkUpdate', 'getUpdate'));
      await until('refused again: the old answer still stands', () => S().update.phase === 'failed');
      await ui(`app.do('checkUpdate')`);
      if (unix) {
        await until('found', () => S().update.phase === 'found');
        await ui(`app.do('getUpdate')`);
        await until('opened', () => S().update.phase === 'opened');
        assert.equal(opened.at(-1), path.join(work, 'viewer.bin'));
        assert.deepEqual(readFileSync(path.join(work, 'viewer.bin')), file);
        // An AppImage replaces its own file and starts again.
        const self = path.join(work, 'own.AppImage');
        writeFileSync(self, 'old version');
        process.env.APPIMAGE = self;
        const { quit } = app;
        const asked = [];
        main.hooks.startAgain = (file) => asked.push(file);
        app.quit = () => asked.push('quit');
        S().update.phase = 'idle';
        await ui(`app.do('checkUpdate')`);
        await until('downloaded by itself', () => S().update.phase === 'ready');
        assert.equal(readFileSync(self, 'utf8'), 'old version', 'nothing changes before the person agrees');
        await ui(`app.do('applyUpdate')`);
        await until('replaced', () => asked.length === 2);
        assert.deepEqual([asked, readFileSync(self, 'utf8')], [[self, 'quit'], 'new version']);
        // Without a question when nobody is there, and when the app is closed.
        writeFileSync(self, 'old version');
        S().update.phase = 'idle';
        await ui(`app.do('checkUpdate')`);
        await until('downloaded again', () => S().update.phase === 'ready');
        assert.ok(!await has('#top .new'), 'it will install by itself');
        await ui(`app.do('set', 'autoUpdate', false)`);
        await until('a button for it', () => has('#top .new'));
        await ui(`app.do('set', 'autoUpdate', true)`);
        S().applyUpdate(false);
        assert.deepEqual([asked.length, readFileSync(self, 'utf8')], [2, 'new version'], 'in place, and not started');
        delete process.env.APPIMAGE;
        app.quit = quit;
      } else await until('ready to restart', () => S().update.phase === 'ready');
    } finally { net.fetch = real; }
    if (process.platform === 'linux') {
      const entry = path.join(work, 'config/autostart/lance-remote-viewer.desktop');
      await ui(`app.do('login', true)`);
      await until('starts at login', () => existsSync(entry) && /^Hidden=false$/m.test(readFileSync(entry, 'utf8')));
      await ui(`app.do('login', false)`);
      await until('does not start at login', () => /^Hidden=true$/m.test(readFileSync(entry, 'utf8')));
    }
    await ui(`app.do('go', '${S().tabs[0].id}')`);
  });

  await step('waking from sleep checks every screen and keeps the live ones', async () => {
    const offers = () => seen.filter((r) => r.path === '/api/offer').length;
    const before = offers();
    const js = (x, code) => x.wc.mainFrame.executeJavaScript(code);
    for (const x of tilesNow()) await js(x, `{ const t = window.trViewer, real = t.nudge; window.trViewer = { ...t, nudge: (r) => { window.woke = r; real(r); } }; } 0`);
    const asked = async (why, emit) => {
      for (const x of tilesNow()) await js(x, 'window.woke = ""; 0');
      emit();
      for (const x of tilesNow()) await until(`asked: ${why}`, async () => (await js(x, 'window.woke')) === why);
    };
    await asked('resume', () => powerMonitor.emit('resume'));
    await asked('resume', () => powerMonitor.emit('unlock-screen'));
    const real = os.networkInterfaces;
    await asked('network', () => { os.networkInterfaces = () => ({ en9: [{ address: '192.0.2.7', internal: false }] }); });
    os.networkInterfaces = real;
    await wait(2500);
    assert.equal(offers(), before, 'a live connection is not replaced');
  });

  await step('a short drop keeps the last picture and heals', async () => {
    const x = byDisplay('w1');
    const js = (code) => x.wc.mainFrame.executeJavaScript(code);
    const offers = () => seen.filter((r) => r.path === '/api/offer').length;
    const before = offers();
    await js(`window.cards = 0; new MutationObserver(() => { if (document.querySelector('#connection').checkVisibility()) window.cards++; }).observe(document.body, { subtree: true, attributes: true, childList: true }); 0`);
    await inPeer('() => { for (const id of [...peers.keys()]) hang(id); }');
    await until('connected again', () => offers() > before && tilesNow().every((y) => y.phase === 'connected'));
    assert.equal(await js('window.cards'), 0, 'no error card in between');
    assert.ok(await js('document.querySelector("video").videoWidth > 0'));

    // Out of sight a dropped screen waits; it comes back when the window is seen again.
    S().win.hide();
    await until('out of sight', async () => (await js('document.visibilityState')) === 'hidden');
    const then = offers();
    await inPeer('() => { for (const id of [...peers.keys()]) hang(id); }');
    await until('dropped', () => tilesNow().every((y) => y.phase === 'connecting'));
    await wait(3000);
    assert.equal(offers(), then, 'no reconnecting while nobody looks');
    S().win.showInactive();
    await until('back', () => tilesNow().every((y) => y.phase === 'connected') && offers() === then + 4);
    assert.equal(await js('window.cards'), 0, 'and no error card');
  });

  await step('a computer that was away for long comes back by itself, and is asked once for all its screens', async () => {
    still = true;
    const [a, b] = [byDisplay('w1'), byDisplay('w2')];
    const { counter } = HOSTS;
    counter.off = true;
    for (const x of ['w1', 'w2']) await inPeer('of', x, true);
    await until('dropped', () => a.phase !== 'connected' && b.phase !== 'connected');
    for (const x of [a, b]) await x.wc.executeJavaScript('{ const now = Date.now; Date.now = () => now() + 200000; } 0'); // the two minutes are over
    await until('given up', () => a.phase === 'failed' && b.phase === 'failed', 20000);
    tick();
    await wait(500);
    assert.equal(a.phase, 'failed');
    counter.off = false;
    const from = seen.length;
    tick();
    await connected(4);
    assert.equal(seen.slice(from).filter((r) => r.host === 'counter' && r.path === '/api/status').length, 1);
    // The same when it was off already as the app started.
    counter.off = true;
    a.reload();
    await until('not reached', () => a.phase === 'failed', 20000);
    counter.off = false;
    tick();
    await connected(4);
    still = false;
  });

  if (process.platform === 'linux') await step('a request to close that comes from Alt+F4 closes nothing, one from the mouse does', async () => {
    const { counter } = HOSTS;
    const x = byDisplay('w1');
    focus(x);
    await click(act(['popout', x.id]));
    const own = await until('own window', () => x.popout);
    await until('it has the keyboard', () => S().target === x);
    counter.off = true;
    await inPeer('of', 'w1', true);
    await until('dropped', () => x.phase !== 'connected');
    x.wc.sendInputEvent({ type: 'keyDown', keyCode: 'Alt', modifiers: ['alt'] });
    await wait(100);
    own.close();
    await wait(700);
    assert.equal(x.popout, own, 'with Alt down');
    await wait(2500); // nothing tells that Alt was let go
    own.close();
    await until('back in the window', () => !x.popout);
    counter.off = false;
    await connected(4);
  });

  await step('a monitor that is unplugged keeps its place, and comes back to it', async () => {
    still = true;
    const x = byDisplay('w2');
    const { counter } = HOSTS;
    const all = counter.displays;
    const card = () => x.wc.executeJavaScript('document.querySelector("#connection").checkVisibility() ? document.querySelector("#connection").innerText : ""');
    const gone = async (how) => {
      await until(`told, ${how}`, async () => (await card()).includes('이 모니터가 꺼졌거나 빠졌어요'), 15000);
      assert.deepEqual([x.info.display, x.phase], ['w2', 'failed'], how);
    };
    const back = async () => { counter.displays = all; tick(); await connected(4); assert.equal(x.info.display, 'w2'); };
    const unplug = () => { counter.displays = all.filter((d) => d.id !== 'w2'); };
    unplug();
    await inPeer('of', 'w2', false);
    await gone('announced by the host');
    await shot('12-monitor-gone');
    await wait(600);
    assert.ok(readFileSync(path.join(work, 'data/workspace.json'), 'utf8').includes('"w2"'), 'and it is kept so');
    tick();
    await wait(500);
    await gone('and asked again');
    x.reload(); // as after a restart
    await gone('at the start');
    await back();
    unplug();
    tick();
    await gone('not announced: the picture just stands still');
    await back();
    unplug();
    await inPeer('of', 'w2', true);
    await gone('the session ended, a new one is refused');
    assert.ok((await card()).includes('삼성 27인치'), 'another one is offered');
    await x.wc.executeJavaScript(`[...document.querySelectorAll('#connection button')].find((e) => e.innerText.includes('삼성 27인치')).click()`);
    await until('the other one', () => x.info.display === 'w1' && x.phase === 'connected');
    counter.displays = all;
    x.reload();
    await until('reloading', () => x.phase !== 'connected');
    await connected(4);
    x.showDisplay('w2');
    await until('as before', () => x.info.display === 'w2' && x.phase === 'connected');
    still = false;
  });

  await step('after a click up here the keyboard is back at the screen; sent up here, the frame says so', async () => {
    const x = byDisplay('w1');
    const { popup } = Menu.prototype;
    let menu;
    Menu.prototype.popup = (o) => { menu = o; };
    const wc = S().win.webContents;
    const mouse = (type, p, more) => wc.sendInputEvent({ type, ...p, button: 'left', clickCount: 1, ...more });
    const middle = (sel) => ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    const tap = async (sel, dx = 0) => {
      const p = await middle(sel);
      focus(x);
      await until('in use', () => S().target === x);
      wc.emit('focus'); // what a press does to the window in front
      assert.equal(S().target, null);
      mouse('mouseDown', p);
      if (dx) mouse('mouseMove', { x: p.x + dx, y: p.y }, { modifiers: ['leftButtonDown'] });
      mouse('mouseUp', { x: p.x + dx, y: p.y });
    };
    const typed = (how) => until(`back at the screen after ${how}`, () => S().target === x, 3000);
    const of = (y) => `[data-place="${y.id}"]`;
    for (const n of [1, 2]) { await tap(`${of(byDisplay('m1'))} [data-do*=mute]`); await typed(`mute ${n}`); }
    await tap(`${of(x)} [data-do*=menu]`);
    await until('menu', () => menu);
    menu.callback();
    await typed('a menu');
    for (const d of [30, -30]) { await tap('.div.row', d); await typed('a divider'); }
    await tap('.keys'); await typed('the keyboard button');
    assert.equal(S().settings.capture, false);
    await tap('.keys'); await typed('the keyboard button again');
    assert.equal(S().settings.capture, true);
    await tap('#top .grow'); await typed('the empty part of the bar');
    Menu.prototype.popup = popup;

    const look = () => ui(`[getComputedStyle(document.querySelector('.place.active')).boxShadow, document.querySelector('.keys').getAttribute('aria-label')]`);
    const [frame, label] = await look();
    chordM(x.wc);
    await until('up here', () => !S().target);
    const [frame2, label2] = await until('drawn', async () => { const l = await look(); return l[1] !== label && l; });
    assert.notEqual(frame2, frame);
    assert.deepEqual([label, label2], [/원격|일부/.exec(label) && label, '키보드: 위쪽 단추']);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await until('back', () => S().target === x);
    assert.deepEqual(await look(), [frame, label]);
  });

  await step('only the screen in use shows the toolbar, and may change the key settings', async () => {
    const [a, b] = [byDisplay('w1'), byDisplay('m1')];
    const bar = (x) => x.wc.mainFrame.executeJavaScript(`['#toolbar', '#revealBar'].some((q) => getComputedStyle(document.querySelector(q)).display !== 'none')`);
    for (const on of [a, b, a]) {
      focus(on);
      await until('toolbar here', () => bar(on));
      for (const y of tilesNow()) if (y !== on) await until('no toolbar there', async () => !(await bar(y)));
    }
    // The click that chooses a screen also reaches the remote computer.
    front(S().win);
    await forget();
    const { width, height } = b.view.getBounds();
    const at = { x: width >> 1, y: height >> 1, button: 'left', clickCount: 1 };
    b.wc.sendInputEvent({ type: 'mouseMove', ...at });
    focus(b);
    b.wc.sendInputEvent({ type: 'mouseDown', ...at });
    b.wc.sendInputEvent({ type: 'mouseUp', ...at });
    await until('the click', async () => { const l = (await inPeer('() => log')).filter((x) => x[1] === 'm1').map((x) => x[2]); return l.join() === 'press,release'; });
    focus(a);
    const set = (x, k, c) => x.wc.mainFrame.executeJavaScript(`window.trNative.settingsChanged({ keymap: ${JSON.stringify(k)}, capsHangul: ${JSON.stringify(c)} }); 0`);
    await set(b, 'raw', true);
    await set(a, 'nonsense', 'yes');
    await wait(100);
    assert.deepEqual([S().settings.keymap, S().settings.capsHangul], ['smart', false]);
    await set(a, 'swap', true);
    await until('saved', () => S().settings.keymap === 'swap' && S().settings.capsHangul);
    await set(a, 'smart', false);
    await until('back', () => S().settings.keymap === 'smart' && !S().settings.capsHangul);
  });

  await step('a computer added by its name is there at once, also during a search; so is one taken off', async () => {
    const real = net.fetch;
    const waiting = [];
    net.fetch = (u, o) => (String(u).includes('nas.') ? new Promise((_, no) => waiting.push(no)) : real(u, o)); // one that does not answer
    const listed = async () => (await ui('document.querySelector("#page").innerText')).includes('extra');
    try {
      await ui(`app.do('go', 'home')`);
      await ui(`app.do('refresh')`);
      await wait(300);
      // The key Enter presses the first button that submits.
      await ui(`document.querySelector('[data-add]').click(); document.getElementById('addInput').value = 'extra'; [...document.querySelector('#add form').elements].find((e) => e.type === 'submit').click()`);
      await until('listed', listed, 1500);
      await ui(`app.do('forget', 'extra.fake.test')`);
      await until('taken off', async () => !(await listed()), 1500);
    } finally { net.fetch = real; for (const no of waiting) no(new Error('no answer')); }
    await ui(`app.do('go', '${S().tabs[0].id}')`);
  });

  await step('without Tailscale the list says what to do', async () => {
    const saved = process.env.TAILREMOTE_VIEWER_TAILSCALE;
    process.env.TAILREMOTE_VIEWER_TAILSCALE = path.join(work, 'nowhere.json');
    await ui(`app.do('go', 'home')`);
    await until('advice', () => has(act(['tailscale'])));
    await shot('8-no-tailscale');
    process.env.TAILREMOTE_VIEWER_TAILSCALE = saved;
    await ui(`app.do('refresh')`);
    await until('computers again', async () => (await ui('document.querySelectorAll(".card").length')) === 3);
    await shot('9-list-light');
    await ui(`app.do('go', '${S().tabs[0].id}')`);
  });

  // Takes the whole screen, so only where nobody is looking.
  if (process.env.CI) {
    await step('full screen: one picture fills the monitor and the bar comes when wanted', async () => {
      const { win } = S();
      const x = byDisplay('w1');
      await ui(`app.do('maximize', '${x.id}')`);
      await ui(`app.do('full')`);
      const size = () => win.getContentSize();
      await until('filled', () => win.isFullScreen() && x.view.getBounds().y === 2 && x.view.getBounds().height >= size()[1] - 4 && x.view.getBounds().width >= size()[0] - 4);
      // On a Mac the pointer's place is asked for; packaged.mjs moves the real one.
      const real = screen.getCursorScreenPoint;
      const point = (x, y) => { screen.getCursorScreenPoint = () => ({ x: win.getBounds().x + x, y: win.getBounds().y + y }); win.webContents.sendInputEvent({ type: 'mouseMove', x, y }); };
      win.isFocused = () => true;
      // One single move, unlike a person's: the page has to be ready for it.
      await until('the page is full screen too', () => ui(`document.body.classList.contains('slim') && innerHeight === ${size()[1]}`));
      point(200, 1);
      await until('bar shown', () => x.view.getBounds().y > 40);
      point(200, 300);
      await until('bar gone', () => x.view.getBounds().y === 2);
      focus(x);
      chordM(x.wc);
      await until('bar shown for the keyboard', () => x.view.getBounds().y > 40 && inUse('e.matches(".tabs .tab.on") && e.checkVisibility({ visibilityProperty: true })'));
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      await until('bar gone again', () => x.view.getBounds().y === 2 && S().target === x);
      screen.getCursorScreenPoint = real;
      delete win.isFocused;
      await ui(`app.do('full')`);
      await until('window again', () => !win.isFullScreen());
      await ui(`app.do('maximize', '${x.id}')`);
      await until('four again', () => tilesNow().filter((y) => y.view.getVisible()).length === 4);
    });
  }

  await step('closing a screen lets go of its keys and ends its session, also when its page is stuck', async () => {
    const ended = () => seen.filter((r) => r.method === 'DELETE' && r.path.startsWith('/api/sessions/')).length;
    const only = { host: 'storage.fake.test', display: 'x1' };
    const open = async () => {
      await ui(`app.do('go', 'home')`);
      await ui(`app.do('open', '${only.host}', '${only.display}')`);
      return until('open', () => { const x = byDisplay('x1'); if (x?.phase === 'connected' && S().target === x) return x; throw new Error(`${x?.phase}, silent ${x?.silent}, the target ${S().target?.info.display}`); });
    };
    for (const how of ['closePlace', 'closeTab', 'own window', 'stuck']) {
      const x = await open();
      if (how === 'own window') { await ui(`app.do('popout', '${x.id}')`); await until('own window', () => x.popout && S().target === x); }
      // A new window may lose and get the focus while it opens, which lets go of everything: press again then.
      await until(`held, ${how}`, async () => {
        x.wc.sendInputEvent({ type: 'keyUp', keyCode: 'a' });
        await wait(100);
        await forget();
        x.wc.sendInputEvent({ type: 'keyDown', keyCode: 'a' });
        await wait(200);
        const got = wire(await received());
        if (got.join() === 'storage+KeyA') return true;
        throw new Error(`${got}, ${x.phase}, the target ${S().target === x}, in front ${x.wc.isFocused()}`);
      });
      const before = ended();
      const from = Date.now();
      assert.ok(x.session, 'the app knows the session');
      if (how === 'stuck') x.wc.executeJavaScript('for (;;);').catch(() => {});
      await ui(how === 'closeTab' ? `app.do('closeTab', '${S().page}')` : `app.do('closePlace', '${x.id}')`);
      await until('gone', () => x.wc.isDestroyed(), 5000);
      const slow = Date.now() - from >= 2000; // the page did not answer in time, the app ended the session
      console.log(`# ${how}: page gone after ${Date.now() - from} ms (load ${os.loadavg()[0].toFixed()}), ${ended() - before} session ended, wire: ${wire(await received()).join(' ')}`);
      await until('session ended', () => ended() === before + 1, 3000);
      if (slow) continue; // the computer lets go of its keys with the session
      assert.deepEqual(wire(await received()), ['storage+KeyA', 'storage-KeyA'], how);
    }
    await ui(`app.do('go', '${S().tabs[0].id}')`);
    await ui(`app.do('beside', '${only.host}', '${only.display}')`);
    await connected(4);
  });

  await step('smaller layouts move screens to another tab, closing cleans up', async () => {
    await ui(`app.do('layout', '2h')`);
    await until('two tabs', () => S().tabs.length === 2 && tilesNow().length === 4);
    assert.match(S().toast, /2개는 옆 탭/);
    await ui(`app.do('split', 1)`); // unknown requests are ignored
    await ui(`app.do('newTab')`);
    await ui(`app.do('go', '${S().tabs[0].id}')`);
    const made = S().tabs.splice(-1); // an empty tab before the others is not kept
    S().tabs.unshift(...made);
    await wait(600);
    const { tabs: kept, current } = JSON.parse(readFileSync(path.join(work, 'data/workspace.json')));
    assert.deepEqual([kept.length, current], [2, 0]);
    S().tabs.push(S().tabs.shift());
    await ui(`app.do('go', '${S().tabs.at(-1).id}')`);
    await until('picker', async () => (await ui('document.querySelector("#stage").innerText')).includes('여기에 화면 넣기'));
    await shot('7-picker');
    await click(act(['fill']));
    await until('moved here', () => L.leaves(S().tabs.at(-1).root)[0].tile && tilesNow().length === 4);
    assert.match(S().toast, /이리로 옮겼어요/);
    await connected(4);
    await ui(`app.do('closeTab', '${S().page}')`);
    await until('closed', () => tilesNow().length === 3);
  });

  await step('the workspace is saved for the next start', async () => {
    const [x, y] = S().tabs.map((v) => L.leaves(v.root).map((l) => l.id));
    const large = x[1];
    await ui(`app.do('go', '${S().tabs[0].id}')`);
    await ui(`app.do('maximize', '${large}')`);
    await ui(`app.do('popout', '${y[0]}')`);
    (await until('own window', () => S().tiles.get(y[0]).popout)).setBounds({ x: 140, y: 120, width: 640, height: 420 });
    const saved = await until('saved', () => { const v = JSON.parse(readFileSync(path.join(work, 'data/workspace.json'))); return v.tabs[0].max !== -1 && v; }); // late on a busy computer
    assert.equal(saved.tabs.length, 2);
    assert.deepEqual([saved.tabs[0].max, saved.tabs[0].active], [x.indexOf(large), x.indexOf(large)]);
    assert.ok(saved.tabs[1].root.tile.own.out);
    assert.ok(JSON.stringify(saved).includes('counter.fake.test'));
    // A worker from the time before such were refused: gone at the next start.
    const { wc } = tilesNow()[0];
    wc.session.webRequest.onBeforeRequest(null);
    assert.equal(await wc.executeJavaScript('navigator.serviceWorker.register("/api/worker.js", { scope: "/" }).then(() => "registered")'), 'registered');
  });
}

app.whenReady().then(test).then(
  () => {
    console.log(`# ${steps.length} steps passed${missing.length ? `, without pictures of ${missing}` : ''}`);
    // Between the closing of the window and the end of the app anything may still happen, and an error
    // there would show a message that keeps the app from ending.
    S().win.once('closed', () => {
      try {
        for (const fn of repeating) fn();
        app.emit('activate');
        app.emit('second-instance');
      } catch (e) { console.error('FAILED after the window closed', e); app.exit(1); }
    });
    const open = tilesNow().map((x) => x.session);
    seen.length = 0;
    app.once('will-quit', () => {
      // By name: on a busy computer the end of a screen closed before may arrive only now.
      const ended = seen.filter((r) => r.method === 'DELETE').map((r) => r.path.split('/').at(-1));
      const left = open.filter((id) => !ended.includes(id));
      console.log(`# at the end of the app: ${open.length - left.length} of ${open.length} sessions ended${ended.length > open.length ? `, asked to end: ${ended}, open were: ${open}` : ''}`);
      if (left.length || !open.length) app.exit(1);
    });
    // Shown only when the app does not end, by run.mjs.
    for (const e of ['before-quit', 'window-all-closed', 'will-quit', 'quit']) app.on(e, () => writeFileSync(path.join(work, 'ending'), `${new Date().toISOString()} ${e}\n`, { flag: 'a' }));
    process.on('exit', () => writeFileSync(path.join(work, 'ending'), `${new Date().toISOString()} exit, open: ${process.getActiveResourcesInfo()}\n`, { flag: 'a' }));
    if (missing.length && process.env.CI) app.exit(1);
    else { S().win.close(); S().win.close(); } // as a hasty person does; exit() would leave the key helper running
  },
  async (e) => { console.error('FAILED', e); await trace().catch(() => {}); await shot('failed').catch(() => {}); app.exit(1); },
);
