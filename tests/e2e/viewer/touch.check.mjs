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
      /** Holds until the key has gone down so often, and says for how long that was. */
      async holdFor(target, code, times) {
        const from = Date.now();
        await touch('touchStart', [await middle(target)]);
        await page.waitForFunction(([c, n]) => window.__wire.filter((e) => e.op === 'down' && e.code === c).length >= n, [code, times], { timeout: 25000 });
        await touch('touchEnd', []);
        return Date.now() - from;
      },
      middle,
      async tapAt(point) {
        await touch('touchStart', [point]);
        await touch('touchEnd', []);
      },
      /** Sent at once: waiting for the page in between would make two single taps of it on a slow machine. */
      doubleTapAt: (point) => Promise.all([[point], [], [point], []].map((points) => touch(points.length ? 'touchStart' : 'touchEnd', points))),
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
    const { page, key, holdFor, typing, close } = await start('windows');
    await page.locator('#dockKeyboard').tap();
    await wire(page);
    const held = await holdFor(key('▶'), 'ArrowRight', 6);
    const plain = (await wire(page)).match(/\+ArrowRight:0/g).length;
    assert.ok(plain <= (held - 400) / 45 + 2, `${plain} presses in ${held} ms`);
    await page.waitForTimeout(300);
    assert.equal(await wire(page), '', 'it went on after the finger left');
    await key('Shift').tap();
    await holdFor(key('▼'), 'ArrowDown', 3);
    const events = (await wire(page)).split(' ');
    const downs = events.filter((e) => e.startsWith('+ArrowDown'));
    assert.deepEqual([...new Set(downs)], ['+ArrowDown:1']);
    assert.equal(events.at(-1), '-ShiftLeft:0');
    assert.equal(await typing(), true);
    await close();
  });

  check('a double tap neither picks from an opening panel nor goes through a closing one', async () => {
    const { page, middle, tapAt, doubleTapAt, clicks, close } = await start('windows');
    const button = await middle(page.locator('#keysButton'));
    await doubleTapAt(button);
    assert.equal(await page.locator('#panel').isVisible(), true, 'the second tap closed it again');
    // The same on a phone that is too busy to hear of the second tap for a while.
    await page.evaluate(() => {
      const button = document.getElementById('keysButton');
      button.click();
      button.addEventListener('click', () => { for (const end = performance.now() + 500; performance.now() < end;); }, { once: true });
    });
    await page.waitForTimeout(450);
    await doubleTapAt(button);
    assert.equal(await page.locator('#panel').isVisible(), true, 'the second tap, heard late, closed it again');
    await page.waitForTimeout(450);
    const combo = await middle(page.locator('[data-combo=win]'));
    await wire(page);
    await doubleTapAt(combo);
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

  check('the finger feels when a long press starts to drag', async () => {
    const { page, tapAt, hold, close } = await start('windows');
    await page.evaluate(() => { window.__buzzes = 0; navigator.vibrate = () => { window.__buzzes++; return true; }; });
    await tapAt({ x: 195, y: 420 });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__buzzes), 0, 'a tap is no drag');
    await hold(page.locator('#stage'), 800);
    assert.equal(await page.evaluate(() => window.__buzzes), 1);
    await close();
  });

  check('a picture that gets sharper or coarser on the way keeps its place and size', async () => {
    const { page, tapAt, drag, close } = await start('windows');
    const frame = () => page.evaluate(() => {
      const { left, top, width } = document.getElementById('screen').getBoundingClientRect();
      return [left, top, width].map(Math.round);
    });
    /** What a sender does by itself when the link or its machine gets slower or faster. */
    const size = async (divisor) => {
      await page.evaluate((by) => {
        const sender = window.__hostPeer.getSenders().find((s) => s.track.kind === 'video');
        const parameters = sender.getParameters();
        parameters.degradationPreference = 'maintain-resolution';
        parameters.encodings[0].scaleResolutionDownBy = by;
        return sender.setParameters(parameters);
      }, divisor);
      await page.waitForFunction((width) => document.getElementById('screen').videoWidth === width, 1280 / divisor, { timeout: 25000 });
      await page.waitForTimeout(300);
    };
    await size(4);
    const fit = await frame();
    await tapAt({ x: 195, y: 420 });
    await page.waitForTimeout(500);
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(500);
    await drag({ x: 60, y: 120 }, { x: 330, y: 400 });
    await page.waitForTimeout(500);
    const closeUp = await frame();
    assert.ok(closeUp[2] > fit[2] * 2.9);
    await size(1);
    assert.deepEqual(await frame(), closeUp, 'sharper');
    await size(2);
    assert.deepEqual(await frame(), closeUp, 'coarser');
    await page.evaluate(() => document.querySelector('.keyBarHide').click());
    await page.waitForTimeout(500);
    assert.deepEqual(await frame(), fit);
    await close();
  });

  const seen = (page, ...ids) => page.evaluate((list) => list.filter((id) => {
    const node = document.getElementById(id);
    return node.checkVisibility() && !node.classList.contains('dock-hidden');
  }), ids);

  check('a pane that is not in use shows only its picture', async () => {
    const { page, typing, close } = await start('windows');
    const controls = ['toolbar', 'mouseDock', 'dockKeyboard', 'keyBar'];
    assert.deepEqual(await seen(page, ...controls), ['toolbar', 'mouseDock', 'dockKeyboard']);
    const top = await page.evaluate(() => document.getElementById('screen').getBoundingClientRect().top);
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(300);
    await page.locator('#keyBar button', { hasText: /^Shift$/ }).tap();
    await wire(page);
    await page.evaluate(() => window.trViewer.setActive(false));
    await page.waitForTimeout(400);
    assert.deepEqual(await seen(page, ...controls, 'revealBar', 'screen'), ['screen']);
    assert.equal(await typing(), false);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body, '::after').content), 'none', 'the shell names its panes itself');
    assert.equal(await page.evaluate(() => window.trViewer.state().phase), 'connected');
    assert.equal(await page.evaluate(() => document.getElementById('screen').getBoundingClientRect().top), top, 'the picture jumped');
    await shot(page, 'phone-inactive');
    await page.evaluate(() => window.trViewer.setActive(true));
    assert.deepEqual(await seen(page, ...controls), ['toolbar', 'mouseDock', 'dockKeyboard']);
    await close();
  });

  check('shortcuts of the shell are in the key row, in its order', async () => {
    const shortcuts = [
      { label: '저장', codes: ['KeyS', 'ControlLeft'] },
      { label: 'bad', codes: ['rm -rf'] },
      { label: '작업 관리자', codes: ['ControlLeft', 'ShiftLeft', 'Escape'] },
      { label: 'F5', codes: ['F5'] },
    ];
    for (const size of [{ width: 360, height: 740 }, { width: 740, height: 360 }]) {
      const native = { kind: 'android', clientPlatform: 'android', settings: { keymap: 'smart', capsHangul: false, shortcuts } };
      const { page, close } = await open({ size, touch: true, native });
      await page.locator('#dockKeyboard').tap();
      await page.waitForTimeout(300);
      const own = page.locator('.keyBarShortcuts button');
      assert.deepEqual(await own.allTextContents(), ['저장', '작업 관리자', 'F5']);
      const box = await page.evaluate(() => {
        const rects = [...document.querySelectorAll('#keyBar button')].map((b) => b.getBoundingClientRect());
        return { inside: rects.every((r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight), small: rects.filter((r) => r.height < 40).length };
      });
      assert.deepEqual(box, { inside: true, small: 0 });
      await shot(page, `phone-shortcuts-${size.width}`);
      await wire(page);
      await own.nth(0).tap();
      assert.equal(await wire(page), '+ControlLeft:2 +KeyS:2 -KeyS:2 -ControlLeft:0');
      await own.nth(1).tap();
      assert.equal(await wire(page), '+ControlLeft:2 +ShiftLeft:3 +Escape:3 -Escape:3 -ShiftLeft:2 -ControlLeft:0');
      await own.nth(2).tap();
      assert.equal(await wire(page), '+F5:0 -F5:0');
      await page.evaluate(() => window.trViewer.setSettings({ shortcuts: [{ label: '홈', codes: ['Home'] }] }));
      assert.deepEqual(await own.allTextContents(), ['홈']);
      await page.evaluate(() => window.trViewer.setSettings({ capsHangul: true }));
      assert.deepEqual(await own.allTextContents(), ['홈'], 'another setting must not clear them');
      await page.evaluate(() => window.trViewer.setSettings({ shortcuts: null }));
      assert.equal(await own.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'softKeyboard');
      await close();
    }
  });

  check('upright, the picture sits right under the toolbar, folded or not', async () => {
    const { page, tapAt, close } = await start('windows');
    const gap = () => page.evaluate(() => {
      const bar = document.getElementById('toolbar');
      return document.getElementById('screen').getBoundingClientRect().top - bar.offsetTop - bar.offsetHeight;
    });
    assert.equal(await gap(), 8);
    await tapAt({ x: 195, y: 600 });
    await page.waitForFunction(() => document.getElementById('toolbar').classList.contains('collapsed'));
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(300);
    assert.equal(await gap(), 8);
    await close();
  });

  check('sideways, the pad is small and can be put away', async () => {
    const { page, close } = await open({ size: { width: 844, height: 390 }, touch: true });
    const pad = () => page.evaluate(() => { const r = document.getElementById('mouseDock').getBoundingClientRect(); return [r.width, r.height].map(Math.round); });
    const [width, height] = await pad();
    assert.ok(width <= 130 && height <= 75, `${width}x${height}`);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.mouseKey, #padToggle, #dockKeyboard')].every((n) => {
      const r = n.getBoundingClientRect();
      return r.width >= 44 && r.height >= 44;
    })));
    await shot(page, 'landscape-pad');
    await page.locator('#padToggle').tap();
    await page.waitForTimeout(400);
    assert.deepEqual(await seen(page, 'mouseDock', 'padToggle', 'dockKeyboard'), ['padToggle', 'dockKeyboard']);
    await shot(page, 'landscape-pad-hidden');
    await wire(page);
    await page.touchscreen.tap(200, 200);
    await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => window.__wire.some((e) => e.op === 'raw' && e.bytes[0] === 2)), 'a tap still clicks at the pointer');
    await page.reload();
    await page.waitForFunction(() => window.trViewer?.state().phase === 'connected');
    assert.deepEqual(await seen(page, 'mouseDock', 'padToggle'), ['padToggle'], 'the choice is kept');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    assert.deepEqual(await seen(page, 'mouseDock', 'padToggle'), ['mouseDock'], 'upright there is room for it');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    await page.locator('#padToggle').tap();
    assert.deepEqual(await seen(page, 'mouseDock', 'padToggle'), ['mouseDock', 'padToggle']);
    await close();
  });
}
