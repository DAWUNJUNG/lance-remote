// Pure keyboard mapping between operating systems: physical key events in, wire key events out.
// The contract (tables and invariants) is DESIGN.md § Keyboard. No DOM access here.

const SHIFT = 1;
const CTRL = 2;
const ALT = 4;
const META = 8;

export const modifierBits = {
  ShiftLeft: SHIFT,
  ShiftRight: SHIFT,
  ControlLeft: CTRL,
  ControlRight: CTRL,
  AltLeft: ALT,
  AltRight: ALT,
  MetaLeft: META,
  MetaRight: META,
};
const leftCodes = { [SHIFT]: 'ShiftLeft', [CTRL]: 'ControlLeft', [ALT]: 'AltLeft', [META]: 'MetaLeft' };
const letterBits = { C: CTRL, A: ALT, M: META, S: SHIFT };

export const KEYMAP_MODES = ['smart', 'swap', 'raw'];

const KNOWN_CODE = new RegExp('^(?:' + [
  'Key[A-Z]', 'Digit[0-9]', 'F(?:[1-9]|1[0-9]|2[0-4])', 'Numpad(?:[0-9]|Add|Comma|Decimal|Divide|Enter|Equal|Multiply|Subtract)',
  '(?:Control|Alt|Shift|Meta)(?:Left|Right)', 'Arrow(?:Up|Down|Left|Right)', 'Page(?:Up|Down)', 'Bracket(?:Left|Right)',
  'Intl(?:Backslash|Ro|Yen)', 'Lang[12]', 'HangulMode', 'AudioVolume(?:Down|Mute|Up)', 'Media(?:PlayPause|Stop|TrackNext|TrackPrevious)',
  'Backquote|Backslash|Backspace|CapsLock|Comma|ContextMenu|Convert|Delete|End|Enter|Equal|Escape|Home|Insert|KanaMode|Minus|NonConvert',
  'NumLock|Pause|Period|PrintScreen|Quote|ScrollLock|Semicolon|Slash|Space|Tab',
].join('|') + ')$');

/** Keys of the host's keyboard to press together, or null. A modifier pressed after its key would do nothing. */
export function validChord(list) {
  const codes = Array.isArray(list) ? [...new Set(list)] : [];
  if (!codes.length || codes.length > 5 || !codes.every((code) => typeof code === 'string' && KNOWN_CODE.test(code))) return null;
  return [...codes.filter((c) => modifierBits[c]), ...codes.filter((c) => !modifierBits[c])];
}

const isApple = (os) => os === 'macos' || os === 'ios';
const codeWithBit = (code, bit) => code.replace(/^(Shift|Control|Alt|Meta)/, leftCodes[bit].slice(0, -4));
// Windows reports the 한/영 and 한자 keys of Korean keyboards only as pressed.
const noKeyup = (code) => code === 'Lang1' || code === 'Lang2' || code === 'HangulMode';
const hangulCode = (hostOS) => (hostOS === 'macos' ? 'HangulMode' : 'Lang1');

