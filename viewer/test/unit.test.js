import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onlyInsideAnswers } from '../src/assets.js';
import * as G from '../src/guard.js';
import * as L from '../src/layout.js';
import { KeyRouter, chord } from '../src/keyrouter.js';
import { allInside, parseTailscale, probe, readTailscale } from '../src/tailnet.js';
import * as U from '../src/update.js';

test('host names: what people paste is accepted, anything else is not', () => {
  for (const s of ['PC.tail.ts.net', 'https://pc.tail.ts.net:7443/display/1', 'pc.tail.ts.net.', ' pc.tail.ts.net:7443 ']) {
    assert.equal(G.parseHost(s), 'pc.tail.ts.net', s);
  }
  assert.equal(G.parseHost('pc', 'tail.ts.net'), 'pc.tail.ts.net');
  for (const s of ['pc', '', '100.64.0.1', 'http://pc.tail.ts.net', 'a@b.ts.net', 'pc.tail.ts.net:80', '-a.ts.net', 'a..net', 'a b.net', null, 5]) {
    assert.equal(G.parseHost(s), null, String(s));
  }
});

test('a phone is http on its own port of a tailnet name, and only inside Tailscale', () => {
  const host = 'phone.tail.ts.net:7444';
  for (const s of [host, `http://${host}/T/0123456789abcdef0123456789abcdef`, `https://${host}/`]) assert.equal(G.parseHost(s), host, s);
  assert.ok(G.isHost(host));
  for (const s of ['pc.example.com:7444', '100.64.0.1:7444', 'http://phone.tail.ts.net', '-a.ts.net:7444']) assert.equal(G.parseHost(s), null, s);
  assert.equal(G.originOf(host), `http://${host}`);
  assert.ok(G.mayNavigate(host, `http://${host}/display/1`) && !G.mayNavigate(host, `https://${host}/`) && !G.mayNavigate('pc.t.net', 'http://pc.t.net:7443/'));
  assert.equal(G.codeIn(`http://${host}/T/0123456789abcdef0123456789abcdef`), '0123456789abcdef0123456789abcdef');
  assert.equal(G.codeIn(`http://${host}/T/0123`), '');
  const at = (address, family = 'ipv4') => ({ address, family });
  assert.ok(allInside([at('100.64.0.1'), at('fd7a:115c:a1e0::5', 'ipv6')]));
  for (const list of [[], [at('100.128.0.1')], [at('100.64.0.1'), at('192.0.2.1')], [at('2001:db8::1', 'ipv6')]]) assert.ok(!allInside(list));
  assert.equal(parseTailscale(JSON.stringify({ BackendState: 'Running', Peer: { a: { DNSName: 'phone.tail.ts.net.', OS: 'android', Online: true } } })).peers[0].host, host);
});

test('an unencrypted answer counts only from inside Tailscale, whatever the name said before', () => {
  let rule;
  onlyInsideAnswers({ webRequest: { onHeadersReceived: (filter, f) => { assert.deepEqual(filter.urls, ['http://*/*']); rule = f; } } }, allInside);
  const refused = (ip, path = '/api/status') => { let answer; rule({ url: 'http://phone.tail.ts.net:7444' + path, ip }, (a) => { answer = a.cancel; }); return answer; };
  assert.deepEqual(['100.64.0.9', 'fd7a:115c:a1e0::5'].map((ip) => refused(ip)), [false, false]);
  assert.deepEqual(['192.0.2.1', '2001:db8::1', '127.0.0.1', undefined, ''].map((ip) => refused(ip)), [true, true, true, true, true]);
  assert.equal(refused(undefined, '/display/1'), false); // from the bundle
});

test('navigation stays on the viewer pages of the same host', () => {
  const ok = (u) => G.mayNavigate('pc.t.net', u);
  assert.ok(ok('https://pc.t.net:7443/display/a%2Fb'));
  assert.ok(ok('https://pc.t.net:7443/'));
  for (const u of ['https://pc.t.net/', 'http://pc.t.net:7443/', 'https://other.net:7443/', 'https://pc.t.net:7443@evil.net/',
    'https://pc.t.net:7443.evil.net/', 'https://u@pc.t.net:7443/', 'https://pc.t.net:7443/api/files/download', 'file:///etc/passwd', 'javascript:1', '']) {
    assert.ok(!ok(u), u);
  }
  assert.ok(G.isWebLink('https://x.y') && !G.isWebLink('file:///x') && !G.isWebLink('javascript:1') && !G.isWebLink('nope'));
  assert.equal(G.displayUrl('pc.t.net', '\\\\.\\D/1?'), 'https://pc.t.net:7443/display/%5C%5C.%5CD%2F1%3F');
});

