// Runs this platform's key helper for real. Linux needs an X display and xdotool, Windows a desktop
// session; on macOS only the helper's own dry run is used, because a real one needs a permission.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

const dir = { darwin: 'mac', win32: 'win' }[process.platform] ?? 'linux';
const helper = process.env.KEYHELPER || path.join(import.meta.dirname, `../native/out/${dir}-${process.arch}/keyhelper${process.platform === 'win32' ? '.exe' : ''}`);
const source = path.join(import.meta.dirname, '../native', { mac: 'macos.swift', win: 'windows.c', linux: 'x11.c' }[dir]);
if (!process.env.CI && statSync(source).mtimeMs > statSync(helper).mtimeMs) throw new Error('the key helper is older than its source: npm run native');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const running = new Set(); // a helper that outlives a failed test would keep the test run from ending
afterEach(() => { for (const p of running) p.kill(); running.clear(); });

const start = (...args) => startFile(helper, ...args);
function startFile(file, ...args) {
  const p = spawn(file, args);
  running.add(p);
  const said = [];
  let [rest, times] = ['', 0];
  p.stdout.on('data', (d) => { const lines = (rest + d).split(/\r?\n/); rest = lines.pop(); said.push(...lines); });
  return {
    p, said, tell: (s) => p.stdin.write(s + '\n'),
    async arm() { p.stdin.write(`arm ${++times}\n`); await wait(400); },
    /** Everything said since the last call, once `last` has come (or after a pause, for "nothing"). */
    async heard(last) {
      for (let i = 0; i < 100 && last && said.at(-1) !== last; i++) await wait(50);
      if (!last) await wait(400);
      return said.splice(0);
    },
  };
}

const keysOf = (lines) => lines.filter((l) => !l.startsWith('h '));
async function check(h, press, hold) {
  assert.deepEqual(await h.heard('trusted 1'), ['trusted 1']);
  press('KeyA');
  assert.deepEqual(await h.heard(), [], 'silent until armed');
  await h.arm();
  press('AltLeft', 'Tab');
  assert.deepEqual(keysOf(await h.heard('k u AltLeft 0')), ['k d AltLeft 0', 'k d Tab 0', 'k u Tab 0', 'k u AltLeft 0']);
  press('MetaLeft');
  assert.deepEqual(await h.heard('k u MetaLeft 0'), ['k d MetaLeft 0', 'k u MetaLeft 0']);
  press('ControlLeft', 'AltLeft', 'ShiftLeft', 'F12');
  const chord = await h.heard('escape');
  assert.equal(chord.at(-1), 'escape', chord.join(', '));
  await wait(200);
  press('KeyB');
  assert.deepEqual(await h.heard(), [], 'free after the escape chord');
  // Modifiers already down when it begins are named, and so is the moment they are let go.
  hold('ControlLeft', true);
  await wait(200);
  await h.arm();
  assert.deepEqual(await h.heard('h ControlLeft'), ['h ControlLeft']);
  press('KeyB');
  hold('ControlLeft', false);
  assert.deepEqual(await h.heard('k u ControlLeft 0'), ['h ControlLeft', 'k d KeyB 0', 'k u KeyB 0', 'k u ControlLeft 0']);
  // The same for one that was taken from this computer before.
  hold('ShiftLeft', true);
  await h.heard('k d ShiftLeft 0');
  h.tell('disarm');
  await wait(200);
  await h.arm();
  assert.deepEqual(await h.heard('h ShiftLeft'), ['h ShiftLeft']);
  hold('ShiftLeft', false);
  assert.deepEqual(await h.heard('k u ShiftLeft 0'), ['k u ShiftLeft 0']);
  h.tell('disarm');
  await wait(200);
  press('KeyC');
  assert.deepEqual(await h.heard(), [], 'free after disarm');
  await end(h);
}
async function end(h) {
  const gone = new Promise((r) => h.p.once('exit', r));
  h.p.stdin.end();
  await Promise.race([gone, wait(3000).then(() => assert.fail('stays alive without its app'))]);
}

