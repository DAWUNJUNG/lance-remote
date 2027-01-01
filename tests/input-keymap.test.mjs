import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYMAP_MODES, comboIds, createKeymap, modifierBits, resolveCombo, validChord } from '../web/input-keymap.js';

const LEFT = { Ctrl: 'ControlLeft', Alt: 'AltLeft', Meta: 'MetaLeft', Shift: 'ShiftLeft' };
const RIGHT = { Ctrl: 'ControlRight', Alt: 'AltRight', Meta: 'MetaRight', Shift: 'ShiftRight' };
const nameOf = (code) => code.replace(/^Control/, 'Ctrl').replace(/(Left|Right)$/, '');
const ORDER = ['Ctrl', 'Alt', 'Meta', 'Shift'];
const flagsOf = (held) => [...held].reduce((mask, code) => mask | (modifierBits[code] || 0), 0);

/** A host that insists on the invariants and records what each key press meant. */
function fakeHost(keymap) {
  const down = new Set();
  const chords = [];
  let dirty = null; // modifier pressed alone, not yet followed by anything
  const taps = [];
  return {
    down,
    chords,
    taps,
    apply(ops) {
      for (const { action, code, repeat } of ops) {
        const isMod = Boolean(modifierBits[code]);
        if (action === 'down') {
          assert.equal(down.has(code), Boolean(repeat), `${code}: ${repeat ? 'repeat without press' : 'pressed twice'}`);
          down.add(code);
          if (isMod) dirty = dirty === null ? code : '';
          else {
            dirty = '';
            const mods = ORDER.filter((m) => down.has(LEFT[m]) || down.has(RIGHT[m]));
            chords.push([...mods, code].join('+'));
          }
        } else {
          assert.ok(down.delete(code), `${code}: released but never pressed`);
          if (isMod && dirty === code) taps.push(nameOf(code));
          if (![...down].some((c) => modifierBits[c])) dirty = null;
        }
      }
      assert.equal(keymap.mask, flagsOf(down), 'mask equals wire state');
    },
  };
}

/** Physical keyboard: tracks what is held and passes the same flags a browser would, or a shell (`native`). */
function keyboard(options, { native = false, dropCmdKeyup = options.clientOS === 'macos' && !native } = {}) {
  const keymap = createKeymap(options);
  const host = fakeHost(keymap);
  const held = new Set();
  return {
    keymap,
    host,
    held,
    down(code, extra) {
      const repeat = held.has(code);
      held.add(code);
      host.apply(keymap.down(code, { repeat, flags: flagsOf(held), native, ...extra }));
    },
    up(code) {
      if (!held.delete(code)) return;
      const meta = held.has('MetaLeft') || held.has('MetaRight');
      if (dropCmdKeyup && meta && !modifierBits[code] && code !== 'CapsLock') return;
      host.apply(keymap.up(code, { flags: flagsOf(held), native }));
    },
  };
}

const permutations = (list) => (list.length < 2 ? [list]
  : list.flatMap((item, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest])));

/** Press `pressed` every reasonable way and require the host to see exactly `sent`. */
function checkChord(options, pressed, sent) {
  const parts = pressed.split('+');
  const key = parts.pop();
  for (const native of [false, true]) for (const sides of [LEFT, RIGHT]) {
    for (const mods of permutations(parts.map((m) => sides[m]))) {
      for (const release of [[key, ...mods], [...mods, key], [...mods].reverse().concat(key)]) {
        const kb = keyboard(options, { native });
        for (const code of mods) kb.down(code);
        kb.down(key);
        for (const code of release) kb.up(code);
        const label = `${options.clientOS}->${options.hostOS} ${options.mode} ${native ? 'shell' : 'browser'} ${mods.join('+')}+${key}, release ${release.join(',')}`;
        assert.deepEqual(kb.host.chords, [].concat(sent), label);
        assert.equal(kb.host.down.size, 0, `${label}: nothing left down`);
        assert.deepEqual(kb.host.taps.filter((m) => m !== 'Shift'), [], `${label}: no stray lone modifier`);
      }
    }
  }
}

const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => 'Key' + c);
const digits = [...'0123456789'].map((c) => 'Digit' + c);
const symbols = ['Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash'];
const fnKeys = Array.from({ length: 12 }, (_, i) => 'F' + (i + 1));
const nav = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete'];
const typing = [...letters, ...digits, ...symbols, 'Backquote'];

