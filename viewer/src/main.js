import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, net, powerMonitor, screen, session, shell, WebContentsView } from 'electron';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { rmSync } from 'original-fs'; // Electron's own fs takes the app.asar inside a bundle for a folder
import { loadBundle, onlyInsideAnswers, onlyInterface } from './assets.js';
import { Capture } from './capture.js';
import * as G from './guard.js';
import { KeyRouter, chord } from './keyrouter.js';
import * as L from './layout.js';
import { LANGUAGES, pickLang, translator } from './strings.js';
import { allInside, probe, readTailscale } from './tailnet.js';
import { Tile } from './tile.js';
import * as U from './update.js';

const HERE = import.meta.dirname;
const mac = process.platform === 'darwin';
const win32 = process.platform === 'win32';
const wayland = process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || (!process.env.DISPLAY && Boolean(process.env.WAYLAND_DISPLAY)));
const resource = (packed, dev) => (app.isPackaged ? path.join(process.resourcesPath, packed) : path.join(HERE, '..', dev));
const PACKAGE = JSON.parse(readFileSync(path.join(HERE, '../package.json'), 'utf8'));
const helperName = win32 ? 'keyhelper.exe' : 'keyhelper';
const helperDir = `${{ darwin: 'mac', win32: 'win' }[process.platform] ?? 'linux'}-${process.arch}`;
// It works with the Accessibility permission of this app: a packaged one starts no other program in its place.
const HELPER = (!app.isPackaged && process.env.TAILREMOTE_VIEWER_KEYHELPER) || resource(path.join('native', helperName), path.join('native/out', helperDir, helperName));
const BUNDLE = loadBundle((!app.isPackaged && process.env.TAILREMOTE_VIEWER_WEB) || resource('web', '../web'));
const SHELL_PAGE = pathToFileURL(path.join(HERE, 'ui/index.html'));
const TOP = 46;
const HEAD = 30;
const NOTICE = 44;
const NARROW = 900; // as in shell.css
const MENU_BAR = 52; // menu bar (24) and the title bar macOS slides in below it (28), as measured on macOS 15

app.setName('Lance Remote Viewer');
// Settings, sign-ins and arrangements stay where the app kept them under its name up to 2.5.105.
if (path.basename(app.getPath('userData')) === 'Lance Remote Viewer') app.setPath('userData', path.join(app.getPath('appData'), 'Lance Version Viewer'));
if (win32) app.setAppUserModelId('com.dawunjung.tailremote.viewer');
// Without this every connection announces throw-away .local names on the network, for which macOS
// asks a permission. Our hosts are reached over the tailnet, where such names do not resolve.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
// Through these any program on this computer could see the remote screens and what is typed there.
if (app.isPackaged && !PACKAGE.debugPort && ['remote-debugging-port', 'remote-debugging-pipe'].some((s) => app.commandLine.hasSwitch(s))) app.exit(1);
if (!app.requestSingleInstanceLock()) app.exit(0);

// --- Saved settings and workspace -------------------------------------------------------

const DEFAULTS = {
  keymap: 'smart', capsHangul: false, capture: true, lang: 'auto', theme: 'system', hideAccess: false, autoUpdate: true, manual: [],
};
const VALID = {
  keymap: (v) => ['smart', 'swap', 'raw'].includes(v), lang: (v) => v === 'auto' || Object.hasOwn(LANGUAGES, v),
  theme: (v) => ['system', 'light', 'dark'].includes(v), manual: (v) => Array.isArray(v) && v.length < 100 && v.every(G.isHost),
};
const validSetting = (k, v) => k in DEFAULTS && (VALID[k]?.(v) ?? typeof v === typeof DEFAULTS[k]);
const file = (name) => path.join(app.getPath('userData'), name);
const readJson = (name) => { try { return JSON.parse(readFileSync(file(name), 'utf8')) ?? {}; } catch { return {}; } };
function writeJson(name, data) {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(file(name + '.new'), JSON.stringify(data), { mode: 0o600 });
    renameSync(file(name + '.new'), file(name));
  } catch (e) { console.error('save failed', e.message); }
}

let settings = { ...DEFAULTS };
let tabs = []; // {id, name, root, max, active}
let page = 'home'; // 'home' | 'settings' | tab id
const tiles = new Map(); // place id -> Tile
let net_ = { state: 'searching', suffix: '', self: null, computers: [] };
let hostHere = 'none'; // none | installed | running
let update = { phase: 'idle', version: '', notes: '' };
let toast = null;
let badHost = ''; // what was typed and is no name of a computer
let undo = null; // how things were before something was closed, while the message about it is there
let closedAt = 0;
let win;
let hover = false;
let capture;
const router = new KeyRouter();
let menusOpen = 0;
let quitting = false;
let t = translator('en');
/** The page's own texts: a host names some monitors in English only ("Virtual Display"), and the page knows them. */
let texts;
const monitorName = (name) => texts.localizeDisplayName(name);
const lang = () => pickLang(settings.lang, texts?.normalizeLanguage(app.getLocale()));

const tabOf = (id) => tabs.find((x) => L.leaves(x.root).some((l) => l.id === id));
const tab = () => tabs.find((x) => x.id === page);
const leafOf = (id) => { const x = tabOf(id); return x && L.leaves(x.root).find((l) => l.id === id); };

function reviveTile(v) {
  if (!v || !G.isHost(v.host) || !G.isDisplay(v.display)) return null;
  return { host: v.host, name: G.text(v.name) || v.host.split('.')[0], display: v.display, displayName: G.text(v.displayName), own: reviveOwn(v.own) };
}
/** Where a screen had its own window, and whether it still has: `out`. */
const reviveOwn = (o) => (isBox(o) ? { x: o.x, y: o.y, width: o.width, height: o.height, full: o.full === true, out: o.out === true } : undefined);
const isBox = (b) => Boolean(b) && [b.x, b.y, b.width, b.height].every(Number.isInteger);
/** Enough of its title bar is on a monitor to take hold of it. */
const onScreen = (b) => isBox(b) && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);