test('status and viewer state are reduced to known, bounded fields', () => {
  const s = G.parseStatus({ platform: 'macos', name: 'A\u202e\n' + 'x'.repeat(500), extra: 1, displays: [
    { id: 'd1', name: 'Main', width: 1920, height: 1080, primary: true }, { id: '' }, { id: 5 }, null, { id: 'd2', width: -3, height: 'x' }] });
  assert.equal(s.name.length, 120);
  assert.deepEqual(s.displays, [{ id: 'd1', name: 'Main', width: 1920, height: 1080, primary: true, place: null }, { id: 'd2', name: '', width: 0, height: 0, primary: false, place: null }]);
  assert.ok(!('extra' in s));
  assert.equal(G.parseStatus({ platform: 'toaster' }), null);
  assert.equal(G.parseStatus(null), null);
  assert.equal(G.parseStatus({ error: 'x', authRequired: true }).auth, true);
  assert.equal(G.parseViewerState({ phase: 'evil' }), null);
  assert.equal(G.parseViewerState({ phase: 'connected', displayId: 'd1' }).displayId, 'd1');
  assert.deepEqual(['a-1', '../x', undefined].map((session) => G.parseViewerState({ phase: 'connected', session }).session), ['a-1', '', '']);
});

test('IPC is accepted only from the top frame of the expected origin', () => {
  const main = { url: 'https://pc.t.net:7443/display/1' };
  const ok = (senderFrame, o = 'https://pc.t.net:7443') => G.fromOwnPage({ senderFrame, sender: { mainFrame: main } }, o);
  assert.ok(ok(main));
  assert.ok(!ok(main, 'https://other.net:7443'));
  assert.ok(!ok({ ...main }));
  assert.ok(!ok(null));
});

const BOX = { x: 0, y: 40, w: 1206, h: 806 };
test('presets fill the box without overlap', () => {
  for (const [key, { n }] of Object.entries(L.PRESETS)) {
    const { root } = L.applyPreset(L.leaf('A'), key);
    const { slots, dividers } = L.rects(root, BOX);
    assert.equal(slots.length, n, key);
    assert.equal(dividers.length, n - 1);
    const area = [...slots, ...dividers].reduce((s, r) => s + r.w * r.h, 0);
    assert.equal(area, BOX.w * BOX.h, key);
    assert.equal(L.leaves(root)[0].tile, 'A');
  }
  const nine = L.rects(L.applyPreset(L.leaf(), '9').root, BOX).slots;
  assert.ok(Math.max(...nine.map((s) => s.w)) - Math.min(...nine.map((s) => s.w)) <= 5);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map(L.presetFor), ['1', '2h', '3', '4', '6', '6', '9', '9']);
});

test('split, swap, resize, remove, overflow', () => {
  let r = L.leaf('A');
  const a = r.id;
  r = L.splitLeaf(r, a, 'row', L.leaf('B'));
  const b = L.leaves(r)[1].id;
  r = L.splitLeaf(r, b, 'col', L.leaf('C'));
  assert.deepEqual(L.leaves(r).map((l) => l.tile), ['A', 'B', 'C']);
  const swapped = L.swapLeaves(r, a, L.leaves(r)[2].id);
  assert.deepEqual(L.leaves(swapped).map((l) => l.tile), ['C', 'B', 'A']);
  assert.deepEqual(L.leaves(r).map((l) => l.tile), ['A', 'B', 'C'], 'input untouched');
  const sized = L.setRatio(L.setRatio(r, 'b', 0.25), '', 5);
  assert.equal(sized.ratio, 0.9);
  assert.equal(sized.b.ratio, 0.25);
  const { overflow, root } = L.applyPreset(r, '2h');
  assert.deepEqual([L.leaves(root).map((l) => l.tile), overflow.map((l) => l.tile)], [['A', 'B'], ['C']]);
  assert.deepEqual(L.leaves(L.removeLeaf(r, a)).map((l) => l.tile), ['B', 'C']);
  assert.equal(L.removeLeaf(L.removeLeaf(L.removeLeaf(r, a), b), L.leaves(r)[2].id), null);
});

