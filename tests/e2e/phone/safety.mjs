// What the person at the phone, and the phone itself, decide over a viewer. Set up as for run.mjs:
//   SERIAL=emulator-5584 ANDROID_HOME=… node tests/e2e/phone/safety.mjs [folder for pictures]
// Only for an emulator of your own: it sets and clears a PIN.
import assert from 'node:assert/strict';
import path from 'node:path';
import { APP, PORT, openViewer, picture, shell, sleep, turnOn, until } from './phone.mjs';

const PIN = '135790';
const out = process.argv[2];
let steps = 0;
async function step(name, run) {
  await run();
  console.log(`ok ${++steps} - ${name}`);
}
/** Where a text is on the phone. uiautomator stops every accessibility service for a moment: only while nobody is connected. */
const place = (text) => until(`"${text}" on the phone`, async () => {
  shell('uiautomator dump /sdcard/screen.xml');
  const box = shell('cat /sdcard/screen.xml').match(new RegExp(`(?:text|content-desc)="${text}[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`))?.slice(1).map(Number);
  if (box) return `${(box[0] + box[2]) / 2} ${(box[1] + box[3]) / 2}`;
  shell('input swipe 500 1700 500 1100 300');
  await sleep(500);
  return '';
}, 30000);
const tap = async (text) => {
  shell(`input tap ${await place(text)}`);
  await sleep(1000);
};

shell('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; input keyevent KEYCODE_HOME');
await turnOn();
let viewer;
try {
  await step('another app on the phone gets no answer', () => {
    const get = `printf 'GET /api/device HTTP/1.0\\r\\nHost: 10.0.2.15:${PORT}\\r\\n\\r\\n' | nc -w 3 10.0.2.15 ${PORT}`;
    assert.equal(shell(`${get}; true`), '');
  });

  shell(`am start -n ${APP}/.MainActivity`);
  await tap('Settings');
  await tap('See and use it from');
  await until('the screen that shows who is connected', () => shell('dumpsys window | grep mCurrentFocus').includes('PhoneActivity'));
  await until('the service again', () => fetch(`http://127.0.0.1:${PORT}/api/device`).then((r) => r.ok, () => false));
  await sleep(2000);
  viewer = await openViewer();
  let { page } = viewer;
  const shot = (name) => out && page.screenshot({ path: path.join(out, `${name}.png`) });
  const said = () => page.evaluate(() => { const box = document.getElementById('connection'); return box.hidden ? '' : box.innerText; });
  const seen = () => until('a picture', async () => { const now = await picture(page); return now.shown && now.frames > 20; }, 25000);
  await seen();

  await step('"Disconnect" on the phone holds until somebody presses "Reconnect"', async () => {
    shell('input keycombination 59 61; sleep 0.4; input keyevent KEYCODE_ENTER'); // Shift+Tab: the last thing on that screen
    await until('the reason', async () => (await said()).includes('ended on the phone'));
    await shot('safety-ended');
    await page.evaluate(() => { dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(12000);
    assert.match(await said(), /ended on the phone/);
    await page.locator('#reconnect').click();
    await seen();
  });
  await step('one that comes by itself stays out, too', async () => {
    // As if the phone's last word had not arrived.
    await page.evaluate(() => { const hear = window.__input.onmessage; window.__input.onmessage = (event) => { if (event.data !== 'session-ended') hear(event); }; });
    shell('input keycombination 59 61; sleep 0.4; input keyevent KEYCODE_ENTER');
    await until('the reason', async () => (await said()).includes('ended on the phone'), 30000);
    await page.locator('#reconnect').click();
    await seen();
  });
  await viewer.close();
  shell(`am start -a android.settings.CHANNEL_NOTIFICATION_SETTINGS --es android.provider.extra.APP_PACKAGE ${APP} --es android.provider.extra.CHANNEL_ID phone-host`);
  // Only this kind of them. All at once, and Android ends the whole app.
  const allowed = await place('Show notifications');
  await until('the service again', () => fetch(`http://127.0.0.1:${PORT}/api/device`).then((r) => r.ok, () => false));
  viewer = await openViewer();
  ({ page } = viewer);
  await seen();
  await step('no notification, no viewer', async () => {
    shell(`input tap ${allowed}`);
    await until('the end', async () => (await said()).includes('ended on the phone'));
    await page.locator('#reconnect').click();
    await until('the reason', async () => (await said()).includes('allow Lance Version’s notifications'));
    await shot('safety-silent');
    shell(`input tap ${allowed}`);
    await page.locator('#reconnect').click();
    await seen();
  });

  // As a person does; a browser that is just ended says nothing, and the phone notices that later.
  const leave = async () => { await page.goto('about:blank'); await viewer.close(); };
  const keyguard = () => /isKeyguardShowing=true|mKeyguardShowing=true|KeyguardShowing=true/i.test(shell('dumpsys activity activities | grep -i keyguardshowing'));
  const awake = () => shell('dumpsys power').includes(`'${APP}:viewer'`);
  shell(`locksettings set-pin ${PIN}`);
  try {
    await step('unlocked from afar, it locks again when the viewer is gone, and not for a short break', async () => {
      shell('input keyevent KEYCODE_SLEEP');
      await until('the lock', () => keyguard());
      await until('the pad', async () => {
        if (await page.locator('.phonePad').isVisible()) return true;
        await page.locator('#phoneCard .primary').click({ timeout: 1000 }).catch(() => {});
        await sleep(1000);
        return false;
      }, 30000);
      await page.keyboard.type(PIN, { delay: 60 });
      await page.keyboard.press('Enter');
      await until('no lock', () => !keyguard());
      await sleep(1000);
      await leave();
      await sleep(10000);
      assert.equal(keyguard(), false, 'a short break');
      viewer = await openViewer();
      ({ page } = viewer);
      await seen();
      await sleep(25000);
      assert.equal(keyguard(), false, 'somebody is connected again');
      await leave();
      await until('the lock', () => keyguard(), 40000);
    });
  } finally {
    shell(`locksettings clear --old ${PIN}; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard`);
  }
  await step('the phone is kept lit only for a minute after the last input', async () => {
    viewer = await openViewer();
    ({ page } = viewer);
    await seen();
    assert.equal(awake(), true);
    await sleep(40000);
    await page.mouse.move(600, 400);
    await page.mouse.move(610, 420);
    await sleep(40000);
    assert.equal(awake(), true, 'after an input');
    await until('the screen may rest', () => !awake(), 35000);
    await viewer.close();
  });
  console.log('PASSED');
} finally {
  await viewer?.close().catch(() => {});
}
