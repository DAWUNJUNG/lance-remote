import { readStorage, writeStorage } from './api.js';
import { t } from './i18n.js';
import { modifierBits } from './input-keymap.js';
import { nativeShell } from './native-bridge.js';
import { isPane } from './split.js';

/** How a finger works belongs to the computer, not to one of its monitors. */
export const TOUCH_KEY = 'tailremote.touch';
/** How large the mouse buttons are, if they are there at all: a matter of this phone. */
const DOCK_KEY = 'tailremote.mouseDock';
const dockSize = () => (['off', 'large'].includes(readStorage('localStorage', DOCK_KEY)) ? readStorage('localStorage', DOCK_KEY) : 'small');

const $ = (id) => document.getElementById(id);

function el(tag, text, css) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (css) n.className = css;
  return n;
}

export function installMobileUI({
  touchViewer,
  zoom,
  input,
  getHost,
  getPrefs,
  save,
  closePanel,
  restoreStageFocus,
  tell,
  keySettings,
  guardSecondTap,
  openTouchPanel,
}) {
  const mouseDock = $('mouseDock');
  const dockKeyboard = $('dockKeyboard');
  const padToggle = $('padToggle');
  const mouseButton = $('mouseButton');
  const keysButton = $('keysButton');
  const touchBar = $('touchBar');
  const keyBar = $('keyBar');
  const softKeyboard = $('softKeyboard');

  function setClass(node, name, on) {
    if (!node?.classList) return;
    if (on) node.classList.add(name);
    else node.classList.remove(name);
  }

  function setDockHidden(node, hidden) {
    if (!node) return;
    setClass(node, 'dock-hidden', hidden);
    node.setAttribute?.('aria-hidden', String(hidden));
    if ('inert' in node) node.inert = hidden;
  }

  // An Android shell may draw this row natively and send its keys through the bridge.
  const nativeRow = () => nativeShell()?.ownsKeyRow === true;

  // Below this the picture behind the keyboard needs all the room there is.
  const ROOM_FOR_DOCK = 320;
  const DOCK_TYPING_HEIGHT = 64;
  const FIELD_HEIGHT = 52;

  let draggingCount = 0;

  // Everything needed all the time stands in one bar at the thumb, each with its word.
  if (touchViewer) {
    for (const [button, key, name] of [
      [mouseButton, 'bar.mouse'], [dockKeyboard, 'bar.keyboard'], [keysButton, 'bar.keys', 'keys.special'],
      [$('displayButton'), 'bar.monitor'], [$('qualityButton'), 'bar.quality'], [padToggle],
    ]) {
      button.classList.add('dockButton');
      if (key) {
        const label = el('span', t(key), 'barLabel');
        label.dataset.i18n = key; // the language may arrive later
        button.append(label);
      }
      if (name) {
        button.setAttribute('aria-label', t(name));
        button.dataset.i18nAria = name;
      }
      touchBar.append(button);
    }
  }

  function refreshTouchMode() {
    if (!touchViewer) {
      touchBar.hidden = true;
      mouseDock.hidden = true;
      dockKeyboard.hidden = true;
      return;
    }
    const prefs = getPrefs();
    if (!prefs) return;
    const mouseOn = prefs.touch !== 'direct';
    const watch = Boolean(prefs.watch);
    const kbOpen = !keyBar.hidden;
    if (draggingCount === 0) {
      mouseDock.style.transition = '';
      mouseDock.style.transform = '';
    }
    const folded = Boolean(prefs.padHidden) && !kbOpen && !watch;
    const cramped = kbOpen && (window.visualViewport?.height || window.innerHeight) < ROOM_FOR_DOCK;
    // What is typed can be read and changed on the phone; every letter still goes out as it is typed.
    setClass($('viewer'), 'typed-text', kbOpen && !cramped && keySettings.get().typedText);
    setClass($('viewer'), 'dock-typing', kbOpen);
    setClass(mouseDock, 'wheel-only', !mouseOn);
    for (const key of mouseDock.querySelectorAll('.mouseKey')) key.inert = !mouseOn;
    mouseDock.dataset.size = dockSize();
    setDockHidden(mouseDock, watch || cramped || folded || dockSize() === 'off');
    setDockHidden(mouseButton, watch || cramped || folded);
    setDockHidden(keysButton, watch || kbOpen || folded);
    for (const id of ['displayButton', 'qualityButton']) setDockHidden($(id), kbOpen || folded);
    // Everything can be put away for a free look at the picture; one small button brings it back.
    padToggle.hidden = watch || kbOpen;
    padToggle.setAttribute('aria-expanded', String(!folded));
    padToggle.setAttribute('aria-label', t(folded ? 'bar.unfold' : 'bar.fold'));
    setClass($('viewer'), 'bar-folded', folded);
    touchBar.hidden = cramped;
    mouseDock.hidden = false;
    mouseButton.hidden = false;
    const mode = mouseButton.querySelector('.barLabel');
    mode.dataset.i18n = mouseOn ? 'bar.mouse' : 'bar.touch';
    mode.textContent = t(mode.dataset.i18n);
    setDockHidden(dockKeyboard, watch || kbOpen || folded);
    dockKeyboard.setAttribute('aria-pressed', String(kbOpen));
    dockKeyboard.hidden = false;
    mouseButton.setAttribute('aria-pressed', String(mouseOn));
    if (mouseOn && !watch) input.showCursor();
    else input.syncCursor();
  }

  mouseButton.addEventListener('pointerdown', () => {
    input.flushPendingTap?.();
  });

  function setTouch(value) {
    const prefs = getPrefs();
    if (!prefs) return;
    prefs.touch = value;
    writeStorage('localStorage', TOUCH_KEY, prefs.touch);
    save();
    refreshTouchMode();
    syncKeyBarPosition();
  }

  mouseButton.onclick = () => {
    input.flushPendingTap?.();
    const prefs = getPrefs();
    if (!prefs) return;
    // Over the keyboard there is no room for a panel, and it would take the focus from the text.
    if (keyBar.hidden) {
      return openTouchPanel({
        touch: prefs.touch,
        dock: dockSize(),
        setTouch,
        setDock: (size) => { writeStorage('localStorage', DOCK_KEY, size); refreshTouchMode(); },
      });
    }
    setTouch(prefs.touch === 'direct' ? 'mouse' : 'direct');
    tell(t(prefs.touch === 'direct' ? 'touch.direct' : 'touch.mouse'), 5000);
    restoreStageFocus?.(mouseButton);
  };

  // The other screens of this computer that are open.
  window.addEventListener('storage', ({ key, newValue }) => {
    const prefs = getPrefs();
    if (![TOUCH_KEY, DOCK_KEY].includes(key) || !newValue || !prefs) return;
    if (key === TOUCH_KEY) prefs.touch = newValue;
    refreshTouchMode();
  });

  padToggle.onclick = () => {
    const prefs = getPrefs();
    if (!prefs) return;
    prefs.padHidden = !prefs.padHidden;
    save();
    refreshTouchMode();
    restoreStageFocus?.(padToggle);
  };

  // It moves when the keyboard goes by itself or comes back, and may come to lie under a tap for a letter.
  mouseDock.addEventListener('pointerdown', (e) => {
    if (!input.isMissedTap()) return;
    e.preventDefault();
    e.stopPropagation();
    // Browsers open a keyboard only for a finger that lifts.
    window.addEventListener('pointerup', input.takeMissedTap, { once: true });
  }, true);

  for (const btn of mouseDock.querySelectorAll('[data-mouse-btn]')) {
    const code = Number(btn.dataset.mouseBtn);
    let activeDrag = null;
    const release = (e) => {
      if (activeDrag && e?.pointerId != null && e.pointerId !== activeDrag.id) return;
      const wasMoved = Boolean(activeDrag?.moved);
      activeDrag = null;
      if (wasMoved) {
        draggingCount = Math.max(0, draggingCount - 1);
        if (draggingCount === 0) {
          mouseDock.classList.remove('dragging');
          mouseDock.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
          mouseDock.style.transform = '';
        }
      }
      if (!btn.classList.contains('held')) return;
      btn.classList.remove('held');
      if (e?.pointerId != null && btn.hasPointerCapture?.(e.pointerId)) {
        btn.releasePointerCapture(e.pointerId);
      }
      input.mouseButtonUp(code);
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeDrag) return;
      btn.classList.add('held');
      try { btn.setPointerCapture?.(e.pointerId); } catch {}
      activeDrag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
      };
      input.mouseButtonDown(code);
    });
    btn.addEventListener('pointermove', (e) => {
      if (!activeDrag || e.pointerId !== activeDrag.id) return;
      e.preventDefault();
      e.stopPropagation();
      const ox = e.clientX - activeDrag.startX;
      const oy = e.clientY - activeDrag.startY;
      if (!activeDrag.moved) {
        if (Math.hypot(ox, oy) < 8) return;
        activeDrag.moved = true;
        activeDrag.lastX = e.clientX;
        activeDrag.lastY = e.clientY;
        draggingCount += 1;
        mouseDock.classList.add('dragging');
      }
      const tx = (14 * Math.tanh(ox / 60)).toFixed(2);
      const ty = ((oy < 0 ? 6 : 2) * Math.tanh(oy / 50)).toFixed(2);
      mouseDock.style.transition = 'none';
      mouseDock.style.transform = `translate3d(calc(-50% + ${tx}px), ${ty}px, 0) scale(var(--dock-scale, 1))`;
      const dx = e.clientX - activeDrag.lastX;
      const dy = e.clientY - activeDrag.lastY;
      activeDrag.lastX = e.clientX;
      activeDrag.lastY = e.clientY;
      if (dx || dy) input.dragMouse(dx, dy);
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  }

  const mouseWheel = $('mouseWheel');
  if (mouseWheel) {
    let wheelDrag = null;
    let wheelOffset = 0;
    const wheelAccel = (speedPxPerMs) => {
      const t = Math.max(0, Math.min(1, (speedPxPerMs - 0.18) / 1.32));
      return 1 + 1.4 * t * t * (3 - 2 * t);
    };
    const tickWheelHold = (now) => {
      if (!wheelDrag) return;
      const dt = Math.min(0.05, Math.max(0, (now - wheelDrag.lastTickAt) / 1000));
      wheelDrag.lastTickAt = now;
      const offset = wheelDrag.currentY - wheelDrag.startY;
      const absOffset = Math.abs(offset) * (offset > 0 ? 1.35 : 1);
      if (absOffset >= 20 && now - wheelDrag.lastMoveAt >= 280 && dt > 0) {
        const excess = Math.min(48, absOffset - 20);
        const speed = 110 + excess * 9;
        const step = Math.sign(offset) * speed * dt;
        wheelOffset = (wheelOffset + step * 0.45) % 600;
        mouseWheel.style.setProperty('--wheel-offset', wheelOffset.toFixed(1) + 'px');
        input.scroll(0, step);
      }
      wheelDrag.autoRaf = requestAnimationFrame(tickWheelHold);
    };
    const endWheel = (e, triggerTap) => {
      if (!wheelDrag || (e && wheelDrag.id !== e.pointerId)) return;
      const wasScrolled = wheelDrag.scrolled;
      if (wheelDrag.autoRaf) cancelAnimationFrame(wheelDrag.autoRaf);
      if (e?.pointerId != null && mouseWheel.hasPointerCapture?.(e.pointerId)) {
        mouseWheel.releasePointerCapture(e.pointerId);
      }
      mouseWheel.classList.remove('held', 'scrolling');
      wheelDrag = null;
      if (triggerTap && !wasScrolled) {
        input.mouseButtonDown(1);
        input.mouseButtonUp(1);
      }
    };
    mouseWheel.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { mouseWheel.setPointerCapture?.(e.pointerId); } catch {}
      mouseWheel.classList.add('held');
      const now = performance.now();
      wheelDrag = {
        id: e.pointerId,
        startY: e.clientY,
        lastY: e.clientY,
        currentY: e.clientY,
        scrolled: false,
        lastMoveAt: now,
        lastEventAt: now,
        lastTickAt: now,
        velEma: 0,
        autoRaf: 0,
      };
    });
    mouseWheel.addEventListener('pointermove', (e) => {
      if (!wheelDrag || wheelDrag.id !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      const dy = e.clientY - wheelDrag.lastY;
      wheelDrag.currentY = e.clientY;
      if (!wheelDrag.scrolled) {
        if (Math.abs(e.clientY - wheelDrag.startY) < 4) return;
        wheelDrag.scrolled = true;
        mouseWheel.classList.remove('held');
        mouseWheel.classList.add('scrolling');
        wheelDrag.lastTickAt = now;
        wheelDrag.autoRaf = requestAnimationFrame(tickWheelHold);
      }
      const gapMs = now - wheelDrag.lastEventAt;
      wheelDrag.lastEventAt = now;
      if (gapMs > 90) {
        wheelDrag.velEma = 0;
      }
      if (Math.abs(dy) >= 0.5) {
        wheelDrag.lastMoveAt = now;
        const dtMs = Math.max(4, Math.min(80, gapMs));
        const instSpeed = Math.abs(dy) / dtMs;
        wheelDrag.velEma = wheelDrag.velEma > 0 ? wheelDrag.velEma * 0.6 + instSpeed * 0.4 : instSpeed;
      }
      wheelDrag.lastY = e.clientY;
      wheelOffset = (wheelOffset + dy) % 600;
      mouseWheel.style.setProperty('--wheel-offset', wheelOffset.toFixed(1) + 'px');
      const dirGain = dy > 0 ? 1.45 : 1;
      const accel = wheelAccel(wheelDrag.velEma);
      input.scroll(0, dy * 2.2 * dirGain * accel);
    });
    mouseWheel.addEventListener('pointerup', (e) => endWheel(e, true));
    mouseWheel.addEventListener('pointercancel', (e) => endWheel(e, false));
    mouseWheel.addEventListener('lostpointercapture', (e) => endWheel(e, false));
  }

  const KB_DISMISS_DEBOUNCE_MS = 300;
  const KB_TURN_MS = 1500; // a phone that is turned puts its keyboard away and brings it back
  let kbTurnedAt = -KB_TURN_MS;
  const KB_CLOSING_MS = 700;
  const unobstructedHeightByWidth = new Map();
  let hadVisibleKeyboard = false;
  let fullViewportHeight = window.visualViewport?.height || window.innerHeight || 0;
  if (window.innerWidth > 0 && fullViewportHeight > 0) {
    unobstructedHeightByWidth.set(window.innerWidth, fullViewportHeight);
  }
  let kbOpenWidth = 0;
  let kbPage = { width: 0, share: 1 };
  let kbBaselineHeight = 0;
  let kbMinHeight = 0;
  let kbDismissTimer = 0;
  let kbClosedAt = -Infinity;

  function cancelKbDismissTimer() {
    if (kbDismissTimer) {
      clearTimeout(kbDismissTimer);
      kbDismissTimer = 0;
    }
  }

  // The phone turns the whole page: a pane of a split view is only a share of it.
  function wholePage() {
    return isPane()
      ? { width: window.top.innerWidth, share: window.frameElement.offsetHeight / window.top.document.getElementById('split').offsetHeight || 1 }
      : { width: window.innerWidth || 0, share: 1 };
  }

  function currentKeyboardMetrics() {
    const vv = window.visualViewport;
    const currentWidth = window.innerWidth || 0;
    const currentHeight = vv ? vv.height : (window.innerHeight || 0);
    const kbOffset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    return { currentWidth, currentHeight, kbOffset };
  }

  function resetKeyboardUi({ closeInput = false, force = true } = {}) {
    cancelKbDismissTimer();
    endHold();
    hadVisibleKeyboard = false;
    kbClosedAt = performance.now();
    if (closeInput) input.closeSoftKeyboard();
    if (!nativeRow()) input.clearLatched();
    if (force || !keyBar.hidden) {
      keyBar.hidden = true;
      zoom?.setKeyboardInset?.(0);
      refreshTouchMode();
      // A page turned while the keyboard slides away passes through heights it does not keep.
      setTimeout(syncKeyBarPosition, KB_CLOSING_MS);
    }
  }

  function dismissStaleSoftKeyboard() {
    resetKeyboardUi({ closeInput: true, force: false });
  }

  function syncKeyBarPosition() {
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    const { currentWidth, currentHeight, kbOffset } = currentKeyboardMetrics();
    // On the shared parent: the composed syllable sits just above the keys.
    keyBar.parentElement.style.setProperty('--kb-offset', kbOffset + 'px');
    if (keyBar.hidden) {
      cancelKbDismissTimer();
      // Another pane may have the keyboard: this height says nothing about the page without one.
      const inUse = !isPane() || window.top.document.activeElement === window.frameElement;
      if (inUse) fullViewportHeight = currentHeight;
      if (inUse && currentWidth > 0 && currentHeight > 0) {
        const prev = unobstructedHeightByWidth.get(currentWidth) || 0;
        const closing = performance.now() - kbClosedAt < KB_CLOSING_MS;
        if (!closing || currentHeight >= prev) {
          unobstructedHeightByWidth.set(currentWidth, currentHeight);
        }
      }
    } else {
      if (currentWidth !== kbOpenWidth) {
        const prevWidth = kbPage.width;
        const prevBaseline = kbBaselineHeight / kbPage.share;
        kbOpenWidth = currentWidth;
        kbTurnedAt = performance.now();
        cancelKbDismissTimer();
        kbPage = wholePage();
        kbMinHeight = currentHeight;
        const known = unobstructedHeightByWidth.get(currentWidth);
        if (known != null) {
          kbBaselineHeight = known;
        } else {
          const sw = window.screen?.width || 0;
          const sh = window.screen?.height || 0;
          const prevScreenH = prevWidth > 0 && sw > 0 && sh > 0
            ? (Math.abs(prevWidth - sw) <= Math.abs(prevWidth - sh) ? sh : sw)
            : 0;
          const chromeInset = prevScreenH > prevBaseline && prevBaseline > 0
            ? Math.min(120, prevScreenH - prevBaseline)
            : 0;
          kbBaselineHeight = Math.max(currentHeight, (prevWidth - chromeInset) * kbPage.share);
        }
      } else if (currentHeight > 0) {
        if (kbMinHeight === 0 || currentHeight < kbMinHeight) {
          kbMinHeight = currentHeight;
        }
        if (currentHeight > kbBaselineHeight) {
          kbBaselineHeight = currentHeight;
          if (currentWidth > 0) unobstructedHeightByWidth.set(currentWidth, currentHeight);
        }
        if (kbMinHeight > 0 && currentHeight - kbMinHeight >= 80) {
          hadVisibleKeyboard = true;
        }
      }
      const layoutShrink = Math.max(0, kbBaselineHeight - currentHeight);
      const effectiveKbHeight = Math.max(kbOffset, layoutShrink);
      if (effectiveKbHeight >= 80) {
        hadVisibleKeyboard = true;
        cancelKbDismissTimer();
      } else if (hadVisibleKeyboard && effectiveKbHeight < 75 && !kbDismissTimer) {
        kbDismissTimer = setTimeout(() => {
          kbDismissTimer = 0;
          if (keyBar.hidden) return;
          const m = currentKeyboardMetrics();
          const shrink = Math.max(0, kbBaselineHeight - m.currentHeight);
          if (Math.max(m.kbOffset, shrink) < 75) {
            dismissStaleSoftKeyboard();
          }
        }, Math.max(KB_DISMISS_DEBOUNCE_MS, kbTurnedAt + KB_TURN_MS - performance.now()));
      }
    }
    if (!keyBar.hidden) refreshTouchMode();
    const keysHeight = nativeRow() ? 0 : keyBar.offsetHeight || 82;
    keyBar.parentElement.style.setProperty('--keys-height', keysHeight + 'px');
    const barHeight = keysHeight + ($('viewer').classList.contains('typed-text') ? FIELD_HEIGHT : 0);
    const rowHeight = keyBar.firstElementChild?.offsetHeight || 32;
    const rowMargin = rowHeight + 4;
    keyBar.parentElement.style.setProperty('--keybar-height', (keyBar.hidden ? 0 : barHeight) + 'px');
    const dockHeight = keyBar.hidden || mouseDock.classList.contains('dock-hidden') ? 0 : DOCK_TYPING_HEIGHT;
    keyBar.parentElement.style.setProperty('--dock-height', dockHeight + 'px');
    // An app that shrinks the page instead still has a keyboard open.
    const inset = keyBar.hidden ? 0 : Math.max(1, kbOffset + barHeight + dockHeight);
    zoom?.setKeyboardInset?.(inset, input.getAnchorClientY?.(), rowMargin, input.getAnchor?.());
  }
  if (touchViewer) {
    keySettings.setOnChange(() => { if (!keyBar.hidden) syncKeyBarPosition(); });
    window.addEventListener('resize', syncKeyBarPosition);
    window.visualViewport?.addEventListener('resize', syncKeyBarPosition);
    window.visualViewport?.addEventListener('scroll', syncKeyBarPosition);
    $('stage')?.addEventListener?.('touchstart', () => {
      if (kbDismissTimer) dismissStaleSoftKeyboard();
    }, { capture: true, passive: true });
  }

  const HOLD_MS = 400;
  const REPEAT_MS = 45;
  let keyHold = 0;
  const endHold = () => clearTimeout(keyHold);
  window.addEventListener('blur', endHold);
  // A long press belongs to the key, not to the browser's own menu.
  keyBar.addEventListener('contextmenu', (e) => e.preventDefault());

  const modButtons = new Map();
  input.onModifiersChange = () => {
    for (const [code, b] of modButtons) {
      b.setAttribute('aria-pressed', String(input.hasModifier(code)));
    }
    try { nativeShell()?.modifiers?.(Object.keys(modifierBits).filter(input.hasModifier)); } catch {}
  };

  function buildKeyBar() {
    endHold();
    keyBar.replaceChildren();
    modButtons.clear();
    const platform = getHost()?.platform;
    const isWin = platform === 'windows';
    const isLinux = platform === 'linux' || platform === 'android';
    const mods = isWin
      ? [
          ['ControlLeft', 'Ctrl'],
          ['MetaLeft', 'Win'],
          ['AltLeft', 'Alt'],
          ['ShiftLeft', 'Shift'],
        ]
      : isLinux
        ? [
            ['ControlLeft', 'Ctrl'],
            ['MetaLeft', 'Super'],
            ['AltLeft', 'Alt'],
            ['ShiftLeft', 'Shift'],
          ].filter(([code]) => platform !== 'android' || code !== 'MetaLeft')
        : [
            ['ControlLeft', '⌃'],
            ['AltLeft', '⌥'],
            ['MetaLeft', '⌘'],
            ['ShiftLeft', '⇧'],
          ];
    const quickCombos =
      isWin || isLinux
        ? [
            ['ControlLeft', 'KeyC', 'Ctrl+C'],
            ['ControlLeft', 'KeyV', 'Ctrl+V'],
          ]
        : [
            ['MetaLeft', 'KeyC', '⌘C'],
            ['MetaLeft', 'KeyV', '⌘V'],
          ];

    const preventBlur = (btn) => {
      btn.addEventListener('pointerdown', (e) => e.preventDefault());
      btn.addEventListener('mousedown', (e) => e.preventDefault());
    };

    const addTap = (row, code, label, onHold) => {
      const b = el('button', label);
      b.type = 'button';
      preventBlur(b);
      let held = false;
      b.addEventListener('pointerdown', () => {
        held = false;
        endHold();
        keyHold = setTimeout(() => { held = true; onHold(code, label); }, HOLD_MS);
      });
      for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) b.addEventListener(end, endHold);
      b.onclick = () => {
        if (!held) input.keyTap(code);
        held = false;
      };
      row.append(b);
    };

    const repeat = (code) => {
      const on = mods.map(([mod]) => mod).filter((mod) => input.hasModifier(mod));
      const press = () => (on.length ? input.chord([...on, code]) : input.keyTap(code));
      press();
      keyHold = setInterval(press, REPEAT_MS);
    };

    /** The same row offers the held key with each modifier, so the keyboard stays up. */
    const offerModifiers = (code, label) => {
      const offer = (text, css, press) => {
        const b = el('button', text, css);
        b.type = 'button';
        preventBlur(b);
        // The finger that held the key is still down; its click lands on whatever replaced the key.
        let pressed = false;
        b.addEventListener('pointerdown', () => { pressed = true; });
        b.onclick = (e) => {
          if (pressed || !e.detail) press();
        };
        return b;
      };
      const cancel = offer('✕', 'keyBarHide', buildKeyBar);
      cancel.setAttribute('aria-label', t('toast.dismiss'));
      topRow.replaceChildren(...mods.map(([mod, name]) => offer(`${name} ${label}`, '', () => {
        input.chord([mod, code]);
        buildKeyBar();
      })), cancel);
    };

    const addMod = (row, code, label) => {
      const b = el('button', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(input.hasModifier(code)));
      preventBlur(b);
      b.onclick = () => input.toggleModifier(code);
      modButtons.set(code, b);
      row.append(b);
    };

    const topRow = el('div', null, 'keyBarRow');
    addTap(topRow, 'Escape', 'Esc', offerModifiers);
    addTap(topRow, 'Tab', 'Tab', offerModifiers);
    const arrowGroup = el('div', null, 'keyBarArrows');
    for (const [code, label] of [
      ['ArrowUp', '▲'],
      ['ArrowDown', '▼'],
      ['ArrowLeft', '◀'],
      ['ArrowRight', '▶'],
    ]) {
      addTap(arrowGroup, code, label, repeat);
    }
    topRow.append(arrowGroup);
    addTap(topRow, 'Delete', 'Del', repeat);

    const botRow = el('div', null, 'keyBarRow');
    for (const [code, label] of mods) addMod(botRow, code, label);
    for (const [modCode, keyCode, label] of quickCombos) {
      const b = el('button', label);
      b.type = 'button';
      preventBlur(b);
      b.onclick = () => input.keyCombo(modCode, keyCode);
      botRow.append(b);
    }

    const hideBtn = el('button', '⌄', 'keyBarHide');
    hideBtn.type = 'button';
    hideBtn.setAttribute('aria-label', t('keys.hide'));
    hideBtn.dataset.i18nAria = 'keys.hide';
    preventBlur(hideBtn);
    hideBtn.onclick = (e) => {
      guardSecondTap(e);
      resetKeyboardUi({ closeInput: true });
      if (input.isAndroidProxy?.()) hideBtn.blur?.();
      else restoreStageFocus?.(hideBtn);
    };
    botRow.append(hideBtn);
    keyBar.append(topRow, botRow);
  }

  function onSoftKeyboardOpened() {
    if (!touchViewer) return;
    cancelKbDismissTimer();
    hadVisibleKeyboard = false;
    const currentWidth = window.innerWidth || 0;
    const currentHeight = window.visualViewport?.height || window.innerHeight || 0;
    kbOpenWidth = currentWidth;
    kbPage = wholePage();
    kbMinHeight = currentHeight;
    kbBaselineHeight = unobstructedHeightByWidth.get(currentWidth) ?? (fullViewportHeight || currentHeight);
    buildKeyBar();
    keyBar.classList.toggle('native', nativeRow());
    keyBar.hidden = false;
    refreshTouchMode();
    syncKeyBarPosition();
    setTimeout(syncKeyBarPosition, 120);
  }
  if (input.isAndroidProxy?.()) {
    input.setOnSoftKeyboardStateChange?.((open) => {
      if (open) onSoftKeyboardOpened();
      else resetKeyboardUi();
    });
  } else {
    softKeyboard.addEventListener('focus', onSoftKeyboardOpened);
    softKeyboard.addEventListener('blur', () => {
      resetKeyboardUi();
    });
  }

  const toggleSoftKeyboard = () => {
    input.flushPendingTap?.();
    closePanel();
    if (input.isSoftKeyboardOpen()) {
      input.closeSoftKeyboard();
    } else {
      input.openSoftKeyboard();
    }
  };
  dockKeyboard.onclick = (e) => {
    e.stopPropagation();
    guardSecondTap(e);
    toggleSoftKeyboard();
  };
  // A press that takes the focus closes the keyboard: what lies above it moves, and the click goes past its button.
  for (const event of ['pointerdown', 'mousedown']) {
    document.addEventListener(event, (e) => {
      if (mouseButton.contains(e.target) || (!keyBar.hidden && e.target.closest('button'))) e.preventDefault();
    });
  }

  return {
    refreshTouchMode,
    closeKeyboard() {
      if (!keyBar.hidden) resetKeyboardUi({ closeInput: true });
    },
  };
}