const macTable = {
  'Meta+Shift+KeyZ': 'Ctrl+KeyY',
  'Meta+Tab': 'Alt+Tab',
  'Meta+Shift+Tab': 'Alt+Shift+Tab',
  'Meta+Backquote': 'Alt+Escape',
  'Meta+KeyQ': 'Alt+F4',
  'Meta+ArrowLeft': 'Home',
  'Meta+ArrowRight': 'End',
  'Meta+ArrowUp': 'Ctrl+Home',
  'Meta+ArrowDown': 'Ctrl+End',
  'Meta+Shift+ArrowLeft': 'Shift+Home',
  'Meta+Shift+ArrowRight': 'Shift+End',
  'Meta+Shift+ArrowUp': 'Ctrl+Shift+Home',
  'Meta+Shift+ArrowDown': 'Ctrl+Shift+End',
  'Alt+ArrowLeft': 'Ctrl+ArrowLeft',
  'Alt+ArrowRight': 'Ctrl+ArrowRight',
  'Alt+Shift+ArrowLeft': 'Ctrl+Shift+ArrowLeft',
  'Alt+Shift+ArrowRight': 'Ctrl+Shift+ArrowRight',
  'Alt+Backspace': 'Ctrl+Backspace',
  'Alt+Delete': 'Ctrl+Delete',
  'Meta+Backspace': ['Shift+Home', 'Backspace'],
  'Meta+Alt+Escape': 'Ctrl+Shift+Escape',
  'Ctrl+Meta+KeyQ': 'Meta+KeyL',
  'Meta+Space': 'Lang1',
  'Ctrl+Space': 'Lang1',
  Lang1: 'Lang1',
  HangulMode: 'Lang1',
};
const hostTables = {
  windows: { 'Meta+Shift+Digit3': 'Meta+PrintScreen', 'Meta+Shift+Digit4': 'Meta+Shift+KeyS', 'Meta+Shift+Digit5': 'Meta+Shift+KeyS' },
  linux: { 'Meta+Shift+Digit3': 'PrintScreen', 'Meta+Shift+Digit4': 'PrintScreen', 'Meta+Shift+Digit5': 'PrintScreen' },
};
const pcTable = {
  'Ctrl+KeyY': 'Meta+Shift+KeyZ',
  'Alt+Tab': 'Meta+Tab',
  'Alt+Shift+Tab': 'Meta+Shift+Tab',
  'Alt+F4': 'Meta+KeyQ',
  'Ctrl+Tab': 'Ctrl+Tab',
  'Ctrl+Shift+Tab': 'Ctrl+Shift+Tab',
  'Ctrl+Space': 'Ctrl+Space',
  Home: 'Meta+ArrowLeft',
  End: 'Meta+ArrowRight',
  'Shift+Home': 'Meta+Shift+ArrowLeft',
  'Shift+End': 'Meta+Shift+ArrowRight',
  'Ctrl+Home': 'Meta+ArrowUp',
  'Ctrl+End': 'Meta+ArrowDown',
  'Ctrl+Shift+Home': 'Meta+Shift+ArrowUp',
  'Ctrl+Shift+End': 'Meta+Shift+ArrowDown',
  'Ctrl+ArrowLeft': 'Alt+ArrowLeft',
  'Ctrl+ArrowRight': 'Alt+ArrowRight',
  'Ctrl+Shift+ArrowLeft': 'Alt+Shift+ArrowLeft',
  'Ctrl+Shift+ArrowRight': 'Alt+Shift+ArrowRight',
  'Ctrl+Backspace': 'Alt+Backspace',
  'Ctrl+Delete': 'Alt+Delete',
  PrintScreen: 'Meta+Shift+Digit3',
  'Meta+Shift+KeyS': 'Meta+Shift+Digit4',
  'Meta+KeyL': 'Ctrl+Meta+KeyQ',
  Lang1: 'HangulMode',
  HangulMode: 'HangulMode',
};

