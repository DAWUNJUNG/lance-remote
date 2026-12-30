import { WebContentsView, shell } from 'electron';
import path from 'node:path';
import { serveBundle } from './assets.js';
import { displayUrl, isWebLink, mayNavigate, originOf } from './guard.js';

const NO_BAR = '#toolbar, #revealBar { display: none !important }';
const PRELOAD = path.join(import.meta.dirname, 'preload-tile.cjs');

/** One remote screen: a web view on the host's own origin, plus what the page reports. */
export class Tile {
  phase = 'connecting';
  message = '';
  displays = [];
  bridge = false; // our own viewer runs in it and understands window.trViewer
  editing = false;
  htmlFull = false;
  muted = false; // by the person
  popout = null;
  #hostViewer = false;
  #crashes = 0;
  #bar = true;
  #css;
  #timer;

  /** `info` = {host, name, display, displayName}; `on` = callbacks into the app. */
  constructor(id, info, bundle, on) {
    Object.assign(this, { id, info, origin: originOf(info.host), bundle, on });
    this.view = new WebContentsView({
      webPreferences: {
        preload: PRELOAD, partition: 'persist:remote', sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, webviewTag: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required',
      },
    });
    this.view.setBackgroundColor('#0b0b0d');
    this.view.setBorderRadius(8);
    const wc = (this.wc = this.view.webContents);
    wc.setWindowOpenHandler(({ url }) => {
      if (isWebLink(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    const stay = (e) => {
      if (e.isMainFrame !== false && mayNavigate(info.host, e.url)) return;
      if (e.isMainFrame === false && URL.parse(e.url)?.origin === this.origin) return;
      e.preventDefault();
    };
    wc.on('will-frame-navigate', stay);
    wc.on('will-redirect', stay);
    wc.on('did-navigate', () => this.#reset());
    wc.on('render-process-gone', () => {
      this.#reset();
      if (this.#crashes++ < 3) setTimeout(() => !wc.isDestroyed() && this.reload(), 1000);
    });
    for (const [event, full] of [['enter-html-full-screen', true], ['leave-html-full-screen', false]]) {
      wc.on(event, () => { this.htmlFull = full; on.full(this, full); });
    }
    wc.on('focus', () => on.focus(this));
    wc.on('blur', () => this.releaseAll());
    wc.on('before-input-event', (e, input) => on.input(this, e, input));
    this.#open();
  }

  async #open() {
    const { wc, info } = this;
    if (this.bundle && !this.#hostViewer) {
      try { await serveBundle(wc, info.host, this.bundle); } catch { this.#hostViewer = true; }
      // A bundled viewer that never says a word is broken: show the host's own instead.
      this.#timer = setTimeout(() => {
        if (this.bridge || wc.isDestroyed()) return;
        this.#hostViewer = true;
        wc.debugger.detach();
        wc.reloadIgnoringCache();
      }, 12000);
    }
    if (!wc.isDestroyed()) wc.loadURL(displayUrl(info.host, info.display)).catch(() => {});
  }

  #reset() {
    this.bridge = false;
    this.#bar = true;
    this.editing = false;
    this.phase = 'connecting';
    this.on.change(this);
  }

  report(state) {
    this.bridge = true;
    this.phase = state.phase;
    this.message = state.message;
    if (state.displays.length) this.displays = state.displays;
    if (state.hostName) this.info.name = state.hostName;
    if (state.displayId && state.displayId !== this.info.display) {
      this.info.display = state.displayId;
      this.info.displayName = '';
    }
    const d = this.displays.find((x) => x.id === this.info.display);
    if (d?.name) this.info.displayName = d.name;
    this.on.change(this);
  }

  /** Call into the page. Arguments are always data, never code. */
  call(method, ...args) {
    if (!this.bridge || this.wc.isDestroyed()) return;
    this.wc.mainFrame.executeJavaScript(`window.trViewer?.${method}?.(${args.map((a) => JSON.stringify(a)).join(',')});0`).catch(() => {});
  }

  /** The page's own toolbar covers part of the picture: only the screen in use shows it. */
  async showBar(on) {
    if (!this.bridge || on === this.#bar) return;
    this.#bar = on;
    try {
      if (on) await this.wc.removeInsertedCSS(await this.#css);
      else await (this.#css = this.wc.insertCSS(NO_BAR));
    } catch { /* the page is gone */ }
  }

  releaseAll() { this.call('releaseAll'); }

  reload() {
    this.#crashes = 0;
    this.wc.loadURL(displayUrl(this.info.host, this.info.display)).catch(() => {});
  }

  showDisplay(id) {
    if (this.bridge) return this.call('selectDisplay', id);
    this.info.display = id;
    this.reload();
  }

  destroy() {
    clearTimeout(this.#timer);
    this.releaseAll();
    if (!this.wc.isDestroyed()) this.wc.close();
  }
}