const filled = (root) => L.leaves(root).some((l) => l.tile);
function restore() {
  for (const [k, v] of Object.entries(readJson('settings.json'))) if (validSetting(k, v)) settings[k] = v;
  const saved = readJson('workspace.json');
  for (const s of Array.isArray(saved.tabs) ? saved.tabs.slice(0, 30) : []) {
    const root = L.revive(s?.root, reviveTile);
    if (!root || !filled(root)) continue;
    const all = L.leaves(root);
    tabs.push({ id: L.leaf().id, name: '', root, max: all[s.max]?.id ?? null, active: (all[s.active] ?? all[0]).id });
  }
  page = tabs[saved.current]?.id ?? 'home';
  return saved.bounds;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow() {
  clearTimeout(saveTimer);
  const kept = tabs.filter((x) => filled(x.root));
  writeJson('workspace.json', {
    tabs: kept.map(({ root, max, active, watch: all }) => { const ids = L.leaves(root).map((l) => l.id); return { root, watch: all || undefined, max: ids.indexOf(max), active: ids.indexOf(active) }; }), current: kept.findIndex((x) => x.id === page),
    bounds: win && !win.isDestroyed() ? { ...win.getNormalBounds(), max: win.isMaximized() } : undefined,
  });
}

// --- Layout and drawing -----------------------------------------------------------------

const visiblePlaces = (x) => {
  const all = L.leaves(x.root);
  const only = all.find((l) => l.id === x.max) ?? all.find((l) => tiles.get(l.id)?.htmlFull && !tiles.get(l.id).popout);
  return only ? [only] : all;
};
const full = () => win.isFullScreen();
/** In full screen a bar comes for the pointer, or when the keyboard is sent there. */
const barShown = (w) => Boolean((w === win ? hover : w.hover) || kbOf(w).bar);
const topInset = () => (full() && barShown(win) ? TOP + menuBar() : full() && tab() ? 2 : TOP);
/** In full screen the menu bar and title bar of a Mac slide over the upper edge: our bar goes below them. */
const menuBar = () => (mac ? MENU_BAR : 0);
/** Accessibility was allowed to an older version: without an Apple certificate macOS takes the new one for another app. */
let access = '';
const accessLost = () => Boolean(access && access !== app.getVersion());
const noticeOn = () => Boolean(tab() && mac && capture?.refused && settings.capture && !settings.hideAccess && !full());

function geometry() {
  const x = tab();
  const [w, h] = win.getContentSize();
  if (!x) return { slots: [], dividers: [] };
  const top = topInset() + (noticeOn() ? NOTICE + (w <= NARROW ? 22 : 0) : 0);
  const pad = full() ? 0 : 6;
  const box = { x: pad, y: top + (full() ? 0 : 2), w: Math.max(0, w - pad * 2), h: Math.max(0, h - top - pad - (full() ? 0 : 2)) };
  const places = visiblePlaces(x);
  if (places.length === 1) return { slots: [{ id: places[0].id, ...box }], dividers: [] };
  return L.rects(x.root, box);
}

/** Put every view where it belongs and tell the shell page what to draw. */
function render() {
  if (quitting || !win || win.isDestroyed()) return;
  if (undo && (tabs.length !== undo.now.length || tabs.some((x, i) => x.root !== undo.now[i]))) toast = undo = null;
  const { slots, dividers } = geometry();
  const bare = full() && slots.length === 1 && !barShown(win);
  const head = bare ? 0 : HEAD;
  for (const s of slots) {
    const place = leafOf(s.id);
    if (place.tile && !tiles.has(s.id)) openTile(s.id, place.tile);
  }
  for (const [id, tile] of tiles) {
    if (tile.popout) { layoutPopout(tile); tile.setActive(true); continue; }
    const s = slots.find((r) => r.id === id);
    if (s) tile.view.setBounds({ x: s.x + 1, y: s.y + head, width: Math.max(0, s.w - 2), height: Math.max(0, s.h - head - 1) });
    tile.view.setBorderRadius(bare ? 0 : 8);
    tile.view.setVisible(Boolean(s) && !tile.silent);
    tile.setActive(id === tab()?.active);
  }
  if (!toast || !slots.length) note?.setVisible(false);
  mixSound(slots);
  const active = tab()?.active;
  win.webContents.send('shell:state', {
    lang: lang(), bar: kbOf(win).bar, here: Boolean(kbOf(win).bar || (active && (tiles.get(active)?.popout ?? !tiles.has(active)))), name: app.name, platform: process.platform, mac, full: full(), page, settings,
    login: opensAtLogin(), version: app.getVersion(), wayland, notice: noticeOn(), accessLost: accessLost(), bare, top: topInset(),
    keys: { capture: settings.capture, able: capture?.trusted ?? false, refused: capture?.refused ?? false },
    net: { ...net_, computers: net_.computers.map((c) => ({ ...c, placed: canPlace(c), displays: c.displays.map((d) => ({ ...d, name: monitorName(d.name) })) })) }, hostHere, update, toast, undo: Boolean(undo),
    tabs: tabs.map((x) => ({ id: x.id, name: tabName(x), n: L.leaves(x.root).filter((l) => l.tile).length })),
    slots: slots.map((s) => ({ ...s, ...describe(s.id), active: s.id === active, max: tab().max === s.id })), dividers,
    several: tab() ? L.leaves(tab().root).length > 1 : false, layout: tab() && shownLayout(tab()), badHost,
  });
  save();
}

const describe = (id) => {
  const place = leafOf(id);
  const tile = tiles.get(id);
  if (!place?.tile) return { empty: true };
  const { host, name, display, displayName } = tile?.info ?? place.tile;
  return { host, name, display, displayName: monitorName(displayName), phase: tile?.phase ?? 'connecting', silent: tile?.silent ?? false, out: Boolean(tile?.popout), muted: quietTile(tile), watching: tile?.watching ?? false, displays: tile?.displays.length ?? 0 };
};
const quietTile = (tile) => Boolean(tile?.muted || tile?.sound === false);
const tabName = (x) => [...new Set(L.leaves(x.root).filter((l) => l.tile).map((l) => l.tile.name))].join(' · ') || t('newTab');
const shownLayout = (x) => (x.max ? '1' : layoutName(x.root));
const layoutName = (root) => Object.keys(L.PRESETS).find((k) => {
  const shape = (n) => (n.dir ? `${n.dir}(${shape(n.a)},${shape(n.b)})` : '.');
  return shape(L.PRESETS[k].build(Array(L.PRESETS[k].n).fill({}))) === shape(root);
});

/** Two screens of one computer play the same sound: only the one last used is heard. */
function mixSound(slots) {
  const heard = new Map();
  const shown = [...tiles.values()].filter((x) => x.popout || slots.some((s) => s.id === x.id));
  for (const x of shown.sort((a, b) => (b.used ?? 0) - (a.used ?? 0))) if (!heard.has(x.info.host)) heard.set(x.info.host, x);
  for (const x of tiles.values()) if (!x.wc.isDestroyed()) x.wc.setAudioMuted(x.muted || heard.get(x.info.host) !== x);
}

// --- Tiles ------------------------------------------------------------------------------

function openTile(id, info) {
  const tile = new Tile(id, info, BUNDLE, {
    change: (x) => {
      // All screens of this tab only watch: so does one that came later.
      if (x.bridge && !x.joined) { x.joined = true; if (tabOf(x.id)?.watch) x.call('setWatching', true, true); }
      updateCapture();
      render();
    },
    focus: (x) => { x.used = Date.now(); Object.assign(kbOf(windowOf(x)), { view: x, bar: 0 }); setActive(x.id, false); },
    input: onInput,
    full: (x, on) => {
      const w = windowOf(x);
      if (w.isFullScreen() !== on) w.setFullScreen(on);
      render();
    },
  });
  tile.used = Date.now();
  tiles.set(id, tile);
  win.contentView.addChildView(tile.view);
  // The second half of a double click on a closing button is not meant for the screen that comes to lie there.
  tile.wc.on('before-mouse-event', (e, m) => { if (m.clickCount > 1 && Date.now() - closedAt < 1000) e.preventDefault(); });
  if (info.own?.out) popOut(tile);
}

const closing = new Set(); // screens that are telling their computer that they end

function closeTile(id) {
  const tile = tiles.get(id);
  if (!tile) return;
  tiles.delete(id);
  for (const k of keyboards.values()) if (k.view === tile) k.view = null;
  if (tile.popout) { const w = tile.popout; tile.popout = null; w.contentView.removeChildView(tile.view); w.destroy(); }
  else if (!win.isDestroyed()) win.contentView.removeChildView(tile.view);
  const end = tile.destroy().finally(() => closing.delete(end));
  closing.add(end);
}

function setActive(id, focus = true) {
  const x = tabOf(id);
  if (!x) return;
  if (x.max && x.max !== id) x.max = id;
  x.active = id;
  const tile = tiles.get(id);
  if (focus && tile) {
    tile.popout?.focus();
    tile.wc.focus();
  }
  updateCapture();
  render();
}

const infoOf = (c, d) => ({ host: c.host, name: c.name, display: d.id, displayName: d.name });
const primary = (c) => c.displays.find((d) => d.primary) ?? c.displays[0];

const placeOf = ({ host, display }) => tabs.flatMap((x) => L.leaves(x.root)).find((l) => {
  const now = tiles.get(l.id)?.info ?? l.tile;
  // A phone has one screen, which is called main until its link is known.
  return now?.host === host && (now.display === display || G.isPhone(host));
});

/** A screen is open only once (a second view would end the first one's session), so asking for it
 *  again moves it, connection and all. Whoever asks says so with `sayMoved`. */
let moved = [];
function sayMoved() {
  if (moved.length) say(t('moved', { names: moved.join(', ') }));
  moved = [];
}
const screenName = ({ name, displayName }) => [name, monitorName(displayName)].filter(Boolean).join(' · ');
function take(info) {
  const place = placeOf(info);
  if (!place) return L.leaf(info);
  moved.push(screenName(info));
  const x = tabOf(place.id);
  bringBack(tiles.get(place.id));
  x.root = L.removeLeaf(x.root, place.id);
  if (!x.root) tabs.splice(tabs.indexOf(x), 1);
  else {
    if (x.max === place.id) x.max = null;
    if (x.active === place.id) x.active = L.leaves(x.root)[0].id;
  }
  return place;
}

function newTab(infos, places) {
  // All of them are together in one tab already: go there instead of taking that tab apart.
  const at = infos.map(placeOf).map((p) => p && tabOf(p.id));
  // Asked for as on the desk, they leave the others in that tab behind.
  if (at[0] && at.every((x) => x === at[0]) && (!places || L.leaves(at[0].root).filter((l) => l.tile).length === infos.length)) {
    const here = infos.map(placeOf);
    if (places) at[0].root = L.likeMonitors(places, here) ?? at[0].root;
    at[0].max = null;
    if (!leafOf(at[0].active)) at[0].active = here[0].id;
    go(at[0].id);
    return places ? undefined : say(t('already'));
  }
  const cells = infos.map(take);
  const root = (places && L.likeMonitors(places, cells)) ?? (cells.length ? L.applyPreset(cells.reduce((a, b) => ({ dir: 'row', ratio: 0.5, a, b })), L.presetFor(cells.length)).root : L.leaf());
  const x = { id: L.leaf().id, root, max: null, active: L.leaves(root)[0].id };
  tabs.push(x);
  go(x.id);
  sayMoved();
}

function go(where) {
  page = where;
  render();
  const x = tab();
  if (x) { focusActive(x); lookAfter(); }
  else { win.webContents.focus(); if (where === 'home') refresh(); if (where === 'settings') checkHostHere(); }
}
const focusActive = (x) => (tiles.get(x.active) && !tiles.get(x.active).popout ? tiles.get(x.active).wc.focus() : win.webContents.focus());

function show(info) {
  const there = placeOf(info);
  if (!there) return newTab([info]);
  go(tabOf(there.id).id);
  setActive(there.id);
}

/** Show a screen next to what is already open, keeping the usual grid when there was one. */
function addBeside(info) {
  const x = tab() ?? tabs.at(-1);
  const there = placeOf(info);
  if (!x || (there && tabOf(there.id) === x)) { show(info); return there && say(t('already')); }
  const added = take(info);
  const all = L.leaves(x.root);
  const empty = all.find((l) => !l.tile);
  if (empty) x.root = L.putLeaf(x.root, empty.id, added);
  else if (all.length < 9 && layoutName(x.root)) x.root = L.applyPreset({ dir: 'row', ratio: 0.5, a: x.root, b: added }, L.presetFor(all.length + 1)).root;
  else x.root = L.splitLeaf(x.root, x.active, 'row', added);
  x.max = null;
  x.active = added.id;
  go(x.id);
  sayMoved();
}

function removePlace(id) {
  const x = tabOf(id);
  closeTile(id);
  x.root = L.removeLeaf(x.root, id);
  if (!x.root) return closeTab(x.id);
  if (x.max === id) x.max = null;
  if (x.active === id) x.active = L.leaves(x.root)[0].id;
  go(page);
}

function closeTab(id) {
  const i = tabs.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [x] = tabs.splice(i, 1);
  if (x.root) for (const l of L.leaves(x.root)) closeTile(l.id);
  go(page === id ? tabs[Math.min(i, tabs.length - 1)]?.id ?? 'home' : page);
}

/** What was closed by mistake comes back, as long as nothing else was changed since. Trees are never changed in place. */
const undoable = (close) => (id) => {
  const count = () => tabs.flatMap((x) => L.leaves(x.root)).filter((l) => l.tile).length;
  const was = { page, tabs: tabs.map((x) => ({ ...x })), n: count() };
  close(id);
  closedAt = Date.now();
  if (count() < was.n) say(t('closed'), { ...was, now: tabs.map((x) => x.root) });
};
function takeBack() {
  if (!undo) return;
  ({ tabs } = undo);
  const to = undo.page;
  toast = undo = null;
  go(to);
}

// --- Own windows for single screens ------------------------------------------------------

function windowOf(tile) { return tile.popout ?? win; }

const shellWindow = (options, mode) => {
  const w = new BrowserWindow({
    minWidth: 480, minHeight: 320, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181b' : '#f4f5f7',
    icon: process.platform === 'linux' ? path.join(HERE, 'ui/icon.png') : undefined, ...options,
    webPreferences: { preload: path.join(HERE, 'preload-shell.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  });
  w.webContents.on('will-frame-navigate', (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('focus', () => { kbOf(w).view = null; updateCapture(); });
  w.webContents.on('before-input-event', (e, input) => onInput(null, e, input, w));
  w.on('focus', () => { kbOf(w).front = true; updateCapture(); });
  w.on('blur', () => {
    kbOf(w).front = false;
    sawAlt(false);
    updateCapture();
    kbOf(w).view?.releaseAll();
  });
  w.on('closed', () => keyboards.delete(w));
  w.loadURL(`${SHELL_PAGE}?${mode}`);
  return w;
};

function popOut(tile, monitor) {
  if (!tile.popout) {
    const { own } = tile.info;
    const area = monitor?.bounds ?? win.getBounds();
    const w = shellWindow({
      ...(!monitor && onScreen(own) ? { x: own.x, y: own.y, width: own.width, height: own.height }
        : { x: area.x + 40, y: area.y + 40, width: Math.min(1280, area.width - 80), height: Math.min(800, area.height - 80) }),
      title: `${tile.info.name} · ${t('app')}`,
    }, 'popout');
    win.contentView.removeChildView(tile.view);
    tile.popout = w;
    w.contentView.addChildView(tile.view);
    kbOf(w).view = tile;
    w.hover = false;
    const keep = () => { if (tile.popout === w) { tile.info.own = { ...w.getNormalBounds(), full: w.isFullScreen(), out: true }; save(); } };
    for (const e of ['resize', 'enter-full-screen', 'leave-full-screen']) w.on(e, () => { layoutPopout(tile); keep(); });
    w.on('move', keep);
    keep();
    w.on('close', (e) => {
      if (quitting || tile.popout !== w) return;
      e.preventDefault();
      if (!byShortcut()) bringBack(tile);
    });
    w.webContents.on('did-finish-load', () => layoutPopout(tile));
    // One that comes back with the app, or with its tab, leaves the keyboard where it is.
    w.once('ready-to-show', () => { reveal(w, own?.out); if (!own?.out) tile.wc.focus(); else if (own.full) w.setFullScreen(true); });
  }
  if (monitor) {
    const w = tile.popout;
    const move = () => { if (w.isDestroyed()) return; w.setBounds({ ...monitor.workArea }); w.setFullScreen(true); };
    if (w.isFullScreen()) { w.once('leave-full-screen', () => setTimeout(move, 50)); w.setFullScreen(false); } else move();
  }
  render();
}

function bringBack(tile) {
  const w = tile?.popout;
  if (!w) return;
  tile.popout = null;
  Object.assign(tile.info.own, { out: false, full: false });
  w.contentView.removeChildView(tile.view);
  w.destroy();
  if (tabOf(tile.id)) { win.contentView.addChildView(tile.view); setActive(tile.id, tabOf(tile.id).id === page); }
  render();
}

function layoutPopout(tile) {
  const w = tile.popout;
  if (!w || w.isDestroyed()) return;
  const [width, height] = w.getContentSize();
  const top = !w.isFullScreen() ? 34 : !barShown(w) ? 2 : 34 + menuBar();
  tile.view.setBorderRadius(0);
  tile.view.setVisible(!tile.silent);
  tile.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  w.setTitle([tile.info.name, monitorName(tile.info.displayName), t('app')].filter(Boolean).join(' · '));
  w.webContents.send('shell:state', {
    popout: tile.id, lang: lang(), bar: kbOf(w).bar, here: Boolean(kbOf(w).bar), full: w.isFullScreen(), mac, top,
    keys: { capture: settings.capture, able: capture?.trusted ?? false, refused: capture?.refused ?? false }, tile: describe(tile.id),
  });
}

// --- Keyboard ----------------------------------------------------------------------------

const keyboards = new Map(); // window -> {front, view: Tile with the keyboard, or null for the shell page, bar: it was sent to the top bar}
const kbOf = (w) => { if (!keyboards.has(w)) keyboards.set(w, { front: false, view: null, bar: 0 }); return keyboards.get(w); };
let target = null; // the tile typing goes to right now

/** Shortcuts are meant for the remote computer, also while that one is away: they do nothing here. */
const keysAway = () => Boolean(target && settings.capture && !target.editing && !target.watching);

// On Linux the window manager takes Alt+F4, and only asks the window to close: then Alt is down, or was just now.
// Its release may go to the window manager and never come here, so it counts for a while only: the button of the window must work again.
let altUntil = 0;
const sawAlt = (down) => { altUntil = down ? Date.now() + 3000 : Math.min(altUntil, Date.now() + 500); };
const byShortcut = () => process.platform === 'linux' && keysAway() && Date.now() < altUntil;

function updateCapture() {
  const now = [...keyboards.values()].find((k) => k.front)?.view ?? null;
  if (now !== target) {
    target?.releaseAll();
    router.drop();
    target = now;
  }
  if (target && !target.wc.isDestroyed()) target.wc.setIgnoreMenuShortcuts(keysAway()); // Cmd+W, Cmd+Q, on Windows Alt+F4
  const was = capture.armed;
  capture.arm(keysAway() && target.bridge && target.phase === 'connected' && !menusOpen);
  if (was && !capture.armed) { target?.releaseAll(); router.drop(); }
  if (!was && capture.armed) router.reset();
}

/** Keys on their normal way into the page: only our own chords are taken out. */
function onInput(tile, e, input, w = windowOf(tile)) {
  sawAlt(/^Alt/.test(input.code) ? input.type === 'keyDown' : input.alt);
  if (input.type !== 'keyDown') return;
  const act = chord(input.code, { shiftKey: input.shift, ctrlKey: input.control, altKey: input.alt, metaKey: input.meta });
  if (!act) return;
  e.preventDefault();
  tile?.releaseAll();
  if (!input.isAutoRepeat) doAct(act, w);
}

function onKey(key) {
  if (/^Alt/.test(key.code)) sawAlt(key.down);
  const { first = [], send, act } = router.route(key);
  if (send) for (const k of [...first, send]) target?.call('nativeKey', k);
  if (act) { target?.releaseAll(); doAct(act); }
}

let bars = 0;
const screenIn = (w) => (w === win ? tiles.get(tab()?.active) : [...tiles.values()].find((x) => x.popout === w));
/** The keyboard goes from a screen to the top bar, and from there to the toolbar of the page. */
function toBar(w) {
  const tile = screenIn(w);
  if (kbOf(w).bar && tile && windowOf(tile) === w) { tile.wc.focus(); return tile.call('focusToolbar'); }
  kbOf(w).bar = ++bars;
  w.webContents.focus();
  render();
}
function toScreen(w) {
  if (w !== win) screenIn(w)?.wc.focus();
  else if (tab()) focusActive(tab());
}
/** The escape chord: what a person needs to know who has no other way to the buttons than the keyboard. */
function toggleCapture(on = !settings.capture) {
  change('capture', on);
  // What closes a window goes on to the page, which sends it away. Only on Linux the window manager is first with Alt+F4.
  const [here, there] = mac ? ['⌘Tab, ⌘Space', '⌘Q, ⌘W, ⌘M'] : win32 ? ['Alt+Tab, Win', 'Alt+F4, Ctrl+W'] : ['Alt+Tab, Alt+F4, Win', 'Ctrl+W, Ctrl+Q'];
  if (!on) say(t('freed', { here, there, k: mac ? '⌃⌥⇧M' : 'Ctrl+Alt+Shift+M' }));
}

function doAct({ do: what, to }, w = target ? windowOf(target) : win) {
  const x = w === win ? tab() : null;
  if (what === 'toggleCapture') return toggleCapture();
  if (what === 'bar') return toBar(w);
  if (what === 'fullscreen') return w.setFullScreen(!w.isFullScreen());
  if (what === 'nextTab') return tabs.length && go(tabs[(tabs.findIndex((y) => y.id === page) + 1) % tabs.length].id);
  if (!x) return;
  if (what === 'maximize') { x.max = x.max ? null : x.active; return setActive(x.active); }
  if (what === 'focus') {
    const [w, h] = win.getContentSize();
    const { slots } = L.rects(x.root, { x: 0, y: 0, w, h });
    const id = typeof to === 'number' ? slots[to - 1]?.id : L.neighbour(slots, x.active, to);
    if (id) setActive(id);
  }
}

// --- Finding computers -------------------------------------------------------------------

let refreshing = null;
let round = 0;
const inside = (name, from) => from.resolveHost(name).then((r) => hooks.allInside(r.endpoints), () => false);
const fetcher = async (url, o) => {
  if (!url.startsWith('https:') && !(await inside(new URL(url).hostname, session.defaultSession))) throw new Error('not in Tailscale');
  return net.fetch(url, { ...o, bypassCustomProtocolHandlers: true });
};

/** Search again; a search that is running goes on, unless the list itself has `changed`. */
function refresh(changed) {
  if (refreshing && changed !== true) return refreshing;
  const mine = ++round;
  return (refreshing = (async () => {
    const ts = await readTailscale();
    if (mine !== round) return;
    const known = new Map(net_.computers.map((c) => [c.host, c]));
    const seen = new Map(ts.peers.map((p) => [p.host, { ...p, manual: false }]));
    for (const host of settings.manual) if (!seen.has(host)) seen.set(host, { host, name: host.split('.')[0], os: '', online: true, manual: true });
    if (ts.self) seen.delete(ts.self.host);
    const list = [...seen.values()].map((c) => ({ ...c, up: c.online && !never(c) ? known.get(c.host)?.up ?? null : false, displays: known.get(c.host)?.displays ?? [] }));
    const listed = () => sort(list.filter((x) => !x.same));
    net_ = { state: ts.state, suffix: ts.suffix, self: ts.self && { name: ts.self.name }, computers: listed() };
    render();
    await Promise.all(list.filter((c) => c.online && !never(c)).map(async (c) => {
      const s = await probe(c.host, fetcher);
      Object.assign(c, s
        ? { up: true, name: s.name || c.name, os: s.platform || c.os, displays: s.displays, auth: s.auth, ask: s.ask, locked: s.locked, same: s.sameDevice }
        : { up: false });
      if (mine !== round) return;
      net_ = { ...net_, computers: listed() };
      render();
    }));
  })().catch((e) => console.error('refresh', e.message)).finally(() => { if (mine === round) refreshing = null; }));
}
/** No program can control one of these from outside. */
const never = (c) => c.os === 'ios' || c.os === 'tvos';
const rank = (c) => (c.up ? 0 : c.up === null ? 1 : never(c) ? 4 : c.online ? 2 : 3);
const sort = (list) => [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, lang(), { numeric: true }));
const computer = (host) => net_.computers.find((c) => c.host === host && c.up);
/** Every computer on view is asked now and then, once for all its screens: is it back, and are the monitors
 *  there? A host may let the picture of an unplugged one just stand still, and tells nobody. */
async function lookAfter() {
  const shown = [...tiles.values()].filter((x) => x.bridge && x.view.getVisible());
  const remote = session.fromPartition('persist:remote');
  await Promise.all([...new Set(shown.map((x) => x.info.host))].map(async (host) => {
    const s = await probe(host, (url, o) => remote.fetch(url, { ...o, credentials: 'include' })); // it may ask for a code
    if (!s) return;
    for (const x of shown.filter((y) => y.info.host === host)) {
      const there = !s.displays.length || x.info.display === 'main' || s.displays.some((d) => d.id === x.info.display);
      if (x.phase === (there ? 'failed' : 'connected')) x.call('nudge', there ? 'back' : 'displays');
    }
  }));
}
/** A computer that asks for a code first shows its displays only afterwards; any id opens the main one. */
const screensOf = (c) => (c.displays.length ? c.displays : [{ id: 'main', name: '' }]);

// --- This computer as a host -------------------------------------------------------------

// A Mac host that updated itself keeps the file name it was installed with.
const HOST_PATHS = mac ? ['Lance Remote.app', 'Lance Version.app'].flatMap((name) => [path.join('/Applications', name), path.join(app.getPath('home'), 'Applications', name)])
  : win32 ? [path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Lance Remote')] : ['/usr/bin/lance-remote'];

async function checkHostHere() {
  const ts = await readTailscale();
  const s = ts.self && await probe(ts.self.host, fetcher);
  hostHere = s ? 'running' : HOST_PATHS.some(existsSync) ? 'installed' : 'none';
  render();
}

function openHost() {
  const p = HOST_PATHS.find(existsSync);
  if (mac && p) shell.openPath(p);
  else if (win32 && p) shell.openPath(path.join(p, 'LanceRemote.exe'));
  else if (p) spawn(p, ['panel'], { detached: true, stdio: 'ignore' }).unref();
}

const isRpm = () => ['/etc/redhat-release', '/etc/fedora-release', '/etc/SuSE-release', '/usr/bin/zypper'].some(existsSync);
const me = () => ({ platform: process.platform, arch: process.arch, appImage: Boolean(process.env.APPIMAGE), rpm: isRpm() });

/** Keep a verified download in the Downloads folder and return its path. */
async function fetchPackage(pkg) {
  const data = await U.download(pkg, fetcher);
  const dest = path.join(app.getPath('downloads'), pkg.file);
  writeFileSync(dest, data);
  return dest;
}

async function installHost() {
  try {
    const pkg = U.pick(await U.readManifest(fetcher, hooks.updateKey), U.hostKeys(me()), lang());
    if (!pkg) return void shell.openExternal(`${U.REPO}/releases/latest`);
    say(t('upLoading'));
    await shell.openPath(await fetchPackage(pkg));
  } catch { say(t('dlFailed')); }
}

// --- Updates of this app -----------------------------------------------------------------

let package_ = null;
const setUpdate = (phase, pkg = update) => { update = { phase, version: pkg.version, notes: pkg.notes }; render(); };

/** This app's bundle on a Mac, if it may replace itself there (not from a disk image or a shared folder). */
const bundle = () => {
  if (!mac || !app.isPackaged) return null;
  const dir = path.resolve(process.execPath, '../../..');
  try { accessSync(path.dirname(dir), constants.W_OK); return dir; } catch { return null; }
};
const beside = (name) => path.join(path.dirname(bundle()), `.lance-remote-viewer-${name}.app`);
const selfInstalls = () => win32 || Boolean(process.env.APPIMAGE || bundle());
const run = promisify(execFile);

/** Copy the app out of a disk image to a place next to the running one. */
async function unpack(dmg, dest) {
  rmSync(dest, { recursive: true, force: true });
  const mount = mkdtempSync(path.join(os.tmpdir(), 'lance-remote-'));
  await run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mount]);
  try { await run('/usr/bin/ditto', [path.join(mount, 'Lance Remote Viewer.app'), dest]); } finally {
    await run('/usr/bin/hdiutil', ['detach', mount, '-force']).catch(() => {});
    rmSync(mount, { recursive: true, force: true });
  }
}

/** macOS ties the Accessibility permission to the certificate: an app signed with another one would lose it. */
const checkSignature = (dir) => run('/usr/bin/codesign', ['--verify', '--deep', '--strict',
  ...(PACKAGE.macCertificate ? [`-R=identifier "com.dawunjung.tailremote.viewer" and certificate leaf = H"${PACKAGE.macCertificate}"`] : []), dir]);

/** A file that came over the network is marked as on any other way, so that the system asks before it runs. */
function markForeign(f) {
  if (mac) execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0083;${Math.floor(Date.now() / 1000).toString(16)};${app.name};`, f], () => {});
  else if (win32) try { writeFileSync(`${f}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n'); } catch { /* not NTFS */ }
}

function clearOldUpdate() {
  for (const p of [file('update'), ...(bundle() ? [beside('new')] : [])]) {
    try { rmSync(p, { recursive: true, force: true }); } catch { /* the Windows installer may still be closing */ }
  }
}

async function checkUpdate(asked) {
  if (['loading', 'ready', 'opened'].includes(update.phase)) return;
  if (asked) setUpdate('checking');
  try {
    const pkg = U.pick(await U.readManifest(fetcher, hooks.updateKey), [U.viewerKey(me())], lang());
    if (!pkg) throw new Error('nothing for this computer');
    if (!U.newer(pkg.version, app.getVersion())) return setUpdate(asked ? 'latest' : 'idle');
    package_ = pkg;
    setUpdate('found', pkg);
    if (selfInstalls() && settings.autoUpdate) await getUpdate();
  } catch { setUpdate(asked ? 'error' : 'idle'); }
}

let ready = null;
let installer = null;
async function getUpdate() {
  if (!package_ || update.phase === 'loading') return;
  setUpdate('loading');
  try {
    if (selfInstalls()) {
      const dir = file('update');
      mkdirSync(dir, { recursive: true });
      const data = await U.download(package_, fetcher);
      // The new AppImage is written next to the old one so that the swap is a single rename.
      installer = process.env.APPIMAGE ? `${process.env.APPIMAGE}.new` : path.join(dir, package_.file);
      writeFileSync(installer, data, { mode: 0o755 });
      ready = bundle() ? beside('new') : installer;
      if (bundle()) { await unpack(installer, ready); await checkSignature(ready); }
      setUpdate('ready');
    } else {
      await shell.openPath(await fetchPackage(package_));
      setUpdate('opened');
    }
  } catch {
    ready = null;
    if (bundle()) rmSync(beside('new'), { recursive: true, force: true });
    setUpdate('failed');
  }
}

/** Put the new version in place. With `again` it starts at once, otherwise the next time the app is opened. */
function applyUpdate(again = true) {
  if (!ready || update.phase !== 'ready') return;
  if (win32) spawn(ready, ['--updated', '/S', ...(again ? ['--force-run'] : [])], { detached: true, stdio: 'ignore' }).unref();
  else if (bundle()) {
    try { execFileSync(HELPER, ['swap', ready, bundle()]); } catch {
      // macOS may forbid an app to change what is in Applications: then the person does it.
      if (!again) return;
      shell.openPath(installer);
      return setUpdate('opened');
    }
    if (again) app.relaunch();
  } else {
    renameSync(ready, process.env.APPIMAGE);
    if (again) hooks.startAgain(process.env.APPIMAGE);
  }
  ready = null;
  if (again) app.quit();
}

/** Nobody is at the computer and no remote screen is open: the new version takes over by itself, quietly. */
function updateWhenIdle() {
  if (!ready || !settings.autoUpdate || tiles.size || powerMonitor.getSystemIdleTime() < 300) return;
  writeJson('state.json', { access, quiet: true });
  applyUpdate();
}
let turningOff = false; // the computer itself: no moment to change a program

// --- Menus and messages ------------------------------------------------------------------

let note;
/** Over remote screens nothing of the shell page is seen: there a view of its own lies where the page put the message. */
function toastAt(x, y, width, height) {
  if (!toast || !tab()) return;
  if (!note) {
    note = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, focusOnNavigation: false } });
    note.setBorderRadius(12);
    note.webContents.on('focus', () => { if (undo) return takeBack(); toast = null; toScreen(win); render(); }); // a click takes it away
    note.webContents.loadFile(path.join(HERE, 'ui/toast.html'));
  }
  note.webContents.executeJavaScript(`document.documentElement.lang = '${lang()}'; document.body.textContent = ${JSON.stringify(toast)}; if (${Boolean(undo)}) document.body.append(Object.assign(document.createElement('b'), { className: 'undo', textContent: ${JSON.stringify(t('undo'))} })); 0`).catch(() => {});
  note.setBounds({ x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height) });
  win.contentView.addChildView(note);
  note.setVisible(true);
}

let toastTimer;
function say(message, back = null) {
  toast = message;
  undo = back;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast = undo = null; render(); }, back ? 10000 : 6000);
  render();
}

