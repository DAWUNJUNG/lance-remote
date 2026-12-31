// Decides what each physical key does while a remote screen has the keyboard: go to the
// remote computer, or be one of the few local chords (Ctrl+Alt+Shift+something).
const MODS = {
  ShiftLeft: 'shiftKey', ShiftRight: 'shiftKey', ControlLeft: 'ctrlKey', ControlRight: 'ctrlKey',
  AltLeft: 'altKey', AltRight: 'altKey', MetaLeft: 'metaKey', MetaRight: 'metaKey',
};
const CHORDS = {
  F12: { do: 'toggleCapture' }, Enter: { do: 'maximize' }, Tab: { do: 'nextTab' }, KeyF: { do: 'fullscreen' },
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

export class KeyRouter {
  #held = new Set(); // pressed, and the remote side knows
  #muted = new Set(); // pressed, but the remote side must not hear about it any more

  #mods(keys = this.#held) {
    const m = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    for (const c of keys) if (MODS[c]) m[MODS[c]] = true;
    return m;
  }

  /** Forget what the remote side holds: keys still down stay silent until let go. */
  drop() {
    for (const c of this.#held) this.#muted.add(c);
    this.#held.clear();
  }

  /** Nothing is known about the keyboard any more (capture ended). */
  reset() {
    this.#held.clear();
    this.#muted.clear();
  }

  /** A modifier that was already down when capture began. */
  hold(code) {
    if (!this.#held.has(code)) this.#muted.add(code);
  }

  /** One key event in; `{send}` for the remote viewer, `{act}` for this app, or `{}`. */
  route({ down, code, capsLock }) {
    if (!down) {
      this.#muted.delete(code);
      return this.#held.delete(code) ? { send: { type: 'keyup', code, repeat: false, ...this.#mods(), capsLock } } : {};
    }
    const repeat = this.#held.has(code);
    if (this.#muted.has(code)) return {};
    const act = repeat ? null : chord(code, this.#mods([...this.#held, ...this.#muted]));
    if (act) {
      this.#muted.add(code);
      this.drop();
      return { act };
    }
    // The remote side does not know of a modifier that is down: it would take Ctrl+Enter for a plain Enter.
    if (!repeat && [...this.#muted].some((c) => MODS[c])) {
      this.#muted.add(code);
      return {};
    }
    this.#held.add(code);
    return { send: { type: 'keydown', code, repeat, ...this.#mods(), capsLock } };
  }
}
