// Contract with the desktop and Android shells: DESIGN.md § Bridge. A plain browser has no
// window.trNative; everything here then falls back to the page's own storage.
import { readStorage, writeStorage } from './api.js';
import { setLocale, t } from './i18n.js';
import { KEYMAP_MODES, modifierBits, validChord } from './input-keymap.js';
import { keyCombos } from './panel-keys.js';

const $ = (id) => document.getElementById(id);
export const nativeShell = () => window.trNative || null;

export function createKeySettings() {
  const swapped = readStorage('localStorage', 'tailremote.swapCtrlCmd') === '1';
  const stored = {
    keymap: readStorage('localStorage', 'tailremote.keymap') || (swapped ? 'swap' : 'smart'),
    capsHangul: readStorage('localStorage', 'tailremote.capsHangul') === '1',
    typedText: readStorage('localStorage', 'tailremote.typedText') !== '0',
  };
  const settings = { keymap: 'smart', capsHangul: false, typedText: true };
  let onChange = null;
  const apply = (next) => {
    if (KEYMAP_MODES.includes(next?.keymap)) settings.keymap = next.keymap;
    if (typeof next?.capsHangul === 'boolean') settings.capsHangul = next.capsHangul;
    if (typeof next?.typedText === 'boolean') settings.typedText = next.typedText;
    onChange?.();
  };
  apply(stored);
  apply(nativeShell()?.settings);
  return {
    get: () => settings,
    apply,
    setOnChange(fn) { onChange = fn; },
    save(next) {
      apply(next);
      writeStorage('localStorage', 'tailremote.keymap', settings.keymap);
      writeStorage('localStorage', 'tailremote.capsHangul', settings.capsHangul ? '1' : '0');
      writeStorage('localStorage', 'tailremote.typedText', settings.typedText ? '1' : '0');
      // Optional: lets a shell remember a choice made in the page's own menu.
      nativeShell()?.settingsChanged?.({ keymap: settings.keymap, capsHangul: settings.capsHangul, typedText: settings.typedText });
    },
  };
}

export function installBridge({ getHost, getDisplay, getCurrent, input, keySettings, selectDisplay, setSilenced, isHealing, nudge, setActive, focusToolbar, setWatch, isWatching, isSounding }) {
  const connection = $('connection');

  function phase() {
    if (connection.hidden) return getDisplay() && !isHealing() ? 'connected' : 'connecting';
    if (!$('authForm').hidden || !$('askPhone').hidden) return 'auth';
    if (!$('unlockForm').hidden || $('connectionTitle').textContent === t('conn.sessionLocked')) return 'locked';
    return connection.classList.contains('failed') ? 'failed' : 'connecting';
  }
  function state() {
    const host = getHost();
    const current = phase();
    return {
      phase: current,
      // The drop is being repaired behind the last frame; a shell can stay as quiet as this page.
      healing: connection.hidden && isHealing() ? true : undefined,
      session: current === 'connected' ? getCurrent()?.id : undefined, // a shell ends it when this page cannot
      hostName: host?.name,
      hostPlatform: host?.platform,
      displayId: getDisplay()?.id,
      displays: host?.displays?.map(({ id, name, width, height, primary, place }) => ({ id, name, width, height, primary: Boolean(primary), place })),
      watching: isWatching() || undefined,
      sound: current === 'connected' ? isSounding() : undefined, // the button of this page; a shell may have one of its own
      message: connection.hidden ? undefined : $('connectionTitle').textContent,
    };
  }
  let last = '';
  function notify() {
    const next = state();
    const key = JSON.stringify(next);
    if (key === last) return;
    last = key;
    try { nativeShell()?.state?.(next); } catch {}
    window.dispatchEvent(new CustomEvent('trviewerstate', { detail: next }));
  }
  // The card is the single place every phase change already goes through.
  new MutationObserver(notify).observe(connection, {
    attributes: true, attributeFilter: ['hidden', 'class'], childList: true, characterData: true, subtree: true,
  });

  window.trViewer = {
    nativeKey: input.nativeKey,
    combo: input.combo,
    combos: () => keyCombos(getHost()?.platform),
    chord(codes) {
      const keys = validChord(codes);
      if (keys) input.chord(keys);
    },
    toggleModifier(code, lock) {
      if (Object.hasOwn(modifierBits, code)) input.toggleModifier(code, lock === true);
    },
    releaseAll: () => input.releaseAll(),
    focusToolbar,
    selectDisplay(id) {
      const next = getHost()?.displays?.find((d) => d.id === id);
      if (next && next.id !== getDisplay()?.id) selectDisplay(next);
    },
    setSettings(next) {
      input.releaseAll();
      keySettings.apply(next);
      if (next && 'lang' in next) setLocale(next.lang);
    },
    nudge,
    setActive: (active) => setActive(Boolean(active)),
    setWatching: (on, quiet) => setWatch(Boolean(on), quiet === true),
    setSound: (on) => { if (on !== isSounding()) $('sound').click(); },
    setMuted: (muted) => setSilenced(Boolean(muted)),
    state,
  };
  notify();
  return { notify };
}
