import { readStorage, removeStorage, writeStorage } from './api.js';
import { nativeShell } from './native-bridge.js';
import { mirrorStep } from './input-preedit.js';

export function isClipboardShortcut(code, mods) {
  if (!((((mods & 8) && !(mods & 1)) || (mods & 2)) && !(mods & 4))) return null;
  if (code === 'KeyV') return 'paste';
  if (code === 'KeyC' || code === 'KeyX') return 'copy';
  return null;
}

const softUnshiftedCodes = {
  ' ': 'Space',
  '-': 'Minus',
  '=': 'Equal',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Backquote',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
};

const softShiftedCodes = {
  '!': 'Digit1',
  '@': 'Digit2',
  '#': 'Digit3',
  '$': 'Digit4',
  '%': 'Digit5',
  '^': 'Digit6',
  '&': 'Digit7',
  '*': 'Digit8',
  '(': 'Digit9',
  ')': 'Digit0',
  '_': 'Minus',
  '+': 'Equal',
  '{': 'BracketLeft',
  '}': 'BracketRight',
  '|': 'Backslash',
  ':': 'Semicolon',
  '"': 'Quote',
  '\u201c': 'Quote',
  '\u201d': 'Quote',
  '~': 'Backquote',
  '<': 'Comma',
  '>': 'Period',
  '?': 'Slash',
};

// The two-set layout: which key a Korean letter is on. As with capitals, the doubled ones count as their key.
const jamo = 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡㅃㅉㄸㄲㅆㅒㅖ';
const jamoKeys = 'QWERTYUIOPASDFGHJKLZXCVBNMQWERTOP';

export function resolveSoftShortcut(value, mods) {
  if (typeof value !== 'string' || value.length !== 1 || !mods) return null;
  if (/^[a-z]$/i.test(value)) return { code: 'Key' + value.toUpperCase(), shift: false };
  if (/^\d$/.test(value)) return { code: 'Digit' + value, shift: false };
  const unshifted = softUnshiftedCodes[value];
  if (unshifted) return { code: unshifted, shift: false };
  if (mods & 14) {
    if (value === '\u2018' || value === '\u2019') return { code: 'Quote', shift: false };
    const shifted = softShiftedCodes[value];
    if (shifted) return { code: shifted, shift: true };
    const key = jamoKeys[jamo.indexOf(value)];
    if (key) return { code: 'Key' + key, shift: false };
  }
  return null;
}

const hangulDegradedKeys = new Set(['', 'HangulMode', 'Process', 'Unidentified', 'Alt', 'AltGraph']);
const hangulDegradedKeyCodes = new Set([21, 18, 229]);
const imeKeyCodes = new Map([
  ['HangulMode', 'Lang1'],
  ['HanjaMode', 'Lang2'],
  ['KanaMode', 'KanaMode'],
  ['Hiragana', 'KanaMode'],
  ['Katakana', 'KanaMode'],
  ['HiraganaKatakana', 'KanaMode'],
  ['Convert', 'Convert'],
  ['NonConvert', 'NonConvert'],
  ['Eisu', 'Lang2'],
  ['Alphanumeric', 'Lang2'],
]);

export function isAndroidTouchDevice(touchViewer) {
  return Boolean(
    touchViewer &&
    typeof navigator !== 'undefined' &&
    /Android/i.test(navigator.userAgent || ''),
  );
}

const androidControlKeyCodes = new Map([
  ['Backspace', 'Backspace'],
  ['Enter', 'Enter'],
  ['Tab', 'Tab'],
  ['Escape', 'Escape'],
  ['Delete', 'Delete'],
  ['ArrowUp', 'ArrowUp'],
  ['ArrowDown', 'ArrowDown'],
  ['ArrowLeft', 'ArrowLeft'],
  ['ArrowRight', 'ArrowRight'],
  ['Home', 'Home'],
  ['End', 'End'],
  ['PageUp', 'PageUp'],
  ['PageDown', 'PageDown'],
  ['Insert', 'Insert'],
]);

function androidCharToCode(key) {
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^\d$/.test(key)) return 'Digit' + key;
  return softUnshiftedCodes[key] || softShiftedCodes[key] || '';
}

