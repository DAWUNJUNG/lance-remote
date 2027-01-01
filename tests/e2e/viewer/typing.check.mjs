// Text typed on a phone, through Blink's own composition events.
export default function ({ check, open, arrived, shot, connected, assert }) {
  const phone = { width: 390, height: 844 };
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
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
    await page.waitForTimeout(450); // sooner, a tap on that spot is the second of a double tap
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

  check('what is typed can be read and corrected above the keys, and still goes out at once', async () => {
    const { page, compose, commit, close } = await start({ locale: 'ko-KR' });
    const field = page.locator('#softKeyboard');
    const hint = page.locator('#typedHint');
    const box = (id) => page.locator(id).boundingBox();
    assert.equal(await hint.isVisible(), true);
    await shot(page, 'typed-empty');
    for (const text of ['ㅎ', '하', '한', '한ㄱ', '한그', '한글']) await compose(text);
    assert.equal(await hint.isVisible(), false);
    assert.equal(await typed(page), "'한'", 'the finished syllable is already there');
    await commit('한글');
    await commit(' test');
    assert.equal(await typed(page), "'글' ' test'");
    assert.equal(await field.evaluate((node) => node.value.replaceAll('\u200b', '')), '한글 test');
    const [line, keys, dock] = [await box('#softKeyboard'), await box('#keyBar'), await box('#mouseDock')];
    assert.ok(line.height >= 44 && line.width === 390, JSON.stringify(line));
    assert.ok(line.y + line.height <= keys.y + 1 && dock.y + dock.height <= line.y + 1, JSON.stringify({ dock, line, keys }));
    await shot(page, 'typed-line');
    // A letter put in the middle: the computer gets the rest again after it.
    await field.evaluate((node) => node.setSelectionRange(node.value.length - 2, node.value.length - 2));
    await commit('x');
    assert.equal(await typed(page), "Backspace Backspace 'xst'");
    // The caret before everything, where only the invisible spacer is.
    await field.evaluate((node) => node.setSelectionRange(3, 3));
    await commit('a');
    assert.equal(await typed(page), `${'Backspace '.repeat(8)}'a한글 texst'`);
    await page.locator('.keyBarHide').tap();
    assert.equal(await field.evaluate((node) => getComputedStyle(node).opacity), '0');
    // Off: as before, only the unfinished syllable shows.
    await page.evaluate(() => window.trViewer.setSettings({ typedText: false }));
    await page.locator('#dockKeyboard').tap();
    assert.equal(await field.evaluate((node) => getComputedStyle(node).opacity), '0');
    await compose('가');
    assert.equal(await page.locator('#heldText').isVisible(), true);
    await page.evaluate(() => window.trViewer.setSettings({ typedText: true }));
    assert.equal(await field.evaluate((node) => getComputedStyle(node).opacity), '1');
    await close();
  });

  check('a long text is corrected in the middle where it was touched, and the caret never gets lost in the spacer', async () => {
    const { page, commit, close } = await start();
    const field = page.locator('#softKeyboard');
    await commit('a'.repeat(250));
    await typed(page);
    await field.evaluate((node) => node.setSelectionRange(node.value.length - 2, node.value.length - 2));
    for (const word of ['one ', 'two ', 'three']) await commit(word);
    assert.match(await typed(page), /'threeaa'$/, 'past the limit of the field the rest still comes after it');
    // A keyboard that puts its caret back in front of the spacer after everything was deleted.
    await field.evaluate((node) => { node.select(); document.execCommand('delete'); });
    await typed(page);
    await field.evaluate((node) => node.setSelectionRange(0, 0));
    await page.waitForTimeout(100);
    await page.evaluate(() => document.execCommand('delete'));
    assert.equal(await typed(page), 'Backspace');
    await close();
  });

  check('Korean on an iPhone, which reports no composition, waits a moment and corrects', async () => {
    const { page, commit, held, close } = await start({
      agent: IPHONE,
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
    assert.equal(await page.evaluate(() => document.getElementById('softKeyboard').value.replace(/^\u200b+/, '')), 'ㄱ');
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

  const row = { kind: 'android', clientPlatform: 'android', ownsKeyRow: true, settings: { keymap: 'smart', capsHangul: false } };
  /** Counts how often the field lost the keyboard and how often the page wrote it, which breaks up the next word. */
  const watch = (page) => page.evaluate(() => {
    const field = document.getElementById('softKeyboard');
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    window.__writes = window.__blurs = 0;
    Object.defineProperty(field, 'value', { configurable: true, get, set(value) { window.__writes++; set.call(this, value); } });
    field.addEventListener('blur', () => { window.__blurs++; });
  });
  const up = (page) => page.evaluate(() => document.activeElement.id === 'softKeyboard' && document.activeElement.inputMode !== 'none' && !document.getElementById('keyBar').hidden);
  const drop = async (page) => {
    await page.evaluate(() => { window.__frames = 0; document.getElementById('screen').addEventListener('playing', () => { window.__frames++; }); window.__hostPeer.close(); });
    await page.waitForFunction(() => window.trViewer.state().phase === 'connecting', null, { polling: 20 });
  };
  const back = async (page) => {
    await page.waitForFunction(() => window.trViewer.state().phase === 'connected' && window.__frames > 0, null, { timeout: 25000 });
    await connected(page);
    await page.waitForTimeout(300);
  };

  for (const [device, agent] of [['an Android phone', undefined], ['an iPhone', IPHONE]]) {
    check(`a drop while typing on ${device} costs neither the keyboard nor a letter`, async () => {
      const { page, commit, compose, close } = await start({ agent, expectErrors: true });
      await watch(page);
      await commit('one ');
      assert.equal(await typed(page), "'one '");
      await drop(page);
      await commit('two');
      await page.evaluate(() => document.execCommand('insertLineBreak'));
      await compose('ㅎ');
      await compose('하');
      await back(page);
      assert.equal(await up(page), true, 'the keyboard is gone');
      assert.equal(await page.evaluate(() => window.__blurs), 0);
      await compose('한');
      await commit('한');
      assert.equal(await typed(page), "'two' Enter '한'");
      await page.touchscreen.tap(195, 300);
      await page.waitForTimeout(500);
      assert.equal(await typed(page), 'click', 'an ordinary tap still clicks');
      await close();
    });

    check(`what was typed on ${device} into a long outage is not sent late, and the person hears of it`, async () => {
      const { page, server, commit, close } = await start({ agent, expectErrors: true, host: { platform: 'windows' } });
      await page.evaluate(() => {
        const later = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => later(fn, ms === 8000 ? 400 : ms, ...rest);
      });
      server.offerStatus = 503;
      await drop(page);
      await commit('lost');
      await page.waitForTimeout(900);
      const told = page.waitForFunction(() => !document.getElementById('transferToast').hidden && /typed/.test(document.getElementById('transferToastText').textContent), null, { polling: 20, timeout: 25000 });
      server.offerStatus = 0;
      await told;
      await back(page);
      assert.equal(await typed(page), '');
      assert.equal(await up(page), true);
      await commit('next');
      assert.equal(await typed(page), "'next'");
      await close();
    });

    check(`a tap meant for the keyboard of ${device} that went by itself brings it back and clicks nothing`, async () => {
      const { page, commit, close } = await start({ agent });
      const tap = async () => { await page.touchscreen.tap(195, 700); await page.waitForTimeout(400); };
      await page.evaluate(() => HTMLElement.prototype.focus.call(document.getElementById('stage')));
      // The first lands on the picture, where the keys were; the next on the mouse, which has moved there meanwhile.
      for (let i = 0; i < 3; i++) { await page.touchscreen.tap(195, 700); await page.waitForTimeout(80); }
      await page.waitForTimeout(400);
      assert.equal(await typed(page), '', 'the tap was a click');
      assert.equal(await up(page), true);
      await page.waitForTimeout(400);
      await page.evaluate(() => HTMLElement.prototype.focus.call(document.getElementById('stage')));
      await page.waitForTimeout(300);
      await page.locator('.mouseRight').tap();
      await page.waitForTimeout(400);
      assert.equal(await typed(page), '', 'the tap was a click of the mouse buttons');
      assert.equal(await up(page), true);
      await page.waitForTimeout(400);
      await page.reload();
      await connected(page);
      await tap();
      assert.equal(await typed(page), '', 'the tap was a click after the page had loaded again');
      assert.equal(await up(page), true);
      await commit('on');
      assert.equal(await typed(page), "'on'");
      await page.locator('.keyBarHide').tap();
      await page.waitForTimeout(400);
      await tap();
      assert.equal(await typed(page), 'click', 'closed by hand, a tap is a click');
      await close();
    });

    check(`Backspace on text that ${device} did not type leaves the keyboard alone`, async () => {
      const { page, compose, commit, close } = await start({ agent });
      const erase = (n = 1) => page.evaluate((times) => { for (let i = 0; i < times; i++) document.execCommand('delete'); }, n);
      const field = () => page.evaluate(() => document.getElementById('softKeyboard').value);
      await watch(page);
      const before = (await field()).length;
      await erase();
      assert.equal(await typed(page), 'Backspace');
      assert.equal((await field()).length, before - 1, 'the keyboard believes in a deletion that the page refused');
      for (const text of ['ㅎ', '하', '한', '한ㄱ', '한그', '한글']) await compose(text);
      await commit('한글');
      await commit(' ');
      assert.equal((await typed(page)).replace(/' '|'/g, ''), '한글 ');
      await erase(4);
      assert.equal(await typed(page), 'Backspace Backspace Backspace Backspace');
      assert.equal(await page.evaluate(() => window.__writes), 0, 'the page wrote the field');
      // Held down for longer than there is anything in the field.
      await erase(260);
      assert.equal((await typed(page)).split(' ').length, 260);
      for (const text of ['ㅎ', '하', '한']) await compose(text);
      await commit('한');
      assert.equal(await typed(page), "'한'");
      await close();
    });
  }

  check('letters that went into a link nobody knew was dead are not taken for delivered', async () => {
    const { page, commit, close } = await start({ expectErrors: true });
    await page.addInitScript(() => {
      const Real = window.RTCPeerConnection;
      window.__peers = [];
      window.RTCPeerConnection = class extends Real { constructor(...args) { super(...args); window.__peers.push(this); } };
    });
    await page.reload();
    await connected(page);
    await page.locator('#dockKeyboard').tap();
    const link = (state) => page.evaluate((now) => {
      const pc = window.__peers.find((p) => p !== window.__hostPeer && p.connectionState !== 'closed');
      Object.defineProperty(pc, 'connectionState', { configurable: true, get: () => now });
      pc.dispatchEvent(new Event('connectionstatechange'));
      if (now === 'connected') delete pc.connectionState;
    }, state);
    const toast = () => page.evaluate(() => (document.getElementById('transferToast').hidden ? '' : document.getElementById('transferToastText').textContent));
    await commit('a');
    await link('disconnected');
    await commit('b');
    assert.equal(await typed(page), "'a'", 'sent into a link that is down');
    await link('connected');
    assert.equal(await typed(page), "'b'");
    assert.equal(await toast(), '', 'the link came back by itself: nothing was lost');
    await commit('c');
    await link('disconnected');
    await page.waitForFunction(() => /typed/.test(document.getElementById('transferToastText').textContent) && !document.getElementById('transferToast').hidden, null, { timeout: 25000 });
    assert.equal(await up(page), true);
    await close();
  });

  check('in the app the keyboard comes back by itself after the page has loaded again', async () => {
    const { page, commit, close } = await start({ native: row });
    await page.addInitScript(() => { window.trNative.showKeyboard = () => { window.__asked = true; }; });
    await page.reload();
    await connected(page);
    assert.equal(await up(page), true);
    assert.equal(await page.evaluate(() => window.__asked), true);
    await commit('on');
    assert.equal(await typed(page), "'on'");
    await close();
  });

  check('a locked modifier stays down through keys and letters until it is let go', async () => {
    const { page, compose, commit, close } = await start({ host: { platform: 'windows' }, native: row });
    const call = (name, ...args) => page.evaluate(([n, a]) => window.trViewer[n](...a), [name, args]);
    const wire = async () => {
      await arrived(page);
      return page.evaluate(() => window.__wire.splice(0).filter((e) => e.op !== 'raw').map((e) => `${e.op === 'down' ? '+' : '-'}${e.code}`).join(' '));
    };
    const tab = () => page.evaluate(() => { for (const type of ['keydown', 'keyup']) window.trViewer.nativeKey({ type, code: 'Tab' }); });
    await call('toggleModifier', 'AltLeft');
    await call('toggleModifier', 'AltLeft', true);
    for (let i = 0; i < 3; i++) await tab();
    await call('chord', ['Tab']);
    assert.equal(await wire(), '+AltLeft +Tab -Tab +Tab -Tab +Tab -Tab +Tab -Tab');
    await call('toggleModifier', 'ShiftLeft');
    await tab();
    assert.equal(await wire(), '+ShiftLeft +Tab -ShiftLeft -Tab', 'one that was tapped once goes, the locked one stays');
    await compose('f');
    assert.equal(await wire(), '+KeyF -KeyF');
    await call('toggleModifier', 'AltLeft');
    assert.equal(await wire(), '-AltLeft');
    await close();
  });

  check('a modifier tapped once is used up by a click, a drag or a scroll, and goes with the row', async () => {
    const { page, context, close } = await start({ host: { platform: 'windows' } });
    const cdp = await context.newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const events = async () => {
      await arrived(page);
      return (await page.evaluate(() => window.__wire.splice(0))).map((e) => (e.op === 'raw' ? { 2: '+button', 3: '-button', 4: 'wheel' }[e.bytes[0]] : `${e.op === 'down' ? '+' : '-'}${e.code}`))
        .filter((e, i, all) => e && (e !== 'wheel' || all[i - 1] !== 'wheel')).join(' ');
    };
    const ctrl = () => page.locator('#keyBar button', { hasText: 'Ctrl' }).first().tap();
    const tap = async () => { await page.touchscreen.tap(195, 300); await page.waitForTimeout(500); };
    await ctrl();
    await tap();
    await tap();
    assert.equal(await events(), '+ControlLeft +button -button -ControlLeft +button -button');
    await ctrl();
    await touch('touchStart', [{ x: 195, y: 300 }]);
    await page.waitForTimeout(600);
    for (let i = 1; i < 6; i++) await touch('touchMove', [{ x: 195 + i * 10, y: 300 }]);
    await touch('touchEnd', []);
    await page.waitForTimeout(300);
    assert.equal(await events(), '+ControlLeft +button -button -ControlLeft');
    await ctrl();
    const pair = (y) => [{ x: 160, y, id: 1 }, { x: 230, y, id: 2 }];
    await touch('touchStart', pair(200));
    for (let i = 1; i < 9; i++) { await touch('touchMove', pair(200 + i * 12)); await page.waitForTimeout(16); }
    await touch('touchEnd', []);
    await page.waitForTimeout(3000);
    assert.equal(await events(), '+ControlLeft wheel -ControlLeft', 'one turn of the wheel, to its end');
    await ctrl();
    await page.locator('.keyBarHide').tap();
    assert.equal(await events(), '+ControlLeft -ControlLeft', 'the row is gone and Ctrl is not');
    await close();
  });

  check('pressing the switch key of the panel again goes on to the next window', async () => {
    const { page, close } = await start({ host: { platform: 'windows' } });
    const events = async () => {
      await arrived(page);
      return page.evaluate(() => window.__wire.splice(0).filter((e) => e.op !== 'raw').map((e) => `${e.op === 'down' ? '+' : '-'}${e.code}`).join(' '));
    };
    await page.evaluate(() => document.getElementById('keysButton').click());
    await page.waitForTimeout(450);
    const key = page.locator('[data-combo=app-switch]');
    await key.tap();
    await page.waitForTimeout(250);
    await key.tap();
    assert.equal(await events(), '+AltLeft +Tab -Tab +Tab -Tab');
    await page.waitForFunction(() => !document.getElementById('panel').open);
    assert.equal(await events(), '-AltLeft', 'the window is picked when the presses stop');
    await close();
  });

  check('a finger that slips a little still taps', async () => {
    for (const mode of ['mouse', 'direct']) {
      const { page, context, close } = await start({ storage: { 'tailremote.display.d1': JSON.stringify({ touch: mode }) } });
      const cdp = await context.newCDPSession(page);
      const slip = async (by) => {
        // All at once: on a busy machine a finger that waits for each answer is held still long enough to drag.
        const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
        await Promise.all([
          touch('touchStart', { x: 195, y: 300 }),
          ...Array.from({ length: by }, (_, i) => touch('touchMove', { x: 196 + i, y: 300 })),
          touch('touchEnd'),
        ]);
        await page.waitForTimeout(500);
        return typed(page);
      };
      assert.equal(await slip(3), 'click', mode);
      assert.equal(await slip(7), 'click', mode);
      assert.equal(await slip(20), '', mode);
      await close();
    }
  });
}