test('macOS: dry run of the event handling', { skip: process.platform !== 'darwin' }, () => {
  const { stdout } = spawnSync(helper, ['--selftest'], { encoding: 'utf8' });
  assert.deepEqual(stdout.trim().split('\n'), [
    'k d MetaLeft 0|= taken|h MetaLeft|k d Tab 0|= taken|k u Tab 0|= taken|k u MetaLeft 0|= taken|k d CapsLock 1|k u CapsLock 1|= taken',
    '= local|= local|k d KeyA 0|= taken|escape|= taken|= taken|= local|= taken|= local',
    // Modifiers held when it begins, one of them taken before; a release that nobody saw.
    'k d MetaLeft 0|= taken|h ShiftLeft|h MetaLeft|h ShiftLeft|h MetaLeft|k d KeyA 0|= taken|k u ShiftLeft 0|= local|k u MetaLeft 0|k d KeyS 0|= taken',
    // The tap was off for a moment.
    'k d ControlLeft 0|= taken|k u KeyA 0|k u KeyS 0|k u ControlLeft 0|h ControlLeft|h ControlLeft|k d KeyA 0|= taken|k u ControlLeft 0|= taken',
    'lost 0|= taken',
    // Not armed: a held key stays silent, and one whose release was never seen works with its next press.
    '= taken|= local|= local|k d ControlLeft 0|= taken|= local|= local',
    // F12 held down since before: its repeats are not a new chord. Then a modifier that nobody told of.
    '= local|h ShiftLeft|k d KeyA 0|= taken',
  ].join('|').split('|'));
});

test('macOS: exchanges two apps in one step', { skip: process.platform !== 'darwin' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'swap-'));
  const [a, b] = ['a.app', 'b.app'].map((n) => path.join(dir, n));
  for (const p of [a, b]) { mkdirSync(p); writeFileSync(path.join(p, 'name'), path.basename(p)); }
  const names = () => [a, b].map((p) => readFileSync(path.join(p, 'name'), 'utf8'));
  assert.equal(spawnSync(helper, ['swap', a, b]).status, 0);
  assert.deepEqual(names(), ['b.app', 'a.app']);
  assert.equal(spawnSync(helper, ['swap', a, path.join(dir, 'none.app')]).status, 1);
  assert.deepEqual(names(), ['b.app', 'a.app']);
  rmSync(dir, { recursive: true });
});

const x11 = process.platform === 'linux' && process.env.DISPLAY && spawnSync('xdotool', ['version']).status === 0;
test('X11: takes and frees the keyboard', { skip: process.platform !== 'linux' ? true : !x11 && 'needs an X display and xdotool' }, async () => {
  const names = { KeyA: 'a', KeyB: 'b', KeyC: 'c', AltLeft: 'Alt_L', ControlLeft: 'Control_L', ShiftLeft: 'Shift_L', MetaLeft: 'Super_L', Tab: 'Tab', F12: 'F12' };
  const press = (...codes) => execFileSync('xdotool', [...codes.flatMap((c) => ['keydown', names[c]]), ...codes.toReversed().flatMap((c) => ['keyup', names[c]])]);
  const hold = (c, down) => execFileSync('xdotool', [down ? 'keydown' : 'keyup', names[c]]);
  await check(start('1'), press, hold);
  // On a Korean keyboard the right Alt and Ctrl keys are 한/영 and 한자.
  // The escape chord kept down until it repeats: one chord, whether it ends the capture or was there before.
  const h = start('1');
  await h.heard('trusted 1');
  const chord = ['ControlLeft', 'AltLeft', 'ShiftLeft', 'F12'];
  await h.arm();
  for (const c of chord) hold(c, true);
  await wait(1500);
  assert.deepEqual((await h.heard()).filter((l) => l === 'escape'), ['escape']);
  await h.arm();
  await wait(1000);
  assert.deepEqual(await h.heard(), ['h ControlLeft', 'h ShiftLeft', 'h AltLeft']);
  for (const c of chord.toReversed()) hold(c, false);
  await h.heard('k u ControlLeft 0');
  h.tell('disarm');

  // On a Korean keyboard the right Alt and Ctrl keys are 한/영 and 한자.
  const before = execFileSync('setxkbmap', ['-query'], { encoding: 'utf8' });
  execFileSync('setxkbmap', ['-layout', 'kr', '-option', 'korean:ralt_hangul', '-option', 'korean:rctrl_hanja']);
  try {
    await wait(200);
    await h.arm();
    execFileSync('xdotool', ['key', '108', 'key', '105']);
    assert.deepEqual(await h.heard('k u Lang2 0'), ['k d Lang1 0', 'k u Lang1 0', 'k d Lang2 0', 'k u Lang2 0']);
    for (const key of ['108', '105']) { // held as capture begins: not a modifier
      h.tell('disarm');
      await wait(200);
      execFileSync('xdotool', ['keydown', key]);
      await h.arm();
      execFileSync('xdotool', ['key', 'a', 'keyup', key, 'key', 'b']);
      assert.deepEqual(await h.heard('k u KeyB 0'), ['k d KeyA 0', 'k u KeyA 0', 'k d KeyB 0', 'k u KeyB 0']);
    }
    execFileSync('setxkbmap', ['-layout', 'us', '-option', '']); // changed while it runs
    await wait(200);
    execFileSync('xdotool', ['key', '108']);
    assert.deepEqual(await h.heard('k u AltRight 0'), ['k d AltRight 0', 'k u AltRight 0']);
    await end(h);
  } finally { execFileSync('setxkbmap', ['-layout', /layout:\s*(\S+)/.exec(before)?.[1] ?? 'us', '-option', '']); }
});

