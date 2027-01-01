import { WebContentsView, shell } from 'electron';
import path from 'node:path';
import { serveBundle } from './assets.js';
import { displayUrl, isWebLink, mayNavigate, originOf } from './guard.js';

const PRELOAD = path.join(import.meta.dirname, 'preload-tile.cjs');

/** One remote screen: a web view on the host's own origin, plus what the page reports. */
export class Tile {
  phase = 'connecting';
  displays = [];
  bridge = false; // the page is there and understands window.trViewer
  silent = false; // it did not come, or crashed twice in a row: the person is told instead
  editing = false;
  htmlFull = false;
  muted = false; // by the person
  popout = null;
  session = ''; // its id at the computer
  sound = undefined; // the button in the page; older hosts do not tell
  joined = false; // got what holds for all screens of its tab
  watching = false; // view only: the page sends nothing that is pressed
  #crashed = 0;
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
      const again = Date.now() - this.#crashed < 30000;
      this.#crashed = Date.now();
      if (again) this.#fail();
      else setTimeout(() => !wc.isDestroyed() && this.#load(), 1000);
    });
    for (const [event, full] of [['enter-html-full-screen', true], ['leave-html-full-screen', false]]) {
      wc.on(event, () => { this.htmlFull = full; on.full(this, full); });
    }
    wc.on('focus', () => on.focus(this));
    wc.on('blur', () => this.releaseAll());
    wc.on('before-input-event', (e, input) => on.input(this, e, input));
    // A page that has loaded and says no word is broken. Loading itself may take long, and a screen behind
    // gets hardly any time on a busy computer.
    const watch = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        if (this.bridge || wc.isDestroyed()) return;
        if (this.view.getVisible()) this.#fail(); else watch();
      }, 12000);
    };
    wc.on('did-stop-loading', watch);
    this.#load();
  }

  async #load() {
    const { wc, info } = this;
    try {
      if (!wc.debugger.isAttached()) await serveBundle(wc, info.host, () => this.bundle);
      if (!wc.isDestroyed()) wc.loadURL(displayUrl(info.host, info.display)).catch(() => {});
    } catch { this.#fail(); }
  }

  #fail() {
    this.silent = true;
    this.phase = 'failed';
    this.on.change(this);
  }

  #reset() {
    clearTimeout(this.#timer);
    this.bridge = this.silent = false;
    this.#active = true;
    this.editing = false;
    this.phase = 'connecting';
    this.session = '';
    this.on.change(this);
  }

  report(state) {
    this.bridge = true;
    this.silent = false;
    this.phase = state.phase;
    this.session = state.session;
    this.watching = state.watching;
    this.sound = state.sound;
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
    this.#crashed = 0;
    this.#load();
  }

  showDisplay(id) {
    if (this.bridge) return this.call('selectDisplay', id);
    this.info.display = id;
    this.reload();
  }

  /** Just closed, a page neither lets go of its keys nor ends its session. So it is told that it goes, and
   *  closed when the computer has answered. For one that is stuck or gone the app ends the session itself. */
  async destroy() {
    clearTimeout(this.#timer);
    const { wc } = this;
    if (wc.isDestroyed()) return;
    wc.setAudioMuted(true);
    const { session } = wc;
    const told = await Promise.race([
      wc.mainFrame.executeJavaScript(`(async () => {
        const { fetch } = window, sent = [];
        window.fetch = (...a) => { const r = fetch(...a); sent.push(r); return r; };
        window.trViewer?.releaseAll?.();
        dispatchEvent(new PageTransitionEvent('pagehide'));
        await Promise.allSettled(sent);
        return true;
      })()`).catch(() => {}),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
    if (!told && this.session) {
      await session.fetch(`${this.origin}/api/sessions/${this.session}`, {
        method: 'DELETE', headers: { origin: this.origin }, signal: AbortSignal.timeout(1500),
      }).catch(() => {});
    }
    if (!wc.isDestroyed()) wc.close();
  }
}