for (const hostOS of ['windows', 'linux']) {
  test(`smart mac -> ${hostOS}: every row of the table, and everything else falls back`, () => {
    const options = { clientOS: 'macos', hostOS, mode: 'smart' };
    const table = { ...macTable, ...hostTables[hostOS] };
    for (const [pressed, sent] of Object.entries(table)) checkChord(options, pressed, sent);
    for (const key of [...typing, ...fnKeys, ...nav, 'Enter', 'Tab', 'Escape']) {
      for (const [from, to] of [['', ''], ['Shift+', 'Shift+'], ['Meta+', 'Ctrl+'], ['Meta+Shift+', 'Ctrl+Shift+'], ['Ctrl+', 'Ctrl+'],
        ['Ctrl+Shift+', 'Ctrl+Shift+'], ['Alt+', 'Alt+'], ['Alt+Shift+', 'Alt+Shift+'], ['Meta+Alt+', 'Ctrl+Alt+']]) {
        if (table[from + key] || (from === 'Meta+Shift+' && key === 'Backquote') || (from === 'Alt+Shift+' && /Backspace|Delete/.test(key))) continue;
        checkChord(options, from + key, to + key);
      }
    }
  });
}

for (const clientOS of ['windows', 'linux', 'android']) {
  test(`smart ${clientOS} -> mac: every row of the table, and everything else falls back`, () => {
    const options = { clientOS, hostOS: 'macos', mode: 'smart' };
    for (const [pressed, sent] of Object.entries(pcTable)) checkChord(options, pressed, sent);
    for (const key of [...typing, ...fnKeys, 'PageUp', 'PageDown', 'Enter']) {
      for (const [from, to] of [['', ''], ['Shift+', 'Shift+'], ['Ctrl+', 'Meta+'], ['Ctrl+Shift+', 'Meta+Shift+'], ['Alt+', 'Alt+'],
        ['Alt+Shift+', 'Alt+Shift+'], ['Meta+', 'Ctrl+'], ['Ctrl+Alt+', 'Alt+Meta+']]) {
        if (pcTable[from + key]) continue;
        checkChord(options, from + key, to + key);
      }
    }
  });
}

