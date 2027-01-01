// An emulator as the phone that is controlled, and Chrome on this computer as its viewer. An emulator has no
// Tailscale, so the app is a debug build with the test door (-PtestHost=10.0.2.15), and the emulator's own
// console forwards TCP and UDP from 127.0.0.1.
import { execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, '../viewer/'))(process.env.PLAYWRIGHT_CORE || 'playwright-core');
export const APP = 'com.dawunjung.tailremote.android';
export const CODE = '0123456789abcdef0123456789abcdef';
export const PORT = 7444;
const serial = process.env.SERIAL;
if (!serial?.startsWith('emulator-')) throw new Error('SERIAL=emulator-… names the emulator to use');
const ADB = process.env.ADB || path.join(process.env.ANDROID_HOME || '', 'platform-tools/adb');
export const adb = (...args) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
export const shell = (command) => adb('shell', command).trim();
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(what, test, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const answer = await test();
    if (answer) return answer;
    if (Date.now() > end) throw new Error(`waited in vain: ${what}`);
    await sleep(150);
  }
}

const SERVICE = `${APP}/${APP}.PhoneHost`;
/** As if the person had flipped both switches: the app's and Android's. */
export async function turnOn() {
  shell(`settings put secure enabled_accessibility_services null`);
  shell(`am force-stop ${APP}`);
  const prefs = `<?xml version="1.0" encoding="utf-8"?><map><boolean name="phoneHost" value="true" /><string name="phoneCode">${CODE}</string></map>`;
  adb('shell', `run-as ${APP} sh -c 'mkdir -p shared_prefs && echo "${Buffer.from(prefs).toString('base64')}" | base64 -d > shared_prefs/settings.xml'`);
  shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`);
  shell(`settings put secure enabled_accessibility_services ${SERVICE}`);
  shell('settings put secure accessibility_enabled 1');
  for (const line of adb('emu', 'redir', 'list').split('\n')) {
    const old = line.match(/\b(tcp|udp):(\d+) +=>/);
    if (old) adb('emu', 'redir', 'del', `${old[1]}:${old[2]}`);
  }
  // Another emulator that has the port would answer in this one's place.
  const added = adb('emu', 'redir', 'add', `tcp:${PORT}:${PORT}`);
  if (!added.includes('OK')) throw new Error(`port ${PORT} of this computer is taken: ${added.trim()}`);
  await until('the phone answers', () => fetch(`http://127.0.0.1:${PORT}/api/device`).then((r) => r.ok, () => false));
}

// As on a real tailnet: plain http under a name, where the page has fewer rights than on 127.0.0.1.
const NAME = 'phone.example.ts.net';
export const url = `http://${NAME}:${PORT}`;
export async function openViewer({ touch = false, size = { width: 1280, height: 800 }, locale = 'en-US', at = `/T/${CODE}` } = {}) {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' }),
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', `--host-resolver-rules=MAP ${NAME} 127.0.0.1`],
  });
  const context = await browser.newContext({ viewport: size, screen: size, locale, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1,
    ...(touch && { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36' }) });
  // The page's own line to the phone, to send on it what the page has no button for and to hear what comes back.
  await context.addInitScript(() => {
    const create = RTCPeerConnection.prototype.createDataChannel;
    window.__phone = {};
    window.__said = [];
    RTCPeerConnection.prototype.createDataChannel = function (label, ...rest) {
      const channel = create.call(this, label, ...rest);
      if (label === 'input') {
        window.__input = channel;
        channel.addEventListener('message', (event) => {
          if (typeof event.data !== 'string' || !event.data.startsWith('phone:')) return;
          window.__said.push(event.data);
          Object.assign(window.__phone, JSON.parse(event.data.slice(6)));
        });
      }
      return channel;
    };
  });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()} ${m.location().url}`); });
  await page.route('**/api/offer', async (route) => {
    const answer = await route.fetch({ url: `http://127.0.0.1:${PORT}/api/offer`, headers: { ...route.request().headers(), cookie: `tr_auth=${CODE}`, host: `${NAME}:${PORT}` } });
    const body = await answer.text();
    // Each session has its own UDP port; the emulator has to let it in.
    const port = body.match(/127\.0\.0\.1 (\d+) typ host/)?.[1];
    if (port) await promisify(execFile)(ADB, ['-s', serial, 'emu', 'redir', 'add', `udp:${port}:${port}`]);
    await route.fulfill({ response: answer, body });
  });
  await page.goto(url + at);
  return { page, context, browser, problems, close: () => browser.close() };
}
export const picture = (page) => page.evaluate(() => {
  const video = document.getElementById('screen');
  return { width: video?.videoWidth, height: video?.videoHeight, frames: video?.getVideoPlaybackQuality().totalVideoFrames, shown: document.getElementById('connection')?.hidden, title: document.getElementById('connectionTitle')?.textContent };
});