function resolveAndroidFallbackCode(event) {
  const key = event.key || '';
  if (!key) return '';
  if (key === 'Control' || key === 'Alt' || key === 'Meta') {
    return key + (event.location === 2 ? 'Right' : 'Left');
  }
  const ctrl = androidControlKeyCodes.get(key);
  if (ctrl) return ctrl;
  if (/^F([1-9]|1[0-2])$/.test(key)) return key;
  if (event.ctrlKey || event.altKey || event.metaKey) {
    return androidCharToCode(key);
  }
  return '';
}

export function createKeyCodeResolver(held, { androidFallback = false, getHostPlatform } = {}) {
  const resolvedCodes = new Map();
  const unresolvedShifts = new Map();
  const androidFallbackHeld = new Map();

  function androidFallbackKey(event) {
    const key = event.key || '';
    if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') {
      return 'm:' + key + ':' + (event.location || 0);
    }
    const phys = androidCharToCode(key);
    if (phys) return 'p:' + phys;
    if (event.keyCode && event.keyCode !== 229) return 'c:' + event.keyCode;
    return key ? 'k:' + key.toLowerCase() : '';
  }

  function rawKeyCode(event) {
    return event.code && event.code !== 'Unidentified' ? event.code : '';
  }

  function isUnresolvedShift(raw, event) {
    return !raw && event.key === 'Shift';
  }

  function resolveStaticCode(raw, event) {
    if (event.key === 'HangulMode') {
      return getHostPlatform?.() === 'macos' ? 'HangulMode' : 'Lang1';
    }
    if (event.key === 'HanjaMode') return 'Lang2';
    if (raw) return raw;
    const ime = imeKeyCodes.get(event.key);
    if (ime) return ime;
    return androidFallback ? resolveAndroidFallbackCode(event) : '';
  }

  function matchesResolvedEntry(raw, event, entry) {
    if (!entry) return false;
    if (raw) return true;
    if (!hangulDegradedKeys.has(event.key || '')) return false;
    const kc = event.keyCode || 0;
    if (kc && kc !== entry.keyCode && !hangulDegradedKeyCodes.has(kc)) return false;
    if (event.location && entry.location && event.location !== entry.location) return false;
    return true;
  }

  function findShiftByLocation(loc) {
    let found = '';
    for (const [code, entryLoc] of unresolvedShifts) {
      if (entryLoc === loc) found = code;
    }
    return found;
  }

  function lastUnresolvedShift() {
    let found = '';
    for (const code of unresolvedShifts.keys()) found = code;
    return found;
  }

  function resolveUnresolvedShiftDown(event) {
    const loc = event.location || 0;
    if (event.repeat) {
      if (loc === 2 && (unresolvedShifts.has('ShiftRight') || held.has('ShiftRight'))) return 'ShiftRight';
      if (loc === 1 && (unresolvedShifts.has('ShiftLeft') || held.has('ShiftLeft'))) return 'ShiftLeft';
      if (unresolvedShifts.size === 1) return lastUnresolvedShift();
      const byLoc = findShiftByLocation(loc);
      if (byLoc) return byLoc;
      const hasL = held.has('ShiftLeft');
      const hasR = held.has('ShiftRight');
      if (hasL !== hasR) return hasR ? 'ShiftRight' : 'ShiftLeft';
    }
    if (loc === 2 || loc === 1) {
      const code = loc === 2 ? 'ShiftRight' : 'ShiftLeft';
      const migrated = migrateInferredShift(code, loc);
      if (migrated) return migrated;
      unresolvedShifts.set(code, loc);
      return code;
    }
    const code = held.has('ShiftLeft') && !held.has('ShiftRight') ? 'ShiftRight' : 'ShiftLeft';
    unresolvedShifts.set(code, loc);
    return code;
  }

  function migrateInferredShift(code, newLoc) {
    if ((code === 'ShiftLeft' || code === 'ShiftRight') && unresolvedShifts.get(code) === 0) {
      const other = code === 'ShiftLeft' ? 'ShiftRight' : 'ShiftLeft';
      if (!held.has(other)) {
        unresolvedShifts.delete(code);
        if (newLoc) unresolvedShifts.set(code, newLoc);
        unresolvedShifts.set(other, 0);
        return other;
      }
    }
    return '';
  }

  function matchHeldShiftFallback(code) {
    if ((code === 'ShiftLeft' || code === 'ShiftRight') && !held.has(code) && !unresolvedShifts.has(code)) {
      const other = code === 'ShiftLeft' ? 'ShiftRight' : 'ShiftLeft';
      if (unresolvedShifts.get(other) === 0 || held.has(other)) return other;
    }
    return '';
  }

  function resolveUnresolvedShiftUp(event) {
    const loc = event.location || 0;
    if (loc === 2) {
      if (unresolvedShifts.delete('ShiftRight') || held.has('ShiftRight')) return 'ShiftRight';
      if (unresolvedShifts.get('ShiftLeft') === 0 || held.has('ShiftLeft')) {
        unresolvedShifts.delete('ShiftLeft');
        return 'ShiftLeft';
      }
      return 'ShiftRight';
    }
    if (loc === 1) {
      if (unresolvedShifts.delete('ShiftLeft') || held.has('ShiftLeft')) return 'ShiftLeft';
      if (unresolvedShifts.get('ShiftRight') === 0 || held.has('ShiftRight')) {
        unresolvedShifts.delete('ShiftRight');
        return 'ShiftRight';
      }
      return 'ShiftLeft';
    }
    const code = findShiftByLocation(loc) || lastUnresolvedShift() ||
      (held.has('ShiftRight') && !held.has('ShiftLeft') ? 'ShiftRight' : 'ShiftLeft');
    unresolvedShifts.delete(code);
    const other = code === 'ShiftLeft' ? 'ShiftRight' : 'ShiftLeft';
    if (held.has(other)) unresolvedShifts.set(other, 0);
    return code;
  }

  function hasResolvedKey(event) {
    const raw = rawKeyCode(event);
    if (isUnresolvedShift(raw, event)) return true;
    if (resolveStaticCode(raw, event)) return true;
    if (androidFallback && !raw && event.type === 'keyup' && androidFallbackHeld.has(androidFallbackKey(event))) {
      return true;
    }
    if (event.type !== 'keyup' && !event.repeat) return false;
    return matchesResolvedEntry(raw, event, resolvedCodes.get(raw));
  }

  function resolveEvent(event, onStaleRelease) {
    const down = event.type === 'keydown';
    const raw = rawKeyCode(event);
    if (isUnresolvedShift(raw, event)) {
      return down ? resolveUnresolvedShiftDown(event) : resolveUnresolvedShiftUp(event);
    }
    if (down) {
      const entry = resolvedCodes.get(raw);
      const prev = matchesResolvedEntry(raw, event, entry) ? entry.code : undefined;
      const code = event.repeat && prev ? prev : resolveStaticCode(raw, event);
      if (!code) return '';
      if (androidFallback && !raw) {
        const fbKey = androidFallbackKey(event);
        if (fbKey) androidFallbackHeld.set(fbKey, code);
      }
      if (event.repeat) {
        const fallback = matchHeldShiftFallback(code);
        if (fallback) return fallback;
      } else {
        const migrated = migrateInferredShift(code, 0);
        if (migrated) return migrated;
      }
      if (prev && prev !== code) {
        resolvedCodes.delete(raw);
        onStaleRelease?.(prev);
      }
      if (code !== raw && !(event.repeat && prev)) {
        resolvedCodes.set(raw, { code, keyCode: event.keyCode || 0, location: event.location || 0 });
      }
      return code;
    }
    const entry = resolvedCodes.get(raw);
    let code;
    if (androidFallback && !raw) {
      const fbKey = androidFallbackKey(event);
      if (fbKey && androidFallbackHeld.has(fbKey)) {
        code = androidFallbackHeld.get(fbKey);
        androidFallbackHeld.delete(fbKey);
        if (entry?.code === code) resolvedCodes.delete(raw);
      }
    }
    if (!code) {
      if (matchesResolvedEntry(raw, event, entry)) {
        code = entry.code;
        resolvedCodes.delete(raw);
      } else {
        code = resolveStaticCode(raw, event);
      }
    }
    if (code) {
      const fallback = matchHeldShiftFallback(code);
      if (fallback) {
        unresolvedShifts.delete(fallback);
        return fallback;
      }
      unresolvedShifts.delete(code);
    }
    return code;
  }

  function clear() {
    resolvedCodes.clear();
    unresolvedShifts.clear();
    androidFallbackHeld.clear();
  }

  return { hasResolvedKey, resolveEvent, clear };
}

