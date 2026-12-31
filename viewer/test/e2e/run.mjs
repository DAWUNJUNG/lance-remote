// End-to-end run of the real app against fake hosts:  node test/e2e/run.mjs [output folder]
// Windows are shown fully transparent and without focus, so this can run on a desktop in use.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { leaveNothing } from './hosts.mjs';

const work = mkdtempSync(path.join(tmpdir(), 'trv-'));
leaveNothing(work);
const out = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '../../shots'));
mkdirSync(out, { recursive: true });
const here = import.meta.dirname;
const run = (again) => new Promise((done) => {
  const child = spawn(electron, [
    // The fake hosts encode in software: a Mac's hardware encoder stalls when others use it too.
    '--allow-loopback-in-peer-connection', '--disable-accelerated-video-encode',
    // Windows of the person at this computer may cover ours, which would then count as hidden.
    '--disable-backgrounding-occluded-windows',
    `--test=${work}/`, // for leaveNothing()
    ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []), path.join(here, 'driver.mjs'),
    '-ApplePersistenceIgnoreState', 'YES', // or macOS asks about reopening windows after a run that was killed
  ], { stdio: 'inherit', env: { ...process.env, E2E_WORK: work, E2E_OUT: out, ...(again && { E2E_AGAIN: '1' }), ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
  const timer = setTimeout(() => {
    console.error('e2e timed out');
    if (existsSync(path.join(work, 'ending'))) console.error(readFileSync(path.join(work, 'ending'), 'utf8'));
    if (process.platform === 'darwin') console.error(execFileSync('sample', [String(child.pid), '2', '-mayDie'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('Binary Images')[0].slice(0, 40000));
    child.kill('SIGKILL');
  }, 260000);
  child.on('exit', (code) => { clearTimeout(timer); done(code ?? 1); });
});
let code = await run();
// Started again, with what the first run left: E2E_STARTS times, while E2E_BUSY programs keep the processor busy.
// Only on a Mac, because of the banner about Accessibility.
if (!code && process.platform === 'darwin') {
  const kept = ['settings.json', 'state.json', 'workspace.json'].map((n) => path.join(work, 'data', n)).map((p) => [p, readFileSync(p)]);
  const busy = Array.from({ length: Number(process.env.E2E_BUSY ?? 0) }, () => spawn(process.execPath, ['-e', 'for (;;);'], { stdio: 'ignore' }));
  for (let n = 1; n <= Number(process.env.E2E_STARTS ?? 1); n++) {
    for (const [p, data] of kept) writeFileSync(p, data);
    code = (await run(true)) || code;
  }
  for (const p of busy) p.kill();
}
console.log(`output: ${out}`);
process.exit(code);
