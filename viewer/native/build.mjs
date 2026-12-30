// Builds the key helpers for the platforms named on the command line (default: this one).
//   node native/build.mjs [mac] [win] [linux]
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });
const out = (dir, name) => { mkdirSync(`out/${dir}`, { recursive: true }); return `out/${dir}/${name}`; };
const zig = process.env.ZIG?.split(' ') ?? ['zig'];
const cc = (target, src, dest, ...extra) =>
  run(...zig, 'cc', '-target', target, '-Os', '-s', '-Wall', '-Wextra', '-Werror', src, '-o', dest, ...extra);

const builders = {
  mac() {
    // One universal file, so that both app builds carry the same helper.
    const parts = ['arm64', 'x86_64'].map((arch) => {
      run('swiftc', '-O', '-target', `${arch}-apple-macos13`, 'macos.swift', '-o', out('mac-arm64', `keyhelper-${arch}`));
      return `out/mac-arm64/keyhelper-${arch}`;
    });
    run('lipo', '-create', ...parts, '-output', out('mac-arm64', 'keyhelper'));
    parts.forEach((p) => rmSync(p));
    copyFileSync('out/mac-arm64/keyhelper', out('mac-x64', 'keyhelper'));
  },
  win() {
    for (const [arch, cpu] of [['x64', 'x86_64'], ['arm64', 'aarch64']]) {
      const dest = out(`win-${arch}`, 'keyhelper.exe');
      cc(`${cpu}-windows-gnu`, 'windows.c', dest, '-luser32', '-Wl,--subsystem,windows');
      rmSync(dest.replace('.exe', '.pdb'), { force: true });
    }
  },
  linux() {
    for (const [arch, cpu] of [['x64', 'x86_64'], ['arm64', 'aarch64']]) {
      cc(`${cpu}-linux-gnu.2.28`, 'x11.c', out(`linux-${arch}`, 'keyhelper'), '-ldl', '-Wno-cast-function-type');
    }
  },
};
const here = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform];
for (const name of process.argv.length > 2 ? process.argv.slice(2) : [here]) builders[name]();