test('a place goes to a side of another, or of everything', () => {
  const { root } = L.applyPreset(L.leaf(), '2h');
  const [a, b] = L.leaves(root).map((l) => l.id);
  const at = (r, id) => L.rects(r, BOX).slots.find((s) => s.id === id);
  const below = L.moveLeaf(root, a, b, 'down');
  assert.ok(at(below, a).y > at(below, b).y && at(below, a).w === BOX.w);
  const three = L.splitLeaf(root, b, 'col');
  const left = L.moveLeaf(three, b, null, 'left');
  assert.ok(at(left, b).h === BOX.h && at(left, b).x === BOX.x);
  assert.equal(L.leaves(left).length, 3);
  assert.equal(L.moveLeaf(root, a, a, 'up'), root);
  assert.equal(L.moveLeaf(L.leaf(), 'x', null, 'up').dir, undefined);
});

test('monitors as they stand on the desk', () => {
  const plan = (...places) => { const f = (n) => (n.dir ? [n.dir, n.ratio, f(n.a), f(n.b)] : n); const r = L.likeMonitors(places, places.map((_, i) => `${i}`)); return r == null ? null : f(r); };
  assert.deepEqual(plan([0, 0, 1000, 2000], [-3000, 100, 3000, 1500]), ['row', 0.75, '1', '0']);
  assert.deepEqual(plan([0, 0, 1000, 800], [1000, 0, 1000, 800], [0, 800, 2000, 800]), ['col', 0.5, ['row', 0.5, '0', '1'], '2']);
  assert.equal(plan([0, 0, 1000, 800], [0, 0, 1000, 800]), null, 'mirrored');
  assert.equal(plan([0, 0, 1000, 800], null), null, 'an older host');
  const place = (p) => G.parseStatus({ platform: 'macos', displays: [{ id: '1', place: p }] }).displays[0].place;
  assert.deepEqual(place([-5, 0, 10, 10]), [-5, 0, 10, 10]);
  for (const bad of [undefined, 'x', [0, 0, 0, 1], [0, 0, 1], [0, 0, 1, '1'], [1e9, 0, 1, 1]]) assert.equal(place(bad), null);
});

test('moving between tiles by direction', () => {
  const { root } = L.applyPreset(L.leaf(), '4');
  const { slots } = L.rects(root, BOX);
  const [tl, tr, bl, br] = slots.map((s) => s.id);
  assert.equal(L.neighbour(slots, tl, 'right'), tr);
  assert.equal(L.neighbour(slots, tl, 'down'), bl);
  assert.equal(L.neighbour(slots, br, 'left'), bl);
  assert.equal(L.neighbour(slots, br, 'up'), tr);
  assert.equal(L.neighbour(slots, tl, 'left'), null);
});

test('a damaged workspace file never comes back as a tree', () => {
  const t = (x) => (x.host ? x : null);
  assert.equal(L.revive({ dir: 'row', a: {} }, t), null);
  assert.equal(L.revive({ dir: 'diagonal', a: {}, b: {} }, t), null);
  assert.equal(L.revive('x', t), null);
  const ok = L.revive({ dir: 'row', ratio: 'big', a: { tile: { host: 'h' } }, b: { tile: { bad: 1 } } }, t);
  assert.equal(ok.ratio, 0.5);
  assert.deepEqual(L.leaves(ok).map((l) => l.tile), [{ host: 'h' }, null]);
});

const feed = (r, s) => s.split(' ').flatMap((k) => {
  const { first = [], ...o } = r.route({ down: k[0] === '+', code: k.slice(1) });
  const early = first.map((e) => { assert.equal(e.type, 'keydown'); return `+${e.code}`; });
  return o.act ? [`!${o.act.do}${o.act.to ? ':' + o.act.to : ''}`] : o.send ? [...early, (o.send.type === 'keydown' ? '+' : '-') + o.send.code + (o.send.repeat ? '*' : '')] : [];
}).join(' ');

test('keys pass through in order, with modifiers and repeats', () => {
  const r = new KeyRouter();
  assert.equal(feed(r, '+MetaLeft +Tab +Tab -Tab -MetaLeft'), '+MetaLeft +Tab +Tab* -Tab -MetaLeft');
  r.route({ down: true, code: 'ShiftRight' });
  const { send } = r.route({ down: true, code: 'KeyA' });
  assert.deepEqual([send.shiftKey, send.ctrlKey, send.altKey, send.metaKey], [true, false, false, false]);
});

