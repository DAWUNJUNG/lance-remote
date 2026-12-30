// Drives the viewer in a headless Chromium against fake-host.mjs.
//   npm ci --prefix tests/e2e/viewer
//   node tests/e2e/viewer/run.mjs [web-dir] [shots-dir]
// Uses the installed Google Chrome. SHARD=1/3 runs a third of the checks, ONLY=<text> those whose name or file has it,
// SLOW=6 gives the pages a sixth of the processor.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pagePeer, startHost } from './fake-host.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(process.argv[2] || path.join(here, '../../../web'));
const shots = process.argv[3] && path.resolve(process.argv[3]);
if (shots) mkdirSync(shots, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const CLIENTS = { macos: 'MacIntel', windows: 'Win32', linux: 'Linux x86_64' };
const browser = await chromium.launch({
  // Playwright's bundled headless shell never showed a picture here; installed Chrome does.
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' }),
  args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns',
    // A fresh Chrome's first hardware H.264 encoder takes 5-6 s on macOS; only the fake host encodes.
    '--disable-accelerated-video-encode'],
});
const problems = [];

async function open({ server: shared, host = {}, client = 'macos', native, at = '/', size = { width: 1280, height: 800 }, touch = false, locale = 'en-US', scheme = 'dark', storage = {}, wait = true, expectErrors = false, agent }) {
  const server = shared || await startHost({ webDir, ...host });
  const context = await browser.newContext({
    viewport: size, screen: size, locale, colorScheme: scheme, hasTouch: touch, isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1,
    userAgent: agent || (touch ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36' : undefined),
  });
  await context.addInitScript(pagePeer, { clientPlatform: agent ? 'iPhone' : touch ? 'Linux armv81' : CLIENTS[client] });
  await context.addInitScript((entries) => { for (const [k, v] of entries) localStorage.setItem(k, v); }, Object.entries(storage));
  if (native) {
    await context.addInitScript((shell) => {
      window.__states = [];
      window.__clipboard = 'from the shell';
      window.trNative = {
        ...shell,
        clipboardRead: async () => window.__clipboard,
        clipboardWrite: async (text) => { window.__clipboard = text; },
        state: (s) => window.__states.push(s),
      };
    }, native);
  }
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(server.url) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    problems.push(`request left the host: ${url}`);
    return route.abort();
  });
  const page = await context.newPage();
  if (process.env.SLOW) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.SLOW) });
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !expectErrors) problems.push(`console: ${m.text()} ${m.location().url}`); });
  await page.goto(server.url + at);
  if (wait) await connected(page);
  const close = async () => { await context.close(); if (!shared) await server.close(); };
  return { page, server, context, close };
}
const connected = (frame) => frame.waitForFunction(() => document.getElementById('connection')?.hidden && document.getElementById('screen')?.videoWidth > 0, null, { timeout: 25000 })
  .catch(async () => {
    throw new Error(`not connected: ${await frame.evaluate(() => JSON.stringify({
      title: document.getElementById('connectionTitle')?.textContent, host: window.__hostPeer?.connectionState,
      ice: window.__hostPeer?.iceConnectionState, sdp: window.__hostPeer?.localDescription?.sdp.match(/^(m=|a=rtpmap|a=candidate).*/gm)?.slice(0, 12),
    }))}`);
  });
/** Until the host has what the page sent. What was lost with a session that ended never comes. */
const arrived = async (frame) => {
  await new Promise((resolve) => setTimeout(resolve, 60));
  await frame.waitForFunction(() => window.__came >= window.__sent, null, { timeout: 3000 }).catch(() => {});
};
const wire = async (frame) => {
  await arrived(frame);
  return frame.evaluate(() => window.__wire.splice(0)
    .filter((e) => e.op !== 'raw')
    .map((e) => (e.op === 'sas' ? 'sas' : `${e.op === 'down' ? '+' : '-'}${e.code}${e.repeat ? '*' : ''}:${e.mods}`)).join(' '));
};
const shot = (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });

const checks = [];
let file;
const check = (name, fn) => checks.push([name, fn, file]);

for (file of readdirSync(here).filter((f) => f.endsWith('.check.mjs')).sort()) {
  (await import(path.join(here, file))).default({ check, open, arrived, wire, shot, connected, assert });
}
let failed = 0;
const only = process.env.ONLY;
const [shard, shards] = (process.env.SHARD || '1/1').split('/').map(Number);
const queue = checks.filter(([name, , from], i) => (!only || name.includes(only) || from.includes(only)) && i % shards === shard - 1);
if (!queue.length) throw new Error('no check matches SHARD and ONLY');
async function worker() {
  for (let next; (next = queue.shift());) {
    const [name, fn] = next;
    try {
      let timer;
      await Promise.race([fn(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out after 60 s')), 60000); })]);
      clearTimeout(timer);
      console.log(`ok   ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}\n     ${String(error.stack || error).split('\n').slice(0, 12).join('\n     ')}`);
    }
  }
}
await Promise.all([worker(), worker(), worker()]);
await browser.close();
for (const problem of new Set(problems)) console.log(`FAIL ${problem}`);
console.log(`${failed + problems.length ? 'FAILED' : 'PASSED'}: ${failed} checks failed, ${problems.length} page problems`);
process.exit(failed || problems.length ? 1 : 0);
