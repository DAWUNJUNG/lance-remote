export default function ({ check, open, wire, shot, connected, assert }) {
  const phone = { width: 390, height: 844 };
  const touchTargets = (page, selector) => page.evaluate((sel) => [...document.querySelectorAll(sel)]
    .filter((n) => n.checkVisibility())
    .map((n) => ({ id: n.id || n.textContent.trim(), r: n.getBoundingClientRect() }))
    .filter(({ r }) => r.width < 43.5 || r.height < 43.5 || r.left < 0 || r.right > innerWidth + 0.5 || r.top < 0 || r.bottom > innerHeight + 0.5)
    .map(({ id, r }) => `${id} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`), selector);

  for (const platform of ['windows', 'macos', 'linux']) {
    check(`special keys menu lists what a ${platform} host has, and sends it`, async () => {
      const { page, close } = await open({ host: { platform }, client: platform === 'macos' ? 'windows' : 'macos', locale: 'ko-KR', scheme: platform === 'linux' ? 'light' : 'dark' });
      await page.mouse.move(640, 30);
      await page.locator('#keysButton').click();
      const ids = await page.locator('.keyCombo').evaluateAll((list) => list.map((b) => b.dataset.combo));
      assert.equal(ids.includes('spotlight'), platform === 'macos');
      assert.equal(ids.includes('ctrl-alt-del'), platform !== 'macos');
      assert.match(await page.locator('.keyGrid').innerText(), /한\/영/);
      await page.waitForTimeout(250);
      await shot(page, `keys-${platform}`);
      await wire(page);
      await page.locator('[data-combo=app-switch]').click();
      assert.equal(await wire(page), platform === 'macos' ? '+MetaLeft:8 +Tab:8 -Tab:8 -MetaLeft:0' : '+AltLeft:4 +Tab:4 -Tab:4 -AltLeft:0');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'stage');
      await close();
    });
  }

  check('keyboard mode and Caps Lock settings apply at once and are remembered', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'macos' });
    await page.mouse.move(640, 30);
    await page.locator('#keysButton').click();
    await page.getByRole('button', { name: 'As pressed' }).click();
    await page.locator('.field', { hasText: 'Caps Lock' }).getByRole('button', { name: 'On' }).click();
    await page.keyboard.press('Escape');
    await page.locator('#stage').focus();
    await wire(page);
    await page.keyboard.press('Meta+q');
    assert.equal(await wire(page), '+MetaLeft:8 +KeyQ:8 -KeyQ:8 -MetaLeft:0');
    await page.keyboard.down('CapsLock');
    assert.equal(await wire(page), '+Lang1:0 -Lang1:0');
    assert.deepEqual(await page.evaluate(() => [localStorage['tailremote.keymap'], localStorage['tailremote.capsHangul']]), ['raw', '1']);
    await close();
  });

  check('desktop looks: toolbar, display panel, light and dark, card', async () => {
    for (const scheme of ['dark', 'light']) {
      const { page, server, close } = await open({ locale: 'ko-KR', scheme });
      await page.mouse.move(640, 30);
      await page.waitForTimeout(300);
      await shot(page, `desktop-${scheme}`);
      await page.locator('#displayMoreButton').click();
      await page.waitForTimeout(250);
      await shot(page, `displays-${scheme}`);
      await page.locator('#qualityButton').click();
      await page.waitForTimeout(250);
      await shot(page, `stream-${scheme}`);
      await page.keyboard.press('Escape');
      server.status = { displays: [] };
      await page.evaluate(() => document.getElementById('reconnect').click());
      await page.waitForFunction(() => document.getElementById('connection').classList.contains('failed'));
      await page.waitForTimeout(250);
      await shot(page, `failed-${scheme}`);
      await close();
    }
  });

  check('a shell with its own key row gets no second one', async () => {
    const native = { kind: 'android', clientPlatform: 'android', settings: { keymap: 'smart', capsHangul: false }, ownsKeyRow: true };
    const { page, close } = await open({ native, size: phone, touch: true });
    await page.locator('#dockKeyboard').tap();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'softKeyboard');
    assert.equal(await page.locator('#keyBar').isVisible(), false);
    assert.equal(await page.locator('#mouseDock').evaluate((n) => n.classList.contains('dock-hidden')), true);
    await close();
  });

  check('locale pack comes from the host and nothing leaves it', async () => {
    const { page, close } = await open({ locale: 'ko-KR' });
    assert.equal(await page.locator('#sound .btnLabel').textContent(), '소리');
    await close();
  });

  for (const [name, size] of [['360', { width: 360, height: 740 }], ['390', phone], ['430', { width: 430, height: 932 }], ['landscape', { width: 844, height: 390 }], ['landscape-small', { width: 740, height: 360 }]]) {
    check(`phone ${name}: every control is reachable and finger-sized`, async () => {
      const { page, close } = await open({ size, touch: true, locale: 'ko-KR', scheme: name === '430' ? 'light' : 'dark' });
      await page.waitForTimeout(400);
      assert.deepEqual(await touchTargets(page, '#toolbar button, #dockKeyboard'), []);
      await shot(page, `phone-${name}`);
      await page.locator('#keysButton').tap();
      await page.waitForTimeout(450);
      await shot(page, `phone-${name}-keys`);
      assert.deepEqual((await touchTargets(page, '.keyCombo')).filter((t) => / \d+x([0-3]\d|4[0-2])$/.test(t)), []);
      await page.locator('[data-combo=win]').tap();
      assert.equal(await wire(page), '+MetaLeft:8 -MetaLeft:0');
      await page.waitForTimeout(400); // a tap where the panel was counts as its second half until then
      await page.locator('#dockKeyboard').tap();
      await page.waitForTimeout(400);
      assert.deepEqual(await touchTargets(page, '#keyBar button'), []);
      await shot(page, `phone-${name}-keyboard`);
      await wire(page);
      await page.locator('#keyBar button', { hasText: 'Ctrl' }).tap();
      await page.locator('#keyBar button', { hasText: 'Esc' }).tap();
      assert.equal(await wire(page), '+ControlLeft:2 +Escape:2 -Escape:2 -ControlLeft:0');
      await close();
    });
  }

  const paneFrames = (page) => page.frames().filter((f) => f !== page.mainFrame());
  for (const count of [2, 3, 4]) {
    check(`split view of ${count}: keyboard and sound follow the focused pane`, async () => {
      const { page, server, close } = await open({ host: { displays: 4 }, client: 'macos', at: `/?split=${count}&d=d2`, wait: false, size: { width: 1440, height: 900 }, scheme: 'light' });
      await page.waitForFunction((n) => document.querySelectorAll('#split iframe').length === n, count);
      const frames = paneFrames(page);
      assert.equal(frames.length, count);
      await Promise.all(frames.map(connected));
      const ids = await Promise.all(frames.map((f) => f.evaluate(() => window.trViewer.state().displayId)));
      assert.deepEqual(ids, ['d2', 'd1', 'd3', 'd4'].slice(0, count));
      const audible = () => Promise.all(frames.map((f) => f.evaluate(() => document.getElementById('screen').srcObject.getAudioTracks().some((t) => t.enabled))));
      assert.deepEqual(await audible(), frames.map((_, i) => i === 0));
      await page.keyboard.press('Meta+a');
      assert.equal(await wire(frames[0]), '+ControlLeft:2 +KeyA:2 -KeyA:2 -ControlLeft:0');
      const box = await page.locator('#split iframe').nth(1).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.keyboard.press('b');
      assert.equal(await wire(frames[1]), '+KeyB:0 -KeyB:0');
      assert.equal(await wire(frames[0]), '');
      assert.deepEqual(await audible(), frames.map((_, i) => i === 1));
      assert.deepEqual([server.deleted, server.offers.length], [[], count]);
      await shot(page, `split-${count}`);
      await close();
    });
  }

  check('split view: from the display panel, and back to one display', async () => {
    const { page, close } = await open({ client: 'macos' });
    await page.mouse.move(640, 30);
    await page.locator('#displayMoreButton').click();
    await page.getByRole('button', { name: '2 displays at once' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#split iframe').length === 2);
    const [first] = paneFrames(page);
    await connected(first);
    await first.evaluate(() => window.trViewer.selectDisplay('d3'));
    await page.waitForFunction(() => location.search.includes('d=d3,'));
    await first.evaluate(() => document.getElementById('displayButton').click());
    await first.getByRole('button', { name: 'One display' }).click();
    await page.waitForURL(/\/display\/d3$/);
    await connected(page);
    await close();
  });

  check('split view on a host that refuses framing explains itself', async () => {
    const { page, close } = await open({ host: { frameOptions: 'DENY' }, at: '/?split=2', wait: false, locale: 'ko-KR', expectErrors: true });
    await page.waitForSelector('#split.refused');
    assert.match(await page.locator('#split').innerText(), /데스크톱 앱/);
    await shot(page, 'split-refused');
    await close();
  });
}
