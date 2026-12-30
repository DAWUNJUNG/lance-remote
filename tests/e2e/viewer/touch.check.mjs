// Fingers on a phone: held keys, and second taps around a panel.
export default function ({ check, open, wire, shot, assert }) {
  const start = async (platform) => {
    const session = await open({ size: { width: 390, height: 844 }, touch: true, host: { platform }, client: 'windows' });
    const { page, context } = session;
    const cdp = await context.newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const middle = async (target) => {
      const box = await target.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    return {
      ...session,
      key: (text) => page.locator('#keyBar button', { hasText: text }).first(),
      async hold(target, ms) {
        await touch('touchStart', [await middle(target)]);
        await page.waitForTimeout(ms);
        await touch('touchEnd', []);
      },
      middle,
      async tapAt(point) {
        await touch('touchStart', [point]);
        await touch('touchEnd', []);
      },
      async drag(from, to) {
        await touch('touchStart', [from]);
        for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }]);
        await touch('touchEnd', []);
      },
      typing: () => page.evaluate(() => document.activeElement.id === 'softKeyboard' && !document.getElementById('keyBar').hidden),
      clicks: () => page.evaluate(() => window.__wire.splice(0).filter((e) => e.op === 'raw' && e.bytes[0] === 2).length),
    };
  };

  for (const [platform, labels, wired] of [
    ['macos', ['⌃ Tab', '⌥ Tab', '⌘ Tab', '⇧ Tab', '✕'], '+MetaLeft:8 +Tab:8 -Tab:8 -MetaLeft:0'],
    ['windows', ['Ctrl Tab', 'Win Tab', 'Alt Tab', 'Shift Tab', '✕'], '+AltLeft:4 +Tab:4 -Tab:4 -AltLeft:0'],
  ]) {
    check(`holding a key offers it with each ${platform} modifier, keyboard up`, async () => {
      const { page, key, hold, typing, close } = await start(platform);
      await page.locator('#dockKeyboard').tap();
      await page.waitForTimeout(150);
      await wire(page);
      const height = await page.locator('#keyBar').evaluate((n) => n.offsetHeight);
      await hold(key('Tab'), 550);
      assert.equal(await wire(page), '', 'the finger that held the key must not press what replaced it');
      assert.deepEqual(await page.locator('.keyBarRow').first().locator('button').allInnerTexts(), labels);
      assert.equal(await page.locator('#keyBar').evaluate((n) => n.offsetHeight), height);
      await shot(page, `phone-held-key-${platform}`);
      await key(platform === 'macos' ? '⌘ Tab' : 'Alt Tab').tap();
      assert.equal(await wire(page), wired);
      assert.equal(await typing(), true);
      await hold(key('Esc'), 550);
      await key('✕').tap();
      await key('Esc').tap();
      assert.equal(await wire(page), '+Escape:0 -Escape:0');
      await close();
    });
  }

  check('a held arrow repeats, with its modifier, and stops with the finger', async () => {
    const { page, key, hold, typing, close } = await start('windows');
    await page.locator('#dockKeyboard').tap();
    await wire(page);
    await hold(key('▶'), 900);
    const plain = (await wire(page)).match(/\+ArrowRight:0/g).length;
    assert.ok(plain >= 5 && plain <= 14, `${plain} presses`);
    await page.waitForTimeout(300);
    assert.equal(await wire(page), '', 'it went on after the finger left');
    await key('Shift').tap();
    await hold(key('▼'), 700);
    const events = (await wire(page)).split(' ');
    const downs = events.filter((e) => e.startsWith('+ArrowDown'));
    assert.ok(downs.length >= 3);
    assert.deepEqual([...new Set(downs)], ['+ArrowDown:1']);
    assert.equal(events.at(-1), '-ShiftLeft:0');
    assert.equal(await typing(), true);
    await close();
  });

  check('a double tap neither picks from an opening panel nor goes through a closing one', async () => {
    const { page, middle, tapAt, clicks, close } = await start('windows');
    const button = await middle(page.locator('#keysButton'));
    await tapAt(button);
    await tapAt(button);
    assert.equal(await page.locator('#panel').isVisible(), true, 'the second tap closed it again');
    await page.waitForTimeout(450);
    const combo = await middle(page.locator('[data-combo=win]'));
    await wire(page);
    await tapAt(combo);
    await tapAt(combo);
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#panel').isVisible(), false);
    assert.equal(await clicks(), 0, 'the second tap went through');
    await tapAt(combo);
    await page.waitForTimeout(600);
    assert.equal(await clicks(), 1, 'a later tap must work');
    // The toolbar has hidden itself by now.
    await page.evaluate(() => document.getElementById('keysButton').click());
    assert.equal(await page.locator('#panel').isVisible(), true);
    await page.waitForTimeout(450);
    const outside = await page.evaluate(() => {
      const y = document.getElementById('panel').getBoundingClientRect().bottom + 12;
      return document.getElementById('stage').contains(document.elementFromPoint(20, y)) && { x: 20, y };
    });
    assert.ok(outside);
    await tapAt(outside);
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#panel').isVisible(), false);
    assert.equal(await clicks(), 0, 'the tap that dismissed the panel clicked the remote');
    await close();
  });

  check('typing on an upright phone brings the last click close, between toolbar and keys', async () => {
    const { page, tapAt, drag, close } = await start('windows');
    const frame = () => page.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const v = box('screen');
      return { left: v.left, top: v.top, width: v.width, height: v.height, toolbar: box('toolbar').bottom, keys: box('keyBar').top };
    });
    const fit = await frame();
    // Direct touch would be a setting; in trackpad mode a tap clicks where the pointer is: the middle.
    await tapAt({ x: 195, y: 420 });
    await page.waitForTimeout(500);
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(500);
    const clickIsClear = (at) => {
      assert.ok(at.width / fit.width >= 2.9, `${at.width / fit.width}`);
      const click = at.top + at.height / 2;
      assert.ok(click > at.toolbar + 20 && click < at.keys - 20, JSON.stringify(at));
    };
    clickIsClear(await frame());
    // Chrome has no soft keyboard here; Android's covers the page and shrinks only the visual viewport.
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - 300 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForTimeout(500);
    const typing = await frame();
    await shot(page, 'phone-typing-close-up');
    assert.ok(typing.keys < 500, `keys at ${typing.keys}`);
    clickIsClear(typing);
    // The picture follows the pointer, which must not leave the screen or slide under the keys.
    for (let i = 0; i < 4; i++) {
      await drag({ x: 60, y: 120 }, { x: 330, y: 400 });
      await page.waitForTimeout(120);
      const { m41: x, m42: y } = await page.evaluate(() => {
        const { m41, m42 } = new DOMMatrixReadOnly(getComputedStyle(document.getElementById('touchCursor')).transform);
        return { m41, m42 };
      });
      assert.ok(x > 0 && x < 390 && y > 0 && y < typing.keys - 10, `pointer at ${x},${y}, keys at ${typing.keys}`);
    }
    assert.ok((await frame()).left < typing.left - 100, 'the picture did not follow');
    await page.evaluate(() => document.querySelector('.keyBarHide').click());
    await page.waitForTimeout(500);
    const after = await frame();
    assert.deepEqual([after.left, after.top, after.width].map(Math.round), [fit.left, fit.top, fit.width].map(Math.round));
    await close();
  });
}