// 'held modifiers' + ' ' + key -> [wire modifiers, wire key, option]. Letters: C ctrl, A alt, M meta,
// S shift; a trailing 's' keeps Shift if it is held. 'hold' keeps the wire modifier down until the
// physical one is released (app switcher). 'tap' sends down+up at once and ignores auto-repeat.
const HANGUL = Symbol('hangul');
const macToPc = {
  'M Tab': ['As', 'Tab', 'hold'],
  'M Backquote': ['As', 'Escape', 'hold'],
  'M KeyQ': ['A', 'F4'],
  'CM KeyQ': ['M', 'KeyL'],
  'MS KeyZ': ['C', 'KeyY'],
  'M ArrowLeft': ['s', 'Home'],
  'M ArrowRight': ['s', 'End'],
  'M ArrowUp': ['Cs', 'Home'],
  'M ArrowDown': ['Cs', 'End'],
  'A ArrowLeft': ['Cs', 'ArrowLeft'],
  'A ArrowRight': ['Cs', 'ArrowRight'],
  'A Backspace': ['Cs', 'Backspace'],
  'A Delete': ['Cs', 'Delete'],
  'M Backspace': ['', 'Backspace', 'line'],
  'AM Escape': ['CS', 'Escape'],
  'M Space': HANGUL,
  'C Space': HANGUL,
};
const macToWindows = {
  ...macToPc,
  'MS Digit3': ['M', 'PrintScreen'],
  'MS Digit4': ['MS', 'KeyS'],
  'MS Digit5': ['MS', 'KeyS'],
};
const macToLinux = {
  ...macToPc,
  'MS Digit3': ['', 'PrintScreen'],
  'MS Digit4': ['', 'PrintScreen'],
  'MS Digit5': ['', 'PrintScreen'],
};
const pcToMac = {
  'C KeyY': ['MS', 'KeyZ'],
  'C Tab': ['Cs', 'Tab'],
  'C Space': ['Cs', 'Space'],
  'C ArrowLeft': ['As', 'ArrowLeft'],
  'C ArrowRight': ['As', 'ArrowRight'],
  'C ArrowUp': ['As', 'ArrowUp'],
  'C ArrowDown': ['As', 'ArrowDown'],
  'C Backspace': ['As', 'Backspace'],
  'C Delete': ['As', 'Delete'],
  'C Home': ['Ms', 'ArrowUp'],
  'C End': ['Ms', 'ArrowDown'],
  ' Home': ['Ms', 'ArrowLeft'],
  ' End': ['Ms', 'ArrowRight'],
  'A Tab': ['Ms', 'Tab', 'hold'],
  'A F4': ['M', 'KeyQ'],
  'M KeyL': ['CM', 'KeyQ'],
  'MS KeyS': ['MS', 'Digit4'],
  'CS Escape': ['AM', 'Escape'],
};
// Keys that belong to an open app switcher; anything else closes it and is mapped normally.
const switcherKeys = new Set(['Tab', 'Backquote', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Enter', 'Space']);

const toBits = (letters) => [...letters].reduce((mask, l) => mask | (letterBits[l] || 0), 0);
const toLetters = (mask) => Object.keys(letterBits).filter((l) => mask & letterBits[l]).join('');

export function createKeymap({ clientOS = '', hostOS = '', mode = 'smart', capsHangul = false } = {}) {
  const appleClient = isApple(clientOS);
  const cross = Boolean(clientOS && hostOS) && appleClient !== (hostOS === 'macos');
  const smart = cross && mode === 'smart';
  const swap = cross && mode === 'swap';
  const rules = appleClient ? (hostOS === 'windows' ? macToWindows : macToLinux) : pcToMac;
  const switchBit = appleClient ? META : ALT;

  const phys = new Map(); // held physical modifiers: code -> { used, inferred }
  const keys = new Map(); // held physical keys: code -> { code on the wire, held: down there }, or null if done with
  const wire = new Set(); // modifiers this module holds down on the wire
  let chord = null;       // { key, from } while a translated chord owns the wire modifiers
  let switcher = false;

  const maskOf = (codes) => {
    let mask = 0;
    for (const code of codes) mask |= modifierBits[code];
    return mask;
  };

  function mapModifier(code) {
    const bit = modifierBits[code];
    if (switcher && bit === switchBit) return leftCodes[switchBit === META ? ALT : META];
    if ((smart || swap) && bit === META) return codeWithBit(code, CTRL);
    if ((swap || (smart && !appleClient)) && bit === CTRL) return codeWithBit(code, META);
    return code;
  }
  const wanted = () => new Set([...phys.keys()].map(mapModifier));

  function press(code, out) {
    if (wire.has(code)) return;
    wire.add(code);
    out.push({ action: 'down', code });
  }
  function releaseExcept(target, out, bits = ~0) {
    for (const code of [...wire]) {
      if (target.has(code) || !(modifierBits[code] & bits)) continue;
      wire.delete(code);
      out.push({ action: 'up', code });
    }
  }
  // New modifiers go down before old ones come up: Windows opens the menu bar or Start when Alt or
  // Win is released with nothing pressed in between.
  function apply(target, out) {
    for (const code of target) press(code, out);
    releaseExcept(target, out);
  }
  function forBits(mask) {
    const target = new Set();
    const candidates = [...wire, ...wanted()];
    for (const bit of [CTRL, ALT, META, SHIFT]) {
      if (mask & bit) target.add(candidates.find((code) => modifierBits[code] === bit) || leftCodes[bit]);
    }
    return target;
  }
  const trim = (out) => releaseExcept(wanted(), out);

  function releaseKey(code, out) {
    const sent = keys.get(code);
    keys.delete(code);
    if (sent?.held) out.push({ action: 'up', code: sent.code });
    if (!chord || chord.key === code) {
      chord = null;
      trim(out);
    }
  }
  // macOS browsers never report the keyup of a key released while Cmd is down.
  function releaseLostKeys(out) {
    for (const code of [...keys.keys()]) if (code !== 'CapsLock') releaseKey(code, out);
  }
  /** Another physical key may hold down the one that is about to be pressed. */
  function letGo(wireCode, out) {
    for (const [other, sent] of keys) {
      if (!sent?.held || sent.code !== wireCode) continue;
      out.push({ action: 'up', code: wireCode });
      keys.set(other, null);
    }
  }
  /** `tap`: let go at once; 'once' also ignores auto-repeat. */
  function sendKey(physCode, wireCode, tap, out) {
    letGo(wireCode, out);
    out.push({ action: 'down', code: wireCode });
    if (tap) out.push({ action: 'up', code: wireCode });
    keys.set(physCode, tap === 'once' ? null : { code: wireCode, held: !tap });
  }
  function tapHangul(physCode, out) {
    chord = null;
    apply(new Set(), out);
    sendKey(physCode, hangulCode(hostOS), 'once', out);
  }

  // Browsers and shells can miss a modifier's own key event (focus arrived with it held, or its
  // keyup went elsewhere). The flags on the next event are the truth.
  function reconcile(flags, heal, out) {
    if (flags === undefined) return;
    // While AltGr is held, the Ctrl and Alt flags say nothing reliable.
    const trusted = phys.has('AltRight') ? SHIFT | META : SHIFT | CTRL | ALT | META;
    let changed = false;
    for (const [code, info] of [...phys]) {
      const bit = modifierBits[code];
      if (!(bit & trusted) || flags & bit || !(heal || info.inferred)) continue;
      phys.delete(code);
      changed = true;
    }
    const held = maskOf(phys.keys());
    for (const bit of [CTRL, ALT, META, SHIFT]) {
      if (flags & bit & trusted && !(held & bit)) phys.set(leftCodes[bit], { used: true, inferred: true });
    }
    if (changed) {
      if (!(maskOf(phys.keys()) & switchBit)) switcher = false;
      chord = null;
      trim(out);
    }
  }

  function findRule(code) {
    const mask = maskOf(phys.keys());
    if (code === 'Lang1' || code === 'HangulMode') return HANGUL;
    if (!appleClient && code === 'PrintScreen') return ['MS', 'Digit3'];
    if (!appleClient && code === 'Lang2') return ['A', 'Enter'];
    const exact = rules[toLetters(mask) + ' ' + code];
    if (exact) return exact;
    if (!(mask & SHIFT)) return null;
    const rule = rules[toLetters(mask & ~SHIFT) + ' ' + code];
    return rule && rule !== HANGUL && rule[0].endsWith('s') ? rule : null;
  }

  function modifierDown(code, altGraph, repeat, native, out) {
    // Windows reports AltGr as left Ctrl and right Alt, and both again and again while it is held.
    if (repeat && code === 'ControlLeft' && phys.has('AltRight')) return;
    if (phys.has(code)) {
      phys.get(code).inferred = false;
      return;
    }
    if (altGraph && clientOS === 'windows' && hostOS !== 'windows' && phys.delete('ControlLeft')) trim(out);
    for (const info of phys.values()) info.used = true;
    // A Mac browser reports CapsLock as held for as long as it is on.
    phys.set(code, { used: phys.size > 0 || keys.size > Number(keys.has('CapsLock')), inferred: false });
    if (appleClient && !native && modifierBits[code] === META) {
      for (const key of [...keys.keys()]) {
        if (key === 'CapsLock') continue;
        releaseKey(key, out);
        keys.set(key, null);
      }
    }
    // In smart mode what a modifier means is only known with the key that follows, so it waits.
    if (!smart || modifierBits[code] === SHIFT) press(mapModifier(code), out);
  }

  function modifierUp(code, out) {
    const bit = modifierBits[code];
    if (!phys.has(code)) {
      code = [...phys.keys()].find((c) => modifierBits[c] === bit && phys.get(c).inferred);
      if (!code) return;
    }
    const { used } = phys.get(code);
    phys.delete(code);
    if (appleClient && bit === META && !(maskOf(phys.keys()) & META)) {
      releaseLostKeys(out);
    }
    if (!(maskOf(phys.keys()) & switchBit)) switcher = false;
    if (chord && bit === SHIFT && !(chord.from & SHIFT)) {
      releaseExcept(wanted(), out, SHIFT);
      return;
    }
    chord = null;
    trim(out);
    if (!smart || used || phys.size || bit === SHIFT) return;
    if (bit === META && appleClient) out.push({ action: 'down', code: 'MetaLeft' }, { action: 'up', code: 'MetaLeft' });
    else if (bit === META) {
      out.push({ action: 'down', code: 'MetaLeft' }, { action: 'down', code: 'Space' },
        { action: 'up', code: 'Space' }, { action: 'up', code: 'MetaLeft' });
    } else {
      const tapped = mapModifier(code);
      out.push({ action: 'down', code: tapped }, { action: 'up', code: tapped });
    }
  }

  function keyDown(code, repeat, native, out) {
    if (keys.has(code)) {
      if (repeat) {
        const sent = keys.get(code);
        if (sent?.held) out.push({ action: 'down', code: sent.code, repeat: true });
        else if (sent) out.push({ action: 'down', code: sent.code }, { action: 'up', code: sent.code });
        return;
      }
      releaseKey(code, out);
    }
    const mask = maskOf(phys.keys());
    const tap = appleClient && !native && Boolean(mask & META) && code !== 'CapsLock';
    if (tap) releaseLostKeys(out);
    for (const info of phys.values()) info.used = true;

    if (code === 'CapsLock' && capsHangul) return tapHangul(code, out);
    const rule = smart ? findRule(code) : null;
    if (switcher && !(rule && rule[2] === 'hold') && !switcherKeys.has(code)) switcher = false;
    if (switcher && !(rule && rule[2] === 'hold')) {
      chord = null;
      apply(wanted(), out);
      sendKey(code, code, tap, out);
      return;
    }
    if (rule === HANGUL) return tapHangul(code, out);
    if (!rule) {
      chord = null;
      apply(wanted(), out);
      // macOS reports CapsLock as down when it turns on and up when it turns off; other hosts
      // toggle on every press, so each report is one full press.
      sendKey(code, code, cross && appleClient && code === 'CapsLock' || noKeyup(code) ? 'once' : tap, out);
      return;
    }
    const [letters, wireCode, option] = rule;
    if (option === 'hold') switcher = true;
    if (option === 'line') {
      apply(forBits(SHIFT), out);
      letGo('Home', out);
      out.push({ action: 'down', code: 'Home' }, { action: 'up', code: 'Home' });
    }
    apply(forBits(toBits(letters) | (letters.endsWith('s') ? mask & SHIFT : 0)), out);
    sendKey(code, wireCode, option === 'line' || noKeyup(code) ? 'once' : tap, out);
    chord = option === 'hold' || noKeyup(code) ? null : { key: code, from: mask };
    if (noKeyup(code)) trim(out);
  }

  function keyUp(code, native, out) {
    if (keys.has(code)) {
      const tapped = keys.get(code) === null;
      releaseKey(code, out);
      if (!(tapped && code === 'CapsLock' && appleClient)) return;
    }
    if (native) return;
    // Windows browsers report PrintScreen only as a keyup; see keyDown for CapsLock.
    const pressOnUp = code === 'PrintScreen' ||
      (code === 'CapsLock' && appleClient && (capsHangul || cross));
    if (!pressOnUp) return;
    keyDown(code, false, false, out);
    if (keys.has(code)) releaseKey(code, out);
  }

  return {
    clientOS,
    hostOS,
    mode,
    capsHangul,
    /** Modifier bits currently down on the wire because of this module. */
    get mask() { return maskOf(wire); },
    holds: (code) => wire.has(code),
    /** `native`: from a shell's own keyboard hook, which reports every press as a down and an up. */
    down(code, { repeat = false, flags, altGraph = false, native = false } = {}) {
      const out = [];
      if (modifierBits[code]) modifierDown(code, altGraph, repeat, native, out);
      else {
        reconcile(flags, true, out);
        keyDown(code, repeat, native, out);
      }
      return out;
    },
    up(code, { flags, native = false } = {}) {
      const out = [];
      if (modifierBits[code]) modifierUp(code, out);
      else keyUp(code, native, out);
      reconcile(flags, false, out);
      return out;
    },
    /** The mouse is about to use the held modifiers: put them on the wire for real. */
    settle(flags) {
      const out = [];
      reconcile(flags, false, out);
      for (const info of phys.values()) info.used = true;
      chord = null;
      apply(wanted(), out);
      return out;
    },
    /** Plain movement: only drop modifiers that turned out not to be held. */
    sync(flags) {
      const out = [];
      reconcile(flags, false, out);
      return out;
    },
    release() {
      const out = [];
      for (const sent of keys.values()) if (sent?.held) out.push({ action: 'up', code: sent.code });
      for (const code of wire) out.push({ action: 'up', code });
      phys.clear();
      keys.clear();
      wire.clear();
      chord = null;
      switcher = false;
      return out;
    },
  };
}

// Special keys offered in menus: id -> [wire modifiers, wire key]. Order is menu order.
const combos = {
  windows: {
    hangul: ['', 'Lang1'],
    hanja: ['', 'Lang2'],
    esc: ['', 'Escape'],
    win: ['', 'MetaLeft'],
    'app-switch': ['A', 'Tab'],
    'show-desktop': ['M', 'KeyD'],
    'close-window': ['A', 'F4'],
    screenshot: ['M', 'PrintScreen'],
    'screenshot-area': ['MS', 'KeyS'],
    'task-manager': ['CS', 'Escape'],
    lock: ['M', 'KeyL'],
    'ctrl-alt-del': 'sas',
  },
  linux: {
    hangul: ['', 'Lang1'],
    hanja: ['', 'Lang2'],
    esc: ['', 'Escape'],
    win: ['', 'MetaLeft'],
    'app-switch': ['A', 'Tab'],
    'show-desktop': ['M', 'KeyD'],
    'close-window': ['A', 'F4'],
    screenshot: ['', 'PrintScreen'],
    lock: ['M', 'KeyL'],
    'ctrl-alt-del': ['CA', 'Delete'],
  },
  macos: {
    hangul: ['', 'HangulMode'],
    hanja: ['A', 'Enter'],
    esc: ['', 'Escape'],
    'app-switch': ['M', 'Tab'],
    spotlight: ['M', 'Space'],
    'mission-control': ['C', 'ArrowUp'],
    'show-desktop': ['', 'F11'],
    'close-window': ['M', 'KeyW'],
    screenshot: ['MS', 'Digit3'],
    'screenshot-area': ['MS', 'Digit4'],
    'task-manager': ['AM', 'Escape'],
    lock: ['CM', 'KeyQ'],
  },
  android: {
    hangul: ['', 'Lang1'],
    back: ['', 'BrowserBack'],
    home: ['', 'BrowserHome'],
    recents: ['', 'AppSwitch'],
    notifications: ['', 'Notifications'],
    lock: ['', 'Sleep'],
    wake: ['', 'WakeUp'],
  },
};

// What three fingers on a trackpad do there: up shows all windows, sideways changes the desktop the way the fingers push it.
const swipes = {
  windows: { 'swipe-up': ['M', 'Tab'], 'swipe-down': ['M', 'KeyD'], 'swipe-left': ['CM', 'ArrowRight'], 'swipe-right': ['CM', 'ArrowLeft'] },
  linux: { 'swipe-up': ['', 'MetaLeft'], 'swipe-down': ['M', 'KeyD'], 'swipe-left': ['CA', 'ArrowRight'], 'swipe-right': ['CA', 'ArrowLeft'] },
  macos: { 'swipe-up': ['C', 'ArrowUp'], 'swipe-down': ['', 'F11'], 'swipe-left': ['C', 'ArrowRight'], 'swipe-right': ['C', 'ArrowLeft'] },
  android: { 'swipe-up': ['', 'AppSwitch'], 'swipe-down': ['', 'Notifications'], 'swipe-right': ['', 'BrowserBack'] },
};

export const comboIds = (hostOS) => Object.keys(combos[hostOS] || {});

/** Codes to press in order (and release in reverse), 'sas', or null when the host has no such key. */
export function resolveCombo(id, hostOS) {
  const combo = [combos, swipes].map((all) => (Object.hasOwn(all[hostOS] || {}, id) ? all[hostOS][id] : null)).find(Boolean) ?? null;
  if (!combo || combo === 'sas') return combo;
  return [...[...combo[0]].map((letter) => leftCodes[letterBits[letter]]), combo[1]];
}