test('a chord acts here and its keys stay silent until let go', () => {
  const r = new KeyRouter();
  assert.equal(feed(r, '+ControlLeft +AltLeft +ShiftLeft +ArrowRight +ArrowRight -ArrowRight -ShiftLeft -AltLeft -ControlLeft +KeyA -KeyA'),
    '+ControlLeft +AltLeft +ShiftLeft !focus:right +KeyA -KeyA');
  assert.equal(chord('Escape', { ctrlKey: true, altKey: true, shiftKey: true, metaKey: true }).do, 'toggleCapture');
  assert.equal(chord('F12', { ctrlKey: true, altKey: true, shiftKey: false }), null);
  assert.equal(chord('KeyM', { ctrlKey: true, altKey: true, shiftKey: true }).do, 'bar');
});

test('a chord works again and again while its modifiers stay down, and nothing of it is typed', () => {
  const mods = '+ControlLeft +AltLeft +ShiftLeft';
  const keys = ['F12', 'Enter', 'Tab', 'KeyF', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ...Array.from({ length: 9 }, (_, n) => `Digit${n + 1}`)];
  for (const [i, key] of keys.entries()) {
    const next = keys[(i + 1) % keys.length];
    const did = (k) => { const c = chord(k, { ctrlKey: true, altKey: true, shiftKey: true }); return `!${c.do}${c.to ? ':' + c.to : ''}`; };
    const r = new KeyRouter();
    assert.equal(feed(r, `${mods} +${key} -${key} +${key} +${key} -${key} +${next} -${next} -ShiftLeft -AltLeft -ControlLeft +Enter -Enter`),
      `${mods} ${did(key)} ${did(key)} ${did(next)} +Enter -Enter`, key);
  }
});

test('after focus moves, keys still held never reach the next computer', () => {
  const r = new KeyRouter();
  assert.equal(feed(r, '+ShiftLeft +KeyA'), '+ShiftLeft +KeyA');
  r.drop();
  assert.equal(feed(r, '+KeyA -KeyA -ShiftLeft +ShiftLeft -ShiftLeft'), '+ShiftLeft -ShiftLeft');
  assert.equal(feed(r, '-KeyZ'), '', 'a release whose press we never saw');
});

test('a modifier whose release is never seen does not silence the keyboard for long', () => {
  let now = 0;
  const r = new KeyRouter(() => now);
  // Held as capture begins: silent at first, as it may well still be down.
  r.hold('ControlLeft');
  now += 1000;
  assert.equal(feed(r, '+KeyA -KeyA'), '');
  now += 2000;
  assert.equal(feed(r, '+KeyA -KeyA +ControlLeft +KeyC -KeyC -ControlLeft'), '+KeyA -KeyA +ControlLeft +KeyC -KeyC -ControlLeft');
  // Its next press counts at once.
  r.hold('ControlLeft');
  now += 2500;
  assert.equal(feed(r, '+ControlLeft +KeyC -KeyC -ControlLeft'), '+ControlLeft +KeyC -KeyC -ControlLeft');
  // As long as there are signs that it is down, nothing is typed without it. Nor is it pressed there: it may be the
  // left Ctrl that Windows makes up for AltGr. With one that is certain neither.
  r.hold('ControlLeft');
  for (let n = 0; n < 20; n++) { now += 500; r.hold('ControlLeft'); assert.equal(feed(r, '+KeyA -KeyA'), ''); }
  feed(r, '+ShiftLeft');
  now += 60000;
  assert.equal(feed(r, '+ShiftLeft +KeyA -KeyA -ShiftLeft'), '');
  assert.equal(feed(r, '-ControlLeft +KeyA -KeyA'), '+KeyA -KeyA');
  // And a chord still acts here, however long its modifiers have been down.
  feed(r, '+ControlLeft +AltLeft +ShiftLeft +Enter -Enter');
  now += 60000;
  assert.equal(feed(r, '+Enter -Enter'), '!maximize');
  // One that may be gone is not made certain by it.
  r.reset();
  r.hold('ControlLeft');
  assert.equal(feed(r, '+AltLeft +ShiftLeft +Enter -Enter -ShiftLeft -AltLeft +KeyA -KeyA'), '!maximize');
});

