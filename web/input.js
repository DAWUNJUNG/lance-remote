import { setReliableChannelCloseHandler } from './input-sender.js';
import { createKeymap, modifierBits, resolveCombo } from './input-keymap.js';
import { createKeyCodeResolver, isAndroidTouchDevice, isClipboardShortcut } from './input-soft-keyboard.js';
import { installTouchInput } from './input-touch.js';
import { extractClipboardData } from './transfer-clipboard.js';

export { inputSender } from './input-sender.js';

export function detectClientOS() {
  const native = window.trNative?.clientPlatform;
  if (native) return native;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || ua;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Mac/i.test(platform)) return 'macos';
  return /Win/i.test(platform) ? 'windows' : 'linux';
}

const buttonBits = [1, 4, 2, 8, 16];
// What is typed while the link is down goes out when it is back, unless it has waited longer than this.
const TYPING_WAIT_MS = 8000;
// A dead link is noticed this much later; what went into it until then may be lost.
const UNNOTICED_MS = 6000;
// The turn of a wheel is over when it has stood still for so long.
const WHEEL_END_MS = 250;
/** How long the window switcher waits for the next press before it takes the window it is on. */
export const SWITCH_END_MS = 1200;
const clamp = (n) => Math.max(0, Math.min(1, n));

export function installInput({ stage, zoom, touchViewer, touchCursor, softKeyboard, send, cancelPending, mode, getHost, getKeySettings, onLeave, onBeforePaste, onRemoteClipboardAction, onTypingLost, pasteTimeoutMs = 10000 }) {
  const rawTransmit = send;
  let wireButtons = 0;
  let flushPendingTapRef = null;
  function transmit(event) {
    // Queued events outlive the moment they were made in; the wire state is what the host believes.
    if (event?.type === 'pointer' || event?.type === 'wheel') {
      event.modifiers = wireModMask() | (event.modifiers & 16);
    }
    const ok = rawTransmit(event);
    if (event?.type === 'pointer') {
      if (ok === false) {
        if (event.action === 'down' || event.action === 'up') wireButtons = 0;
      } else if (event.action === 'down') {
        wireButtons |= buttonBits[event.button] || 0;
      } else if (event.action === 'up') {
        wireButtons &= ~(buttonBits[event.button] || 0);
      }
    }
    return ok;
  }
  let pendingInput = null;
  let inputGeneration = 0;
  let queuedMove = null;
  const queuedTaps = [];
  function enqueue(command) {
    if (!pendingInput) {
      const result = command();
      if (!result?.then) return result;
      pendingInput = result;
    } else {
      const generation = inputGeneration;
      pendingInput = pendingInput.then(() => {
        if (generation === inputGeneration) return command();
      });
    }
    const tail = pendingInput;
    tail.finally(() => { if (pendingInput === tail) pendingInput = null; });
  }
  let gate = null;
  let typedAt = -Infinity;
  /** Nothing reaches the host until linkUp. Keys and text wait for that; clicks do not, the picture is old. */
  function linkDown(sessionOver = true, emitWire = true) {
    const unsure = performance.now() - typedAt < UNNOTICED_MS;
    if (sessionOver) letGo(emitWire);
    gate ||= {};
    if (!gate.over) {
      gate.over = new Promise((resolve) => { gate.open = resolve; });
      const { over } = gate;
      enqueue(() => over);
    }
    // The old session never recovered: nobody knows what it still delivered.
    if (!sessionOver) gate.unsure = unsure;
    else if (gate.unsure) gate.lost = true;
  }
  function linkUp() {
    if (!gate) return;
    const { open, lost, timer } = gate;
    clearTimeout(timer);
    gate = null;
    open();
    if (lost) onTypingLost?.();
  }
  function typed() {
    endSwitch();
    typedAt = performance.now();
    if (!gate || gate.timer) return;
    gate.timer = setTimeout(() => {
      gate.timer = 0;
      gate.lost = true;
      dropQueue();
      cancelSoftKeyboard();
    }, TYPING_WAIT_MS);
  }
  function dropQueue() {
    inputGeneration++;
    pendingInput = null;
    queuedMove = null;
    queuedTaps.length = 0;
    const over = gate?.over;
    if (over) enqueue(() => over);
  }
  function commitTap(tap, emitTap) {
    if (!tap) return;
    if (!pendingInput) {
      emitTap(tap, false);
      return;
    }
    queuedTaps.push({ tap, emitTap });
    enqueue(() => {
      const idx = queuedTaps.findIndex((entry) => entry.tap === tap);
      if (idx >= 0) queuedTaps.splice(idx, 1);
      emitTap(tap, true);
    });
  }
  send = (event) => {
    if (event?.type === 'text') typed();
    else if (gate && !(event.action === 'up' && wireButtons & buttonBits[event.button])) return;
    if (event?.type === 'key' || event?.type === 'text') flushPendingTapRef?.();
    if (event.type === 'wheel') endSwitch();
    if (event.type === 'wheel' || (event.type === 'pointer' && event.action === 'down')) {
      runKeys(currentKeymap().settle());
    }
    if (pendingInput && event.type === 'pointer' && event.action === 'move') {
      if (
        queuedMove &&
        queuedMove.event.buttons === event.buttons &&
        queuedMove.event.modifiers === event.modifiers
      ) {
        queuedMove.event = event;
      } else {
        const slot = { event };
        queuedMove = slot;
        enqueue(() => {
          if (queuedMove === slot) queuedMove = null;
          transmit(slot.event);
        });
      }
      return;
    }
    queuedMove = null;
    enqueue(() => transmit(event));
    if (event.type === 'wheel' && latched.size) {
      clearTimeout(wheelEnd);
      wheelEnd = setTimeout(clearLatched, WHEEL_END_MS);
    }
  };
  let wheelEnd = 0;
  const activePasteControllers = new Set();
  function paste(command, payloadPromise, onCancel) {
    flushPendingTapRef?.();
    const generation = inputGeneration;
    const prev = pendingInput;
    const controller = new AbortController();
    activePasteControllers.add(controller);
    const ready = (async () => {
      if (prev) await prev;
      const payload = payloadPromise ? await payloadPromise : undefined;
      if (generation !== inputGeneration || controller.signal.aborted) return { cancelled: true };
      return payload;
    })();
    let resetTimer = null;
    let syncPromise;
    try {
      syncPromise = Promise.resolve(
        onBeforePaste(ready, { signal: controller.signal, keepAlive: () => resetTimer?.() }),
      ).catch(() => false);
    } catch {
      syncPromise = Promise.resolve(false);
    }
    enqueue(async () => {
      let timer = null;
      let onAbort = null;
      try {
        await ready;
        let proceed;
        if (controller.signal.aborted) {
          proceed = false;
        } else {
          const raceAbort = new Promise((resolve) => {
            onAbort = () => resolve(false);
            controller.signal.addEventListener('abort', onAbort, { once: true });
            const armTimer = () => {
              if (timer) clearTimeout(timer);
              if (pasteTimeoutMs > 0 && !controller.signal.aborted) {
                timer = setTimeout(() => {
                  controller.abort('timeout');
                  resolve(false);
                }, pasteTimeoutMs);
              }
            };
            resetTimer = armTimer;
            armTimer();
          });
          proceed = await Promise.race([syncPromise.catch(() => false), raceAbort]);
        }
        if (generation === inputGeneration && !controller.signal.aborted && proceed !== false) command();
        else if (generation === inputGeneration) onCancel?.();
      } finally {
        resetTimer = null;
        if (timer) clearTimeout(timer);
        if (onAbort) controller.signal.removeEventListener('abort', onAbort);
        activePasteControllers.delete(controller);
      }
    });
  }
  const isAppleClient =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const isMacClient =
    isAppleClient &&
    !/iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  let pasteCatcher = null;
  let capturingPaste = false;
  if (typeof document.createElement === 'function' && typeof stage.append === 'function') {
    pasteCatcher = document.createElement('div');
    pasteCatcher.tabIndex = -1;
    pasteCatcher.contentEditable = 'true';
    pasteCatcher.spellcheck = false;
    pasteCatcher.setAttribute?.('aria-hidden', 'true');
    pasteCatcher.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none;font-size:16px;user-select:text;-webkit-user-select:text;';
    pasteCatcher.addEventListener?.('blur', () => {
      if (!capturingPaste) return;
      capturingPaste = false;
      pasteCatcher.textContent = '';
      releaseAll();
    });
    stage.append(pasteCatcher);
  }
  function restoreFromPasteCatcher() {
    if (!capturingPaste) return;
    capturingPaste = false;
    if (pasteCatcher) {
      pasteCatcher.textContent = '';
      if (document.activeElement === pasteCatcher) {
        stage.focus({ preventScroll: true });
      }
    }
  }
  let pendingPaste = null;
  function clearPendingPaste() {
    restoreFromPasteCatcher();
    if (!pendingPaste) return;
    const entry = pendingPaste;
    pendingPaste = null;
    clearTimeout(entry.timer);
    entry.resolve(undefined);
  }
  const state = {
    pos: { x: 0.5, y: 0.5 },
    buttons: 0,
    // code -> whether it stays down until it is tapped again; the others are used up by the next key or click
    latched: new Map(),
  };
  let lastClick = { button: -1, count: 0 };
  const isAndroidTouch = isAndroidTouchDevice(touchViewer);
  const held = new Set();
  const wireHeld = new Set();
  const keyResolver = createKeyCodeResolver(held, {
    androidFallback: isAndroidTouch,
    getHostPlatform: () => getHost?.()?.platform || '',
  });
  const pendingModReleases = new Map();
  const { latched } = state;
  const clientOS = detectClientOS();
  let keymap = createKeymap({ clientOS });
  function currentKeymap() {
    const hostOS = getHost?.()?.platform || '';
    const { keymap: mode = 'smart', capsHangul = false } = getKeySettings?.() || {};
    if (keymap.hostOS !== hostOS || keymap.mode !== mode || keymap.capsHangul !== capsHangul) {
      // Keys only: this can run in the middle of a click.
      runKeys(keymap.release());
      keymap = createKeymap({ clientOS, hostOS, mode, capsHangul });
    }
    return keymap;
  }
  const hasPhysicalControl = () =>
    held.has('ControlLeft') || held.has('ControlRight') ||
    latched.has('ControlLeft') || latched.has('ControlRight');
  let onModifiersChange = null;
  function wireModMask() {
    let mask = 0;
    for (const code of wireHeld) mask |= modifierBits[code] || 0;
    return mask;
  }
  function emitKey(action, code, flags = 0, repeat = false) {
    if (!code || code === 'Unidentified') return false;
    const bit = modifierBits[code] || 0;
    const caps = flags & 16;
    if (action === 'up') {
      if (!wireHeld.has(code)) return false;
      wireHeld.delete(code);
      const outMods = wireModMask() | caps;
      const ok = transmit({ type: 'key', action: 'up', code, modifiers: outMods, repeat: false });
      if (ok === false) {
        wireHeld.clear();
        keymap.release();
        return false;
      }
      return true;
    }
    const outMods = wireModMask() | bit | caps;
    const ok = transmit({ type: 'key', action: 'down', code, modifiers: outMods, repeat: Boolean(repeat) });
    if (ok === false) {
      wireHeld.clear();
      keymap.release();
      return false;
    }
    wireHeld.add(code);
    return true;
  }
  function emitOps(ops, caps = 0) {
    for (const { action, code, repeat } of ops) {
      // A soft modifier may already hold this code down.
      if (action === 'down' && modifierBits[code] && wireHeld.has(code)) continue;
      if (action === 'up' && latched.delete(code)) onModifiersChange?.();
      emitKey(action, code, caps, repeat);
    }
  }
  function runKeys(ops, caps = 0) {
    if (!ops.length) return;
    flushPendingTapRef?.();
    queuedMove = null;
    enqueue(() => emitOps(ops, caps));
  }
  function rawEventModifiers(event) {
    return (
      (event?.shiftKey ? 1 : 0) |
      (event?.ctrlKey ? 2 : 0) |
      (event?.altKey ? 4 : 0) |
      (event?.metaKey ? 8 : 0) |
      (event?.getModifierState?.('CapsLock') ? 16 : 0)
    );
  }
  const capsBit = (event) => (keymap.capsHangul ? 0 : rawEventModifiers(event) & 16);
  function latchedMask() {
    let mask = 0;
    for (const code of latched.keys()) mask |= modifierBits[code];
    return mask;
  }
  function modifiers(event) {
    if (event) runKeys(currentKeymap().sync(rawEventModifiers(event) & 15));
    return keymap.mask | latchedMask() | capsBit(event);
  }
  function key(action, code, flags = 0, repeat = false) {
    flushPendingTapRef?.();
    queuedMove = null;
    enqueue(() => emitKey(action, code, flags, repeat));
  }
  function consumeLatched() {
    const codes = [...latched].filter(([, locked]) => !locked).map(([code]) => code);
    if (!codes.length) return codes;
    for (const code of codes) latched.delete(code);
    for (const c of codes) pendingModReleases.set(c, (pendingModReleases.get(c) || 0) + 1);
    onModifiersChange?.();
    return codes;
  }
  function releaseLatchedCodes(codes, emit) {
    const active = [];
    for (const c of codes) {
      const n = pendingModReleases.get(c) || 0;
      if (!n) continue;
      if (n === 1) pendingModReleases.delete(c);
      else pendingModReleases.set(c, n - 1);
      if (!keymap.holds(c)) active.push(c);
    }
    for (const c of active) {
      emit('up', c, 0);
    }
  }
  function clearLatched() {
    const codes = consumeLatched();
    if (!codes.length) return;
    releaseLatchedCodes(codes, (action, code, flags) => key(action, code, flags));
  }
  function keyTap(code, shift = false) {
    typed();
    endText();
    const consumed = latched.size && !modifierBits[code] ? consumeLatched() : [];
    flushPendingTapRef?.();
    queuedMove = null;
    enqueue(() => {
      const pressShift = shift && !modifierBits[code] && !wireHeld.has('ShiftLeft') && !wireHeld.has('ShiftRight');
      if (pressShift) emitKey('down', 'ShiftLeft', 0);
      emitKey('down', code, 0);
      emitKey('up', code, 0);
      if (pressShift) emitKey('up', 'ShiftLeft', 0);
      if (consumed.length) releaseLatchedCodes(consumed, emitKey);
    });
  }
  /** Down until the next key or click; with `lock` until it is toggled again. */
  function toggleModifier(code, lock = false) {
    if (!modifierBits[code]) return;
    endText();
    if (lock && latched.has(code)) latched.set(code, true);
    else if (latched.has(code)) {
      latched.delete(code);
      if (!keymap.holds(code)) key('up', code, 0);
    } else {
      latched.set(code, Boolean(lock));
      key('down', code, 0);
    }
    onModifiersChange?.();
  }
  function pointAt(clientX, clientY, crop = false) {
    const frame = zoom.frame;
    if (!frame) return null;
    const { viewport } = zoom;
    if (!crop && (clientX < viewport.left || clientX >= viewport.left + viewport.width ||
                  clientY < viewport.top || clientY >= viewport.top + viewport.height)) return null;
    if (!crop && (clientX < frame.left || clientX > frame.left + frame.width ||
                  clientY < frame.top || clientY > frame.top + frame.height)) return null;
    const x = (clientX - frame.left) / Math.max(1, frame.width - 1),
      y = (clientY - frame.top) / Math.max(1, frame.height - 1);
    return { x: clamp(x), y: clamp(y) };
  }
  function pointer(action, button, flags = 0, detail = 0, direct = false) {
    if (action === 'down') {
      endSwitch();
      endText();
      const now = performance.now();
      const frame = zoom.frame;
      const adjacent =
        frame &&
        Math.abs(lastClick.x - state.pos.x) * frame.width < 5 &&
        Math.abs(lastClick.y - state.pos.y) * frame.height < 5;
      const count =
        detail ||
        (lastClick.button === button && now - lastClick.at < 480 && adjacent
          ? Math.min(3, lastClick.count + 1)
          : 1);
      lastClick = { ...state.pos, button, count, at: now };
      state.buttons |= buttonBits[button];
    } else if (action === 'up') {
      state.buttons &= ~buttonBits[button];
    }
    const event = {
      type: 'pointer',
      action,
      ...state.pos,
      button,
      buttons: state.buttons,
      clickCount: detail || lastClick.count || 1,
      modifiers: flags,
    };
    if (direct) transmit(event);
    else send(event);
    if (action === 'up' && !state.buttons) clearLatched();
    renderCursor();
  }

  function reconcileButtons(event) {
    if (!state.buttons || typeof event.buttons !== 'number' || isTouchGestureActive()) return;
    const stale = state.buttons & ~event.buttons;
    if (!stale) return;
    const mods = modifiers(event);
    for (let button = 0; button < buttonBits.length; button++) {
      if (stale & buttonBits[button]) pointer('up', button, mods);
    }
  }

  stage.addEventListener('mousedown', (event) => {
    reconcileButtons(event);
    if (event.button === 3 || event.button === 4) event.preventDefault();
    const p = pointAt(event.clientX, event.clientY);
    if (!p || !buttonBits[event.button]) return;
    event.preventDefault();
    stage.focus({ preventScroll: true });
    state.pos = p;
    runKeys(currentKeymap().settle(rawEventModifiers(event) & 15));
    pointer('down', event.button, modifiers(event), event.detail);
  });
  window.addEventListener('mousemove', (event) => {
    updateHudAvoidance(event.clientX, event.clientY);
    reconcileButtons(event);
    if (!state.buttons && !stage.contains(event.target)) return;
    const p = pointAt(event.clientX, event.clientY, Boolean(state.buttons));
    if (!p) return;
    state.pos = p;
    pointer('move', 0, modifiers(event));
  });
  document.addEventListener('mouseleave', () => clearHudAvoidance());
  window.addEventListener('mouseup', (event) => {
    const bit = buttonBits[event.button];
    if (!bit || !(state.buttons & bit)) {
      if ((event.button === 3 || event.button === 4) && (event.target === stage || stage.contains(event.target))) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    state.pos = pointAt(event.clientX, event.clientY, true) || state.pos;
    pointer('up', event.button, modifiers(event), event.detail);
  });
  stage.addEventListener('auxclick', (event) => {
    if (event.button === 3 || event.button === 4) event.preventDefault();
  });
  stage.addEventListener('contextmenu', (event) => event.preventDefault());
  let pinch, pinchTimer;
  function changePinch(point, amount) {
    if (!pinch) send({ type: 'magnify', phase: 'begin', ...point, amount: 0 });
    pinch = point;
    if (amount && Number.isFinite(amount)) send({ type: 'magnify', phase: 'change', ...point, amount });
  }
  function endPinch() {
    if (pinch) send({ type: 'magnify', phase: 'end', ...pinch, amount: 0 });
    pinch = null;
    clearTimeout(pinchTimer);
  }

  // Convert cumulative gesture scale to incremental delta.
  let scale = 1;
  stage.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    if (isTouchGestureActive()) return;
    const point = pointAt(event.clientX, event.clientY);
    if (!point) return;
    scale = 1;
    changePinch(point, 0);
  });
  stage.addEventListener('gesturechange', (event) => {
    event.preventDefault();
    if (isTouchGestureActive() || !pinch) return;
    changePinch(pointAt(event.clientX, event.clientY, true) || pinch, event.scale / scale - 1);
    scale = event.scale;
  });
  stage.addEventListener('gestureend', (event) => {
    event.preventDefault();
    if (!pinch) return;
    endPinch();
  });

  stage.addEventListener(
    'wheel',
    (event) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey) event.preventDefault();
      const p = pointAt(event.clientX, event.clientY);
      if (!p) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
      const isPinchWheel =
        event.ctrlKey &&
        !event.deltaMode &&
        !hasPhysicalControl() &&
        !(event.altKey && held.has('AltRight'));
      if (isPinchWheel) {
        const rawExp = (-event.deltaY * unit) / 100;
        const exp = Number.isFinite(rawExp) ? Math.max(-4, Math.min(4, rawExp)) : 0;
        changePinch(p, Math.expm1(exp));
        clearTimeout(pinchTimer);
        pinchTimer = setTimeout(endPinch, 120);
        return;
      }
      if (pinch) endPinch();
      runKeys(currentKeymap().settle(rawEventModifiers(event) & 15));
      send({
        type: 'wheel',
        ...p,
        dx: event.deltaX * unit,
        dy: event.deltaY * unit,
        modifiers: modifiers(event),
      });
    },
    { passive: false },
  );

  function hardwareKey(event) {
    const down = event.type === 'keydown';
    // The way out for a person without a mouse: every other key belongs to the remote. App shells take it before the page.
    if (down && onLeave && !event.fromShell && event.code === 'KeyM' && event.ctrlKey && event.altKey && event.shiftKey && !event.metaKey) {
      event.preventDefault();
      releaseAll();
      onLeave();
      return;
    }
    const map = currentKeymap();
    const flags = rawEventModifiers(event) & 15;
    const code = keyResolver.resolveEvent(event, (prev) => {
      if (held.delete(prev)) runKeys(map.up(prev), capsBit(event));
    });
    if (!code) return;
    if (!down) {
      event.preventDefault();
      held.delete(code);
      runKeys(map.up(code, { flags, native: event.fromShell }), capsBit(event));
      return;
    }
    if (!modifierBits[code]) {
      typed();
      endText();
    }
    const ops = map.down(code, { repeat: event.repeat, flags, altGraph: event.key === 'AltGraph', native: event.fromShell });
    const pressed = ops.findLast((op) => op.action === 'down' && !modifierBits[op.code])?.code;
    const sentMods = map.mask | latchedMask();
    if (map.hostOS === 'windows' && (sentMods & 14) === 6 && (pressed === 'End' || pressed === 'Delete')) {
      event.preventDefault();
      if (event.repeat) releaseAll();
      else sendSas();
      return;
    }
    const clipAction = pressed && !event.repeat ? isClipboardShortcut(pressed, map.mask) : null;
    if (clipAction === 'paste' && onBeforePaste) {
      const isNativePaste = !event.fromShell && (isMacClient
        ? (event.metaKey && !event.ctrlKey && !event.shiftKey)
        : (event.ctrlKey && !event.metaKey));
      held.add(code);
      const caps = capsBit(event);
      const pasteKeys = () => emitOps(ops, caps);
      // Cancelled: V never goes out, but the modifiers the keymap believes are down still must.
      const skipPaste = () => {
        held.delete(code);
        emitOps(ops.filter((op) => modifierBits[op.code]), caps);
      };
      clearPendingPaste();
      if (!isNativePaste) {
        event.preventDefault();
        paste(pasteKeys, undefined, skipPaste);
        return;
      }
      let resolvePaste;
      const payloadPromise = new Promise((resolve) => { resolvePaste = resolve; });
      const entry = {
        resolve(payload) {
          if (pendingPaste === entry) pendingPaste = null;
          clearTimeout(entry.timer);
          restoreFromPasteCatcher();
          resolvePaste(payload);
        },
        timer: setTimeout(() => entry.resolve(undefined), 80),
      };
      pendingPaste = entry;
      if (pasteCatcher && document.activeElement === stage) {
        capturingPaste = true;
        pasteCatcher.focus({ preventScroll: true });
      }
      paste(pasteKeys, payloadPromise, skipPaste);
      return;
    }
    if (clipAction === 'copy' && onRemoteClipboardAction) {
      enqueue(() => onRemoteClipboardAction());
    }
    event.preventDefault();
    held.add(code);
    runKeys(ops, capsBit(event));
  }
  const connectionEl = document.getElementById?.('connection') || null;
  const panelEl = document.getElementById?.('panel') || null;
  const isUnclaimedFocus = (node) =>
    !node || node === window || node === document ||
    node === document.body || node === document.documentElement;
  function fallbackHardwareKey(event) {
    if (event.defaultPrevented || !keyResolver.hasResolvedKey(event)) return;
    if (!isUnclaimedFocus(document.activeElement) || !isUnclaimedFocus(event.target)) return;
    if (connectionEl && !connectionEl.hidden) return;
    if (panelEl?.open) return;
    if (event.type === 'keydown') {
      if (isAndroidTouch) focusInputProxy();
      else stage.focus?.({ preventScroll: true });
    }
    hardwareKey(event);
  }
  stage.addEventListener('keydown', (event) => {
    // Nobody sees what the keys would do, and Tab has to reach the buttons of the card.
    if (!connectionEl || connectionEl.hidden) hardwareKey(event);
  });
  stage.addEventListener('keyup', hardwareKey);
  window.addEventListener('keydown', fallbackHardwareKey);
  window.addEventListener('keyup', fallbackHardwareKey);
  window.addEventListener('paste', (event) => {
    if (!onBeforePaste || !pendingPaste) return;
    const active = document.activeElement;
    if (active !== stage && !stage.contains(active) && !(isAndroidTouch && active === softKeyboard)) return;
    event.preventDefault();
    pendingPaste.resolve(extractClipboardData(event.clipboardData));
  });

  const {
    renderCursor,
    updateHudAvoidance,
    clearHudAvoidance,
    moveMouse,
    flushPendingTap,
    cancelGesture,
    cancelSoftKeyboard,
    endText,
    isTouchGestureActive,
    openSoftKeyboard,
    resumeTyping,
    isMissedTap,
    takeMissedTap,
    closeSoftKeyboard,
    isSoftKeyboardOpen,
    focusInputProxy,
    isAndroidProxy,
    setOnSoftKeyboardStateChange,
  } = installTouchInput({
    stage,
    zoom,
    touchViewer,
    touchCursor,
    softKeyboard,
    mode,
    state,
    modifiers,
    pointAt,
    pointer,
    commitTap,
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
    onHardwareKey: hardwareKey,
    onProxyBlur: () => releaseAll(),
    isCapturingPaste: () => capturingPaste,
  });
  flushPendingTapRef = flushPendingTap;

  function releaseAll(emitWire = true) {
    cancelSoftKeyboard();
    dropQueue();
    letGo(emitWire);
  }
  /** Lets go of every key and button, but not of what is typed and has not gone out yet. */
  function letGo(emitWire) {
    cancelPending?.();
    rawTransmit.cancelPending?.();
    for (const ctrl of activePasteControllers) {
      try { ctrl.abort('release'); } catch {}
    }
    activePasteControllers.clear();
    clearPendingPaste();
    clearTimeout(switchEnd);
    switchCode = '';
    endPinch();
    const hadLatched = latched.size > 0;
    if (emitWire) {
      const order = [...wireHeld].sort((a, b) => Boolean(modifierBits[a]) - Boolean(modifierBits[b]));
      for (const code of order) emitKey('up', code, 0);
    }
    held.clear();
    wireHeld.clear();
    keyResolver.clear();
    keymap.release();
    latched.clear();
    pendingModReleases.clear();
    if (hadLatched) onModifiersChange?.();
    if (emitWire) {
      const buttonsToRelease = wireButtons | state.buttons;
      for (let button = 0; button < buttonBits.length; button++)
        if (buttonsToRelease & buttonBits[button]) pointer('up', button, 0, 0, true);
    }
    state.buttons = 0;
    wireButtons = 0;
    cancelGesture();
  }
  function sendSas() {
    releaseAll();
    return transmit({ type: 'sas' });
  }
  /** Whether CapsLock is on, from what a shell reports. Its own state comes after the press on macOS, only
      with a later event on Linux and Android, and never on Windows, which does not see the key at all. */
  let shellCaps;
  let caps = false;
  function capsFromShell({ type, code, repeat, capsLock }) {
    const reported = Boolean(capsLock);
    const press = type === 'keydown' && code === 'CapsLock' && !repeat;
    if (shellCaps === undefined) caps = shellCaps = press && clientOS === 'macos' ? !reported : reported;
    if (reported !== shellCaps) caps = shellCaps = reported;
    else if (press) caps = !caps;
    return caps;
  }
  /** Keys captured by the app shell take the same path as DOM key events. */
  function nativeKey(e) {
    if (typeof e?.code !== 'string' || (e.type !== 'keydown' && e.type !== 'keyup')) return;
    if (e.type === 'keydown' && ((connectionEl && !connectionEl.hidden) || panelEl?.open)) return;
    const capsOn = capsFromShell(e);
    hardwareKey({
      type: e.type,
      code: e.code,
      key: e.key || '',
      keyCode: 0,
      location: 0,
      repeat: Boolean(e.repeat),
      shiftKey: Boolean(e.shiftKey),
      ctrlKey: Boolean(e.ctrlKey),
      altKey: Boolean(e.altKey),
      metaKey: Boolean(e.metaKey),
      getModifierState: (name) => name === 'CapsLock' && capsOn,
      preventDefault() {},
      fromShell: true,
    });
    if (e.type === 'keydown' && !modifierBits[e.code] && !e.repeat) clearLatched();
  }
  function combo(id) {
    const codes = resolveCombo(id, getHost?.()?.platform);
    if (!codes) return;
    if (codes === 'sas') {
      sendSas();
      return;
    }
    chord(codes);
  }
  function keyCombo(modCode, keyCode) {
    typed();
    endText();
    const bit = modifierBits[modCode] || 0;
    const consumed = consumeLatched();
    const combo = () => {
      const pressed = !wireHeld.has(modCode);
      if (pressed) emitKey('down', modCode, 0);
      emitKey('down', keyCode, 0);
      emitKey('up', keyCode, 0);
      if (pressed) emitKey('up', modCode, 0);
      if (consumed.length) releaseLatchedCodes(consumed, emitKey);
    };
    if (onBeforePaste && keyCode === 'KeyV' && (bit === 2 || bit === 8)) {
      paste(combo, undefined, () => {
        if (consumed.length) releaseLatchedCodes(consumed, emitKey);
      });
    }
    else if (onRemoteClipboardAction && (keyCode === 'KeyC' || keyCode === 'KeyX') && (bit === 2 || bit === 8)) {
      enqueue(() => {
        onRemoteClipboardAction();
        combo();
      });
    } else enqueue(combo);
  }
  function chord(codes) {
    // Copy and paste take the clipboard along.
    if (codes.length === 2 && modifierBits[codes[0]] & 10 && /^Key[CXV]$/.test(codes[1])) {
      keyCombo(...codes);
      return;
    }
    endText();
    if (codes.length === 2 && codes[1] === 'Tab' && modifierBits[codes[0]] & 12) return switchWindow(codes[0]);
    typed();
    // A latched modifier joins in. Letting go of it first would be a press of its own: Win opens the Start menu.
    const consumed = consumeLatched();
    if (!consumed.length && !latched.size && !gate) releaseAll();
    enqueue(() => {
      const pressed = codes.filter((code) => !wireHeld.has(code));
      for (const code of pressed) emitKey('down', code);
      for (const code of pressed.reverse()) emitKey('up', code);
      releaseLatchedCodes(consumed, emitKey);
    });
  }
  /** The switcher of the host stays open for as long as Alt or ⌘ is down, and each press goes on by one. */
  let switchCode = '';
  let switchEnd = 0;
  function endSwitch() {
    if (!switchCode) return;
    const code = switchCode;
    switchCode = '';
    clearTimeout(switchEnd);
    if (!latched.has(code)) key('up', code);
  }
  function switchWindow(code) {
    if (switchCode === code) switchCode = '';
    typed();
    clearTimeout(switchEnd);
    switchCode = code;
    const consumed = consumeLatched().filter((other) => other !== code);
    enqueue(() => {
      if (!wireHeld.has(code)) emitKey('down', code);
      emitKey('down', 'Tab');
      emitKey('up', 'Tab');
      releaseLatchedCodes(consumed, emitKey);
    });
    switchEnd = setTimeout(endSwitch, SWITCH_END_MS);
  }
  setReliableChannelCloseHandler(() => linkDown(true, false));
  // Release device state on deactivation.
  window.addEventListener('blur', () => releaseAll());
  stage.addEventListener('blur', (event) => {
    const target = event?.relatedTarget || document.activeElement;
    if (capturingPaste || (isAndroidTouch && (target === softKeyboard || target === stage || stage.contains?.(target)))) return;
    flushPendingTap();
    const surviving = queuedTaps.splice(0);
    releaseAll();
    for (const { tap, emitTap } of surviving) emitTap(tap, true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });
  linkDown();
  return {
    releaseAll,
    linkDown,
    linkUp,
    nativeKey,
    combo,
    chord,
    openSoftKeyboard,
    resumeTyping,
    isMissedTap,
    takeMissedTap,
    closeSoftKeyboard,
    isSoftKeyboardOpen,
    isAndroidProxy,
    setOnSoftKeyboardStateChange,
    getAnchor: () => (lastClick.button >= 0 ? { u: lastClick.x, v: lastClick.y } : { u: state.pos.x, v: state.pos.y }),
    getAnchorClientY() {
      const { frame } = zoom;
      if (!frame) return null;
      const anchorY = lastClick.button >= 0 ? lastClick.y : state.pos.y;
      return frame.top + anchorY * frame.height;
    },
    keyTap,
    keyCombo,
    toggleModifier,
    clearLatched,
    hasModifier: (code) => latched.has(code),
    set onModifiersChange(fn) {
      onModifiersChange = fn;
    },
    showCursor() {
      if (zoom.frame) {
        moveMouse(0, 0);
        pointer('move', 0, modifiers());
      } else {
        renderCursor();
      }
    },
    syncCursor() {
      renderCursor();
    },
    flushPendingTap,
    mouseButtonDown(button) {
      if (!zoom.frame || !buttonBits[button]) return;
      moveMouse(0, 0);
      if (!(state.buttons & buttonBits[button])) pointer('down', button, modifiers());
    },
    mouseButtonUp(button) {
      if (state.buttons & buttonBits[button]) pointer('up', button, modifiers());
    },
    dragMouse(dx, dy) {
      if (!zoom.frame) return;
      moveMouse(dx, dy);
      pointer('move', 0, modifiers());
    },
    scroll(dx, dy) {
      if (!zoom.frame) return;
      send({ type: 'wheel', ...state.pos, dx, dy, modifiers: modifiers() });
    },
  };
}
