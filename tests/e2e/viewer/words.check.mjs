// What a person is told when something is wrong, in their language, and that no key is needed twice to get out of it.
export default function ({ check, open, wire, shot, assert }) {
  const text = (page, id) => page.evaluate((id) => {
    const el = document.getElementById(id);
    return el.checkVisibility() ? el.textContent : '';
  }, id);
  const shows = (page, id, pattern, timeout = 15000) => page.waitForFunction(([id, source]) => {
    const el = document.getElementById(id);
    return el.checkVisibility() && new RegExp(source).test(el.textContent);
  }, [id, pattern.source], { timeout, polling: 50 }).catch(async () => { throw new Error(`${id}: ${JSON.stringify(await text(page, id))}, not ${pattern}`); });
  const focused = (page) => page.evaluate(() => document.activeElement.id);

  check('a wrong code and a lost network are said apart, and the card tells where the code is', async () => {
    const { page, server, context, close } = await open({ locale: 'ko-KR', wait: false, expectErrors: true });
    server.locked = true;
    server.answers['/api/auth'] = { status: 401, body: { error: 'Invalid access token.' } };
    await page.reload();
    await shows(page, 'connectionTitle', /^접속 코드를 입력해 주세요$/);
    assert.match(await text(page, 'connectionSub'), /Lance Version 창 › LAN \/ VPN/);
    assert.equal(await text(page, 'authError'), '');
    const first = page.locator('#authToken');
    const cells = () => first.evaluate((el) => ({ red: el.closest('form').classList.contains('invalid'), invalid: el.getAttribute('aria-invalid') }));
    const type = async () => { await first.focus(); await page.keyboard.type('ABC234'); };
    await type();
    await shows(page, 'authError', /^접속 코드가 맞지 않아요/);
    assert.deepEqual(await cells(), { red: true, invalid: 'true' });
    await shot(page, 'code-wrong');
    // A screen reader hears the error at once and again with the box.
    assert.equal(await page.locator('#authError').getAttribute('role'), 'alert');
    assert.match(await first.getAttribute('aria-describedby'), /connectionSub.*authError/);

    await context.setOffline(true);
    await type();
    await shows(page, 'authError', /연결되지 않아 확인하지 못했어요/);
    assert.deepEqual(await cells(), { red: false, invalid: 'false' });
    await shot(page, 'code-offline');
    await context.setOffline(false);

    server.answers['/api/auth'] = { status: 429, body: { error: 'Too many failed attempts. Try again in a minute.', authRequired: true } };
    await type();
    await shows(page, 'authError', /1분/);
    delete server.answers['/api/auth'];
    server.locked = false;
    await type();
    await page.waitForFunction(() => document.getElementById('connection').hidden, null, { timeout: 25000 });
    await close();
  });

  check('a phone is asked on a press, and lets in once the person there said yes', async () => {
    const { page, server, context, close } = await open({ locale: 'ko-KR', wait: false, expectErrors: true });
    const phone = 'http://phone.tail1.ts.net:7444';
    const asked = [];
    await context.route(`${phone}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/ask') asked.push(route.request().postDataJSON());
      // Leaving the page while an answer is on its way ends the request.
      await route.fetch({ url: server.url + pathname }).then((response) => route.fulfill({ response })).catch(() => {});
    });
    server.locked = true;
    const ask = page.locator('#askPhone');
    await page.goto(phone);
    await shows(page, 'connectionTitle', /^휴대폰에서 이 기기를 허용해 주세요$/);
    assert.deepEqual(asked, [], 'a page that is only open asks nothing');
    await shot(page, 'phone-ask');

    server.answers['/api/ask'] = { status: 429, body: { error: 'x', code: 'ask-later' } };
    await ask.click();
    await shows(page, 'connectionTitle', /1분 뒤에/);
    server.answers['/api/ask'] = { status: 200, body: { id: 'q1', number: 47, waiting: true } };
    await ask.click();
    await shows(page, 'connectionSub', /47/);
    assert.equal(await ask.isVisible(), false);
    await shot(page, 'phone-asked');
    await page.waitForTimeout(1700);
    assert.deepEqual(asked.slice(-2), [{ id: 'q1' }, { id: 'q1' }]);
    server.answers['/api/ask'] = { status: 403, body: { error: 'x', code: 'ask-refused' } };
    await shows(page, 'connectionTitle', /^휴대폰에서 허용하지 않았거나/);
    server.answers['/api/ask'] = { status: 401, body: { error: 'x', authRequired: true } };
    await ask.click();
    await shows(page, 'connectionTitle', /^이 휴대폰은 링크로 연결해요$/);

    await page.reload();
    server.answers['/api/ask'] = { status: 200, body: { id: 'q2', number: 12, waiting: true } };
    await ask.click({ timeout: 15000 });
    await shows(page, 'connectionSub', /12/);
    server.locked = false;
    server.answers['/api/ask'] = { status: 200, body: {} };
    await page.waitForFunction(() => document.getElementById('connection').hidden, null, { timeout: 25000 });
    await close();
  });

  check('a wrong password of the locked computer and a lost network are said apart', async () => {
    const { page, server, context, close } = await open({ host: { platform: 'linux' }, locale: 'ko-KR', wait: false, expectErrors: true });
    server.status = { sessionLocked: true, canUnlock: true };
    server.answers['/api/unlock'] = { status: 401, body: { error: 'Incorrect password. Try again.', code: 'unlock-incorrect' } };
    await page.reload();
    await page.locator('#unlockInput').fill('wrong', { timeout: 15000 });
    await page.keyboard.press('Enter');
    await shows(page, 'unlockError', /^비밀번호가 맞지 않아요/);
    assert.equal(await page.locator('#unlockInput').getAttribute('aria-invalid'), 'true');
    await shot(page, 'password-wrong');
    await context.setOffline(true);
    await page.locator('#unlockInput').fill('right');
    await page.keyboard.press('Enter');
    await shows(page, 'unlockError', /연결되지 않아 확인하지 못했어요/);
    assert.equal(await page.locator('#unlockInput').getAttribute('aria-invalid'), 'false');
    await close();
  });

  check('the keyboard gets out of the remote screen: by its chord while it works, by itself when it fails', async () => {
    const { page, server, close } = await open({ expectErrors: true });
    await page.locator('#stage').focus();
    await page.keyboard.press('Tab');
    assert.equal(await wire(page), '+Tab:0 -Tab:0');
    await shows(page, 'transferToastText', /Ctrl\+Alt\+Shift\+M/);
    assert.equal(await page.locator('#stage').evaluate((el) => document.getElementById(el.getAttribute('aria-describedby')).textContent), 'Press Ctrl+Alt+Shift+M to go to the toolbar.');
    await page.keyboard.press('Control+Alt+Shift+M');
    assert.equal(await focused(page), 'pinBarButton');
    const sent = await wire(page);
    assert.doesNotMatch(sent, /KeyM/);
    // Whatever went down on the way is up again.
    const held = new Set();
    for (const [, op, code] of sent.matchAll(/([+-])(\w+):/g)) held[op === '+' ? 'add' : 'delete'](code);
    assert.deepEqual([...held], []);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#toolbar'))), true);
    // A desktop app that captures the keys asks here whose they are now.
    const here = () => page.evaluate(() => Boolean(document.activeElement.closest('[data-keys-here]')));
    assert.equal(await here(), true);
    await page.keyboard.press('Escape');
    assert.equal(await focused(page), 'stage');
    assert.equal(await page.locator('[data-keys-here]').count(), 0);
    await page.evaluate(() => document.getElementById('revealBar').click());
    await page.waitForTimeout(500);
    await page.locator('#sound').click();
    assert.equal(await page.locator('[data-keys-here]').count(), 0, 'a click does not stop the typing');
    await page.evaluate(() => window.trViewer.focusToolbar());
    assert.deepEqual([await focused(page), await here()], ['pinBarButton', true]);
    // From a panel it is one Escape as well.
    await page.locator('#keysButton').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#panel'))), true);
    await page.keyboard.press('Escape');
    assert.deepEqual([await focused(page), await page.locator('[data-keys-here]').count()], ['stage', 0]);

    server.offerStatus = 403;
    server.offerError = 'Session access denied.';
    await page.evaluate(() => window.__hostPeer.close());
    await page.evaluate(() => document.getElementById('reconnect').click());
    await page.waitForFunction(() => document.getElementById('connection').classList.contains('failed'), null, { timeout: 25000 });
    await page.waitForFunction(() => document.activeElement.id === 'reconnect', null, { timeout: 3000 });
    // Where no button may take the focus, Tab still reaches them.
    await page.evaluate(() => document.getElementById('stage').focus());
    await page.keyboard.press('Tab');
    assert.notEqual(await focused(page), 'stage');
    await close();
  });

  check('what the host says in English is said in the language of the person', async () => {
    const { page, server, close } = await open({ locale: 'ko-KR', expectErrors: true });
    const said = await page.evaluate(async () => {
      const { localizeError, setLocale } = await import('/i18n.js');
      const sentences = ['Session closed', 'Session is closed', 'Host session limit reached', 'The host is locked. Unlock it to continue.',
        'Another device is already controlling this host.', 'Session access denied.', 'Direct access has expired.', 'Tailscale is reconnecting...',
        'Too many failed attempts. Try again in a minute.', 'Display not found.', 'Could not create virtual display.', 'Cannot remove the only active display.',
        'Unsupported display mode', 'File is no longer available.', 'Clipboard content exceeds 2 MB limit.', 'Destination folder is not writable.',
        'No update available.', 'Could not verify the update signature.', 'Download failed with HTTP status 404', 'File upload failed', 'No valid files found.',
        'You can’t save the file “a.txt” because the volume “Data” is out of space.', 'Virtual Display Driver is not installed.', 'Something nobody has thought of (0x80004005).'];
      const all = {};
      for (const lang of ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'zh-Hans', 'zh-Hant']) {
        await setLocale(lang);
        all[lang] = sentences.map((s) => [s, localizeError(s, undefined, 500)]);
      }
      await setLocale('en');
      all.unknown = localizeError('The printer is on fire (12).', undefined, 500);
      await setLocale('ko');
      return all;
    });
    const { unknown, ...languages } = said;
    assert.equal(unknown, 'The printer is on fire.');
    const english = new Set(languages.de.map(([s]) => s));
    for (const [lang, pairs] of Object.entries(languages)) {
      const general = pairs.at(-1)[1];
      for (const [s, now] of pairs) {
        assert.ok(now && !english.has(now), `${lang}: ${s}`);
        if (s !== pairs.at(-1)[0]) assert.notEqual(now, general, `${lang}: ${s}`);
      }
    }
    // Through the page: the card in Korean, the original in what is copied for help.
    server.offerStatus = 403;
    server.offerError = 'Session access denied.';
    await page.evaluate(() => document.getElementById('reconnect').click());
    await shows(page, 'connectionTitle', /^이 기기는 연결이 허용되지 않았어요/);
    await page.evaluate(() => { navigator.clipboard.writeText = async (s) => { window.__copied = s; }; });
    await page.evaluate(() => document.getElementById('copyForAI').click());
    await page.waitForFunction(() => window.__copied, null, { timeout: 5000 });
    assert.match(await page.evaluate(() => window.__copied), /Session access denied\./);
    await close();
  });

  check('a host that refuses every offer is said to have a problem while it is still being tried', async () => {
    const { page, server, close } = await open({ locale: 'ko-KR', wait: false, expectErrors: true });
    server.offerStatus = 500;
    server.offerError = 'boom';
    await page.reload();
    await shows(page, 'connectionSub', /^원격 컴퓨터에 문제가 있어/, 10000);
    assert.equal(await page.evaluate(() => document.getElementById('connection').classList.contains('failed')), false);
    await shot(page, 'still-trying');
    server.offerStatus = 0;
    await page.waitForFunction(() => document.getElementById('connection').hidden, null, { timeout: 25000 });
    await close();
  });

  for (const scheme of ['dark', 'light']) {
    check(`every text of the panels can be read, ${scheme}`, async () => {
      const { page, close } = await open({ scheme });
      const low = () => page.evaluate(() => {
        const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        const read = () => [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
          .map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const paint = (color, opacity = 1) => { ctx.globalAlpha = Number(opacity); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); };
        const bad = [];
        for (const el of document.querySelectorAll('#toolbar *, #panel *')) {
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
          if (!own || !el.checkVisibility() || el.closest('[disabled]')) continue;
          const layers = [];
          for (let at = el; at; at = at.parentElement) layers.unshift(getComputedStyle(at));
          paint(matchMedia('(prefers-color-scheme: light)').matches ? '#fff' : '#000');
          for (const s of layers) paint(s.backgroundColor, s.opacity);
          const behind = read();
          paint(layers.at(-1).color, layers.at(-1).opacity);
          const [a, b] = [behind, read()].sort((x, y) => x - y);
          const ratio = (b + 0.05) / (a + 0.05);
          if (ratio < 4.5) bad.push(`${el.className || el.tagName} "${el.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)}`);
        }
        return bad;
      });
      for (const button of ['displayButton', 'qualityButton', 'keysButton']) {
        await page.evaluate((id) => document.getElementById(id)?.click(), button);
        await page.evaluate(() => { for (const d of document.querySelectorAll('#panel details')) d.open = true; });
        await page.waitForTimeout(400);
        await shot(page, `panel-${button}-${scheme}`);
        assert.deepEqual(await low(), [], button);
        await page.keyboard.press('Escape');
      }
      await close();
    });
  }

  check('a window 200 px wide has every button of the toolbar and whole monitor names', async () => {
    const { page, server, close } = await open({ size: { width: 200, height: 420 }, wait: false });
    server.displays[0].name = 'Meeting room window side monitor';
    await page.reload();
    await page.waitForFunction(() => document.getElementById('connection').hidden, null, { timeout: 25000 });
    await page.mouse.move(100, 30);
    await page.waitForTimeout(400);
    await shot(page, 'narrow-bar');
    const bar = await page.evaluate(() => [...document.querySelectorAll('#toolbar button')].filter((b) => b.checkVisibility()).map((b) => { const r = b.getBoundingClientRect(); return { w: r.width, y: r.y }; }));
    assert.ok(bar.length >= 5 && bar.every((b) => b.w >= 28 && b.y === bar[0].y), JSON.stringify(bar));
    await page.evaluate(() => document.getElementById('displayButton').click());
    await page.waitForTimeout(400);
    await shot(page, 'narrow');
    const out = await page.evaluate(() => [...document.querySelectorAll('#toolbar button, .rowTitle')].filter((el) => el.checkVisibility())
      .filter((el) => { const r = el.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || (el.className === 'rowTitle' && el.scrollWidth > el.clientWidth); })
      .map((el) => el.id || el.textContent));
    assert.deepEqual(out, []);
    await close();
  });
}