test('a modifier kept down while another screen is chosen goes there with the next key, not before', () => {
  let now = 0;
  const r = new KeyRouter(() => now);
  // Ctrl+C here, a click there, and V after a long look: Ctrl+V, as with two windows of one computer.
  for (const [before, choose] of [['+ControlLeft +KeyC -KeyC', () => r.drop()], ['+ControlLeft +AltLeft +ShiftLeft +ArrowRight -ArrowRight -ShiftLeft -AltLeft', () => {}]]) {
    r.reset();
    feed(r, before);
    choose();
    now += 60000;
    assert.equal(feed(r, '+ControlLeft +ShiftLeft -ShiftLeft'), '', 'alone it stays silent: Alt or Win would open a menu');
    r.hold('ControlLeft'); // said by some systems with every key: nothing new
    assert.equal(feed(r, '+KeyV -KeyV +KeyV -KeyV -ControlLeft +KeyV -KeyV'), '+ControlLeft +KeyV -KeyV +KeyV -KeyV -ControlLeft +KeyV -KeyV', before);
  }
  // Two of them, and a letter that was down as well: that one stays where it was typed.
  r.reset();
  feed(r, '+ControlLeft +ShiftLeft +KeyC');
  r.drop();
  assert.equal(feed(r, '+KeyC -KeyC'), '');
  const { first, send } = r.route({ down: true, code: 'KeyV' });
  assert.deepEqual([...first, send].map((e) => [e.code, e.ctrlKey, e.shiftKey, e.repeat]), [['ControlLeft', true, false, false], ['ShiftLeft', true, true, false], ['KeyV', true, true, false]]);
  // Let go before the next key: nothing of it.
  r.drop();
  assert.equal(feed(r, '-KeyV -ControlLeft -ShiftLeft +KeyV -KeyV'), '+KeyV -KeyV');
  // One that was down as capture began is as sure once it repeats.
  r.reset();
  r.hold('ControlLeft');
  now += 1000;
  assert.equal(feed(r, '+ControlLeft'), '');
  now += 60000;
  assert.equal(feed(r, '+KeyV -KeyV'), '+ControlLeft +KeyV -KeyV');
});

test('random key storms: every press the remote gets is released or dropped, never doubled', () => {
  const codes = ['ShiftLeft', 'ControlLeft', 'AltLeft', 'MetaLeft', 'KeyA', 'F12', 'ArrowUp', 'Escape'];
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const r = new KeyRouter();
  let remote = new Set();
  const down = new Set();
  for (let i = 0; i < 20000; i++) {
    if (rnd(50) === 0) { r.drop(); remote = new Set(); continue; }
    const key = { down: rnd(2) === 0, code: codes[rnd(codes.length)] };
    down[key.down ? 'add' : 'delete'](key.code);
    const { first = [], send, act } = r.route(key);
    if (act) remote = new Set();
    for (const e of first) { assert.ok(!remote.has(e.code) && down.has(e.code)); remote.add(e.code); }
    if (send?.type === 'keydown') { assert.equal(send.repeat, remote.has(send.code)); remote.add(send.code); }
    if (send?.type === 'keyup') assert.ok(remote.delete(send.code));
    if (send) assert.equal(send.shiftKey, remote.has('ShiftLeft'));
  }
});

test('tailscale status parsing', () => {
  const peer = (DNSName, OS, Online = true) => ({ DNSName, OS, Online, HostName: DNSName.split('.')[0].toUpperCase() });
  const t = parseTailscale(JSON.stringify({ BackendState: 'Running', MagicDNSSuffix: 't.ts.net', Self: peer('me.t.ts.net.', 'macOS'),
    Peer: { a: peer('pc.t.ts.net.', 'windows'), b: peer('phone.t.ts.net.', 'iOS'), c: peer('nas.t.ts.net.', 'linux', false), d: peer('', 'linux'), e: null } }));
  assert.equal(t.state, 'ok');
  assert.equal(t.self.host, 'me.t.ts.net');
  assert.deepEqual(t.peers.map((p) => [p.host, p.name, p.os, p.online]), [['pc.t.ts.net', 'PC', 'windows', true], ['phone.t.ts.net', 'PHONE', 'ios', true], ['nas.t.ts.net', 'NAS', 'linux', false]]);
  assert.equal(parseTailscale('{"BackendState":"NeedsLogin"}').state, 'login');
  assert.equal(parseTailscale('{"BackendState":"Stopped","Peer":null}').state, 'stopped');
  assert.equal(parseTailscale('nope').state, 'error');
});