/** Native menus lie above the remote screens; keys belong to the menu while it is open. */
function popup(items, w, x, y) {
  menusOpen++;
  updateCapture();
  Menu.buildFromTemplate(items).popup({ window: w, x: Math.round(x), y: Math.round(y), callback: () => { menusOpen--; updateCapture(); } });
}

/** Every monitor of a computer, as they stand on its desk. */
function openPlaced(host) {
  const c = computer(host);
  const all = screensOf(c).slice(0, 9);
  newTab(all.map((d) => infoOf(c, d)), all.map((d) => d.place));
}
const canPlace = (c) => c?.displays.length > 1 && Boolean(L.likeMonitors(c.displays.slice(0, 9).map((d) => d.place), c.displays));

const hereTiles = () => (tab() ? L.leaves(tab().root).map((l) => tiles.get(l.id)).filter((y) => y?.bridge) : []);
const allWatching = () => hereTiles().length > 0 && hereTiles().every((y) => y.watching);

const layoutMenu = (x, y) => tab() && popup([...Object.keys(L.PRESETS).sort((a, b) => parseInt(a) - parseInt(b)).map((k) => ({
  label: t('layout' + k), type: 'checkbox', checked: shownLayout(tab()) === k, click: () => COMMANDS.layout[1](k),
})), ...(canPlace(computer(tiles.get(tab().active)?.info.host)) ? [{ type: 'separator' }, { label: t('openPlaced'), click: () => openPlaced(tiles.get(tab().active).info.host) }] : []),
  { type: 'separator' }, { label: t('watchAll'), type: 'checkbox', checked: allWatching(), enabled: hereTiles().length > 0, click: () => { const on = tab().watch = !allWatching(); for (const y of hereTiles()) y.call('setWatching', on, true); } }], win, x, y);

