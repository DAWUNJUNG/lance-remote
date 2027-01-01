// A phone is seen, used, locked and unlocked from the real web page:
//   cd android && ./gradlew assembleControlDebug -PtestHost=10.0.2.15 && adb -s emulator-5584 install -r app/build/outputs/apk/control/debug/app-control-debug.apk
//   SERIAL=emulator-5584 ANDROID_HOME=… node tests/e2e/phone/run.mjs [folder for pictures]
// Only for an emulator of your own: it sets and clears a PIN. viewer/ needs its `npm ci` for playwright-core.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { CODE, PORT, openViewer, picture, shell, sleep, turnOn, until } from './phone.mjs';

const PIN = '135790';
const out = process.argv[2];
let steps = 0;
async function step(name, run) {
  await run();
  console.log(`ok ${++steps} - ${name}`);
}
const ask = (method, where, headers = {}) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port: PORT, method, path: where, headers: { host: `phone.example.ts.net:${PORT}`, 'content-length': 0, ...headers } }, (answer) => {
    let body = '';
    answer.on('data', (part) => { body += part; }).on('end', () => resolve({ status: answer.statusCode, body }));
  }).on('error', reject).end();
});
const focus = () => shell('dumpsys window | grep mCurrentFocus');

shell('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; input keyevent KEYCODE_HOME; am force-stop com.android.settings; am force-stop com.google.android.settings.intelligence');
shell('am start -a android.settings.SETTINGS');
// Where the search is differs between versions. uiautomator stops every accessibility service, so it looks before ours is on.
const [width, height] = shell('wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
const search = await until('the search of the settings', () => {
  shell('wm dismiss-keyguard; uiautomator dump /sdcard/screen.xml');
  const box = shell('cat /sdcard/screen.xml').match(/text="Search [^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
  return box && [(box[0] + box[2]) / 2 / width, (box[1] + box[3]) / 2 / height];
});
await turnOn();

let viewer;
/** From another phone: what is typed shows above the keys, but never a PIN. */
async function fromAPhone() {
  const size = { width: 393, height: 800 };
  viewer = await openViewer({ touch: true, size });
  let { page } = viewer;
  const cdp = await viewer.context.newCDPSession(page);
  const shot = (name) => out && page.screenshot({ path: path.join(out, `${name}.png`) });
  const state = (test) => until(`state ${test}`, async () => test(await page.evaluate(() => window.__phone)));
  const field = () => page.evaluate(() => {
    const field = document.getElementById('softKeyboard');
    return { text: field.value.replaceAll('\u200b', ''), seen: getComputedStyle(field).opacity !== '0', focused: document.activeElement === field };
  });
  const compose = async (...steps) => {
    for (const text of steps) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await cdp.send('Input.insertText', { text: steps.at(-1) });
  };
  await until('a picture', async () => (await picture(page)).frames > 2);

  await step('the field that shows what is typed works with a phone', async () => {
    shell('input keyevent KEYCODE_MOVE_END; input keyevent --longpress $(printf "KEYCODE_DEL %.0s" $(seq 20))'); // empties the search
    await page.locator('#dockKeyboard').tap();
    await until('the field', async () => (await field()).seen);
    await compose('ㅂ', '바', '반');
    await compose('ㄱ', '가', '갑');
    await page.keyboard.insertText('xy');
    await page.keyboard.press('Backspace');
    await sleep(700);
    await shot('8-field');
    assert.equal((await field()).text, '반갑x');
    await page.keyboard.press('Enter'); // the search puts its keyboard away
    await until('Enter', () => shell('dumpsys input_method').includes('mInputShown=false'));
    shell('uiautomator dump /sdcard/screen.xml');
    assert.match(shell('cat /sdcard/screen.xml'), /text="반갑x"/);
  });

  // uiautomator has cut the connection, and after that the page rightly holds Enter back. So a new one.
  await viewer.close();
  viewer = await openViewer({ touch: true, size });
  ({ page } = viewer);
  await until('a picture', async () => (await picture(page)).frames > 20); // the screen is woken for a new session: no sleep before that

  shell(`locksettings set-pin ${PIN}`);
  const toPad = async () => {
    await state((s) => s.locked && !s.lit);
    await page.locator('#phoneCard .primary').tap();
    await until('the pad', async () => {
      if (await page.locator('.phonePad').isVisible()) return true;
      if (await page.locator('#phoneCard[data-kind=swipe]').isVisible()) await page.locator('#phoneCard .primary').tap({ timeout: 1000 }).catch(() => {});
      await sleep(1000);
      return false;
    });
  };
  const nothingOfThePin = async () => {
    const now = await field();
    assert.ok(!now.seen && !now.focused && !/\d/.test(now.text), JSON.stringify(now));
  };
  try {
    await step('the PIN never shows in that field, by the pad or by a keyboard', async () => {
      for (const way of ['pad', 'keyboard']) {
        if (!(await field()).seen) await page.locator('#dockKeyboard').tap();
        await until('the field', async () => (await field()).seen);
        shell('input keyevent KEYCODE_SLEEP');
        await toPad();
        await until('no field', async () => !(await field()).seen);
        if (await page.locator('#dockKeyboard').isVisible()) await page.locator('#dockKeyboard').tap(); // asks for the keyboard, in vain
        await nothingOfThePin();
        if (way === 'pad') for (const key of PIN) await page.locator('.phonePad button', { hasText: new RegExp(`^${key}$`) }).tap();
        else await page.keyboard.type(PIN, { delay: 60 });
        await nothingOfThePin();
        await shot(`9-${way}`);
        if (way === 'pad') await page.locator('.phonePad button', { hasText: '↵' }).tap();
        else await page.keyboard.press('Enter');
        await state((s) => !s.locked);
        assert.ok(!/\d/.test((await field()).text));
      }
      await page.locator('#dockKeyboard').tap();
      await until('the field', async () => (await field()).seen);
      assert.equal((await field()).text, '');
      assert.deepEqual(viewer.problems, []);
    });
  } finally {
    shell(`locksettings clear --old ${PIN}`);
  }
}

try {
  await step('without the code nothing but the name is told', async () => {
    assert.deepEqual(Object.keys(JSON.parse((await ask('GET', '/api/device')).body)).sort(), ['deviceType', 'name', 'platform', 'service']);
    const origin = `http://phone.example.ts.net:${PORT}`;
    for (const [method, where, headers, status] of [
      ['GET', '/api/status', {}, 401], ['POST', '/api/offer', { origin }, 401], ['POST', '/api/clipboard', { origin }, 401], ['DELETE', '/api/sessions/x', { origin }, 401],
      ['GET', '/api/status', { cookie: `tr_auth=${CODE.replace('0', '1')}` }, 401],
      ['POST', '/api/offer', { origin: 'http://elsewhere.example', cookie: `tr_auth=${CODE}` }, 403], ['GET', '/api/device', { host: 'elsewhere.example' }, 403],
    ]) assert.equal((await ask(method, where, headers)).status, status, `${method} ${where}`);
  });

  viewer = await openViewer();
  const { page } = viewer;
  const state = (test) => until(`state ${test}`, async () => test(await page.evaluate(() => window.__phone))).catch(async (error) => {
    throw new Error(`${error.message}, but it is ${JSON.stringify(await page.evaluate(() => window.__phone))}`);
  });
  const shot = (name) => out && page.screenshot({ path: path.join(out, `${name}.png`) });
  const card = page.locator('#phoneCard .primary');
  const at = (x, y) => page.evaluate(([x, y]) => {
    const video = document.getElementById('screen');
    const box = video.getBoundingClientRect();
    const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
    return [box.x + box.width / 2 + (x - 0.5) * video.videoWidth * scale, box.y + box.height / 2 + (y - 0.5) * video.videoHeight * scale];
  }, [x, y]);

  await step('an unlocked phone is seen, slowly at first', async () => {
    await until('a picture', async () => (await picture(page)).frames > 2);
    await shot('1-slow');
  });
  await step('one press shares the screen', async () => {
    await card.click();
    await state((s) => s.sharing);
    await shot('2-shared');
  });
  const special = async (id) => {
    await until('the toolbar', async () => {
      if (await page.locator('#revealBar.visible').count()) await page.locator('#revealBar').click();
      return page.locator('#keysButton').click({ timeout: 1000 }).then(() => true, () => false);
    });
    await page.locator(`[data-combo=${id}]`).click();
  };

  await step('a drag from the upper edge opens the notifications, the key Back closes them', async () => {
    // Not on the left, where Android 16 shows that the screen is shared: that sign keeps the finger for itself.
    await page.mouse.move(...await at(0.6, 0.002));
    await page.mouse.down();
    await page.mouse.move(...await at(0.6, 0.6), { steps: 15 });
    await page.mouse.up();
    await until('the notifications', () => focus().includes('NotificationShade'));
    await special('back');
    await until('the settings', () => focus().includes('com.android.settings'));
  });

  shell(`locksettings set-pin ${PIN}`);
  const press = async (keys) => {
    for (const key of keys) await page.locator('.phonePad button', { hasText: new RegExp(`^${key}$`) }).click();
  };
  const toPad = async () => {
    await state((s) => s.locked && !s.lit);
    await shot('3-off');
    const { frames } = await picture(page);
    await card.click();
    await state((s) => s.lit && s.lock);
    await until('the pad', async () => {
      if (await page.locator('.phonePad').isVisible()) return true;
      if (await page.locator('#phoneCard[data-kind=swipe]').isVisible()) await card.click({ timeout: 1000 }).catch(() => {});
      await sleep(1000);
      return false;
    });
    await until('a new picture', async () => (await picture(page)).frames > frames);
  };
  // Android 16 ends the sharing with the lock, Android 15 may let it go on. Either way there has to be a picture.
  const share = async () => {
    if (!(await page.evaluate(() => window.__phone.sharing))) await card.click();
    await state((s) => s.sharing);
  };
  try {
    await step('locked from the viewer: there is a picture without anybody at the phone', async () => {
      await special('lock');
      await toPad();
      await shot('4-pad');
    });
    await step('a wrong PIN is said, the right one opens the phone', async () => {
      await press('1111↵');
      await until('that it was wrong', async () => !/^(•*|Enter PIN)$/.test(await page.locator('.phoneNote').textContent()));
      await shot('5-wrong');
      await press(`1⌫${PIN}↵`);
      await state((s) => !s.locked);
      await share();
      await sleep(1000); // the unlocking moves
      await shot('6-open');
    });
    await step('the keyboard of the computer works on the pad too', async () => {
      shell('input keyevent KEYCODE_SLEEP');
      await toPad();
      await press(PIN[0]);
      await page.keyboard.type(PIN.slice(1), { delay: 60 });
      await page.keyboard.press('Enter');
      await state((s) => !s.locked);
    });
    await step('a screen that Android shows black has its buttons drawn on it', async () => {
      await share();
      shell('am start -a android.app.action.SET_NEW_PASSWORD'); // asks for the PIN first, and that page is never in a picture
      const drawn = page.locator('.phoneMap:not([hidden]) span');
      await until('the buttons', async () => await drawn.count() > 0, 20000);
      await shot('6-black');
      const names = await drawn.allTextContents();
      assert.ok(names.every((name) => name && !name.includes(PIN)), names.join());
      // Android 16 marks everything on the screen as secure, and takes that back one or two changes of the app later.
      shell('am force-stop com.android.settings');
      await until('no buttons', async () => {
        shell('input keyevent KEYCODE_HOME; sleep 2; am start -a android.settings.SETTINGS');
        await sleep(2500);
        return await drawn.count() === 0;
      }, 40000);
    });
    await step('the PIN is in no log', () => {
      const own = shell(`dumpsys package com.dawunjung.tailremote.android`).match(/appId=(\d+)|userId=(\d+)/);
      assert.ok(!shell(`logcat -d --uid=${own[1] || own[2]}`).includes(PIN));
    });
  } finally {
    shell(`locksettings clear --old ${PIN}`);
  }

  await step('a click opens the search, and English and Korean arrive in it', async () => {
    // As long as a person presses: in no time at all the press and the lift go to the phone as one.
    await page.mouse.click(...await at(...search), { delay: 80 });
    await until('the search', () => focus().includes('search'));
    await until('the keyboard', () => shell('dumpsys input_method').includes('mInputShown=true'));
    await page.keyboard.type('hi ');
    await special('hangul');
    await state((s) => s.korean);
    // 안녕하세요, back over its last syllable, 가 after 녕.
    for (const key of ['D', 'K', 'S', 'S', 'U', 'D', 'G', 'K', 'T', 'P', 'D', 'Y']) await page.keyboard.press(`Key${key}`);
    for (const key of ['Backspace', 'Backspace', 'ArrowLeft', 'ArrowLeft', 'KeyR', 'KeyK']) await page.keyboard.press(key);
    await sleep(700);
    await shot('7-typed');
    let read = '';
    // Android 16 sometimes has no window for it at first.
    await until('hi 안녕가하세', () => {
      shell('rm -f /sdcard/screen.xml; uiautomator dump /sdcard/screen.xml 2>&1; true');
      read = shell('cat /sdcard/screen.xml 2>/dev/null; true');
      return read.includes('text="hi 안녕가하세"');
    }).catch((error) => { throw new Error(`${error.message}, but read ${[...read.matchAll(/ text="([^"]+)"/g)].map((m) => m[1]).join(' | ').slice(0, 300)}`); });
    assert.deepEqual(viewer.problems, []);
  });
  await viewer.close();
  await fromAPhone();
  console.log('PASSED');
} finally {
  await viewer?.close();
}
