// Runs this platform's key helper for real. Linux needs an X display and xdotool, Windows a desktop
// session; on macOS only the helper's own dry run is used, because a real one needs a permission.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const dir = { darwin: 'mac', win32: 'win' }[process.platform] ?? 'linux';
const helper = process.env.KEYHELPER || path.join(import.meta.dirname, `../native/out/${dir}-${process.arch}/keyhelper${process.platform === 'win32' ? '.exe' : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function start(...args) {
  const p = spawn(helper, args);
  const said = [];
  let rest = '';
  p.stdout.on('data', (d) => { const lines = (rest + d).split(/\r?\n/); rest = lines.pop(); said.push(...lines); });
  return {
    p, tell: (s) => p.stdin.write(s + '\n'),
    /** Everything said since the last call, once `last` has come (or after a pause, for "nothing"). */
    async heard(last) {
      for (let i = 0; i < 100 && last && said.at(-1) !== last; i++) await wait(50);
      if (!last) await wait(400);
      return said.splice(0);
    },
  };
}

async function check(h, press) {
  assert.deepEqual(await h.heard('trusted 1'), ['trusted 1']);
  press('KeyA');
  assert.deepEqual(await h.heard(), [], 'silent until armed');
  h.tell('arm');
  await wait(400);
  press('AltLeft', 'Tab');
  assert.deepEqual(await h.heard('k u AltLeft 0'), ['k d AltLeft 0', 'k d Tab 0', 'k u Tab 0', 'k u AltLeft 0']);
  press('MetaLeft');
  assert.deepEqual(await h.heard('k u MetaLeft 0'), ['k d MetaLeft 0', 'k u MetaLeft 0']);
  press('ControlLeft', 'AltLeft', 'ShiftLeft', 'F12');
  const chord = await h.heard('escape');
  assert.equal(chord.at(-1), 'escape', chord.join(', '));
  await wait(200);
  press('KeyB');
  assert.deepEqual(await h.heard(), [], 'free after the escape chord');
  h.tell('arm');
  await wait(400);
  h.tell('disarm');
  await wait(200);
  press('KeyC');
  assert.deepEqual(await h.heard(), [], 'free after disarm');
  const gone = new Promise((r) => h.p.once('exit', r));
  h.p.stdin.end();
  await Promise.race([gone, wait(3000).then(() => assert.fail('stays alive without its app'))]);
}

test('macOS: dry run of the event handling', { skip: process.platform !== 'darwin' }, () => {
  const { stdout } = spawnSync(helper, ['--selftest'], { encoding: 'utf8' });
  assert.equal(stdout.trim().split('\n').join('|'), 'k d MetaLeft 0|= taken|k d Tab 0|= taken|k u Tab 0|= taken|k u MetaLeft 0|= taken|k d CapsLock 1|k u CapsLock 1|= taken|= local|= local|k d KeyA 0|= taken|escape|= taken|= taken|= local|lost|= local');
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
  await check(start('1'), press);
});

test('Windows: takes and frees the keyboard', { skip: process.platform !== 'win32' }, async () => {
  // One PowerShell owns the window in front and plays the keyboard.
  const ps = spawn('powershell', ['-NoProfile', '-Command', `
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type 'using System; using System.Runtime.InteropServices; public static class K {
      [DllImport("user32")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
      [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid); }'
    $f = New-Object Windows.Forms.Form; $f.TopMost = $true; $f.Show(); $f.Activate(); [Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 500; [Windows.Forms.Application]::DoEvents()
    $front = 0; [void][K]::GetWindowThreadProcessId([K]::GetForegroundWindow(), [ref]$front); [Console]::WriteLine("front $front")
    while ($null -ne ($l = [Console]::ReadLine())) {
      foreach ($k in $l.Split(' ')) { $p = $k.Split(','); [K]::keybd_event([byte]$p[0], [byte]$p[1], [uint32]$p[2], [UIntPtr]::Zero); [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 }
      [Console]::WriteLine('done') }`]);
  ps.stderr.pipe(process.stderr);
  const front = await new Promise((r) => { let s = ''; ps.stdout.on('data', (d) => { s += d; const m = /front (\d+)\s/.exec(s); if (m) r(m[1]); }); });
  assert.notEqual(front, '0', 'no window is in front: not a desktop session');
  const keys = { KeyA: [0x41, 0x1e], KeyB: [0x42, 0x30], KeyC: [0x43, 0x2e], AltLeft: [0x12, 0x38], ControlLeft: [0x11, 0x1d], ShiftLeft: [0x10, 0x2a], MetaLeft: [0x5b, 0x5b, 1], Tab: [9, 0x0f], F12: [0x7b, 0x58] };
  const one = (c, up) => `${keys[c][0]},${keys[c][1]},${(keys[c][2] ?? 0) + up}`;
  const press = (...codes) => ps.stdin.write([...codes.map((c) => one(c, 0)), ...codes.toReversed().map((c) => one(c, 2))].join(' ') + '\n');
  try { await check(start(front), press); } finally { ps.kill(); }
});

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