const UNREPORTED_HOLD_MS = 300;
// Taps that were meant for a keyboard that went by itself come within this time.
const REOPEN_MS = 4000;
const RELOAD_MS = 30000;
// The keyboard slides up; whoever types fast has tapped a few times more by then.
const SLIDE_MS = 700;
const TYPING_KEY = 'tailremote.typing';
const MAX_FIELD_TEXT = 256;

export function installSoftKeyboard({
  stage,
  touchViewer,
  softKeyboard,
  latched,
  modifiers,
  send,
  transmit,
  emitKey,
  enqueue,
  paste,
  keyTap,
  clearLatched,
  consumeLatched,
  releaseLatchedCodes,
  onBeforePaste,
  onRemoteClipboardAction,
  onHardwareKey,
  onProxyBlur,
  isCapturingPaste,
}) {
  // Something for the keyboard to delete when what is before the caret is on the remote only. It must really
  // go: a keyboard whose Backspace the page refused, or whose text it rewrote, takes the next word apart.
  const spacer = '\u200b'.repeat(200);
  const SPACER_MIN = 20;
  const androidProxy = isAndroidTouchDevice(touchViewer);
  const heldText = document.getElementById?.('heldText');
  // The field keeps what was typed since the remote caret last moved; sent is the part the remote has.
  let sent = '';
  let held = '';
  let mirroring = false;
  let holdTimer = 0;
  let compositionCancelled = false;
  let composing = false;
  let softKbOpen = false;
  let switchingMode = false;
  let proxyRefocusTimer = 0;
  let onOpenChange = null;
  let reopenUntil = 0;
  let slidingUntil = 0;

  function setInputMode(val) {
    if (!softKeyboard) return;
    softKeyboard.inputMode = val;
    softKeyboard.setAttribute?.('inputmode', val);
  }

  // All of them: whoever taps into the visible field may type in the middle of the spacer.
  const fieldText = () => softKeyboard.value.replaceAll('\u200b', '');
  let spaced = 0;
  const spacing = () => softKeyboard.value.length - fieldText().length;

  function setHeld(text) {
    held = text;
    clearTimeout(holdTimer);
    if (!heldText) return;
    heldText.textContent = text;
    heldText.hidden = !text;
  }

  const markEmpty = () => softKeyboard.classList?.toggle('empty', !fieldText());

  function resetField(fresh = false) {
    sent = '';
    setHeld('');
    // Writing to the field restarts the input method, so only when there is something to clear.
    if (fieldText() || spacing() < (fresh ? spacer.length : SPACER_MIN)) softKeyboard.value = spacer;
    markEmpty();
    spaced = spacing();
    if (softKeyboard.selectionStart !== spaced && typeof softKeyboard.setSelectionRange === 'function') {
      softKeyboard.setSelectionRange(spaced, spaced);
    }
  }

  function focusProxy() {
    if (!androidProxy || !softKeyboard || softKbOpen || isCapturingPaste?.()) return false;
    const panelEl = document.getElementById?.('panel');
    const connEl = document.getElementById?.('connection');
    if (panelEl?.open || (connEl && !connEl.hidden)) return false;
    if (proxyRefocusTimer) {
      clearTimeout(proxyRefocusTimer);
      proxyRefocusTimer = 0;
    }
    setInputMode('none');
    if (document.activeElement !== softKeyboard) {
      resetField(true);
      softKeyboard.focus({ preventScroll: true });
    }
    return true;
  }

  function cancelSoftKeyboard() {
    compositionCancelled = true;
    composing = false;
    if (softKeyboard) resetField();
  }

  if (androidProxy && softKeyboard) {
    setInputMode('none');
    resetField();
    stage.addEventListener('focus', () => {
      if (!softKbOpen && !isCapturingPaste?.()) focusProxy();
    });
  }

  function sendText(value) {
    if (value) {
      const mods = latched.size ? modifiers() : 0;
      const shortcut = mods ? resolveSoftShortcut(value, mods) : null;
      if (shortcut) {
        const { code, shift } = shortcut;
        const clipAction = isClipboardShortcut(code, mods);
        if (clipAction === 'paste' && onBeforePaste) {
          const consumed = consumeLatched ? consumeLatched() : [];
          const emit = emitKey || ((action, kcode, flags) => transmit({ type: 'key', action, code: kcode, modifiers: flags, repeat: false }));
          paste(
            () => {
              emit('down', code, mods);
              emit('up', code, mods);
              if (consumed.length) releaseLatchedCodes?.(consumed, emit);
            },
            undefined,
            () => {
              if (consumed.length) releaseLatchedCodes?.(consumed, emit);
            },
          );
        } else {
          if (clipAction === 'copy' && onRemoteClipboardAction) {
            enqueue(() => onRemoteClipboardAction());
          }
          keyTap(code, shift);
        }
      } else {
        let chunk = '';
        for (const character of value) {
          if (chunk.length + character.length > 1024) {
            send({ type: 'text', text: chunk });
            chunk = '';
          }
          chunk += character;
        }
        if (chunk) send({ type: 'text', text: chunk });
        if (latched.size) clearLatched?.();
      }
    }
  }

  function mirror(hold = 'none') {
    // The keys sent from here must not be taken for a new action by endText.
    if (mirroring) return;
    mirroring = true;
    try {
      const step = mirrorStep(sent, fieldText(), latched.size ? 'none' : hold);
      sent = step.sent;
      setHeld(step.held);
      for (let i = 0; i < step.erase; i++) keyTap('Backspace');
      const shortcut = latched.size > 0;
      sendText(step.append);
      if (shortcut && step.append) resetField();
    } finally {
      mirroring = false;
    }
  }

  /** Anything but typing is about to reach the remote: hand over what is held and start afresh. */
  function endText() {
    if (mirroring || (!fieldText() && !sent)) return;
    mirror();
    resetField();
  }

  function deleteKey(code) {
    endText();
    keyTap(code);
  }

  softKeyboard.addEventListener('beforeinput', (event) => {
    if (event.isComposing) return;
    const special = {
      deleteContentBackward: 'Backspace',
      deleteContentForward: 'Delete',
      insertLineBreak: 'Enter',
      insertParagraph: 'Enter',
    }[event.inputType];
    if (!special || !event.cancelable) return;
    // The field edits itself; the difference is mirrored.
    if (special === 'Backspace' && !latched.size) return;
    event.preventDefault();
    deleteKey(special);
  });
  softKeyboard.addEventListener('focus', () => {
    compositionCancelled = false;
  });
  softKeyboard.addEventListener('compositionstart', () => {
    composing = true;
    compositionCancelled = false;
  });
  softKeyboard.addEventListener('input', (event) => {
    markEmpty();
    const { inputType = '', isComposing } = event;
    if (compositionCancelled) {
      if (inputType === 'insertFromComposition' || inputType === 'insertCompositionText') {
        resetField();
        return;
      }
      compositionCancelled = false;
    }
    if (inputType === 'insertLineBreak' || inputType === 'insertParagraph') {
      softKeyboard.value = softKeyboard.value.replace(/\n$/, '');
      deleteKey('Enter');
      return;
    }
    // Nothing typed was left to delete.
    if (!sent && !held && spacing() < spaced && inputType.startsWith('delete')) keyTap('Backspace');
    spaced = spacing();
    // Android keyboards compose whole words. Korean on iOS reports no composition at all, so there
    // the syllable waits a moment instead.
    const unreported = !isComposing && !androidProxy && inputType === 'insertText' && /\p{Script=Hangul}$/u.test(fieldText());
    mirror(isComposing && !androidProxy ? 'all' : isComposing || unreported ? 'syllable' : 'none');
    if (unreported && held) holdTimer = setTimeout(mirror, UNREPORTED_HOLD_MS);
    // Letting go of a long text puts the next letters at its end, so not while the caret is inside it.
    const atEnd = softKeyboard.selectionEnd === softKeyboard.value.length;
    if (!isComposing && !held && (!fieldText() || (sent.length > MAX_FIELD_TEXT && atEnd))) resetField();
  });
  // The caret belongs behind the spacer: in front of it a Backspace finds nothing to delete and is lost. A keyboard
  // that puts its caret back after the refill leaves it there. A selection is left alone, or its menu would close.
  document.addEventListener?.('selectionchange', () => {
    if (composing || document.activeElement !== softKeyboard) return;
    const lead = softKeyboard.value.match(/^\u200b*/)[0].length;
    if (softKeyboard.selectionEnd < lead) softKeyboard.setSelectionRange(lead, lead);
  });
  softKeyboard.addEventListener('compositionend', () => {
    composing = false;
    if (compositionCancelled) resetField();
    else mirror();
  });
  softKeyboard.addEventListener('blur', (event) => {
    if (switchingMode) return;
    if (!compositionCancelled) endText();
    cancelSoftKeyboard();
    // By hand it closes through closeSoftKeyboard, the keyboard's own key, or a tap on something else.
    if (event?.relatedTarget === stage && (softKbOpen || !androidProxy)) reopenUntil = performance.now() + REOPEN_MS;
    if (androidProxy) {
      if (softKbOpen) {
        softKbOpen = false;
        setInputMode('none');
        onOpenChange?.(false);
      }
      const target = event?.relatedTarget || document.activeElement;
      if (target !== stage && !stage.contains?.(target) && !isCapturingPaste?.()) {
        onProxyBlur?.(event);
      }
    }
  });
  if (androidProxy && onHardwareKey) {
    const onProxyKey = (event) => {
      const isModKey =
        event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta';
      if (event.type === 'keydown' && !isModKey) {
        const hasShortcutMod = Boolean(event.ctrlKey || event.altKey || event.metaKey);
        if (
          !hasShortcutMod &&
          (event.isComposing ||
            composing ||
            event.keyCode === 229 ||
            event.key === 'Process' ||
            event.key === 'Unidentified')
        ) {
          return;
        }
        // The field and the keyboard delete the same; what it was comes with the input event.
        if (event.key === 'Backspace' && !hasShortcutMod && !latched.size) return;
      }
      onHardwareKey(event);
      if (event.type === 'keydown' && !isModKey && !event.repeat && event.defaultPrevented && latched.size) {
        clearLatched?.();
      }
    };
    softKeyboard.addEventListener('keydown', onProxyKey);
    softKeyboard.addEventListener('keyup', onProxyKey);
  }

  const isSoftKeyboardOpen = () => (androidProxy ? softKbOpen : document.activeElement === softKeyboard);
  // A page that loads again cannot open the keyboard by itself.
  if (touchViewer) {
    reopenUntil = performance.now() + RELOAD_MS - (Date.now() - Number(readStorage('sessionStorage', TYPING_KEY)));
    removeStorage('sessionStorage', TYPING_KEY);
  }
  window.addEventListener('pagehide', () => {
    if (touchViewer && isSoftKeyboardOpen()) writeStorage('sessionStorage', TYPING_KEY, String(Date.now()));
  });

  const api = {
    cancelSoftKeyboard,
    endText,
    /** The keyboard went by itself a moment ago: this tap was meant for it, and brings it back. */
    isMissedTap: () => performance.now() < Math.max(slidingUntil, reopenUntil),
    takeMissedTap() {
      const now = performance.now();
      if (now < slidingUntil) return true;
      if (now >= reopenUntil) return false;
      slidingUntil = now + SLIDE_MS;
      api.openSoftKeyboard();
      return true;
    },
    /** After the page has loaded again. Only an app can bring up the keyboard without a tap. */
    resumeTyping() {
      if (performance.now() >= reopenUntil || !nativeShell()?.showKeyboard) return;
      api.openSoftKeyboard();
      nativeShell().showKeyboard();
    },
    openSoftKeyboard() {
      if (softKeyboard.inert) return; // a locked phone is the remote side: it has a pad of its own
      reopenUntil = 0;
      compositionCancelled = false;
      if (androidProxy) {
        if (proxyRefocusTimer) {
          clearTimeout(proxyRefocusTimer);
          proxyRefocusTimer = 0;
        }
        softKbOpen = true;
        setInputMode('text');
        resetField(true);
        if (document.activeElement === softKeyboard) {
          switchingMode = true;
          softKeyboard.blur?.();
          softKeyboard.focus({ preventScroll: true });
          switchingMode = false;
        } else {
          softKeyboard.focus({ preventScroll: true });
        }
        onOpenChange?.(true);
        return;
      }
      resetField(true);
      softKeyboard.focus({ preventScroll: true });
    },
    closeSoftKeyboard() {
      if (androidProxy) {
        const wasOpen = softKbOpen;
        softKbOpen = false;
        setInputMode('none');
        endText();
        cancelSoftKeyboard();
        if (document.activeElement === softKeyboard) {
          switchingMode = true;
          softKeyboard.blur?.();
          switchingMode = false;
          if (proxyRefocusTimer) clearTimeout(proxyRefocusTimer);
          proxyRefocusTimer = setTimeout(() => {
            proxyRefocusTimer = 0;
            focusProxy();
          }, 0);
        }
        if (wasOpen) onOpenChange?.(false);
        return;
      }
      if (document.activeElement === softKeyboard) {
        softKeyboard.blur?.();
        stage.focus({ preventScroll: true });
      }
    },
    isSoftKeyboardOpen,
    focusInputProxy: focusProxy,
    isAndroidProxy: () => androidProxy,
    setOnSoftKeyboardStateChange(fn) {
      onOpenChange = fn;
    },
  };
  return api;
}