function watch(id) {
  const tile = tiles.get(id);
  if (tile.watching && tabOf(id)) tabOf(id).watch = false;
  tile.call('setWatching', !tile.watching);
}

function tileMenu(id, left, top) {
  const tile = tiles.get(id);
  if (!tile) return;
  const x = tabOf(id);
  const w = windowOf(tile);
  const here = screen.getDisplayMatching(w.getBounds()).id;
  popup([
    ...(tile.displays.some((d) => d.id !== tile.info.display) ? [{
      label: t('switchDisplay'),
      submenu: tile.displays.map((d, i) => ({
        label: `${monitorName(d.name) || t('monitorN', { n: i + 1 })}${d.width ? `  ${d.width}×${d.height}` : ''}`, type: 'radio', checked: d.id === tile.info.display, click: () => tile.showDisplay(d.id),
      })),
    }] : []),
    { label: t('reload'), click: () => tile.reload() },
    { label: t('watch'), type: 'checkbox', checked: tile.watching, enabled: tile.bridge, click: () => watch(id) },
    { type: 'separator' },
    ...(tile.popout ? [{ label: t('back'), click: () => bringBack(tile) }] : [
      { label: x.max === id ? t('restore') : t('maximize'), click: () => { x.max = x.max === id ? null : id; setActive(id); } },
      { label: t('splitRight'), click: () => { x.root = L.splitLeaf(x.root, id, 'row'); x.max = null; render(); } },
      { label: t('splitDown'), click: () => { x.root = L.splitLeaf(x.root, id, 'col'); x.max = null; render(); } },
      { label: t('popout'), click: () => popOut(tile) },
    ]),
    {
      label: t('toMonitor'),
      submenu: screen.getAllDisplays().map((d, i) => ({
        label: `${monitorName(d.label) || t('monitorN', { n: i + 1 })}  ${d.size.width}×${d.size.height}${d.id === here ? ` (${t('current')})` : ''}`, click: () => popOut(tile, d),
      })),
    },
    { type: 'separator' },
    { label: t('closeTile'), click: () => COMMANDS.closePlace[1](id) },
  ], w, left, top);
}