/** One PowerShell owns the window in front, plays the keyboard and tells what reaches the window. */
async function windows(use) {
  const ps = spawn('powershell', ['-NoProfile', '-Command', `
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type 'using System; using System.Runtime.InteropServices; public static class K {
      [StructLayout(LayoutKind.Explicit, Size = 40)] struct I { [FieldOffset(0)] public uint type; [FieldOffset(8)] public ushort vk; [FieldOffset(10)] public ushort scan; [FieldOffset(12)] public uint flags; }
      [DllImport("user32")] static extern uint SendInput(uint n, I[] all, int size);
      public static void Key(ushort vk, ushort scan, uint flags) { I i = new I(); i.type = 1; i.vk = vk; i.scan = scan; i.flags = flags; if (SendInput(1, new I[] { i }, Marshal.SizeOf(typeof(I))) != 1) throw new Exception("SendInput"); }
      [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32")] public static extern bool SetForegroundWindow(IntPtr w);
      [DllImport("user32")] public static extern bool ShowWindow(IntPtr w, int how);
      [DllImport("user32")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
      [DllImport("user32")] public static extern short GetAsyncKeyState(int vk);
      [DllImport("user32", CharSet = CharSet.Unicode)] public static extern IntPtr LoadKeyboardLayout(string id, uint flags);
      delegate IntPtr Proc(int n, IntPtr w, IntPtr l);
      [DllImport("user32")] static extern IntPtr SetWindowsHookEx(int id, Proc p, IntPtr m, uint t);
      [DllImport("user32")] static extern bool UnhookWindowsHookEx(IntPtr h);
      [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);
      static Proc eat = (n, w, l) => (IntPtr)1; static IntPtr hook;
      public static void Hide(bool on) { if (on) { hook = SetWindowsHookEx(13, eat, GetModuleHandle(null), 0); if (hook == IntPtr.Zero) throw new Exception("hook"); } else UnhookWindowsHookEx(hook); }
      [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktop(string name, IntPtr a, IntPtr b, uint c, uint access, IntPtr d);
      [DllImport("user32")] static extern IntPtr OpenInputDesktop(uint a, bool b, uint access);
      [DllImport("user32")] static extern bool SwitchDesktop(IntPtr d);
      [DllImport("user32")] static extern bool CloseDesktop(IntPtr d);
      public static bool Away() { IntPtr here = OpenInputDesktop(0, false, 0x100), other = CreateDesktop("keyhelper-test", IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
        bool ok = SwitchDesktop(other); System.Threading.Thread.Sleep(500); return SwitchDesktop(here) && ok && CloseDesktop(other); } }'
    $f = New-Object Windows.Forms.Form; $f.TopMost = $true; $f.KeyPreview = $true
    $f.Add_KeyDown({ $script:typed += "$($_.KeyCode) " })
    $f.Show(); $f.Activate(); [Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 500; [Windows.Forms.Application]::DoEvents()
    $front = 0; [void][K]::GetWindowThreadProcessId([K]::GetForegroundWindow(), [ref]$front); [Console]::WriteLine("front $front")
    while ($null -ne ($l = [Console]::ReadLine())) {
      $p = $l.Split(' ')
      switch ($p[0]) {
        'k' { [K]::Key($p[1], $p[2], $p[3]); Start-Sleep -Milliseconds 20 }
        'unseen' { [K]::Hide($true); [K]::Key($p[1], $p[2], $p[3]); [K]::Hide($false) }
        'desktop' { if (-not [K]::Away()) { [Console]::Error.WriteLine('the desktop did not switch') } }
        'bring' { # a window of another program to the front, or this one again
          if ($p[1] -eq '0') { [void][K]::ShowWindow([K]::GetForegroundWindow(), 6); [void][K]::SetForegroundWindow($f.Handle) }
          else { [void][K]::ShowWindow([IntPtr][long]$p[1], 9); [void][K]::SetForegroundWindow([IntPtr][long]$p[1]) }
          Start-Sleep -Milliseconds 300
          [void][K]::GetWindowThreadProcessId([K]::GetForegroundWindow(), [ref]$front); [Console]::WriteLine("typed $front") }
        'layout' { [void][K]::LoadKeyboardLayout($p[1], 1) }
      }
      [Windows.Forms.Application]::DoEvents()
      if ($p[0] -eq 'typed') { [Console]::WriteLine("typed $script:typed"); $script:typed = '' }
      if ($p[0] -eq 'down') { [Console]::WriteLine("typed $([K]::GetAsyncKeyState($p[1]) -lt 0)") } }`]);
  ps.stderr.pipe(process.stderr);
  let all = '';
  ps.stdout.on('data', (d) => { all += d; });
  const answer = async (re) => { for (let i = 0; i < 400; i++) { const m = re.exec(all); if (m) { all = ''; return m[1].trim(); } await wait(25); } assert.fail(`no answer from the keyboard: ${all}`); };
  const front = await answer(/front (\d+)\s/);
  assert.notEqual(front, '0', 'no window is in front: not a desktop session');
  const keys = { KeyA: [0x41, 0x1e], KeyB: [0x42, 0x30], KeyC: [0x43, 0x2e], AltLeft: [0xa4, 0x38], AltRight: [0xa5, 0x38, 1], ControlLeft: [0xa2, 0x1d], ShiftLeft: [0xa0, 0x2a], MetaLeft: [0x5b, 0x5b, 1], Tab: [9, 0x0f], F12: [0x7b, 0x58] };
  const tell = (line) => ps.stdin.write(line + '\n');
  const one = (c, up, how = 'k') => tell(`${how} ${keys[c][0]} ${keys[c][1]} ${(keys[c][2] ?? 0) + up}`);
  try {
    await use({
      front, tell, press: (...codes) => { for (const c of codes) one(c, 0); for (const c of codes.toReversed()) one(c, 2); }, hold: (c, down) => one(c, down ? 0 : 2),
      /** What a keyboard does with a key kept down. */
      async repeat(c, ms) { for (const end = Date.now() + ms; Date.now() < end;) { one(c, 0); await wait(60); } },
      unseen: (c) => one(c, 2, 'unseen'),
      typed: () => { tell('typed'); return answer(/typed ([^\r\n]*)\r?\n/); },
      bring: (window = 0) => { tell(`bring ${window}`); return answer(/typed (\d+)\s/); },
      isDown: (vk) => { tell(`down ${vk}`); return answer(/typed (True|False)\s/).then((x) => x === 'True'); },
    });
  } finally {
    for (const c of Object.keys(keys)) one(c, 2); // a failed test may leave some down
    ps.stdin.end();
    await Promise.race([new Promise((r) => ps.once('exit', r)), wait(5000)]);
    ps.kill();
  }
}
const onWindows = { skip: process.platform !== 'win32' };
const armed = async (k) => { const h = start(k.front); await h.heard('trusted 1'); return h; };

