import { WebContentsView, shell } from 'electron';
import path from 'node:path';
import { serveBundle } from './assets.js';
import { displayUrl, isWebLink, mayNavigate, originOf } from './guard.js';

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
  #active = true;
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
      // A bundled viewer that has loaded and says no word is broken: show the host's own instead.
      // Loading itself may take long: on a busy computer a screen behind gets hardly any time.
      wc.once('did-stop-loading', () => {
        this.#timer = setTimeout(() => {
          if (this.bridge || wc.isDestroyed()) return;
          this.#hostViewer = true;
          wc.debugger.detach();
          wc.reloadIgnoringCache();
        }, 5000);
      });
    }
    if (!wc.isDestroyed()) wc.loadURL(displayUrl(info.host, info.display)).catch(() => {});
  }

  #reset() {
    this.bridge = false;
    this.#active = true;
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
  setActive(on) {
    if (!this.bridge || on === this.#active) return;
    this.#active = on;
    this.call('setActive', on);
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

  /** Leaving the page is what makes it end its session; just closed, it would not even let go of the keys.
   *  A page that does not answer is closed all the same. */
  async destroy() {
    clearTimeout(this.#timer);
    const { wc } = this;
    if (wc.isDestroyed()) return;
    wc.setAudioMuted(true);
    const leave = async () => {
      if (this.bridge) await wc.mainFrame.executeJavaScript('window.trViewer?.releaseAll?.();0');
      await wc.loadURL('about:blank');
    };
    await Promise.race([leave().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    if (!wc.isDestroyed()) wc.close();
  }
}
