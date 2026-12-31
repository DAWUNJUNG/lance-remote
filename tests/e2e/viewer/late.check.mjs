// What is typed around a gap in the link arrives where the person meant it, or not at all and the person is told.
export default function ({ check, open, arrived, connected, assert }) {
  const decode = (bytes) => new TextDecoder().decode(new Uint8Array(bytes.slice(3)));
  /** Keys that went down, text in quotes and clicks, in the order the host got them. */
  const got = async (page) => {
    await arrived(page);
    return (await page.evaluate(() => { const all = window.__wire.slice(window.__read || 0); window.__read = window.__wire.length; return all; }))
      .map((e) => (e.op === 'raw' ? { 2: () => 'click', 7: () => `'${decode(e.bytes)}'` }[e.bytes[0]]?.()
        : e.op === 'down' ? `${e.mods ? `${e.mods}+` : ''}${e.code.replace(/^Key/, '').replace(/^[A-Z]$/, (c) => c.toLowerCase())}` : null))
      .filter(Boolean).join(' ');
  };
  const held = (page) => page.evaluate(() => {
    const down = new Set();
    for (const e of window.__wire) {
      if (e.op === 'down') down.add(e.code);
      if (e.op === 'up') down.delete(e.code);
      if (e.op === 'raw' && e.bytes[0] === 2) down.add('button');
      if (e.op === 'raw' && e.bytes[0] === 3) down.delete('button');
    }
    return [...down].join(' ');
  });
  const told = (page) => page.evaluate(() => !document.getElementById('transferToast').hidden && /typed/.test(document.getElementById('transferToastText').textContent));
  const start = async (options = {}) => {
    const session = await open({ host: { platform: 'windows' }, client: 'windows', expectErrors: true, wait: false, ...options });
    const { page, context } = session;
    await page.addInitScript(() => {
      const Real = window.RTCPeerConnection;
      window.__peers = [];
      window.RTCPeerConnection = class extends Real { constructor(...args) { super(...args); window.__peers.push(this); } };
    });
    await page.reload();
    await connected(page);
    /** What the browser says about the link; the packets go on. */
    const link = (state) => page.evaluate((now) => {
      const pc = window.__peers.findLast((p) => p !== window.__hostPeer && p.connectionState !== 'closed');
      Object.defineProperty(pc, 'connectionState', { configurable: true, get: () => now });
      pc.dispatchEvent(new Event('connectionstatechange'));
      if (now === 'connected') delete pc.connectionState;
    }, state);
    /** The session is given up, the next one works. */
    const next = async () => {
      const offers = session.server.offers.length;
      for (let i = 0; i < 300 && session.server.offers.length === offers; i++) await page.waitForTimeout(50);
      assert.equal(session.server.offers.length, offers + 1);
      await page.waitForFunction(() => window.trViewer.state().phase === 'connected', null, { timeout: 25000 });
      await page.waitForTimeout(200);
    };
    const cdp = options.touch && await context.newCDPSession(page);
    if (cdp) await page.locator('#dockKeyboard').tap();
    else await page.locator('#stage').focus();
    await got(page);
    return {
      ...session, link, next,
      click: () => (cdp ? page.touchscreen.tap(195, 300).then(() => page.waitForTimeout(450)) : page.mouse.click(600, 400)),
      type: (text) => (cdp ? cdp.send('Input.insertText', { text }) : page.keyboard.type(text)),
      enter: () => (cdp ? page.evaluate(() => document.execCommand('insertLineBreak')) : page.keyboard.press('Enter')),
    };
  };
  const phone = { size: { width: 390, height: 844 }, touch: true };
  const say = (text, touch) => (touch ? `'${text}'` : [...text].join(' '));

  for (const [device, options] of [['mouse and keyboard', {}], ['a phone', phone]]) {
    const { touch } = options;
    check(`${device}: text after a click that was not sent stays here, and the person is told at once`, async () => {
      const { page, link, click, type, close } = await start(options);
      await link('disconnected');
      await type('ab');
      await click();
      assert.equal(await told(page), false, 'nothing typed is lost yet');
      await type('cd');
      assert.equal(await told(page), true, 'told only later');
      await link('connected');
      await type('ef');
      assert.equal(await got(page), say('ab', touch), 'only what was meant for the old window');
      await page.waitForTimeout(2200);
      await type('gh');
      assert.equal(await got(page), say('gh', touch), 'after a look at the screen typing works again');
      await link('disconnected');
      await click();
      await link('connected');
      await click();
      await type('ij');
      assert.equal(await got(page), `click ${say('ij', touch)}`, 'a click that arrives settles where the text goes');
      assert.equal(await held(page), '');
      await close();
    });

    check(`${device}: text after a click into a session that was dead stays here`, async () => {
      const { page, link, next, click, type, close } = await start(options);
      await click();
      assert.equal(await got(page), 'click');
      await link('disconnected');
      await type('pw');
      await next();
      assert.equal(await got(page), '');
      assert.equal(await told(page), true);
      await type('more');
      assert.equal(await got(page), '', 'the rest of the word');
      await close();
    });

    check(`${device}: after lost text letters go on, Enter does not`, async () => {
      const { page, link, next, type, enter, close } = await start(options);
      await type('hel');
      await got(page);
      await link('disconnected');
      await type('lo');
      await next();
      assert.equal(await told(page), true);
      assert.equal(await got(page), say('lo', touch));
      await enter();
      await type('x');
      assert.equal(await got(page), '', 'half a message');
      await page.waitForTimeout(2200);
      await enter();
      assert.equal(await got(page), 'Enter');
      await type('hel');
      await got(page);
      await link('disconnected');
      await type('lo');
      await enter();
      await type('x');
      await next();
      assert.equal(await got(page), '', 'Enter had waited with it');
      await close();
    });
  }

  check('a link that comes back by itself delivers all of it, with its modifiers', async () => {
    const { page, link, close } = await start();
    await page.keyboard.down('Shift');
    await page.keyboard.press('KeyA');
    await link('disconnected');
    await page.keyboard.press('KeyB');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Enter');
    await link('connected');
    assert.equal(await got(page), '1+ShiftLeft 1+a 1+b Enter');
    assert.equal(await told(page), false);
    assert.equal(await held(page), '');
    await close();
  });

  for (const end of ['given up', 'closed by the host']) {
    check(`Ctrl held across a session ${end}: nothing comes as a plain letter, nothing stays down`, async () => {
      const { page, link, next, close } = await start();
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyB');
      await got(page);
      if (end === 'given up') await link('disconnected');
      else await page.evaluate(() => window.__hostPeer.close());
      await page.waitForTimeout(300);
      await page.evaluate(() => { window.__wire.length = window.__read = 0; });
      await page.keyboard.press('KeyI');
      await next();
      await page.waitForTimeout(2200);
      await page.keyboard.press('KeyU');
      await page.keyboard.up('Control');
      assert.match(await got(page), /^(2\+ControlLeft( 2\+i)? ?)?(2\+ControlLeft )?2\+u$/);
      await page.keyboard.press('KeyA');
      assert.equal(await got(page), 'a');
      assert.equal(await held(page), '');
      await close();
    });
  }

  const shell = { native: { kind: 'desktop', clientPlatform: 'windows', settings: { keymap: 'smart', capsHangul: false } } };
  const slowPaste = (page) => Promise.all([
    page.route('**/api/clipboard', async (route) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await route.continue(); }),
    page.evaluate(() => { window.__clipboard = 'copied since'; }),
  ]);

  check('a slow paste and what was typed after it survive the loss of the focus', async () => {
    for (const leave of [
      (page) => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
      (page) => page.evaluate(() => document.getElementById('stage').blur()),
      (page) => page.evaluate(() => window.trViewer.releaseAll()),
      (page) => page.evaluate(() => document.getElementById('displayButton').click()),
    ]) {
      const { page, close } = await start(shell);
      await slowPaste(page);
      const key = (type, code, flags = {}) => page.evaluate((e) => window.trViewer.nativeKey(e), { type, code, key: code.slice(-1).toLowerCase(), ...flags });
      await key('keydown', 'ControlLeft', { ctrlKey: true });
      await key('keydown', 'KeyV', { ctrlKey: true });
      await key('keyup', 'KeyV', { ctrlKey: true });
      await key('keyup', 'ControlLeft');
      for (const code of ['KeyA', 'KeyB']) { await key('keydown', code); await key('keyup', code); }
      await key('keydown', 'KeyC');
      await leave(page);
      assert.equal(await got(page), '2+ControlLeft', 'the paste is not slow');
      await page.waitForTimeout(2200);
      assert.equal(await got(page), '2+v a b c', String(leave));
      assert.equal(await held(page), '');
      await close();
    }
  });

  check('a paste that the end of its session took along takes what follows with it, and says so', async () => {
    const { page, next, close } = await start(shell);
    await slowPaste(page);
    await page.evaluate(() => window.trViewer.chord(['ControlLeft', 'KeyV']));
    await page.keyboard.press('KeyA');
    await page.evaluate(() => window.__hostPeer.close());
    await next();
    await page.waitForTimeout(500);
    assert.equal(await got(page), '');
    assert.equal(await told(page), true);
    await close();
  });

  check('letters and a click that went into a dead session are not taken for delivered', async () => {
    const { page, link, next, click, type, close } = await start();
    await type('ab');
    await click();
    await link('disconnected');
    await next();
    assert.equal(await told(page), true);
    await close();
  });

  check('nine seconds without a link while a keyboard types: what is missing is not missing without a word', async () => {
    const link = {};
    const { page, type, close } = await start({ host: { platform: 'windows', link } });
    await type('ok');
    assert.equal(await got(page), 'o k');
    await page.waitForTimeout(6200);
    link.down = true;
    setTimeout(() => { link.down = false; }, 9000);
    let toast = false;
    const letters = 'abcdefghijklmnopqrstuvwxyz'.repeat(6);
    for (const letter of letters) { await type(letter); await page.waitForTimeout(60); toast ||= await told(page); }
    await connected(page);
    await page.waitForTimeout(1500);
    toast ||= await told(page);
    const came = (await got(page)).replace(/ /g, '');
    assert.ok(came.length < letters.length, 'the link was never away');
    assert.equal(toast, true, `${came.length} of ${letters.length} letters came, and nobody was told`);
    assert.ok(!came || letters.endsWith(came), `out of order or with a hole: ${came}`);
    await close();
  });

  check('typing while a card covers the screen is not taken for delivered', async () => {
    const { page, server, close } = await start();
    server.offerStatus = 503;
    await page.evaluate(() => window.__hostPeer.close());
    await page.waitForFunction(() => !document.getElementById('connection').hidden, null, { timeout: 25000 });
    await page.locator('#stage').focus();
    await page.keyboard.type('ab');
    assert.equal(await told(page), true);
    await close();
  });
}
