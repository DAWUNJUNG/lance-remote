// A phone in one hand: everything needed all the time is one finger away, in both ways of touching.
export default function ({ check, open, wire, shot, connected, assert }) {
  const seen = (page, ...ids) => page.evaluate((list) => list.filter((id) => {
    const node = document.getElementById(id);
    return node.checkVisibility() && !node.classList.contains('dock-hidden');
  }), ids);
  const start = async (options = {}) => {
    const session = await open({ size: { width: 390, height: 844 }, touch: true, host: { platform: 'windows' }, client: 'windows', locale: 'ko-KR', ...options });
    const { page, context } = session;
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await page.waitForTimeout(300);
    if (options.direct) {
      await page.locator('#mouseButton').tap();
      await page.waitForTimeout(500);
    }
    await wire(page);
    return {
      ...session,
      touch,
      async slide(x, y, dy, steps = 8) {
        for (let i = 1; i <= steps; i++) await touch('touchMove', x, y + (dy * i) / steps);
      },
      width: () => page.evaluate(() => document.getElementById('screen').getBoundingClientRect().width),
      /** "down0 up0": buttons only, without the moves between them. */
      buttons: () => page.evaluate(() => {
        const names = { 1: 'move', 2: 'down', 3: 'up' };
        let last = '';
        return window.__wire.splice(0).filter((e) => e.op === 'raw' && e.bytes[0] <= 3).map((e) => names[e.bytes[0]] + (e.bytes[0] === 1 ? '' : e.bytes[2]))
          .filter((name) => name !== last && (last = name)).join(' ');
      }),
    };
  };

  for (const direct of [false, true]) {
    const way = direct ? 'direct' : 'mouse';
    check(`${way}: one finger clicks, clicks right, drags and zooms`, async () => {
      const { page, touch, slide, width, buttons, close } = await start({ direct });
      const at = [195, 200];
      await touch('touchStart', ...at);
      await touch('touchEnd');
      await page.waitForTimeout(400);
      assert.match(await buttons(), /^move down0 up0$/);

      await touch('touchStart', ...at);
      await page.waitForTimeout(700);
      assert.doesNotMatch(await buttons(), /down/, 'nothing is pressed before it is clear what is meant');
      await touch('touchEnd');
      await page.waitForTimeout(200);
      assert.equal(await buttons(), 'down2 up2');

      await touch('touchStart', ...at);
      await page.waitForTimeout(700);
      await slide(...at, 60);
      await touch('touchEnd');
      await page.waitForTimeout(200);
      assert.match(await buttons(), /^(move )?down0 move up0$/);

      const before = await width();
      await touch('touchStart', ...at);
      await touch('touchEnd');
      await touch('touchStart', ...at);
      await page.waitForTimeout(600); // holding first is fine
      await slide(...at, 120);
      await touch('touchEnd');
      await page.waitForTimeout(400);
      assert.ok(await width() > before * 1.6, `${before} -> ${await width()}`);
      assert.doesNotMatch(await buttons(), /down|up/, 'zooming clicked');

      await touch('touchStart', ...at);
      await touch('touchEnd');
      await touch('touchStart', ...at);
      await touch('touchEnd');
      await page.waitForTimeout(400);
      assert.equal((await buttons()).match(/down0/g).length, 2, 'a double tap is a double click');
      await close();
    });

    check(`${way}: a finger on the wheel scrolls, typing or not`, async () => {
      const { page, touch, slide, close } = await start({ direct });
      for (const typing of [false, true]) {
        if (typing) {
          await page.locator('#dockKeyboard').tap();
          await page.waitForTimeout(500);
        }
        const wheel = await page.locator('#mouseWheel').boundingBox();
        const at = [wheel.x + wheel.width / 2, wheel.y + 10];
        await wire(page);
        await touch('touchStart', ...at);
        await slide(...at, 40);
        await touch('touchEnd');
        await page.waitForTimeout(200);
        assert.ok(await page.evaluate(() => window.__wire.some((e) => e.op === 'raw' && e.bytes[0] === 4)), `typing: ${typing}`);
        assert.equal(await page.evaluate(() => !document.getElementById('keyBar').hidden), typing);
      }
      await close();
    });
  }

  check('four screens on an upright phone: each has its buttons, and can be typed in', async () => {
    for (const size of [{ width: 360, height: 780 }, { width: 412, height: 915 }]) {
      const { page, close } = await open({ size, touch: true, host: { displays: 4 }, locale: 'ko-KR' });
      await page.waitForTimeout(300);
      await page.locator('#displayButton').tap();
      await page.waitForTimeout(600); // a tap right after the first belongs to the button that opened the panel
      await page.locator('.splitChoice button').nth(3).tap();
      await page.locator('#split iframe').nth(3).waitFor();
      await page.waitForTimeout(1500);
      for (let i = 0; i < 4; i++) {
        const frame = page.frameLocator('#split iframe').nth(i);
        const pane = await page.locator('#split iframe').nth(i).boundingBox();
        await page.touchscreen.tap(pane.x + pane.width / 2, pane.y + pane.height / 3);
        await page.waitForTimeout(500);
        const at = [];
        for (const id of ['mouseButton', 'dockKeyboard', 'keysButton', 'mouseDock']) {
          const box = await frame.locator(`#${id}`).boundingBox();
          assert.ok(box && box.x >= pane.x && box.x + box.width <= pane.x + pane.width && box.y + box.height <= pane.y + pane.height + 1, `pane ${i} at ${size.width}: ${id} ${JSON.stringify(box)}`);
          for (const [other, b] of at) assert.ok(box.x >= b.x + b.width || b.x >= box.x + box.width || box.y >= b.y + b.height || b.y >= box.y + box.height, `${id} lies on ${other}`);
          at.push([id, box]);
        }
        if (i === 0) await shot(page, `split4-${size.width}`);
        await frame.locator('#dockKeyboard').tap();
        await page.waitForTimeout(400);
        assert.equal(await frame.locator('#dockKeyboard').getAttribute('aria-pressed'), 'true', `pane ${i}: the keyboard did not open`);
        if (i === 0) await shot(page, `split4-typing-${size.width}`);
        const squeezed = await frame.locator('#keyBar button').evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
        assert.deepEqual(squeezed, [], 'keys too narrow for their names');
        const hide = await frame.locator('.keyBarHide').boundingBox();
        assert.ok(hide.x >= pane.x && hide.x + hide.width <= pane.x + pane.width, `pane ${i}: the key that closes the keyboard is out of view`);
        await frame.locator('#softKeyboard').evaluate((node) => node.blur());
        await page.waitForTimeout(300);
      }
      const last = page.frameLocator('#split iframe').nth(3);
      if (await last.locator('#revealBar.visible').count()) await last.locator('#revealBar').tap();
      await page.waitForTimeout(400);
      await last.locator('#displayButton').tap();
      await page.waitForTimeout(600);
      await last.locator('.splitChoice button').first().tap();
      await page.locator('#split iframe').first().waitFor({ state: 'detached' });
      await page.locator('#mouseButton').waitFor();
      await close();
    }
  });

  check('turning a phone with four screens keeps the keyboard of the pane that is typed in', async () => {
    const { page, close } = await open({ size: { width: 390, height: 844 }, touch: true, host: { displays: 4 }, at: '/?split=4', wait: false });
    await page.locator('#split iframe').nth(3).waitFor();
    await page.waitForTimeout(1500);
    for (const i of [0, 3]) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      const frame = page.frameLocator('#split iframe').nth(i);
      const pane = await page.locator('#split iframe').nth(i).boundingBox();
      await page.touchscreen.tap(pane.x + pane.width / 2, pane.y + pane.height / 3);
      await page.waitForTimeout(400);
      await frame.locator('#dockKeyboard').tap();
      for (const size of [{ width: 390, height: 544 }, { width: 844, height: 190 }, { width: 390, height: 544 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(900);
        assert.ok(await frame.locator('#keyBar').isVisible(), `pane ${i}, ${size.width}x${size.height}: the keyboard closed`);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await frame.locator('#keyBar').waitFor({ state: 'hidden', timeout: 3000 });
    }
    await close();
  });

  check('how a finger works holds for every monitor of a computer, and for the other panes', async () => {
    const { page, close } = await open({ size: { width: 390, height: 844 }, touch: true });
    const mode = (frame) => frame.evaluate(() => document.getElementById('mouseButton').getAttribute('aria-pressed'));
    await page.locator('#mouseButton').tap();
    assert.equal(await mode(page), 'false');
    await page.evaluate(() => window.trViewer.selectDisplay('d2'));
    await page.waitForFunction(() => location.pathname === '/display/d2');
    await connected(page);
    assert.equal(await mode(page), 'false', 'on the other monitor');
    await page.goto(new URL('/?split=2', page.url()).href);
    await page.locator('#split iframe').nth(1).waitFor();
    const panes = page.frames().slice(1);
    for (const pane of panes) await connected(pane);
    await panes[0].evaluate(() => document.getElementById('mouseButton').click());
    await page.waitForTimeout(200);
    assert.deepEqual([await mode(panes[0]), await mode(panes[1])], ['true', 'true']);
    await close();
  });

  // Taking the focus from the text would close the keyboard, the note would move, and the click would go past its button.
  for (const [name, at, typing] of [
    ['one screen', '/', { width: 390, height: 544 }],
    ['two screens upright', '/?split=2', { width: 390, height: 544 }],
    ['four screens upright', '/?split=4', { width: 390, height: 544 }],
    ['four screens sideways', '/?split=4', { width: 844, height: 190 }],
  ]) {
    check(`the file note over an open keyboard, ${name}: seen whole, and the first tap counts`, async () => {
      const full = typing.width > typing.height ? { width: 844, height: 390 } : { width: 390, height: 844 };
      const { page, close } = await open({ size: full, touch: true, host: { displays: 4 }, at, wait: false, locale: 'ko-KR' });
      if (at !== '/') await page.locator('#split iframe').nth(Number(at.at(-1)) - 1).waitFor();
      const frame = at === '/' ? page.mainFrame() : await (await page.locator('#split iframe').first().elementHandle()).contentFrame();
      const pane = at === '/' ? { x: 0, y: 0 } : await page.locator('#split iframe').first().boundingBox();
      await frame.waitForFunction(() => window.__hostChannel?.readyState === 'open' && document.getElementById('connection').hidden);
      // What comes sooner was copied before the screen was opened, and is not told.
      await page.waitForTimeout(3200);
      const note = (name) => frame.evaluate((name) => {
        const file = new TextEncoder().encode(name);
        window.__hostChannel.send(new Uint8Array([0x13, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 3, 0, 116, 111, 107, file.length, 0, ...file]));
      }, name);
      const look = () => frame.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect().toJSON();
        const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        const toast = box('transferToast');
        const visible = (id) => document.getElementById(id).checkVisibility() && !document.getElementById(id).classList.contains('dock-hidden');
        return {
          toast,
          text: box('transferToastText'),
          room: innerHeight - (visible('keyBar') ? box('keyBar').height : 0),
          inside: toast.left >= 0 && toast.right <= innerWidth && toast.top >= 0 && toast.bottom <= innerHeight,
          covers: ['mouseButton', 'dockKeyboard', 'keysButton', 'mouseDock', 'keyBar'].filter((id) => visible(id) && !apart(toast, box(id))),
          reached: ['transferToastAction', 'transferToastDismiss'].map((id) => { const b = box(id); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.id; }),
        };
      });
      const whole = (seen, when) => {
        assert.ok(seen.inside, `${when}: out of view ${JSON.stringify(seen.toast)}`);
        assert.deepEqual(seen.reached, ['transferToastAction', 'transferToastDismiss'], when);
        assert.ok(seen.text.width > 90, `${when}: the text is ${seen.text.width} wide`);
        // A pane as low as the key rows themselves has no other place.
        if (seen.room > seen.toast.height + 20) assert.deepEqual(seen.covers, [], `${when}: covers`);
      };
      const tap = async (id) => { const b = await frame.evaluate((id) => document.getElementById(id).getBoundingClientRect().toJSON(), id); await page.touchscreen.tap(pane.x + b.x + b.width / 2, pane.y + b.y + b.height / 2); };

      await note('보고서.pdf');
      await page.waitForTimeout(500);
      await shot(page, `note-${name}`);
      const seen = await look();
      whole(seen, 'before typing');
      if (typing.width > typing.height) assert.ok(seen.toast.top < 20, `it lies over the picture, at ${seen.toast.top}`);
      assert.ok(await frame.evaluate(({ x, y, height }) => document.getElementById('stage').contains(document.elementFromPoint(x + 20, y + height / 2)) && !document.elementFromPoint(x + 20, y + height / 2).closest('#transferToast'), seen.text), 'its words take the touches');
      await frame.locator('#dockKeyboard').tap();
      await page.setViewportSize(typing);
      await page.waitForTimeout(700);
      await shot(page, `note-typing-${name}`);
      whole(await look(), 'typing');
      const asked = page.waitForEvent('download', { timeout: 3000 });
      await tap('transferToastAction');
      await asked;
      assert.equal(await frame.evaluate(() => document.activeElement.id), 'softKeyboard', 'the keyboard closed');
      await note('보고서.pdf');
      await page.waitForTimeout(500);
      await tap('transferToastDismiss');
      await page.waitForTimeout(500);
      assert.equal(await frame.locator('#transferToast').isVisible(), false, 'the note stayed');
      assert.equal(await frame.evaluate(() => document.activeElement.id), 'softKeyboard', 'the keyboard closed');
      // The card of a lost screen closes the keyboard itself; nothing may lie on its button then.
      await frame.evaluate(() => window.__hostChannel.send('session-replaced'));
      await frame.locator('#reconnect').waitFor();
      await page.setViewportSize(full);
      await page.waitForTimeout(700);
      await shot(page, `card-${name}`);
      await tap('reconnect');
      await frame.locator('#connection').waitFor({ state: 'hidden', timeout: 5000 });
      await close();
    });
  }

  check('the toolbar while typing: the first tap counts, and only a panel closes the keyboard', async () => {
    const { page, close } = await start();
    await page.locator('#dockKeyboard').tap();
    await page.setViewportSize({ width: 390, height: 544 });
    await page.waitForTimeout(500);
    const bar = async (id) => {
      if (await page.locator('#revealBar.visible').count()) await page.locator('#revealBar').tap();
      await page.waitForTimeout(500);
      await page.locator(id).tap();
      await page.waitForTimeout(400);
    };
    const sound = await page.locator('#sound').getAttribute('aria-pressed');
    await bar('#sound');
    assert.notEqual(await page.locator('#sound').getAttribute('aria-pressed'), sound);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'softKeyboard', 'the keyboard closed');
    await bar('#displayButton');
    assert.ok(await page.locator('#panel').isVisible(), 'no panel');
    assert.equal(await page.locator('#keyBar').isVisible(), false, 'the keys lie on the panel');
    await close();
  });

  check('upright, all of it is in one line at the bottom, and the mouse stays while typing', async () => {
    const { page, buttons, close } = await start();
    const row = ['mouseButton', 'mouseDock', 'dockKeyboard', 'keysButton'];
    const boxes = () => page.evaluate((ids) => ids.map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom].map(Math.round); }), row);
    assert.deepEqual(await seen(page, ...row), row);
    const line = await boxes();
    line.forEach(([left, right, top, bottom], i) => {
      assert.ok(left >= 0 && right <= 390 && top > 740 && bottom <= 844, `${row[i]} at ${line[i]}`);
      if (i) assert.ok(left >= line[i - 1][1] - 1, `${row[i]} lies on ${row[i - 1]}`);
    });
    await shot(page, 'one-hand');
    for (const width of [360, 412, 430, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(400);
      await shot(page, `one-hand-${width}`);
      const now = await boxes();
      const [left, right] = [now[0][0], width - now.at(-1)[1]];
      assert.ok(left >= 8 && Math.abs(left - right) <= 2, `${width} wide: ${left} px free on the left, ${right} on the right`);
    }
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(500);
    assert.deepEqual(await seen(page, ...row), ['mouseButton', 'mouseDock']);
    const keys = await page.evaluate(() => document.getElementById('softKeyboard').getBoundingClientRect().top); // what is typed, above the keys
    const [mode, dock] = await boxes();
    assert.ok(mode[3] <= keys && dock[3] <= keys && dock[2] > keys - 100, `${mode} ${dock} above ${keys}`);
    await shot(page, 'one-hand-typing');
    await wire(page);
    await page.locator('.mouseRight').tap();
    await page.waitForTimeout(200);
    assert.match(await buttons(), /down2 up2/);
    await page.locator('#mouseButton').tap();
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.getElementById('mouseButton').getAttribute('aria-pressed')), 'false');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'softKeyboard', 'the keyboard closed');
    await shot(page, 'one-hand-typing-direct');
    await close();
  });

  // On a slow phone the click comes while the button moves, and then it goes to the picture behind it.
  check('a button of that line keeps its place while it is pressed', async () => {
    const { page, close } = await start();
    const moved = page.evaluate(() => new Promise((done) => {
      const button = document.getElementById('mouseButton'), left = () => button.getBoundingClientRect().left;
      const from = left(), until = performance.now() + 900;
      let most = 0, pressed = false;
      (function look() {
        most = Math.max(most, Math.abs(left() - from));
        pressed ||= button.matches(':active');
        if (performance.now() < until) requestAnimationFrame(look); else done({ most, pressed });
      })();
    }));
    await page.locator('#mouseButton').tap();
    const { most, pressed } = await moved;
    assert.ok(pressed, 'never seen as pressed');
    assert.ok(most < 2, `it went ${most} px aside`);
    await close();
  });

  check('an app with its own key row gets the special keys button too', async () => {
    const { page, close } = await start({ native: { kind: 'android', clientPlatform: 'android', ownsKeyRow: true, touch: true, settings: { keymap: 'smart', capsHangul: false } } });
    await page.evaluate(() => { window.trNative.toggleKeys = () => { window.__toggled = (window.__toggled || 0) + 1; }; });
    await page.locator('#keysButton').tap();
    assert.equal(await page.evaluate(() => window.__toggled), 1);
    assert.equal(await page.locator('#panel').isVisible(), false);
    await close();
  });

  check('squeezed flat by the keyboard, the picture stays as large and shows the place of typing', async () => {
    const native = { kind: 'android', clientPlatform: 'android', ownsKeyRow: true, touch: true, settings: { keymap: 'smart', capsHangul: false } };
    const { page, touch, width, close } = await start({ native, size: { width: 860, height: 330 } });
    const before = await width();
    const screen = await page.evaluate(() => { const r = document.getElementById('screen').getBoundingClientRect(); return { x: r.left + r.width * 0.3, y: r.top + r.height * 0.75 }; });
    await page.locator('#mouseButton').tap();
    await page.waitForTimeout(300);
    await touch('touchStart', screen.x, screen.y);
    await touch('touchEnd');
    await page.waitForTimeout(400);
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(200);
    for (const height of [220, 90]) { await page.setViewportSize({ width: 860, height }); await page.waitForTimeout(150); }
    await page.waitForTimeout(400);
    assert.ok(Math.abs(await width() - before) < 3, `${before} -> ${await width()}`);
    const at = await page.evaluate(() => { const r = document.getElementById('screen').getBoundingClientRect(); return r.top + r.height * 0.75; });
    assert.ok(at > 20 && at < 70, `typing at ${at} of 90`);
    await shot(page, 'one-hand-flat');
    // The app's bars come back a moment later than the keyboard goes.
    for (const height of [354, 330]) { await page.setViewportSize({ width: 860, height }); await page.waitForTimeout(100); }
    await page.waitForTimeout(700);
    assert.ok(Math.abs(await width() - before) < 3, `afterwards ${await width()}`);
    assert.deepEqual(await seen(page, 'mouseButton', 'dockKeyboard', 'keysButton'), ['mouseButton', 'dockKeyboard', 'keysButton'], 'the page still waits for the keyboard');
    await close();
  });

  check('turned right after the keyboard went, the page still notices the next one going', async () => {
    const native = { kind: 'android', clientPlatform: 'android', ownsKeyRow: true, touch: true, settings: { keymap: 'smart', capsHangul: false } };
    const { page, close } = await start({ native });
    const sizes = async (...list) => { for (const [width, height] of list) { await page.setViewportSize({ width, height }); await page.waitForTimeout(60); } };
    const { width, height } = page.viewportSize();
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(200);
    await sizes([width, height - 300]);
    await page.waitForTimeout(200);
    await page.evaluate(() => document.activeElement.blur());
    // For a moment the turned page is as high as the bars leave it later.
    await sizes([width, height], [860, 420], [860, 330]);
    await page.waitForTimeout(1000);
    await page.locator('#dockKeyboard').tap();
    await page.waitForTimeout(200);
    await sizes([860, 90]);
    await page.waitForTimeout(400);
    await sizes([860, 330]);
    await page.waitForTimeout(700);
    assert.deepEqual(await seen(page, 'dockKeyboard'), ['dockKeyboard']);
    await close();
  });
}
