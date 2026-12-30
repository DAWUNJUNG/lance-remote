// End-to-end run of the real app against fake hosts:  node test/e2e/run.mjs [output folder]
// Windows are shown fully transparent and without focus, so this can run on a desktop in use.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import electron from 'electron';

const work = mkdtempSync(path.join(tmpdir(), 'trv-'));
const out = path.resolve(process.argv[2] ?? path.join(work, 'shots'));
mkdirSync(out, { recursive: true });
const here = import.meta.dirname;
const child = spawn(electron, [
  // The fake hosts encode in software: a Mac's hardware encoder stalls when others use it too.
  '--allow-loopback-in-peer-connection', '--disable-accelerated-video-encode',
  // Windows of the person at this computer may cover ours, which would then count as hidden.
  '--disable-backgrounding-occluded-windows',
  ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []), path.join(here, 'driver.mjs'),
], { stdio: 'inherit', env: { ...process.env, E2E_WORK: work, E2E_OUT: out, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' } });
const timer = setTimeout(() => {
  console.error('e2e timed out');
  if (existsSync(path.join(work, 'ending'))) console.error(readFileSync(path.join(work, 'ending'), 'utf8'));
  if (process.platform === 'darwin') console.error(execFileSync('sample', [String(child.pid), '2', '-mayDie'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('Binary Images')[0].slice(0, 40000));
  child.kill('SIGKILL');
}, 110000);
child.on('exit', (code) => { clearTimeout(timer); console.log(`output: ${out}`); process.exit(code ?? 1); });