test('Windows: takes and frees the keyboard', onWindows, () => windows(async (k) => {
  await check(start(k.front), k.press, k.hold);
}));

test('Windows: a modifier that is held and repeats as capture begins leaves the keyboard alive', onWindows, () => windows(async (k) => {
  const h = await armed(k);
  k.hold('ControlLeft', true);
  await k.repeat('ControlLeft', 300);
  await h.arm();
  await k.repeat('ControlLeft', 700);
  k.hold('ControlLeft', false);
  const said = await h.heard('k u ControlLeft 0');
  assert.deepEqual([...new Set(said)], ['h ControlLeft', 'k u ControlLeft 0']);
  assert.equal(await k.isDown(0xa2), false, 'Windows saw the release');
  k.press('KeyA');
  assert.deepEqual(await h.heard('k u KeyA 0'), ['k d KeyA 0', 'k u KeyA 0']);
  h.tell('disarm');
  await wait(200);
  await k.typed();
  k.press('KeyB');
  assert.equal(await k.typed(), 'B', 'typing here works at once');
  await h.arm();
  assert.deepEqual(await h.heard(), [], 'nothing counts as held');
  await end(h);
}));

test('Windows: a release that nobody sees leaves the keyboard alive', onWindows, () => windows(async (k) => {
  const h = await armed(k);
  await h.arm();
  k.hold('ControlLeft', true);
  k.hold('KeyC', true);
  await h.heard('k d KeyC 0');
  k.unseen('KeyC');
  k.unseen('ControlLeft');
  await k.typed();
  assert.deepEqual(await h.heard(), [], 'the helper did not see it');
  h.tell('disarm');
  const from = Date.now();
  let typed = '';
  while (!typed && Date.now() - from < 5000) { k.press('KeyB'); typed = await k.typed(); await wait(50); }
  console.log(`# typing here works again after ${Date.now() - from} ms`);
  assert.match(typed, /^B/);
  assert.ok(Date.now() - from < 2000);
  await wait(1300);
  k.press('KeyC');
  assert.equal(await k.typed(), 'C', 'also the key itself, with its first press');
  k.press('ControlLeft', 'KeyA');
  assert.equal(await k.typed(), 'ControlKey A');
  await h.arm();
  assert.deepEqual(await h.heard(), [], 'nothing counts as held');
  k.press('KeyA');
  assert.deepEqual(await h.heard('k u KeyA 0'), ['k d KeyA 0', 'k u KeyA 0']);
  await end(h);
}));