function appMenu() {
  if (!mac) return Menu.setApplicationMenu(null);
  // Electron names its roles in English only.
  const own = (role, key = role) => ({ role, label: t(key, { app: app.name }) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [own('about'), { label: t('check'), click: () => { go('settings'); checkUpdate(true); } }, { label: t('settings'), accelerator: 'Cmd+,', click: () => go('settings') }, { type: 'separator' }, own('hide'), own('hideOthers'), { type: 'separator' }, own('quit')] },
    { label: t('edit'), submenu: [own('undo', 'undoEdit'), own('redo', 'redoEdit'), { type: 'separator' }, own('cut'), own('copy'), own('paste'), own('selectAll')] },
    // No "Close" here: ⌘W is typed for the remote computer, and here it would end every connection.
    { label: t('window'), role: 'window', submenu: [own('minimize'), own('togglefullscreen', 'fullscreen')] },
  ]));
}

function change(key, value) {
  if (!validSetting(key, value)) return;
  settings[key] = value;
  writeJson('settings.json', settings);
  if (key === 'theme') nativeTheme.themeSource = value;
  if (key === 'lang') { t = translator(lang()); appMenu(); texts.setLocale(lang()).then(render); }
  if (['keymap', 'capsHangul', 'lang'].includes(key)) for (const x of tiles.values()) x.call('setSettings', bridgeSettings());
  if (key === 'capture') updateCapture();
  render();
}
const bridgeSettings = () => ({ keymap: settings.keymap, capsHangul: settings.capsHangul, lang: lang() });

