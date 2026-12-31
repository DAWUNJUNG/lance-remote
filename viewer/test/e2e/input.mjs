// A real keyboard and mouse for tests on a computer nobody uses: xdotool, SendInput or CGEvent.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const KEYS = { // Windows key, scan code and extended flag; X11 name; macOS key code
  KeyA: [0x41, 0x1e, 0, 'a', 0], KeyW: [0x57, 0x11, 0, 'w', 13], KeyX: [0x58, 0x2d, 0, 'x', 7], KeyM: [0x4d, 0x32, 0, 'm', 46], KeyQ: [0x51, 0x10, 0, 'q', 12], Tab: [9, 0x0f, 0, 'Tab', 48], Space: [0x20, 0x39, 0, 'space', 49],
  Escape: [0x1b, 1, 0, 'Escape', 53], F4: [0x73, 0x3e, 0, 'F4', 118], F12: [0x7b, 0x58, 0, 'F12', 111],
  AltLeft: [0xa4, 0x38, 0, 'Alt_L', 58], ControlLeft: [0xa2, 0x1d, 0, 'Control_L', 59], ShiftLeft: [0xa0, 0x2a, 0, 'Shift_L', 56], MetaLeft: [0x5b, 0x5b, 1, 'Super_L', 55],
};

const WINDOWS = `
Add-Type 'using System; using System.Runtime.InteropServices; public static class K {
  [StructLayout(LayoutKind.Explicit, Size = 40)] public struct I { [FieldOffset(0)] public uint type; [FieldOffset(8)] public ushort vk; [FieldOffset(10)] public ushort scan; [FieldOffset(12)] public uint key; [FieldOffset(20)] public uint mouse; }
  [DllImport("user32")] static extern uint SendInput(uint n, I[] all, int size);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  static void Send(I i) { if (SendInput(1, new I[] { i }, Marshal.SizeOf(typeof(I))) != 1) throw new Exception("SendInput"); }
  public static void Key(ushort vk, ushort scan, uint flags) { I i = new I(); i.type = 1; i.vk = vk; i.scan = scan; i.key = flags; Send(i); }
  public static void Move(int x, int y) { SetCursorPos(x, y); I i = new I(); i.mouse = 1; Send(i); }
  public static void Button(uint f) { I i = new I(); i.mouse = f; Send(i); } }'
[Console]::WriteLine('ready')
while ($null -ne ($l = [Console]::ReadLine())) {
  $p = $l.Split(' ')
  if ($p[0] -eq 'k') { [K]::Key($p[1], $p[2], $p[3]) } elseif ($p[0] -eq 'm') { [K]::Move($p[1], $p[2]) } else { [K]::Button(2); Start-Sleep -Milliseconds 40; [K]::Button(4) }
  [Console]::WriteLine('done') }`;

const MAC = `
import CoreGraphics
import Foundation
setvbuf(stdout, nil, _IOLBF, 0)
var at = CGPoint.zero, flags = CGEventFlags()
let masks: [Int: CGEventFlags] = [55: .maskCommand, 56: .maskShift, 58: .maskAlternate, 59: .maskControl]
func mouse(_ t: CGEventType) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap) }
print("ready")
while let l = readLine() {
  let p = l.split(separator: " ").map(String.init)
  if p[0] == "k", let code = Int(p[1]) {
    let down = p[2] == "1"
    if let m = masks[code] { if down { flags.insert(m) } else { flags.remove(m) } }
    let e = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: down)
    e?.flags = flags
    e?.post(tap: .cghidEventTap)
  } else if p[0] == "m" { at = CGPoint(x: Double(p[1])!, y: Double(p[2])!); mouse(.mouseMoved) }
  else { mouse(.leftMouseDown); usleep(40000); mouse(.leftMouseUp) }
  usleep(8000)
  print("done")
}`;

/** null where there is no way to do it. Everything returns when the system has taken the input. */
export async function realInput(dir) {
  if (process.platform === 'linux') {
    if (spawnSync('xdotool', ['version']).status !== 0) return null;
    const x = (...a) => execFileSync('xdotool', a.map(String));
    return api(async (code, down) => x(down ? 'keydown' : 'keyup', KEYS[code][3]), async (...at) => x('mousemove', ...at), async () => x('click', 1), () => {});
  }
  let child;
  if (process.platform === 'win32') child = spawn('powershell', ['-NoProfile', '-Command', WINDOWS], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  else {
    const [src, bin] = [path.join(dir, 'input.swift'), path.join(dir, 'input')];
    writeFileSync(src, MAC);
    execFileSync('swiftc', [src, '-o', bin], { stdio: 'inherit' });
    child = spawn(bin, { stdio: ['pipe', 'pipe', 'inherit'] });
  }
  const waiting = [];
  let rest = '';
  child.stdout.on('data', (d) => { const lines = (rest + d).split(/\r?\n/); rest = lines.pop(); for (const _ of lines) waiting.shift()?.[0](); });
  child.on('exit', () => { for (const [, no] of waiting) no(new Error('the test keyboard ended')); });
  const answer = () => new Promise((...both) => waiting.push(both));
  await answer();
  const tell = (line) => { child.stdin.write(line + '\n'); return answer(); };
  return api((code, down) => { const [vk, scan, ext, , mac] = KEYS[code]; return tell(process.platform === 'win32' ? `k ${vk} ${scan} ${ext + (down ? 0 : 2)}` : `k ${mac} ${down ? 1 : 0}`); },
    (x, y) => tell(`m ${Math.round(x)} ${Math.round(y)}`), () => tell('c'), () => child.kill());
}

const api = (key, move, button, close) => ({
  down: (code) => key(code, true), up: (code) => key(code, false), move, close,
  async chord(...codes) { for (const c of codes) await key(c, true); for (const c of codes.toReversed()) await key(c, false); },
  async click(x, y) { await move(x, y); await new Promise((r) => setTimeout(r, 80)); await button(); },
});
