export default function ({ check, open, wire, assert }) {
  check('mac viewer, Windows host: shortcuts arrive as their Windows equivalents', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'macos' });
    await page.locator('#stage').focus();
    await page.keyboard.press('Meta+z');
    assert.equal(await wire(page), '+ControlLeft:2 +KeyZ:2 -KeyZ:2 -ControlLeft:0');
    await page.keyboard.press('Meta+q');
    assert.equal(await wire(page), '+AltLeft:4 +F4:4 -F4:4 -AltLeft:0');
    await page.keyboard.press('Meta+ArrowLeft');
    assert.equal(await wire(page), '+Home:0 -Home:0');
    await page.keyboard.press('Control+Space');
    assert.equal(await wire(page), '+Lang1:0 -Lang1:0');
    await page.keyboard.down('Meta');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await wire(page), '+AltLeft:4 +Tab:4 -Tab:4 +Tab:4 -Tab:4');
    await page.keyboard.up('Meta');
    assert.equal(await wire(page), '-AltLeft:0');
    await close();
  });

  check('mac viewer: a paste into Windows is Ctrl+V and leaves nothing held', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'macos' });
    await page.locator('#stage').focus();
    await page.keyboard.press('Meta+v');
    await page.waitForTimeout(1500);
    const log = await wire(page);
    assert.match(log, /\+ControlLeft:2 \+KeyV:2 -KeyV:2 -ControlLeft:0$/);
    await page.keyboard.press('a');
    assert.equal(await wire(page), '+KeyA:0 -KeyA:0');
    await close();
  });

  check('Windows viewer, Mac host: shortcuts arrive as their Mac equivalents', async () => {
    const { page, close } = await open({ host: { platform: 'macos' }, client: 'windows' });
    await page.locator('#stage').focus();
    await page.keyboard.press('Control+z');
    assert.equal(await wire(page), '+MetaLeft:8 +KeyZ:8 -KeyZ:8 -MetaLeft:0');
    await page.keyboard.press('Control+y');
    assert.equal(await wire(page), '+MetaLeft:8 +ShiftLeft:9 +KeyZ:9 -KeyZ:9 -ShiftLeft:8 -MetaLeft:0');
    await page.keyboard.press('Alt+F4');
    assert.equal(await wire(page), '+MetaLeft:8 +KeyQ:8 -KeyQ:8 -MetaLeft:0');
    await close();
  });

  check('Windows viewer, Mac host: AltGr never becomes a Cmd chord', async () => {
    const { page, close } = await open({ host: { platform: 'macos' }, client: 'windows' });
    await page.evaluate(() => {
      const stage = document.getElementById('stage');
      stage.focus();
      const send = (type, init) => stage.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }));
      send('keydown', { code: 'ControlLeft', key: 'Control', ctrlKey: true });
      send('keydown', { code: 'AltRight', key: 'AltGraph', ctrlKey: true, altKey: true });
      send('keydown', { code: 'KeyQ', key: '@', ctrlKey: true, altKey: true });
      send('keyup', { code: 'KeyQ', key: '@', ctrlKey: true, altKey: true });
      send('keyup', { code: 'ControlLeft', key: 'Control', altKey: true });
      send('keyup', { code: 'AltRight', key: 'AltGraph' });
    });
    const log = await wire(page);
    assert.doesNotMatch(log, /Meta|Control/);
    assert.equal(log, '+AltRight:4 +KeyQ:4 -KeyQ:4 -AltRight:0');
    await close();
  });

  check('CapsLock pressed once in a desktop app is pressed once on the host', async () => {
    for (const [clientPlatform, platform, capsHangul, sent] of [
      ['macos', 'windows', false, '+CapsLock:16 -CapsLock:16'], ['macos', 'linux', true, '+Lang1:0 -Lang1:0'],
      ['macos', 'macos', true, '+HangulMode:0 -HangulMode:0'], ['windows', 'macos', true, '+HangulMode:0 -HangulMode:0'],
    ]) {
      const { page, close } = await open({ host: { platform }, native: { kind: 'desktop', clientPlatform, settings: { keymap: 'smart', capsHangul } } });
      await wire(page);
      await page.evaluate(() => { for (const type of ['keydown', 'keyup']) window.trViewer.nativeKey({ type, code: 'CapsLock', capsLock: true }); });
      assert.equal(await wire(page), sent, `${clientPlatform} -> ${platform}`);
      await close();
    }
  });

  check('a Mac host is told whether CapsLock is on, however the desktop app knows it', async () => {
    // What the key helpers report with: the press, its release, the next key. Twice: on, then off.
    for (const [clientPlatform, reports] of Object.entries({
      macos: [[1, 1, 1], [0, 0, 0]], windows: [[0, 0, 0], [0, 0, 0]], linux: [[0, 1, 1], [1, 1, 0]], android: [[0, 1, 1], [1, 0, 0]],
    })) {
      const { page, close } = await open({ host: { platform: 'macos' }, native: { kind: 'desktop', clientPlatform, settings: { keymap: 'smart', capsHangul: false } } });
      await wire(page);
      for (const [caps, [down, up, after]] of [[16, reports[0]], [0, reports[1]]]) {
        await page.evaluate(([down, up, after]) => {
          const send = (type, code, capsLock) => window.trViewer.nativeKey({ type, code, capsLock: Boolean(capsLock) });
          send('keydown', 'CapsLock', down); send('keyup', 'CapsLock', up);
          send('keydown', 'KeyA', after); send('keyup', 'KeyA', after);
        }, [down, up, after]);
        assert.equal(await wire(page), `+CapsLock:${caps} -CapsLock:${caps} +KeyA:${caps} -KeyA:${caps}`, `${clientPlatform}, ${caps ? 'on' : 'off'}`);
      }
      await close();
    }
  });

  check('losing focus releases everything', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'macos' });
    await page.locator('#stage').focus();
    await page.keyboard.down('Alt');
    await page.keyboard.down('Tab');
    await wire(page);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    const log = await wire(page);
    assert.match(log, /-Tab/);
    assert.match(log, /-AltLeft:0$/);
    await close();
  });

  check('mouse: Cmd+click reaches Windows as Ctrl+click', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'macos' });
    await page.mouse.move(600, 400);
    await page.locator('#stage').focus();
    await page.keyboard.down('Meta');
    await page.waitForTimeout(30);
    await page.evaluate(() => { window.__wire.length = 0; });
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up('Meta');
    await page.waitForTimeout(80);
    const log = await page.evaluate(() => window.__wire.map((e) => (e.op === 'raw' ? `m${e.bytes[0]}` : `${e.op}:${e.code}`)));
    assert.ok(log.indexOf('down:ControlLeft') >= 0 && log.indexOf('down:ControlLeft') < log.indexOf('m2'), log.join(' '));
    assert.equal(log.at(-1), 'up:ControlLeft');
    await close();
  });

  for (const [client, platform] of [['macos', 'windows'], ['windows', 'macos'], ['linux', 'macos'], ['windows', 'linux']]) {
    check(`random keys, clicks, pastes and focus loss leave nothing held: ${client} to ${platform}`, async () => {
      const { page, close } = await open({ host: { platform }, client });
      const stuck = await page.evaluate(async () => {
        let seed = 7;
        const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
        const stage = document.getElementById('stage');
        const mods = { ControlLeft: 'ctrlKey', MetaLeft: 'metaKey', AltLeft: 'altKey', ShiftLeft: 'shiftKey' };
        const names = [...Object.keys(mods), 'KeyV', 'KeyC', 'KeyZ', 'Tab', 'ArrowLeft', 'Space', 'CapsLock', 'Home', 'F4'];
        const down = new Set();
        const fire = (type, code) => {
          const flags = {};
          for (const [c, flag] of Object.entries(mods)) flags[flag] = down.has(c);
          stage.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...flags }));
        };
        const bad = [];
        for (let round = 0; round < 15; round++) {
          stage.focus();
          for (let i = 0; i < 25; i++) {
            const code = names[rnd(names.length)];
            if (rnd(12) === 0) {
              const flags = { bubbles: true, cancelable: true, clientX: 500, clientY: 400, button: 0 };
              for (const [c, flag] of Object.entries(mods)) flags[flag] = down.has(c);
              stage.dispatchEvent(new MouseEvent('mousedown', { ...flags, buttons: 1 }));
              window.dispatchEvent(new MouseEvent('mouseup', flags));
            } else if (down.has(code)) { down.delete(code); fire('keyup', code); }
            else { down.add(code); fire('keydown', code); }
            if (rnd(9) === 0) await new Promise((r) => setTimeout(r, rnd(30)));
          }
          if (rnd(2)) window.dispatchEvent(new Event('blur'));
          else for (const code of [...down]) { down.delete(code); fire('keyup', code); }
          down.clear();
          await new Promise((r) => setTimeout(r, 1300));
          const held = new Set();
          let bits = 0;
          const bitOf = (c) => ({ Sh: 1, Co: 2, Al: 4, Me: 8 }[/^(Shift|Control|Alt|Meta)/.test(c) ? c.slice(0, 2) : ''] || 0);
          for (const e of window.__wire) {
            if (e.op === 'down') { held.add(e.code); bits |= bitOf(e.code); }
            if (e.op === 'up') { held.delete(e.code); bits = [...held].reduce((m, c) => m | bitOf(c), 0); }
            if (e.op !== 'raw' && e.op !== 'sas' && (e.mods & 15) !== bits) bad.push(`round ${round}: ${e.op} ${e.code} mask ${e.mods} wire ${bits}`);
          }
          if (held.size) bad.push(`round ${round}: held ${[...held]} after ${window.__wire.filter((e) => e.op !== 'raw').slice(-14).map((e) => `${e.op} ${e.code}`).join(', ')}`);
          window.__wire.length = 0;
          if (bad.length) break;
        }
        return bad.slice(0, 5);
      });
      assert.deepEqual(stuck, []);
      await close();
    });
  }

  check('the old "Swap Ctrl / Cmd" preference becomes swap mode', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'macos', storage: { 'tailremote.swapCtrlCmd': '1' } });
    await page.locator('#stage').focus();
    await page.keyboard.press('Meta+q');
    assert.equal(await wire(page), '+ControlLeft:2 +KeyQ:2 -KeyQ:2 -ControlLeft:0');
    await close();
  });

  check('the offer carries no clientId', async () => {
    const { server, close } = await open({});
    assert.equal(server.offers.length, 1);
    assert.equal('clientId' in server.offers[0], false);
    await close();
  });

  const native = { kind: 'desktop', clientPlatform: 'macos', settings: { keymap: 'smart', capsHangul: false } };
  check('shell bridge: nativeKey, combo, clipboard, states, mute', async () => {
    const { page, close } = await open({ host: { platform: 'windows' }, client: 'windows', native });
    const key = (type, code, extra = {}) => ({ type, code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...extra });
    const send = (...events) => page.evaluate((list) => { for (const e of list) window.trViewer.nativeKey(e); }, events);
    await send(key('keydown', 'MetaLeft', { metaKey: true }), key('keydown', 'KeyC', { metaKey: true }),
      key('keyup', 'KeyC', { metaKey: true }), key('keyup', 'MetaLeft'));
    assert.equal(await wire(page), '+ControlLeft:2 +KeyC:2 -KeyC:2 -ControlLeft:0');
    await send(key('keydown', 'MetaLeft', { metaKey: true }), key('keydown', 'Tab', { metaKey: true }));
    await wire(page);
    await page.evaluate(() => window.trViewer.releaseAll());
    assert.match(await wire(page), /-AltLeft:0$/);

    await page.evaluate(() => window.trViewer.combo('ctrl-alt-del'));
    assert.equal(await wire(page), 'sas');
    await page.evaluate(() => window.trViewer.combo('lock'));
    assert.equal(await wire(page), '+MetaLeft:8 +KeyL:8 -KeyL:8 -MetaLeft:0');
    await page.evaluate(() => window.trViewer.combo('constructor'));
    assert.equal(await wire(page), '');

    await page.evaluate(() => window.trViewer.setSettings({ keymap: 'raw', capsHangul: true }));
    await send(key('keydown', 'MetaLeft', { metaKey: true }), key('keydown', 'KeyQ', { metaKey: true }),
      key('keyup', 'KeyQ', { metaKey: true }), key('keyup', 'MetaLeft'), key('keydown', 'CapsLock', { capsLock: true }));
    assert.equal(await wire(page), '+MetaLeft:8 +KeyQ:8 -KeyQ:8 -MetaLeft:0 +Lang1:0 -Lang1:0');

    const states = await page.evaluate(() => window.__states);
    assert.equal(states[0].phase, 'connecting');
    const last = states.at(-1);
    assert.deepEqual([last.phase, last.hostName, last.hostPlatform, last.displayId, last.displays.length], ['connected', 'Studio PC', 'windows', 'd1', 3]);
    assert.deepEqual(last.displays[0], { id: 'd1', name: 'Left', width: 1920, height: 1080, primary: true, place: [0, 0, 1920, 1080] });

    const audible = () => page.evaluate(() => document.getElementById('screen').srcObject.getAudioTracks().every((t) => t.enabled));
    assert.equal(await audible(), true);
    await page.evaluate(() => window.trViewer.setMuted(true));
    assert.equal(await audible(), false);
    await page.evaluate(() => window.trViewer.setMuted(false));
    assert.equal(await audible(), true);

    await page.evaluate(() => window.trViewer.selectDisplay('d2'));
    await page.waitForFunction(() => window.trViewer.state().displayId === 'd2');
    await close();
  });

  check('shell bridge: auth, locked and failed phases', async () => {
    const { page, server, close } = await open({ native, host: { platform: 'macos' }, expectErrors: true });
    const phaseAfter = async (status) => {
      server.status = status;
      await page.evaluate(() => { window.__states.length = 0; document.getElementById('reconnect').click(); });
      await page.waitForFunction(() => window.__states.at(-1) && !['connecting', 'connected'].includes(window.__states.at(-1).phase));
      return page.evaluate(() => window.__states.at(-1).phase);
    };
    assert.equal(await phaseAfter({ sessionLocked: true }), 'locked');
    assert.equal(await phaseAfter({ displays: [] }), 'failed');
    server.locked = true;
    assert.equal(await phaseAfter({}), 'auth');
    await close();
  });
}