test('Windows: a key let go in a window with more rights, which hides it from the helper', onWindows, () => windows(async (k) => {
  // The other way round here: the window of this test has more rights than the helper and the app in front.
  const dir = mkdtempSync(path.join(tmpdir(), 'low-'));
  const low = (file) => { const to = path.join(dir, path.basename(file)); copyFileSync(file, to); execFileSync('icacls', [to, '/setintegritylevel', 'low']); return to; };
  const viewer = startFile(low(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')), '-NoProfile', '-Command', `
    Add-Type -AssemblyName System.Windows.Forms
    $f = New-Object Windows.Forms.Form; $f.KeyPreview = $true
    $f.Add_KeyDown({ [Console]::WriteLine("typed $($_.KeyCode)") })
    $f.Add_Shown({ [Console]::WriteLine("window $($f.Handle)") })
    [Windows.Forms.Application]::Run($f)`);
  viewer.p.stderr.on('data', (d) => console.log(`# ${d}`));
  let window;
  for (let i = 0; i < 200 && !window; i++) { await wait(50); window = /^window (\d+)/m.exec(viewer.said.join('\n'))?.[1]; }
  const pid = String(viewer.p.pid);
  const h = startFile(low(helper), pid);
  await h.heard('trusted 1');
  assert.equal(await k.bring(window), pid, `the window ${window} comes to the front`);
  await h.arm();
  k.hold('ControlLeft', true);
  assert.deepEqual(await h.heard('k d ControlLeft 0'), ['k d ControlLeft 0']);
  assert.equal(await k.bring(), k.front);
  await k.typed();
  k.hold('ControlLeft', false);
  k.press('KeyA');
  assert.equal(await k.typed(), 'A');
  assert.deepEqual(await h.heard(), [], 'Windows hides these keys from the helper');
  assert.equal(await k.bring(window), pid);
  viewer.said.length = 0;
  h.tell('disarm');
  const from = Date.now();
  while (!viewer.said.length && Date.now() - from < 5000) { k.press('KeyB'); await k.typed(); await wait(50); }
  console.log(`# typing works again after ${Date.now() - from} ms`);
  assert.equal(viewer.said[0], 'typed B');
  assert.ok(Date.now() - from < 2000);
  await h.arm();
  k.press('KeyA');
  assert.deepEqual(await h.heard('k u KeyA 0'), ['k d KeyA 0', 'k u KeyA 0'], 'nothing counts as held');
  // Held all the time, it repeats there: Windows sees that, and must see the release here too.
  k.hold('ControlLeft', true);
  await h.heard('k d ControlLeft 0');
  assert.equal(await k.bring(), k.front);
  await k.repeat('ControlLeft', 100);
  assert.equal(await k.isDown(0xa2), true);
  assert.equal(await k.bring(window), pid);
  k.hold('ControlLeft', false);
  assert.deepEqual((await h.heard('k u ControlLeft 0')).at(-1), 'k u ControlLeft 0');
  assert.equal(await k.isDown(0xa2), false, 'Ctrl stays down on this computer');
  await end(h);
}));

test('Windows: the escape chord kept down until it repeats is one chord', onWindows, () => windows(async (k) => {
  const h = await armed(k);
  const chord = ['ControlLeft', 'AltLeft', 'ShiftLeft', 'F12'];
  await h.arm();
  await k.typed();
  for (const c of chord) k.hold(c, true);
  await k.repeat('F12', 2500);
  assert.deepEqual((await h.heard()).filter((l) => l === 'escape'), ['escape']);
  assert.equal(await k.typed(), '', 'no plain F12 here');
  for (const c of chord.toReversed()) k.hold(c, false);
  // The chord was pressed here, and its F12 is still down as capture begins.
  await wait(1300);
  for (const c of chord) k.hold(c, true);
  await k.repeat('F12', 300);
  await h.arm();
  await k.repeat('F12', 1000);
  assert.deepEqual((await h.heard()).filter((l) => !l.startsWith('h ')), []);
  for (const c of chord.toReversed()) k.hold(c, false);
  assert.deepEqual((await h.heard()).filter((l) => l.startsWith('k')).toSorted(), ['k u AltLeft 0', 'k u ControlLeft 0', 'k u ShiftLeft 0']);
  await end(h);
}));

test('Windows: AltGr held as capture begins leaves no Ctrl behind', onWindows, () => windows(async (k) => {
  const h = await armed(k);
  k.tell('layout 00000407'); // German
  k.hold('AltRight', true);
  assert.equal(await k.isDown(0xa2), true, 'this layout has AltGr: Windows presses a left Ctrl with it');
  await h.arm();
  k.hold('AltRight', false);
  await h.heard('k u AltRight 0');
  assert.deepEqual([await k.isDown(0xa2), await k.isDown(0xa5)], [false, false]);
  // Pressed while armed, neither of them is seen here.
  k.press('AltRight');
  assert.deepEqual(await h.heard('k u AltRight 0'), ['k d AltRight 0', 'k u AltRight 0']);
  assert.deepEqual([await k.isDown(0xa2), await k.isDown(0xa5)], [false, false]);
  await end(h);
}));

test('Windows: while another desktop is shown (Ctrl+Alt+Del, the lock screen) nobody sees what is let go', onWindows, () => windows(async (k) => {
  const h = await armed(k);
  await h.arm();
  k.hold('ControlLeft', true);
  await h.heard('k d ControlLeft 0');
  k.tell('desktop');
  assert.deepEqual(await h.heard('lost 1'), ['lost 1']);
  await wait(1500);
  await h.arm();
  assert.deepEqual(await h.heard(), [], 'it is not held any more');
  await end(h);
}));

test('a test that ends without cleaning up leaves no app behind', { skip: process.platform === 'win32' }, async () => {
  const work = mkdtempSync(path.join(tmpdir(), 'leave-'));
  const script = `import { leaveNothing } from ${JSON.stringify(path.join(import.meta.dirname, 'e2e/hosts.mjs'))};
    import { spawn } from 'node:child_process';
    leaveNothing(${JSON.stringify(work)});
    const app = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', ${JSON.stringify(work + '/app')}], { detached: true, stdio: 'ignore' });
    console.log(app.pid); process.exit(1);`;
  const pid = Number(spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }).stdout);
  const alive = () => { try { return process.kill(pid, 0); } catch { return false; } };
  assert.ok(alive());
  for (let n = 0; n < 50 && alive(); n++) await wait(100);
  assert.ok(!alive());
});