test('swap exchanges Ctrl and Cmd only; raw and same-family smart change nothing', () => {
  const chords = ['KeyC', 'Tab', 'Home', 'Space', 'F4', 'ArrowLeft'];
  const swapped = { Ctrl: 'Meta', Meta: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
  for (const [clientOS, hostOS] of [['macos', 'windows'], ['macos', 'linux'], ['windows', 'macos'], ['linux', 'macos']]) {
    for (const key of chords) {
      for (const mod of ORDER) {
        checkChord({ clientOS, hostOS, mode: 'swap' }, `${mod}+${key}`, `${swapped[mod]}+${key}`);
        checkChord({ clientOS, hostOS, mode: 'raw' }, `${mod}+${key}`, `${mod}+${key}`);
      }
    }
  }
  for (const [clientOS, hostOS] of [['macos', 'macos'], ['windows', 'linux'], ['linux', 'windows'], ['windows', 'windows'], ['android', 'windows']]) {
    for (const mode of KEYMAP_MODES) {
      for (const key of chords) for (const mod of ORDER) checkChord({ clientOS, hostOS, mode }, `${mod}+${key}`, `${mod}+${key}`);
    }
  }
});

test('a lone modifier tap works while Caps Lock is on, which a Mac browser reports as held', () => {
  for (const code of ['MetaLeft', 'AltLeft', 'ControlLeft']) {
    const tapsOf = (caps) => {
      const mac = keyboard({ clientOS: 'macos', hostOS: 'windows' });
      if (caps) mac.down('CapsLock');
      mac.down(code); mac.up(code);
      return mac.host.taps;
    };
    assert.equal(tapsOf(false).length, 1);
    assert.deepEqual(tapsOf(true), tapsOf(false), code);
  }
});

test('a lone Cmd or Win tap opens Start or Spotlight; used or combined ones do not', () => {
  for (const meta of ['MetaLeft', 'MetaRight']) {
    const mac = keyboard({ clientOS: 'macos', hostOS: 'windows' });
    mac.down(meta); mac.down(meta); mac.up(meta);
    assert.deepEqual([mac.host.taps, mac.host.chords], [['Meta'], []]);
    mac.down(meta); mac.down('KeyC'); mac.up('KeyC'); mac.up(meta);
    mac.down(meta); mac.down('ShiftLeft'); mac.up('ShiftLeft'); mac.up(meta);
    assert.deepEqual(mac.host.taps, ['Meta', 'Shift']);
    const pc = keyboard({ clientOS: 'windows', hostOS: 'macos' });
    pc.down(meta); pc.up(meta);
    assert.deepEqual([pc.host.taps, pc.host.chords], [[], ['Meta+Space']]);
  }
});

test('app switcher keeps the modifier down until the physical one is released', () => {
  const kb = keyboard({ clientOS: 'macos', hostOS: 'windows' });
  kb.down('MetaLeft');
  kb.down('Tab'); kb.up('Tab');
  kb.down('Tab'); kb.up('Tab');
  kb.down('ArrowLeft'); kb.up('ArrowLeft');
  kb.down('ShiftLeft'); kb.down('Tab'); kb.up('Tab'); kb.up('ShiftLeft');
  assert.ok(kb.host.down.has('AltLeft'));
  assert.deepEqual(kb.host.chords, ['Alt+Tab', 'Alt+Tab', 'Alt+ArrowLeft', 'Alt+Shift+Tab']);
  kb.down('KeyC');
  assert.equal(kb.host.chords.at(-1), 'Ctrl+KeyC', 'any other key leaves the switcher');
  kb.up('MetaLeft');
  assert.equal(kb.host.down.size, 0);

  const pc = keyboard({ clientOS: 'windows', hostOS: 'macos' });
  pc.down('AltLeft'); pc.down('Tab'); pc.up('Tab'); pc.down('Tab'); pc.up('Tab');
  assert.deepEqual([...pc.host.down], ['MetaLeft']);
  pc.up('AltLeft');
  assert.deepEqual([pc.host.chords, pc.host.down.size], [['Meta+Tab', 'Meta+Tab'], 0]);
});

test('auto-repeat repeats the translated key, and one-shot keys do not repeat', () => {
  const kb = keyboard({ clientOS: 'macos', hostOS: 'windows' });
  kb.down('AltLeft');
  kb.down('ArrowLeft'); kb.down('ArrowLeft'); kb.down('ArrowLeft');
  assert.deepEqual(kb.host.chords, Array(3).fill('Ctrl+ArrowLeft'));
  kb.up('ArrowLeft'); kb.up('AltLeft');
  kb.host.chords.length = 0;
  kb.down('MetaLeft'); kb.down('Backspace'); kb.down('Backspace');
  kb.up('MetaLeft');
  kb.down('MetaLeft'); kb.down('Space'); kb.down('Space');
  kb.up('MetaLeft');
  assert.deepEqual(kb.host.chords, ['Shift+Home', 'Backspace', 'Lang1']);
});

test('a key pressed before a modifier changes is released as what was sent', () => {
  const kb = keyboard({ clientOS: 'windows', hostOS: 'macos' });
  kb.down('Home');
  assert.deepEqual([...kb.host.down], ['MetaLeft', 'ArrowLeft']);
  kb.down('ControlLeft');
  kb.up('Home');
  assert.ok(!kb.host.down.has('ArrowLeft'));
  kb.up('ControlLeft');
  assert.deepEqual([kb.host.down.size, kb.host.chords, kb.host.taps], [0, ['Meta+ArrowLeft'], []]);
});

test('macOS dropping keyup under Cmd leaves nothing down, even for keys pressed before Cmd', () => {
  for (const mode of KEYMAP_MODES) {
    for (const hostOS of ['macos', 'windows']) {
      const kb = keyboard({ clientOS: 'macos', hostOS, mode });
      kb.down('KeyA'); kb.down('MetaLeft'); kb.up('KeyA');
      kb.down('KeyC'); kb.up('KeyC'); kb.down('KeyV'); kb.up('KeyV');
      assert.ok(!kb.host.down.has('KeyC'));
      kb.up('MetaLeft');
      assert.equal(kb.host.down.size, 0, `${mode} ${hostOS}`);
    }
  }
});

test('under Cmd a Mac browser reports no release: the key is let go at once and still repeats', () => {
  for (const mode of KEYMAP_MODES) {
    for (const hostOS of ['macos', 'windows', 'linux']) {
      const label = `${mode} ${hostOS}`;
      const kb = keyboard({ clientOS: 'macos', hostOS, mode });
      const heldKeys = () => [...kb.host.down].filter((code) => !modifierBits[code]);
      kb.down('KeyA');
      assert.deepEqual(heldKeys(), ['KeyA']);
      kb.down('MetaLeft');
      assert.deepEqual(heldKeys(), [], `${label}: its release would be lost`);
      kb.host.chords.length = 0;
      for (let i = 0; i < 3; i++) {
        kb.down('KeyX');
        assert.deepEqual(heldKeys(), [], label);
      }
      const chord = mode === 'raw' || hostOS === 'macos' ? 'Meta+KeyX' : 'Ctrl+KeyX';
      assert.deepEqual(kb.host.chords, [chord, chord, chord], label);
      kb.up('KeyX'); kb.up('MetaLeft');
      assert.equal(kb.host.down.size, 0, label);
      kb.down('KeyB'); kb.down('KeyB');
      assert.deepEqual([kb.host.chords.slice(3), heldKeys()], [['KeyB', 'KeyB'], ['KeyB']], `${label}: without Cmd a key stays down`);
    }
  }
});

test('a shell reports the release under Cmd too: the key stays down until then', () => {
  for (const hostOS of ['macos', 'windows', 'linux']) {
    const keymap = createKeymap({ clientOS: 'macos', hostOS });
    const host = fakeHost(keymap);
    host.apply(keymap.down('MetaLeft', { flags: 8, native: true }));
    host.apply(keymap.down('KeyZ', { flags: 8, native: true }));
    assert.ok(host.down.has('KeyZ'));
    host.apply(keymap.down('KeyZ', { flags: 8, repeat: true, native: true }));
    host.apply(keymap.down('KeyX', { flags: 8, native: true }));
    assert.ok(host.down.has('KeyZ') && host.down.has('KeyX'));
    for (const code of ['KeyZ', 'KeyX']) host.apply(keymap.up(code, { flags: 8, native: true }));
    host.apply(keymap.up('MetaLeft', { flags: 0, native: true }));
    assert.equal(host.down.size, 0);
    assert.equal(host.chords.length, 3);
  }
});

test('AltGr from a Windows browser is only AltGr on a Mac or Linux host, however long it is held', () => {
  for (const hostOS of ['macos', 'linux']) for (const mode of KEYMAP_MODES) for (const held of [0, 3]) {
    const keymap = createKeymap({ clientOS: 'windows', hostOS, mode });
    const host = fakeHost(keymap);
    host.apply(keymap.down('ControlLeft', { flags: 2 }));
    host.apply(keymap.down('AltRight', { flags: 6, altGraph: true }));
    for (let i = 0; i < held; i++) {
      host.apply(keymap.down('ControlLeft', { flags: 6, repeat: true }));
      host.apply(keymap.down('AltRight', { flags: 6, altGraph: true, repeat: true }));
    }
    host.apply(keymap.down('KeyQ', { flags: 6 }));
    assert.deepEqual(host.chords, ['Alt+KeyQ'], `${hostOS} ${mode}`);
    host.apply(keymap.up('KeyQ', { flags: 0 }));
    host.apply(keymap.up('ControlLeft', { flags: 0 }));
    host.apply(keymap.up('AltRight', { flags: 0 }));
    assert.equal(host.down.size, 0);
  }
  const same = createKeymap({ clientOS: 'windows', hostOS: 'windows' });
  const host = fakeHost(same);
  host.apply(same.down('ControlLeft', { flags: 2 }));
  host.apply(same.down('AltRight', { flags: 6, altGraph: true }));
  host.apply(same.down('KeyQ', { flags: 0 }));
  assert.deepEqual(host.chords, ['Ctrl+Alt+KeyQ'], 'a Windows host gets AltGr exactly as Windows reports it');
});

test('CapsLock as Hangul toggles once per press on every client, in every mode', () => {
  for (const mode of KEYMAP_MODES) {
    for (const hostOS of ['macos', 'windows', 'linux']) {
      const want = hostOS === 'macos' ? 'HangulMode' : 'Lang1';
      for (const clientOS of ['macos', 'windows', 'linux']) {
        const keymap = createKeymap({ clientOS, hostOS, mode, capsHangul: true });
        const host = fakeHost(keymap);
        host.apply(keymap.down('CapsLock'));
        if (clientOS !== 'macos') host.apply(keymap.up('CapsLock'));
        assert.deepEqual(host.chords, [want]);
        // macOS reports the second press as a keyup.
        host.apply(clientOS === 'macos' ? keymap.up('CapsLock') : keymap.down('CapsLock'));
        assert.deepEqual(host.chords, [want, want], `${clientOS}->${hostOS} ${mode}`);
      }
    }
  }
});

test('one press from a shell, reported as down and up, is one press for every pair', () => {
  for (const mode of KEYMAP_MODES) {
    for (const hostOS of ['macos', 'windows', 'linux']) {
      for (const clientOS of ['macos', 'windows', 'linux', 'android']) {
        for (const capsHangul of [false, true]) {
          const label = `${clientOS}->${hostOS} ${mode} capsHangul ${capsHangul}`;
          const hangul = hostOS === 'macos' ? 'HangulMode' : 'Lang1';
          const keymap = createKeymap({ clientOS, hostOS, mode, capsHangul });
          const host = fakeHost(keymap);
          for (let press = 1; press <= 3; press++) {
            host.apply(keymap.down('CapsLock', { flags: 0 }));
            host.apply(keymap.up('CapsLock', { flags: 0, native: true }));
            assert.deepEqual(host.chords, Array(press).fill(capsHangul ? hangul : 'CapsLock'), label);
            assert.equal(host.down.size, 0, label);
          }
          // Its press went to something else, such as an open panel.
          for (const code of ['CapsLock', 'PrintScreen']) host.apply(keymap.up(code, { flags: 0, native: true }));
          assert.equal(host.chords.length, 3, `${label}: a release alone is no press`);
        }
      }
    }
  }
});

test('the 한/영 and 한자 keys, which Windows never reports as released, leave nothing down', () => {
  for (const mode of KEYMAP_MODES) {
    for (const hostOS of ['macos', 'windows', 'linux']) {
      for (const clientOS of ['macos', 'windows', 'linux', 'android']) {
        for (const code of ['Lang1', 'Lang2', 'HangulMode']) {
          const label = `${clientOS}->${hostOS} ${mode} ${code}`;
          const keymap = createKeymap({ clientOS, hostOS, mode });
          const host = fakeHost(keymap);
          host.apply(keymap.down(code, { flags: 0 }));
          assert.equal(host.down.size, 0, label);
          host.apply(keymap.down(code, { flags: 0, repeat: true }));
          assert.equal(host.chords.length, 1, `${label}: held, it switches once`);
          host.apply(keymap.down(code, { flags: 0 }));
          assert.equal(host.chords.length, 2, label);
          host.apply(keymap.up(code, { flags: 0 }));
          assert.deepEqual([host.chords.length, host.down.size], [2, 0], label);
        }
      }
    }
  }
});

test('PrintScreen reported only as keyup still arrives', () => {
  const toMac = keyboard({ clientOS: 'windows', hostOS: 'macos' });
  toMac.host.apply(toMac.keymap.up('PrintScreen'));
  assert.deepEqual([toMac.host.chords, toMac.host.down.size], [['Meta+Shift+Digit3'], 0]);
  const toWin = keyboard({ clientOS: 'windows', hostOS: 'windows' });
  toWin.host.apply(toWin.keymap.up('PrintScreen'));
  assert.deepEqual([toWin.host.chords, toWin.host.down.size], [['PrintScreen'], 0]);
});

test('mouse use puts the mapped modifier on the wire and cancels the lone tap', () => {
  for (const [options, mod, wire] of [
    [{ clientOS: 'macos', hostOS: 'windows' }, 'MetaLeft', 'ControlLeft'],
    [{ clientOS: 'windows', hostOS: 'macos' }, 'ControlLeft', 'MetaLeft'],
    [{ clientOS: 'macos', hostOS: 'linux' }, 'AltLeft', 'AltLeft'],
  ]) {
    const kb = keyboard(options);
    kb.down(mod);
    assert.equal(kb.host.down.size, 0);
    kb.host.apply(kb.keymap.settle(modifierBits[mod]));
    assert.deepEqual([...kb.host.down], [wire]);
    kb.up(mod);
    assert.equal(kb.host.down.size, 0);
  }
  const kb = keyboard({ clientOS: 'macos', hostOS: 'windows' });
  kb.host.apply(kb.keymap.settle(8));
  assert.deepEqual([...kb.host.down], ['ControlLeft'], 'Cmd pressed before the page had focus');
  kb.host.apply(kb.keymap.sync(0));
  assert.equal(kb.host.down.size, 0);
});

test('modifiers missed by the page are recovered from the event flags', () => {
  const keymap = createKeymap({ clientOS: 'macos', hostOS: 'windows' });
  const host = fakeHost(keymap);
  host.apply(keymap.down('KeyC', { flags: 8 }));
  assert.deepEqual(host.chords, ['Ctrl+KeyC']);
  host.apply(keymap.up('MetaRight', { flags: 0 }));
  assert.equal(host.down.size, 0);
  host.apply(keymap.down('ShiftLeft', { flags: 1 }));
  host.apply(keymap.down('KeyA', { flags: 0 }));
  assert.equal(host.chords.at(-1), 'KeyA', 'a Shift whose keyup was lost is not stuck');
});

test('random sequences keep every invariant in every direction and mode', () => {
  let seed = 20261230;
  const random = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  const pool = [...Object.keys(modifierBits), ...Object.keys(modifierBits), 'KeyC', 'KeyV', 'KeyQ', 'KeyZ', 'KeyY', 'KeyL', 'KeyS', 'Tab', 'Backquote',
    'Space', 'Escape', 'Backspace', 'Delete', 'Home', 'End', 'ArrowLeft', 'ArrowUp', 'F4', 'Digit3', 'Digit4', 'PrintScreen', 'Lang1', 'Lang2', 'HangulMode', 'CapsLock'];
  for (const clientOS of ['macos', 'windows', 'linux', 'android']) {
    for (const hostOS of ['macos', 'windows', 'linux']) {
      for (const mode of KEYMAP_MODES) {
        for (let round = 0; round < 60; round++) {
          const capsHangul = round % 2 === 1;
          const kb = keyboard({ clientOS, hostOS, mode, capsHangul }, { native: round % 4 > 1 });
          for (let step = 0; step < 60; step++) {
            const code = pool[random(pool.length)];
            const roll = random(20);
            if (roll === 0) kb.host.apply(kb.keymap.settle(flagsOf(kb.held)));
            else if (roll === 1) kb.host.apply(kb.keymap.sync(flagsOf(kb.held)));
            else if (roll === 2) {
              kb.host.apply(kb.keymap.release());
              assert.equal(kb.host.down.size, 0, 'nothing down after blur');
              if (random(2)) kb.held.clear();
            } else if (roll < 11 || !kb.held.size) kb.down(code);
            else kb.up([...kb.held][random(kb.held.size)]);
          }
          for (const code of [...kb.held]) kb.up(code);
          assert.equal(kb.host.down.size, 0, `${clientOS}->${hostOS} ${mode}: ${[...kb.host.down]}`);
        }
      }
    }
  }
});

test('special keys resolve per host and unknown ones are refused', () => {
  assert.deepEqual(resolveCombo('close-window', 'windows'), ['AltLeft', 'F4']);
  assert.deepEqual(resolveCombo('close-window', 'macos'), ['MetaLeft', 'KeyW']);
  assert.deepEqual(resolveCombo('lock', 'macos'), ['ControlLeft', 'MetaLeft', 'KeyQ']);
  assert.deepEqual(resolveCombo('hangul', 'macos'), ['HangulMode']);
  assert.deepEqual(resolveCombo('hangul', 'linux'), ['Lang1']);
  assert.equal(resolveCombo('ctrl-alt-del', 'windows'), 'sas');
  assert.equal(resolveCombo('ctrl-alt-del', 'macos'), null);
  assert.equal(resolveCombo('constructor', 'windows'), null);
  for (const host of ['windows', 'linux', 'macos']) for (const id of comboIds(host)) assert.ok(resolveCombo(id, host));
});

test('a chord puts modifiers first and refuses anything that is no key', () => {
  assert.deepEqual(validChord(['KeyS', 'ControlLeft', 'KeyS']), ['ControlLeft', 'KeyS']);
  for (const list of [undefined, null, 'KeyA', { length: 1 }, [], ['KeyAA'], ['F25'], [7], ['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF']]) {
    assert.equal(validChord(list), null, JSON.stringify(list));
  }
  for (const os of ['macos', 'windows', 'linux']) {
    for (const id of comboIds(os)) {
      const codes = resolveCombo(id, os);
      if (Array.isArray(codes)) assert.deepEqual(validChord(codes), codes, `${os} ${id}`);
    }
  }
});

test('three fingers do on every host what its own trackpad does, and are no menu entry', () => {
  for (const host of ['windows', 'linux', 'macos', 'android']) {
    for (const way of ['up', 'down', 'right']) assert.ok(resolveCombo('swipe-' + way, host), host + way);
    assert.ok(!comboIds(host).some((id) => id.startsWith('swipe')));
  }
  assert.deepEqual(resolveCombo('swipe-left', 'macos'), ['ControlLeft', 'ArrowRight']);
  assert.equal(resolveCombo('swipe-left', 'android'), null);
  assert.equal(resolveCombo('toString', 'android'), null);
});
