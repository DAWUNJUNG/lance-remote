// Decides what each physical key does while a remote screen has the keyboard: go to the
// remote computer, or be one of the few local chords (Ctrl+Alt+Shift+something).
const MODS = {
  ShiftLeft: 'shiftKey', ShiftRight: 'shiftKey', ControlLeft: 'ctrlKey', ControlRight: 'ctrlKey',
  AltLeft: 'altKey', AltRight: 'altKey', MetaLeft: 'metaKey', MetaRight: 'metaKey',
};
const CHORDS = {
  F12: { do: 'toggleCapture' }, Enter: { do: 'maximize' }, Tab: { do: 'nextTab' }, KeyF: { do: 'fullscreen' }, KeyM: { do: 'bar' },
  ArrowLeft: { do: 'focus', to: 'left' }, ArrowRight: { do: 'focus', to: 'right' },
  ArrowUp: { do: 'focus', to: 'up' }, ArrowDown: { do: 'focus', to: 'down' },
};
for (let n = 1; n <= 9; n++) CHORDS[`Digit${n}`] = { do: 'focus', to: n };

/** The local action of a key press, or null. `m` carries shiftKey/ctrlKey/altKey/metaKey. */
export function chord(code, m) {
  if (!m.ctrlKey || !m.altKey || !m.shiftKey) return null;
  if (m.metaKey) return code === 'Escape' ? CHORDS.F12 : null;
  return CHORDS[code] ?? null;
}

/** The release of a modifier is always seen while capture lasts: until then it is certainly down (Infinity). Of one
 *  from before capture began that is not sure, and other keys repeat: those count as down this long after a sign. */
const SILENT_MS = 2000;

export class KeyRouter {
  #held = new Set(); // pressed, and the remote side knows
  #muted = new Map(); // pressed, but the remote side must not hear about it any more -> until when it surely is down
  #now;

  constructor(now = Date.now) { this.#now = now; }

  #silent(code) { return this.#now() < this.#muted.get(code); }

  #mute(code) { this.#muted.set(code, MODS[code] ? Infinity : this.#now() + SILENT_MS); }

  #mods(keys = this.#held) {
    const m = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    for (const c of keys) if (MODS[c]) m[MODS[c]] = true;
    return m;
  }

  /** Forget what the remote side holds: keys still down stay silent until let go. */
  drop() {
    for (const c of this.#held) this.#mute(c);
    this.#held.clear();
  }

  /** Nothing is known about the keyboard any more (capture ended). */
  reset() {
    this.#held.clear();
    this.#muted.clear();
  }

  /** The helper says that a modifier is down whose press it did not see. Never certain: its release may have been
   *  missed, and the left Ctrl may be one that Windows makes up for AltGr. */
  hold(code) {
    if (!this.#held.has(code)) this.#muted.set(code, Math.max(this.#muted.get(code) ?? 0, this.#now() + SILENT_MS));
  }

  /** One key event in; `{send}` for the remote viewer, `{act}` for this app, or `{}`. `first` goes there before
   *  `send`: modifiers that are down and that this computer has not heard of. */
  route({ down, code, capsLock }) {
    if (!down) {
      this.#muted.delete(code);
      return this.#held.delete(code) ? { send: { type: 'keyup', code, repeat: false, ...this.#mods(), capsLock } } : {};
    }
    const repeat = this.#held.has(code);
    if (this.#silent(code)) {
      this.#mute(code);
      return {};
    }
    this.#muted.delete(code); // its release was never seen: this is a new press
    const act = repeat ? null : chord(code, this.#mods([...this.#held, ...this.#muted.keys()]));
    if (act) {
      this.#held.add(code);
      this.drop();
      for (const c of this.#muted.keys()) if (MODS[c]) this.hold(c); // the chord shows that they are down
      return { act };
    }
    // The remote side does not know of a modifier that is down: it would take Ctrl+Enter for a plain Enter.
    const unheard = repeat ? [] : [...this.#muted.keys()].filter((c) => MODS[c]);
    const certain = unheard.every((c) => this.#muted.get(c) === Infinity);
    // Another modifier waits with them: alone, Alt or Win would open a menu there.
    if (unheard.some((c) => this.#silent(c)) && (MODS[code] || !certain)) {
      this.#mute(code);
      return {};
    }
    const first = !certain ? [] : unheard.map((c) => {
      this.#muted.delete(c);
      this.#held.add(c);
      return { type: 'keydown', code: c, repeat: false, ...this.#mods(), capsLock };
    });
    this.#held.add(code);
    return { first, send: { type: 'keydown', code, repeat, ...this.#mods(), capsLock } };
  }
}