// --- What the shell page may ask for -----------------------------------------------------

const is = {
  place: (v) => Boolean(typeof v === 'string' && leafOf(v)), tile: (v) => tiles.has(v), tab: (v) => tabs.some((x) => x.id === v),
  num: Number.isFinite, bool: (v) => typeof v === 'boolean', str: (v) => typeof v === 'string' && v.length < 400,
  up: (v) => Boolean(typeof v === 'string' && computer(v)), preset: (v) => typeof v === 'string' && Object.hasOwn(L.PRESETS, v),
  goal: (v) => v === null || is.place(v), side: (v) => ['left', 'up', 'right', 'down'].includes(v),
  path: (v) => /^[ab]{0,12}$/.test(v), page: (v) => v === 'home' || v === 'settings' || is.tab(v), any: () => true,
};
const openInfo = (host, display) => {
  const c = computer(host);
  return infoOf(c, screensOf(c).find((d) => d.id === display) ?? primary({ displays: screensOf(c) }));
};
const COMMANDS = {
  go: [['page'], go],
  newTab: [[], () => newTab([])],
  closeTab: [['tab'], undoable(closeTab)],
  undo: [[], takeBack],
  open: [['up', 'str'], (host, display) => show(openInfo(host, display))],
  // As they stand on the desk where that is known. Together in a tab already, perhaps with others: that tab is shown as it is.
  openMonitors: [['up'], (host) => {
    const c = computer(host);
    const infos = screensOf(c).slice(0, 9).map((d) => infoOf(c, d));
    const at = infos.map((i) => tabOf(placeOf(i)?.id));
    if (canPlace(c) && !(at[0] && at.every((x) => x === at[0]))) openPlaced(host); else newTab(infos);
  }],
  openPlaced: [['up'], openPlaced],
  openAll: [[], () => newTab(net_.computers.filter((c) => c.up).flatMap((c) => screensOf(c).map((d) => infoOf(c, d))).slice(0, 9))],
  beside: [['up', 'str'], (host, display) => addBeside(openInfo(host, display))],
  fill: [['place', 'up', 'str'], (id, host, display) => {
    const x = tabOf(id);
    if (leafOf(id).tile) return;
    const there = placeOf(openInfo(host, display));
    if (there && tabOf(there.id) === x) { x.root = L.swapLeaves(x.root, id, there.id); setActive(there.id); return say(t('moved', { names: screenName(openInfo(host, display)) })); }
    const added = take(openInfo(host, display));
    x.root = L.putLeaf(x.root, id, added);
    render();
    setActive(added.id);
    sayMoved();
  }],
  layout: [['preset'], (key) => {
    const x = tab();
    if (!x) return;
    if (key === '1' && L.leaves(x.root).length > 1) { x.max = x.active; return setActive(x.active); }
    // Screens that had to make room before come back first.
    let room = L.PRESETS[key].n - L.leaves(x.root).filter((l) => l.tile).length;
    for (const id of x.spill ?? []) {
      const there = room > 0 && tabOf(id) !== x && leafOf(id)?.tile;
      if (there) { x.root = { dir: 'row', ratio: 0.5, a: x.root, b: take(there) }; room--; }
    }
    const { root, overflow } = L.applyPreset(x.root, key);
    x.root = root;
    x.spill = [...overflow.map((l) => l.id), ...(x.spill ?? [])];
    x.max = null;
    if (!L.leaves(root).some((l) => l.id === x.active)) x.active = L.leaves(root)[0].id;
    // Screens that do not fit move to a tab of their own instead of being closed.
    if (overflow.length) tabs.splice(tabs.indexOf(x) + 1, 0, { id: L.leaf().id, max: null, active: overflow[0].id, root: L.applyPreset(overflow.reduce((a, b) => ({ dir: 'row', ratio: 0.5, a, b })), L.presetFor(overflow.length)).root });
    if (overflow.length) say(t('overflow', { n: overflow.length }));
    sayMoved();
    render();
    focusActive(x);
  }],
  ratio: [['path', 'num'], (p, r) => { if (tab()) { tab().root = L.setRatio(tab().root, p, r); render(); } }],
  put: [['place', 'goal', 'side'], (id, to, side) => { const x = tabOf(id); if (!to || tabOf(to) === x) { x.root = L.moveLeaf(x.root, id, to, side); setActive(id); } }],
  swap: [['place', 'place'], (a, b) => { const x = tabOf(a); if (x === tabOf(b)) { x.root = L.swapLeaves(x.root, a, b); setActive(a); } }],
  focus: [['place'], (id) => setActive(id)],
  maximize: [['place'], (id) => { const x = tabOf(id); x.max = x.max ? null : id; setActive(id); }],
  closePlace: [['place'], undoable(removePlace)],
  popout: [['tile'], (id) => (tiles.get(id).popout ? bringBack(tiles.get(id)) : popOut(tiles.get(id)))],
  menu: [['tile', 'num', 'num'], tileMenu],
  layouts: [['num', 'num'], layoutMenu],
  toastAt: [['num', 'num', 'num', 'num'], toastAt],
  watch: [['tile'], watch],
  mute: [['tile'], (id) => {
    const tile = tiles.get(id);
    const on = quietTile(tile);
    if (on && tile.sound === false) tile.call('setSound', true);
    tile.muted = !on;
    tile.used = Date.now();
    render();
  }],
  refresh: [[], () => refresh()],
  reload: [['tile'], (id) => tiles.get(id).reload()],
  add: [['str'], (s) => {
    const host = G.parseHost(s, net_.suffix);
    badHost = host ? '' : s;
    if (!host) return render();
    if (settings.manual.includes(host) || net_.computers.some((c) => c.host === host)) say(t('addHave', { name: host.split('.')[0] }));
    const code = G.isPhone(host) && G.codeIn(s);
    if (code) session.fromPartition('persist:remote').cookies.set({ url: G.originOf(host), name: 'tr_auth', value: code, httpOnly: true, sameSite: 'strict', expirationDate: Date.now() / 1000 + 31536000 })
      .then(() => { for (const x of tiles.values()) if (x.info.host === host) x.reload(); }, () => {}); // it may be open already, asking for its link
    if (!settings.manual.includes(host)) change('manual', [...settings.manual, host]);
    refresh(true);
  }],
  forget: [['str'], (host) => { change('manual', settings.manual.filter((h) => h !== host)); refresh(true); }],
  set: [['str', 'any'], (k, v) => k !== 'manual' && change(k, v)],
  login: [['bool'], (on) => { setLogin(on); render(); }],
  capture: [[], () => change('capture', !settings.capture)],
  permission: [[], () => { capture.askPermission(); shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'); }],
  tailscale: [[], () => {
    if (net_.state === 'missing') return shell.openExternal('https://tailscale.com/download');
    if (mac) execFile('/usr/bin/open', ['-a', 'Tailscale'], () => {});
    else if (win32) shell.openPath(path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale-ipn.exe'));
    else shell.openExternal('https://tailscale.com/kb/1031/install-linux');
  }],
  hostInstall: [[], installHost],
  hostOpen: [[], openHost],
  source: [[], () => shell.openExternal(U.REPO)],
  // Ships with Electron: beside the program, on a Mac among its resources.
  chromium: [[], () => shell.openPath(path.join(mac && app.isPackaged ? process.resourcesPath : app.isPackaged ? path.dirname(process.execPath) : path.join(HERE, '../node_modules/electron/dist'), 'LICENSES.chromium.html'))],
  keyHelp: [[], () => { win.show(); win.focus(); go('settings'); }],
  checkUpdate: [[], () => checkUpdate(true)],
  getUpdate: [[], getUpdate],
  applyUpdate: [[], () => applyUpdate()],
  // Up there it is pressed by mistake easily, and every screen closes for a moment.
  askUpdate: [['num', 'num'], (x, y) => popup([{ label: t('upClose'), enabled: false }, { label: t('upRestart'), click: () => applyUpdate() }], win, x, y)],
};

// Linux has no login item API in Electron: use the desktop's own autostart folder.
const autostart = () => path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart/lance-remote-viewer.desktop');
const opensAtLogin = () => {
  if (process.platform !== 'linux') return app.getLoginItemSettings().openAtLogin;
  try { return !/^Hidden=true$/m.test(readFileSync(autostart(), 'utf8')); } catch { return false; }
};
function setLogin(on) {
  if (process.platform !== 'linux') return app.setLoginItemSettings({ openAtLogin: on });
  mkdirSync(path.dirname(autostart()), { recursive: true });
  writeFileSync(autostart(), `[Desktop Entry]\nType=Application\nName=Lance Remote Viewer\nExec="${process.env.APPIMAGE ?? process.execPath}"\nHidden=${!on}\n`);
}

function setHover(w, on) {
  if (w === win) { if (hover !== on) { hover = on; if (full()) render(); } } else if (w.hover !== on) { w.hover = on; render(); }
}
/** The menu bar of a Mac also takes the pointer's events at the upper edge, so its place is asked for instead. */
function watchEdge() {
  const at = screen.getCursorScreenPoint();
  for (const w of [win, ...[...tiles.values()].map((x) => x.popout)]) {
    if (!w || w.isDestroyed() || !w.isFullScreen()) continue;
    const b = w.getBounds();
    const [x, y] = [at.x - b.x, at.y - b.y];
    const shown = w === win ? hover : w.hover;
    setHover(w, w.isFocused() && x >= 0 && x < b.width && y < (shown ? (w === win ? TOP : 34) + MENU_BAR : 3));
  }
}

function listen() {
  ipcMain.on('shell:do', (e, name, ...args) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w || e.senderFrame !== e.sender.mainFrame || !e.senderFrame.url.startsWith(SHELL_PAGE.href)) return;
    if (name === 'ready') return w === win ? render() : [...tiles.values()].forEach((x) => x.popout === w && layoutPopout(x));
    if (name === 'hover' && is.bool(args[0])) return void (mac || setHover(w, args[0]));
    if (name === 'toScreen') return toScreen(w);
    if (name === 'full') return w.setFullScreen(!w.isFullScreen());
    const [types, fn] = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : [];
    if (fn && types.length === args.length && types.every((k, i) => is[k](args[i]))) fn(...args);
  });

  const tileFrom = (e) => { const x = [...tiles.values()].find((y) => y.wc === e.sender); return x && G.fromOwnPage(e, x.origin) ? x : null; };
  ipcMain.on('tile:settings', (e) => { e.returnValue = bridgeSettings(); });
  ipcMain.on('tile:state', (e, json) => {
    const x = tileFrom(e);
    if (!x || typeof json !== 'string' || json.length > 1e5) return;
    let s;
    try { s = G.parseViewerState(JSON.parse(json)); } catch { return; }
    if (s) x.report(s);
  });
  // Changed in the menu of a page. Only the screen in use may do that.
  ipcMain.on('tile:settings-changed', (e, keymap, capsHangul) => {
    if (!target || tileFrom(e) !== target) return;
    for (const [k, v] of Object.entries({ keymap, capsHangul })) if (v !== settings[k]) change(k, v);
  });
  ipcMain.on('tile:editing', (e, on) => { const x = tileFrom(e); if (x) { x.editing = on === true; updateCapture(); } });
  // The clipboard is open only to the screen in use.
  ipcMain.handle('tile:clipboard-read', (e) => { if (tileFrom(e) !== target || !target) throw new Error('not focused'); return clipboard.readText(); });
  ipcMain.handle('tile:clipboard-write', (e, s) => {
    if (tileFrom(e) !== target || !target) throw new Error('not focused');
    if (typeof s !== 'string' || s.length > 16 << 20) throw new TypeError('bad text');
    return clipboard.writeText(s);
  });
}

const FREE = new Set(['fullscreen', 'keyboardLock', 'local-network', 'local-network-access', 'loopback-network', 'screen-wake-lock', 'speaker-selection']);
const FOCUSED = new Set(['clipboard-read', 'clipboard-sanitized-write', 'pointerLock']);
function secureSession() {
  const allowed = (wc, permission) => {
    const x = [...tiles.values()].find((y) => y.wc === wc);
    return Boolean(x) && URL.parse(wc.getURL())?.origin === x.origin && (FREE.has(permission) || (FOCUSED.has(permission) && x === target));
  };
  const remote = session.fromPartition('persist:remote');
  onlyInterface(remote, BUNDLE, (name) => inside(name, remote));
  for (const s of [remote, session.defaultSession]) onlyInsideAnswers(s, (endpoints) => hooks.allInside(endpoints));
  remote.setPermissionRequestHandler((wc, permission, done) => done(allowed(wc, permission)));
  remote.setPermissionCheckHandler((wc, permission) => allowed(wc, permission));
  session.defaultSession.setPermissionRequestHandler((_wc, _p, done) => done(false));
  remote.on('will-download', (_e, item) => {
    const base = path.basename(item.getFilename()).normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/^\.+/, '') || 'file';
    const { name, ext } = path.parse(base);
    let dest = path.join(app.getPath('downloads'), base);
    for (let n = 2; existsSync(dest); n++) dest = path.join(app.getPath('downloads'), `${name} (${n})${ext}`);
    item.setSavePath(dest);
    item.once('done', (_x, state) => {
      if (state === 'completed') markForeign(dest);
      say(t(state === 'completed' ? 'saved' : 'saveFailed', { f: path.basename(dest) }));
    });
  });
}