test('probing never throws and never follows redirects', async () => {
  let opt;
  const f = (body) => async (_u, o) => { opt = o; return new Response(body); };
  assert.equal((await probe('a.b', f('{"platform":"linux","name":"N","displays":[]}'))).name, 'N');
  assert.equal(opt.redirect, 'error');
  assert.equal(await probe('a.b', f('<html>')), null);
  assert.equal(await probe('a.b', async () => { throw new Error('cert'); }), null);
});

test('updates: only newer versions, only our release downloads, checksum enforced', async () => {
  assert.ok(U.newer('2.10.0', '2.9.9') && !U.newer('2.5.1', '2.5.1') && !U.newer('2.5.0', '2.5.1') && !U.newer('x', '1.0.0'));
  const sha256 = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'; // "hello"
  const good = `${U.REPO}/releases/download/v3.0.0/LanceRemote-Viewer-3.0.0-mac-arm64.dmg`;
  const m = (urls, o = {}) => ({ platforms: { k: { version: '3.0.0', urls, sha256, ...o } } });
  assert.equal(U.pick(m(['https://evil.example/x.dmg', good]), ['nope', 'k']).url, good);
  assert.equal(U.pick(m([`${U.REPO}/releases/download/../../../../evil/x.dmg`]), ['k']), null);
  assert.equal(U.pick(m(['https://github.com/DAWUNJUNG/lance-version.evil/releases/download/x']), ['k']), null);
  assert.equal(U.pick(m([good], { sha256: 'zz' }), ['k']), null);
  assert.equal(U.pick({ platforms: {} }, ['constructor']), null);
  const pkg = U.pick(m([good]), ['k']);
  assert.equal(String(await U.download(pkg, async () => new Response('hello'))), 'hello');
  await assert.rejects(U.download(pkg, async () => new Response('hellp')), /checksum/);
  assert.equal(U.viewerKey({ platform: 'linux', arch: 'x64', rpm: true }), 'viewer-linux-x64-rpm');
});

test('Korean names from a Mac are put together again', () => {
  const nfd = '매장 계산대'.normalize('NFD');
  assert.notEqual(nfd, '매장 계산대');
  assert.equal(G.text(nfd), '매장 계산대');
  assert.equal(G.text('가'.repeat(120).normalize('NFD')), '가'.repeat(120), 'the limit counts what is seen');
  assert.ok(G.isDisplay(nfd), 'an id goes back as it came');
});

