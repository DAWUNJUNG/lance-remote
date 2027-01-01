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
      await page.waitForTimeout(1300);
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

  check('buttons of the connection card can be read, and only a harmless one stands out', async () => {
    for (const scheme of ['dark', 'light']) {
      const { page, server, close } = await open({ scheme, expectErrors: true });
      server.status = { displays: [] };
      await page.evaluate(() => document.getElementById('reconnect').click());
      await page.waitForFunction(() => document.getElementById('connection').classList.contains('failed'));
      const shown = (ids, failed = true) => page.evaluate(([ids, failed]) => {
        document.getElementById('connection').classList.toggle('failed', failed);
        for (const b of document.querySelectorAll('.connectionActions button')) b.hidden = !ids.includes(b.id) && ids !== 'all';
      }, [ids, failed]);
      /** Of the label on what is behind it, layer by layer. */
      const contrast = (id) => page.evaluate((id) => {
        const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        const layers = [];
        for (let el = document.getElementById(id); el; el = el.parentElement) layers.unshift(getComputedStyle(el));
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 1, 1);
        const read = () => [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
          .map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const paint = (color, opacity) => { ctx.globalAlpha = Number(opacity); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); };
        for (const s of layers) paint(s.backgroundColor, s.opacity);
        const behind = read();
        paint(layers.at(-1).color, layers.at(-1).opacity);
        const [low, high] = [behind, read()].sort((a, b) => a - b);
        return (high + 0.05) / (low + 0.05);
      }, id);
      await shown('all');
      await page.waitForTimeout(300);
      await shot(page, `card-buttons-${scheme}`);
      for (const id of await page.evaluate(() => [...document.querySelectorAll('.connectionActions button')].map((b) => b.id))) {
        for (const hover of [false, true]) {
          await (hover ? page.locator(`#${id}`).hover() : page.mouse.move(5, 5));
          await page.waitForTimeout(250);
          const ratio = await contrast(id);
          assert.ok(ratio >= 4.5, `${id}, ${scheme}${hover ? ', hover' : ''}: ${ratio.toFixed(1)}`);
        }
      }
      await page.mouse.move(5, 5);
      const loud = () => page.evaluate(() => [...document.querySelectorAll('.connectionActions button')]
        .filter((b) => b.checkVisibility() && getComputedStyle(b).backgroundColor === 'rgb(37, 99, 235)').map((b) => b.id).join());
      for (const [ids, failed, expected] of [
        [['reconnect'], true, 'reconnect'],
        [['takeOver', 'reconnect'], true, 'reconnect'],
        [['reconnect', 'dataSaverButton'], true, 'dataSaverButton'],
        [['reconnect', 'dataSaverButton'], false, 'dataSaverButton'],
        [['reconnect'], false, ''],
      ]) {
        await shown(ids, failed);
        await page.waitForTimeout(250);
        assert.equal(await loud(), expected, `${ids}${failed ? ', failed' : ''}`);
      }
      await close();
    }
  });

  check('a shell with its own key row gets no second one', async () => {
    const native = { kind: 'android', clientPlatform: 'android', settings: { keymap: 'smart', capsHangul: false }, ownsKeyRow: true };
    const { page, close } = await open({ native, size: phone, touch: true });
    await page.locator('#dockKeyboard').tap();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'softKeyboard');
    assert.equal(await page.locator('#keyBar').isVisible(), false);
    assert.deepEqual(await page.locator('#mouseDock, #keysButton, #dockKeyboard').evaluateAll((all) => all.filter((n) => !n.classList.contains('dock-hidden')).map((n) => n.id)), ['mouseDock']);
    await close();
  });

  check('actual size is that of the display, whatever size its picture has', async () => {
    const { page, server, close } = await open({});
    const width = () => page.evaluate(() => Math.round(document.getElementById('screen').getBoundingClientRect().width));
    const view = async (name) => {
      await page.evaluate(() => document.getElementById('displayButton').click());
      await page.locator('#panel button', { hasText: name }).click();
      await page.keyboard.press('Escape');
    };
    assert.equal(server.offers[0].maxWidth, 1280);
    await view(/^1:1$/);
    assert.equal(await width(), 1920);
    await page.waitForTimeout(300);
    assert.deepEqual(server.streams.map((s) => [s.maxWidth, s.maxHeight]), [[1920, 1080]], 'asked for every pixel');
    await page.evaluate(() => document.getElementById('stage').scrollTo(500, 100));
    await page.evaluate(() => window.__shrink(2));
    await page.waitForFunction(() => document.getElementById('screen').videoWidth === 640, null, { timeout: 25000 });
    await page.waitForTimeout(200);
    assert.equal(await width(), 1920);
    assert.equal(await page.evaluate(() => document.getElementById('stage').scrollLeft), 500);
    await shot(page, 'actual-size-small-picture');
    await page.reload();
    await connected(page);
    assert.equal(server.offers.at(-1).maxWidth, 1920, 'a new session asks for it at once');
    assert.equal(await width(), 1920);
    await view(/^Fit/);
    await page.waitForTimeout(300);
    assert.equal(await width(), 1280);
    assert.equal(server.streams.at(-1).maxWidth, 1280);
    await close();
  });

  check('a touchscreen that also takes a pen is a phone, whatever it calls its pointer', async () => {
    const usable = (page) => page.evaluate(() => [document.body.classList.contains('touch-mode'), document.getElementById('dockKeyboard').checkVisibility()]);
    const plain = await open({ size: phone, client: 'linux' });
    assert.deepEqual(await usable(plain.page), [false, false]);
    // As Android 13's WebView 109 has it.
    await plain.context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 });
      const { matchMedia } = window;
      window.matchMedia = (query) => (query === '(hover: none)' ? { matches: true } : matchMedia.call(window, query));
    });
    await plain.page.reload();
    await connected(plain.page);
    assert.deepEqual(await usable(plain.page), [true, true]);
    await plain.close();
    const native = { kind: 'android', clientPlatform: 'android', touch: true, settings: { keymap: 'smart', capsHangul: false } };
    const shell = await open({ size: phone, native });
    assert.deepEqual(await usable(shell.page), [true, true]);
    await shell.close();
  });

  check('the open source licences can be read in the page', async () => {
    const { page, close } = await open({ size: { width: 360, height: 740 }, touch: true, locale: 'ko-KR' });
    await page.waitForTimeout(400);
    await page.locator('#qualityButton').tap();
    await page.waitForTimeout(450);
    const entry = page.locator('.licenses summary');
    assert.equal(await entry.textContent(), '오픈소스 라이선스');
    await entry.tap();
    const text = page.locator('.licenses pre');
    assert.match(await text.textContent(), /Affero[^]*Lovecast Inc\.[^]*Xiph\.Org/);
    await text.evaluate((pre) => { pre.scrollTop = pre.scrollHeight; });
    const box = await text.evaluate((pre) => {
      const { top, bottom, left, right } = pre.getBoundingClientRect();
      return { inside: top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth, end: pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 1, wide: pre.scrollWidth > pre.clientWidth };
    });
    assert.deepEqual(box, { inside: true, end: true, wide: false });
    await text.evaluate((pre) => { pre.scrollTop = 0; });
    await shot(page, 'phone-licences');
    await page.waitForTimeout(400);
    await page.touchscreen.tap(30, await page.evaluate(() => document.getElementById('panel').getBoundingClientRect().top - 12));
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#panel').evaluate((panel) => panel.open), false, 'a tap outside closes it');
    await close();
  });

  check('locale pack comes from the host and nothing leaves it', async () => {
    const { page, close } = await open({ locale: 'ko-KR' });
    assert.equal(await page.locator('#sound .btnLabel').textContent(), '소리');
    await close();
  });

  for (const [name, size] of [['360', { width: 360, height: 740 }], ['390', phone], ['430', { width: 430, height: 932 }], ['landscape', { width: 844, height: 390 }], ['landscape-small', { width: 740, height: 360 }]]) {
    check(`phone ${name}: every control is reachable and finger-sized`, async () => {
      const { page, close } = await open({ size, touch: true, locale: 'ko-KR', scheme: name === '430' ? 'light' : 'dark', storage: { 'tailremote.pinBar': '1' } });
      const panel = (open) => page.waitForFunction((is) => document.getElementById('panel').open === is, open);
      await page.waitForTimeout(400);
      assert.deepEqual(await touchTargets(page, '#toolbar button, #dockKeyboard'), []);
      await shot(page, `phone-${name}`);
      await page.locator('#keysButton').tap();
      await panel(true);
      await page.waitForTimeout(450);
      await shot(page, `phone-${name}-keys`);
      assert.deepEqual((await touchTargets(page, '.keyCombo')).filter((t) => / \d+x([0-3]\d|4[0-2])$/.test(t)), []);
      await page.locator('[data-combo=win]').tap();
      await panel(false);
      assert.equal(await wire(page), '+MetaLeft:8 -MetaLeft:0');
      await page.waitForTimeout(400); // a tap where the panel was counts as its second half until then
      await page.locator('#dockKeyboard').tap();
      await page.locator('#keyBar').waitFor();
      await page.waitForTimeout(400);
      assert.deepEqual(await page.locator('#keyBar button').evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent)), []);
      assert.deepEqual(await touchTargets(page, '#keyBar button'), []);
      await shot(page, `phone-${name}-keyboard`);
      await wire(page);
      await page.locator('#keyBar button', { hasText: /^Ctrl$/ }).tap();
      await page.locator('#keyBar button', { hasText: 'Esc' }).tap();
      assert.equal(await wire(page), '+ControlLeft:2 +Escape:2 -Escape:2 -ControlLeft:0');
      await close();
    });
  }

  const paneFrames = (page) => page.frames().filter((f) => f !== page.mainFrame());
  /** Which display's picture is really on the video, by the colour of its bottom bar. */
  const pictureOf = (frame) => frame.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(document.getElementById('screen'), 0, 0, 64, 36);
    const [r, g, b] = ctx.getImageData(32, 35, 1, 1).data;
    return r > 150 && g > 150 ? 'Side' : r > 150 ? 'Left' : g > 110 ? 'Center' : b > 150 ? 'Right' : `${r},${g},${b}`;
  });
  for (const count of [2, 3, 4]) {
    check(`split view of ${count}: keyboard and sound follow the focused pane`, async () => {
      const { page, server, close } = await open({ host: { displays: 4 }, client: 'macos', at: `/?split=${count}&d=d2`, wait: false, size: { width: 1440, height: 900 }, scheme: 'light' });
      await page.waitForFunction((n) => document.querySelectorAll('#split iframe').length === n, count);
      const frames = paneFrames(page);
      assert.equal(frames.length, count);
      await Promise.all(frames.map(connected));
      const ids = await Promise.all(frames.map((f) => f.evaluate(() => window.trViewer.state().displayId)));
      assert.deepEqual(ids, ['d2', 'd1', 'd3', 'd4'].slice(0, count));
      const names = ['Center', 'Left', 'Right', 'Side'].slice(0, count);
      assert.deepEqual(await Promise.all(frames.map((f) => f.locator('#displayButton').textContent()))
        .then((all) => all.map((s) => s.trim())), names);
      assert.deepEqual(await Promise.all(frames.map(pictureOf)), names, 'a pane shows another display than it names');
      const controls = () => Promise.all(frames.map((f) => f.locator('#toolbar').isVisible()));
      assert.deepEqual(await controls(), frames.map((_, i) => i === 0));
      await shot(page, `split-${count}-start`);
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
      assert.deepEqual(await controls(), frames.map((_, i) => i === 1));
      assert.deepEqual([server.deleted, server.offers.length], [[], count]);
      await shot(page, `split-${count}`);
      await close();
    });
  }

  check('split view: from the display panel, and back to one display', async () => {
    const { page, close } = await open({ client: 'macos' });
    await page.mouse.move(640, 30);
    await page.locator('#displayMoreButton').click();
    await page.getByRole('button', { name: '2 screens at once' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#split iframe').length === 2);
    const [first] = paneFrames(page);
    await connected(first);
    await first.evaluate(() => window.trViewer.selectDisplay('d3'));
    await page.waitForFunction(() => location.search.includes('d=d3,'));
    await first.waitForTimeout(1000);
    assert.equal(await pictureOf(first), 'Right');
    assert.equal(await first.evaluate(() => document.body.dataset.name), 'Right');
    await first.evaluate(() => document.getElementById('displayButton').click());
    await first.getByRole('button', { name: 'One screen' }).click();
    await page.waitForURL(/\/display\/d3$/);
    await connected(page);
    await close();
  });

  check('split view on a host that refuses framing explains itself', async () => {
    const { page, close } = await open({ host: { frameOptions: 'DENY' }, at: '/?split=2', wait: false, locale: 'ko-KR', expectErrors: true });
    await page.waitForSelector('#split.refused');
    assert.match(await page.locator('#split').innerText(), /Lance Remote Viewer 앱/);
    await shot(page, 'split-refused');
    await close();
  });
}