// --- Start -------------------------------------------------------------------------------

/** Tests replace `reveal`, so that no window comes to the front, the key that signs updates, and what is Tailscale. */
export const hooks = {
  /** app.relaunch() never brought an AppImage back: its helper runs from the mount that goes away with
   *  this app. bash is what an AppImage starts with anyway; it lets go of our sockets and files first. */
  startAgain: (file) => spawn('/usr/bin/env', ['bash', '-c', 'for f in /proc/$$/fd/*; do n=${f##*/}; ((n > 2)) && eval "exec $n>&-"; done; while kill -0 "$0" 2>/dev/null; do sleep 0.1; done; exec "$@"',
    String(process.pid), file, ...process.argv.slice(1)], { cwd: '/', detached: true, stdio: 'ignore' }).unref(),
  updateKey: PACKAGE.updateKey,
  allInside,
  reveal: (w, quiet) => { if (!app.commandLine.hasSwitch('background')) w[quiet ? 'showInactive' : 'show'](); },
};
const reveal = (w, quiet) => hooks.reveal(w, quiet);
export const inspect = () => ({ toast, win, tabs, tiles, page, capture, target, settings, update, net: net_, keyboards, applyUpdate });

async function start() {
  const bounds = restore();
  texts = await import(app.isPackaged ? '../web/i18n.js' : '../../web/i18n.js');
  t = translator(lang());
  await texts.setLocale(lang());
  nativeTheme.themeSource = settings.theme;
  secureSession();
  listen();
  appMenu();
  capture = new Capture(HELPER);
  capture.on('key', onKey);
  capture.on('held', (code) => router.hold(code));
  const was_ = readJson('state.json');
  access = String(was_.access ?? '');
  if (was_.quiet) writeJson('state.json', { access });
  capture.on('trusted', (on) => {
    if (on && access !== app.getVersion()) writeJson('state.json', { access: (access = app.getVersion()) });
    updateCapture();
    render();
  });
  capture.on('lost', () => { target?.releaseAll(); router.drop(); render(); });
  capture.on('escape', () => { target?.releaseAll(); router.drop(); toggleCapture(false); });

  const fits = onScreen(bounds);
  win = shellWindow({
    width: 1200, height: 780, ...(fits && { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }), title: t('app'),
    ...(mac && { titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 15 } }),
    ...(win32 && { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#8a8f98', height: TOP - 2 } }),
  }, 'main');
  if (fits && bounds.max) win.maximize();
  for (const e of ['resize', 'enter-full-screen', 'leave-full-screen']) win.on(e, render);
  win.on('move', save);
  win.on('close', (e) => { if (!quitting && byShortcut()) return e.preventDefault(); if (tiles.size || closing.size) { e.preventDefault(); app.quit(); } });
  win.on('closed', () => app.quit());
  win.once('ready-to-show', () => {
    reveal(win, was_.quiet);
    go(page);
    for (const l of tabs.flatMap((x) => L.leaves(x.root))) if (l.tile?.own?.out && !tiles.has(l.id)) openTile(l.id, l.tile);
  });
  nativeTheme.on('updated', render);
  refresh();
  checkHostHere();
  // After sleep or on another network the connections may be dead without the pages knowing it yet.
  const nudge = (why) => { refresh(); for (const x of tiles.values()) x.call('nudge', why); };
  for (const e of ['resume', 'unlock-screen']) powerMonitor.on(e, () => nudge('resume'));
  const network = () => JSON.stringify(Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal && !a.address.startsWith('fe80')).map((a) => a.address).sort());
  // Holding up the end of the app would cancel a shutdown on a Mac: then the computers are only told.
  powerMonitor.on('shutdown', () => { turningOff = true; leave(); });
  win.on('session-end', () => { turningOff = true; });
  let was = network();
  // The window goes a moment before the app does; an error in between would show a message and keep the app open.
  const every = (ms, fn) => setInterval(() => win.isDestroyed() || fn(), ms).unref();
  every(3000, () => { const now = network(); if (now !== was) { was = now; nudge('network'); } });
  every(15000, lookAfter);
  every(15000, () => { if (win.isVisible() && (page === 'home' || net_.state !== 'ok')) refresh(); });
  clearOldUpdate();
  if (mac) every(120, watchEdge);
  if (app.isPackaged) { setTimeout(checkUpdate, 20000); every(6 * 3600e3, checkUpdate); every(60000, updateWhenIdle); }
}

