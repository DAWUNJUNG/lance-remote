// Text typed on a phone, through Blink's own composition events.
export default function ({ check, open, arrived, shot, assert }) {
  const phone = { width: 390, height: 844 };
  const decode = (bytes) => new TextDecoder().decode(new Uint8Array(bytes.slice(3)));
  /** Text in quotes, keys by name, in the order the host got them. */
  const typed = async (page) => {
    await arrived(page);
    return (await page.evaluate(() => window.__wire.splice(0)))
      .map((e) => (e.op === 'raw' ? (e.bytes[0] === 7 ? `'${decode(e.bytes)}'` : e.bytes[0] === 2 ? 'click' : null) : e.op === 'down' ? (e.mods ? `${e.mods}+${e.code}` : e.code) : null))
      .filter(Boolean).join(' ');
  };
  const start = async (options = {}) => {
    const session = await open({ size: phone, touch: true, host: { platform: 'macos' }, ...options });
    const { page, context } = session;
    const cdp = await context.newCDPSession(page);
    await page.locator('#dockKeyboard').tap();
    await typed(page);
    return {
      ...session,
      compose: (text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }),
      commit: (text) => cdp.send('Input.insertText', { text }),
      held: () => page.evaluate(() => { const n = document.getElementById('heldText'); return n.hidden ? '' : n.textContent; }),
    };
  };

  check('Korean on a phone reaches the host syllable by syllable', async () => {
    const { page, compose, commit, held, close } = await start();
    for (const text of ['ㅇ', '아', '안', '안ㄴ', '안녀']) await compose(text);
    assert.equal(await typed(page), "'안'");
    assert.equal(await held(), '녀');
    await compose('안녕');
    await page.waitForTimeout(700);
    assert.equal(await typed(page), '', 'a reported composition must not time out');
    assert.equal(await held(), '녕');
    await shot(page, 'phone-composing');
    await commit('안녕');
    assert.equal(await typed(page), "'녕'");
    assert.equal(await held(), '');
    await commit(' ');
    assert.equal(await typed(page), "' '");
    await close();
  });

  check('Korean on an iPhone, which reports no composition, waits a moment and corrects', async () => {
    const { page, commit, held, close } = await start({
      agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    // The moment passes when the check says so, not when a busy machine lets it.
    await page.evaluate((moment) => {
      const { setTimeout: later, clearTimeout: never } = window;
      let waiting = null;
      window.setTimeout = (fn, ms, ...args) => { if (ms !== moment) return later(fn, ms, ...args); waiting = fn; return 'moment'; };
      window.clearTimeout = (id) => { if (id === 'moment') waiting = null; else never(id); };
      window.__moment = () => { const fn = waiting; waiting = null; fn(); };
    }, 300);
    const moment = () => page.evaluate(() => window.__moment());
    // iOS deletes the syllable and inserts the longer one.
    const replace = async (text) => { await page.evaluate(() => document.execCommand('delete')); await commit(text); };
    await commit('ㅎ');
    await replace('하');
    await replace('한');
    assert.equal(await held(), '한');
    assert.equal(await typed(page), '');
    await moment();
    assert.equal(await typed(page), "'한'");
    await replace('하');
    await commit('나');
    assert.equal(await typed(page), "Backspace '하'");
    await moment();
    assert.equal(await typed(page), "'나'");
    await close();
  });

  check('a key, a click or closing the keyboard first hands over the syllable', async () => {
    const { page, compose, held, close } = await start();
    await compose('가');
    await page.locator('#keyBar button', { hasText: 'Tab' }).tap();
    assert.equal(await typed(page), "'가' Tab");
    assert.equal(await held(), '');
    await compose('나');
    assert.equal(await typed(page), '', 'typing goes on in the same field');
    await page.locator('#keyBar button', { hasText: '⌘V' }).tap();
    assert.match(await typed(page), /^'나' 8\+MetaLeft 8\+KeyV$/);
    await compose('다');
    await page.touchscreen.tap(195, 300);
    await page.waitForTimeout(500);
    assert.equal(await typed(page), "'다' click");
    await compose('라');
    await page.locator('.keyBarHide').tap();
    assert.equal(await typed(page), "'라'");
    assert.equal(await page.locator('#keyBar').isVisible(), false);
    await close();
  });

  check('Latin words echo letter by letter, a replaced word is corrected, Backspace works', async () => {
    const { page, compose, commit, close } = await start();
    for (const text of ['t', 'te', 'teh']) await compose(text);
    assert.equal(await typed(page), "'t' 'e' 'h'");
    await commit('the');
    assert.equal(await typed(page), "Backspace Backspace 'he'");
    const erase = () => page.evaluate(() => document.execCommand('delete'));
    for (let i = 0; i < 4; i++) await erase();
    assert.equal(await typed(page), 'Backspace Backspace Backspace Backspace');
    await commit('a');
    await page.evaluate(() => document.execCommand('insertLineBreak'));
    await commit('b');
    assert.equal(await typed(page), "'a' Enter 'b'");
    await close();
  });

  check('a latched modifier makes a shortcut even inside a composition', async () => {
    const { page, compose, close } = await start();
    await page.locator('#keyBar button', { hasText: '⌘' }).first().tap();
    await compose('c');
    assert.equal(await typed(page), '8+MetaLeft 8+KeyC');
    await compose('d');
    assert.equal(await typed(page), "'d'");
    await close();
  });

  check('Backspace as a key takes from the field, which the page leaves alone', async () => {
    const { page, compose, commit, close } = await start();
    for (const text of ['ㄱ', ' ', '가', ' ']) await commit(text);
    await typed(page);
    // A keyboard keeps its own idea of the text: a page that writes the field breaks up the next word.
    await page.evaluate(() => {
      const field = document.getElementById('softKeyboard');
      const { get, set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
      window.__writes = 0;
      Object.defineProperty(field, 'value', { get, set(value) { window.__writes++; set.call(this, value); } });
    });
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
    assert.equal(await typed(page), 'Backspace Backspace Backspace');
    assert.equal(await page.evaluate(() => document.getElementById('softKeyboard').value), '\u200bㄱ');
    for (const text of ['ㅇ', '아', '안', '안ㄴ', '안녀', '안녕']) await compose(text);
    await commit('안녕');
    assert.equal(await typed(page), "'안' '녕'");
    assert.equal(await page.evaluate(() => window.__writes), 0);
    // Held down past the start of the text it goes on at the host, and is let go there.
    for (let i = 0; i < 5; i++) await page.keyboard.down('Backspace');
    await page.keyboard.up('Backspace');
    await page.waitForTimeout(100);
    const wire = await page.evaluate(() => window.__wire.splice(0).map((e) => e.op));
    assert.equal(wire.filter((op) => op !== 'up').length, 5);
    assert.equal(wire.at(-1), 'up');
    await close();
  });

  check('a latched modifier and a Korean letter make the shortcut of that key', async () => {
    const { page, compose, commit, close } = await start({ host: { platform: 'windows' } });
    const latch = (label) => page.locator('#keyBar button', { hasText: label }).first().tap();
    for (const [letter, code] of [['ㅊ', 'KeyC'], ['ㅍ', 'KeyV'], ['ㅃ', 'KeyQ']]) {
      await latch('Ctrl');
      await compose(letter);
      assert.equal(await typed(page), `2+ControlLeft 2+${code}`);
      await commit(letter);
      await typed(page);
    }
    await compose('ㅊ');
    await commit('ㅊ');
    assert.equal(await typed(page), "'ㅊ'");
    await close();
  });

  for (const platform of ['windows', 'macos']) {
    check(`the key row of the app sends to a ${platform} host what it says`, async () => {
      const { page, compose, commit, held, close } = await start({ host: { platform }, native: { kind: 'android', clientPlatform: 'android', ownsKeyRow: true, settings: { keymap: 'smart', capsHangul: false } } });
      await page.evaluate(() => {
        window.__latched = [];
        window.trNative.modifiers = (codes) => { window.__latched.push(codes.join('+')); throw new Error('a shell may fail'); };
      });
      const call = (name, arg) => page.evaluate(([n, a]) => window.trViewer[n](a), [name, arg]);
      const latched = () => page.evaluate(() => window.__latched.splice(0));
      const ups = async () => {
        await arrived(page);
        return page.evaluate(() => window.__wire.filter((e) => e.op === 'up').map((e) => e.code).join(' '));
      };
      const main = platform === 'macos' ? 'MetaLeft' : 'ControlLeft';
      const bit = platform === 'macos' ? 8 : 2;

      await compose('가');
      await call('chord', ['KeyS', main]);
      assert.equal(await typed(page), `'가' ${bit}+${main} ${bit}+KeyS`, 'not remapped, the syllable first');
      assert.equal(await held(), '');
      await compose('나');
      await commit('나');
      assert.equal(await typed(page), "'나'", 'typing goes on');

      await call('toggleModifier', 'ControlLeft');
      assert.deepEqual(await latched(), ['ControlLeft']);
      await compose('c');
      assert.equal(await ups(), 'KeyC ControlLeft');
      assert.equal(await typed(page), '2+ControlLeft 2+KeyC');
      assert.deepEqual(await latched(), ['']);
      await commit('c');
      await typed(page);

      await call('toggleModifier', 'MetaLeft');
      await call('chord', ['MetaLeft', 'KeyE']);
      assert.equal(await ups(), 'KeyE MetaLeft', 'never a lone Win, which opens the Start menu');
      assert.equal(await typed(page), '8+MetaLeft 8+KeyE');
      await call('toggleModifier', 'ShiftLeft');
      await call('chord', ['Tab']);
      assert.equal(await typed(page), '1+ShiftLeft 1+Tab');
      await call('toggleModifier', 'ShiftLeft');
      await page.evaluate(() => { for (const type of ['keydown', 'keyup']) window.trViewer.nativeKey({ type, code: 'Enter' }); });
      assert.equal(await ups(), 'ShiftLeft Enter');
      assert.equal(await typed(page), '1+ShiftLeft 1+Enter');
      await call('toggleModifier', 'AltLeft');
      await call('toggleModifier', 'AltLeft');
      assert.deepEqual((await latched()).slice(-2), ['AltLeft', '']);
      await typed(page);

      for (const bad of [null, 'KeyA', [], [1], ['nope'], ['KeyA', null]]) await call('chord', bad);
      for (const bad of [null, 1, 'KeyA', 'constructor', {}]) await call('toggleModifier', bad);
      assert.equal(await typed(page), '');
      assert.deepEqual(await latched(), []);
      await close();
    });
  }

  check('copy and paste from the key row of the app carry the clipboard', async () => {
    const { page, close } = await start({ host: { platform: 'windows' }, native: { kind: 'android', clientPlatform: 'android', ownsKeyRow: true, settings: { keymap: 'smart', capsHangul: false } } });
    const requests = [];
    page.on('request', (r) => { if (r.url().includes('/api/clipboard')) requests.push({ session: r.headers()['x-tailremote-session'], body: r.postDataJSON() }); });
    await page.evaluate(() => window.trViewer.chord(['ControlLeft', 'KeyV']));
    await page.waitForTimeout(500);
    assert.equal(await typed(page), '2+ControlLeft 2+KeyV');
    assert.ok(requests.some((r) => r.body?.text), 'the clipboard stayed behind');
    // A picture goes as a file
    await page.evaluate(() => {
      navigator.clipboard.read = async () => [{ types: ['image/png'], getType: async () => new Blob(['picture'], { type: 'image/png' }) }];
      window.trViewer.chord(['ControlLeft', 'KeyV']);
    });
    await page.waitForTimeout(500);
    assert.ok(requests.some((r) => r.body?.files), 'the picture stayed behind');
    // Several desktops of one Linux host have a clipboard each
    assert.deepEqual([...new Set(requests.map((r) => typeof r.session))], ['string'], 'a request does not say whose clipboard it means');
    await close();
  });
}