test('every language has the same sentences, in its own letters', async () => {
  const { dicts, LANGUAGES, pickLang, translator } = await import('../src/strings.js');
  const { localizeDisplayName, normalizeLanguage, setLocale, SUPPORTED_LOCALES } = await import('../../web/i18n.js');
  for (const [lang, said] of [['ko', '가상 모니터'], ['en', 'Virtual monitor']]) { await setLocale(lang); assert.equal(localizeDisplayName('Virtual Display'), said, 'main.js calls these'); }
  assert.deepEqual(Object.keys(dicts).filter((l) => !SUPPORTED_LOCALES.includes(l)), [], 'the page speaks them too');
  assert.deepEqual(Object.keys(LANGUAGES), Object.keys(dicts));
  const names = /Apple TV|Lance Remote|iPhone|iPad|Tailscale|Chromium|AGPL-3\.0|Applications|office-pc|Windows|Mac|CapsLock|Ctrl|Alt|Shift|Tab|Space|Esc|IP|OK|\{\w+\}/g;
  // Letters of the language, and those that give away another one.
  const own = { ko: /[가-힣]/, ja: /[ぁ-んァ-ヶ一-鿿]/, 'zh-Hans': /[一-鿿]/, 'zh-Hant': /[一-鿿]/ };
  const foreign = { en: /[^\x00-\x7f·…⌘’“”−]/, ko: /[ぁ-んァ-ヶ一-鿿]/, ja: /[가-힣电脑设开关连这显应过请]/, 'zh-Hans': /[가-힣ぁ-んァ-ヶ電腦設開關連這顯應過請]/, 'zh-Hant': /[가-힣ぁ-んァ-ヶ电脑设开关连这显应过请]/ };
  for (const [lang, dict] of Object.entries(dicts)) {
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(dicts.en).sort(), lang);
    for (const [k, v] of Object.entries(dict)) {
      const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      assert.equal(holes(v), holes(dicts.en[k]), `${lang} ${k}`);
      assert.doesNotMatch(v, foreign[lang], `${lang} ${k}`);
      if (lang === 'en' || k === 'app') continue;
      if (v !== 'OK') assert.match(v, own[lang], `${lang} ${k}`);
      assert.doesNotMatch(v.replace(names, ''), /[a-z]{2,}/i, `${lang} ${k}: only names and keys are left in English`);
    }
  }
  for (const [k, v] of Object.entries(dicts.ko)) {
    assert.doesNotMatch(v, /호스트|데스크톱|상대|활성화|액세스|인터페이스|니다|십시오|\([이가은는을를으]\)/, k);
    // A name that is put in may end in any letter. The app's own name and the letter M are always the same.
    assert.doesNotMatch(v, /\{(?!app\}|k\})\w+\}(은|는|이|가|을|를|와|과|로|으로)(?![가-힣])/, k);
  }
  const code = ['main.js', 'ui/shell.js', 'ui/index.html'].map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')).join('\n');
  for (const [, k] of code.matchAll(/\bt\('(\w+)'\s*[,)]|data-t="(\w+)"/g)) if (k) assert.ok(k in dicts.ko, `the code asks for ${k}`);
  for (const k of Object.keys(dicts.ko)) if (!/^layout\d/.test(k)) assert.match(code, new RegExp(`\\b${k.replace(/Sub$/, '')}\\b`), `${k} is used`);
  assert.doesNotMatch(code, /\{ role: '\w+' \}/, 'menu entries have our words');
  const seen = (setting, system) => pickLang(setting, normalizeLanguage(system));
  assert.deepEqual(['ko-KR', 'ja', 'zh-CN', 'zh-TW', 'zh-HK', 'de', '', undefined].map((l) => seen('auto', l)), ['ko', 'ja', 'zh-Hans', 'zh-Hant', 'zh-Hant', 'en', 'en', 'en']);
  assert.deepEqual([seen('en', 'ko'), seen('ja', 'ko'), pickLang('auto', undefined), pickLang('constructor')], ['en', 'ja', 'en', 'en']);
  const installer = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8');
  const said = Object.groupBy(installer.matchAll(/LangString (\w+) (\d+)/g), (m) => m[2]);
  assert.deepEqual(Object.keys(said), ['1028', '1041', '1042', '2052']);
  for (const l of Object.values(said)) assert.deepEqual(l.map((m) => m[1]), said[1042].map((m) => m[1]), 'the installer says the same in each');
  assert.equal(translator('en')('openMonitors', { n: 2 }), 'Show all 2 monitors');
});

test('update manifest: only our signature opens it', async () => {
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { openManifest } = await import('../src/update.js');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
  const body = JSON.stringify({ version: '3.0.0', notes: '한글', platforms: {} }).slice(0, -1);
  const good = `${body},"signature":"${sign(null, Buffer.from(body), privateKey).toString('base64')}"}\n`;
  assert.equal(openManifest(good, raw).version, '3.0.0');
  const { updateKey } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.throws(() => openManifest(good, updateKey), /bad signature/, 'signed by someone else');
  const shared = new URL('../../shared/update_trust.h', import.meta.url);
  if (existsSync(shared)) assert.equal(updateKey, /PUBLIC_KEY_B64 "([^"]+)"/.exec(readFileSync(shared, 'utf8'))[1], 'the key the hosts trust');
  assert.throws(() => openManifest(good.replace('3.0.0', '9.0.0'), raw), /bad signature/);
  assert.throws(() => openManifest('{"version":"3.0.0"}', raw), /bad signature/);
});

test('no other program can take the place of the tailscale command', { skip: process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ts-'));
  const bin = path.join(dir, 'other');
  writeFileSync(bin, `#!/bin/sh\ntouch '${dir}/ran'\n`, { mode: 0o755 });
  process.env.TAILREMOTE_VIEWER_TAILSCALE = bin;
  try { await readTailscale(); } finally { delete process.env.TAILREMOTE_VIEWER_TAILSCALE; }
  assert.ok(!existsSync(path.join(dir, 'ran')));
  rmSync(dir, { recursive: true });
});