const comeForward = () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } };
app.on('second-instance', comeForward);
app.on('activate', comeForward);
/** The app ends: the remote computers are told first, which takes a moment. */
function leave() {
  if (!quitting && win && !win.isDestroyed()) saveNow();
  quitting = true;
  for (const id of [...tiles.keys()]) closeTile(id);
  return Promise.all(closing);
}
app.on('before-quit', (e) => {
  if (!win || win.isDestroyed()) return; // its screens went with it
  if (!tiles.size && !closing.size) return void leave();
  e.preventDefault();
  leave().then(() => app.quit());
});
/** The person gets a sentence, and what happened is kept for whoever helps. Electron's own window for this is English. */
function broken(e) {
  console.error(e);
  const f = file('error.txt');
  try { writeFileSync(f, `${new Date().toISOString()} ${app.getVersion()}\n${e?.stack ?? e}\n`); } catch { /* the sentence still helps */ }
  dialog.showErrorBox(app.name, translator(lang())('broken', { f }));
}
process.on('uncaughtException', broken);
app.on('will-quit', () => {
  capture?.stop();
  if (settings.autoUpdate && !turningOff && (app.isPackaged || process.env.APPIMAGE)) try { applyUpdate(false); } catch (e) { console.error('update', e.message); }
});
app.on('window-all-closed', () => app.quit());
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (e) => e.preventDefault()));
// A worker answers before onlyInterface() is asked: one that an earlier version let in goes before the first page.
app.whenReady().then(() => session.fromPartition('persist:remote').clearStorageData({ storages: ['serviceworkers'] })).then(start).catch((e) => { broken(e); app.exit(1); });
