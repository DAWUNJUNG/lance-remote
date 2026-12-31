// Several screens on one desk: the clipboard of this computer (`desk`) is open only to the page in use.
export default function ({ check, open, arrived, connected, shot, assert }) {
  const encoder = new TextEncoder();
  const textFrame = (text) => {
    const bytes = encoder.encode(text);
    return [0x12, 0, bytes.length & 255, bytes.length >> 8, 0, 0, ...bytes];
  };
  const fileFrame = (name) => {
    const bytes = encoder.encode(name);
    return [0x13, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 3, 0, ...encoder.encode('tok'), bytes.length, 0, ...bytes];
  };
  const RICH = [0x15];

  check('what is on the clipboard as a screen opens comes over without a word, what is copied later with one', async () => {
    const { page, context, close } = await open({ locale: 'ko-KR', wait: false });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.waitForFunction(() => window.__hostChannel?.readyState === 'open' && document.getElementById('connection').hidden, null, { polling: 50 });
    await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.__copied = text; }; });
    const send = (text) => page.evaluate((bytes) => window.__hostChannel.send(new Uint8Array(bytes)), textFrame(text));
    const note = () => page.evaluate(() => { const toast = document.getElementById('transferToast'); return toast.classList.contains('visible') ? toast.textContent : ''; });
    await send('old');
    await page.waitForFunction(() => window.__copied === 'old');
    assert.equal(await note(), '');
    await page.waitForTimeout(3200);
    await send('new');
    await page.waitForFunction(() => window.__copied === 'new');
    await page.waitForTimeout(100);
    assert.match(await note(), /Studio PC에서 복사했어요/);
    await close();
  });

  async function desk() {
    const local = {};
    const pages = [];
    const setLocal = (types) => { for (const k of Object.keys(local)) delete local[k]; Object.assign(local, types); };
    const prepare = async (context) => {
      await context.exposeFunction('__read', () => local);
      await context.exposeFunction('__write', setLocal);
      await context.addInitScript(() => {
        const inUse = () => { if (!window.__inUse) throw new DOMException('no focus', 'NotAllowedError'); };
        Document.prototype.hasFocus = () => Boolean(window.__inUse);
        // Except on a Mac the browser itself answers Ctrl+V, with what this machine really has on its clipboard.
        window.addEventListener('paste', async (event) => {
          if (!event.isTrusted) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const clipboardData = new DataTransfer();
          for (const [type, data] of Object.entries(await window.__read())) if (type.startsWith('text/')) clipboardData.setData(type, data);
          window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        }, true);
        navigator.permissions.query = async () => ({ state: 'granted' });
        navigator.clipboard.read = async () => {
          inUse();
          const types = await window.__read();
          return Object.keys(types).length ? [{ types: Object.keys(types), getType: async (type) => new Blob([types[type]], { type }) }] : [];
        };
        navigator.clipboard.writeText = async (text) => { inUse(); await window.__write({ 'text/plain': text }); };
        navigator.clipboard.write = async ([item]) => {
          inUse();
          const types = {};
          for (const type of item.types) types[type] = await (await item.getType(type)).text();
          await window.__write(types);
        };
      });
    };
    const follow = (page) => {
      page.sent = [];
      page.on('request', (r) => { if (r.url().endsWith('/api/clipboard') && r.method() === 'POST') page.sent.push(r.postDataJSON().text); });
      pages.push(page);
      return page;
    };
    return {
      local,
      /** In a program of this computer, so the screens lose the keyboard. */
      async copyHere(text) {
        await this.use(null);
        setLocal({ 'text/plain': text });
      },
      async screen(options = {}) {
        const opened = await open({ client: 'windows', ...options });
        await prepare(opened.context);
        await opened.page.reload();
        await connected(opened.page);
        return { ...opened, page: follow(opened.page) };
      },
      async second({ context, server }) {
        const page = follow(await context.newPage());
        await page.goto(`${server.url}/display/d2`);
        await connected(page);
        return page;
      },
      async use(page) {
        for (const one of pages) {
          await one.evaluate((on) => {
            if (window.__inUse && !on) window.dispatchEvent(new Event('blur'));
            window.__inUse = on;
          }, one === page);
        }
        await page?.locator('#stage').focus();
      },
      /** What was sent for it, and whether the keys went out. */
      async paste(page) {
        await this.use(page);
        page.sent.length = 0;
        await arrived(page);
        await page.evaluate(() => window.__wire.splice(0));
        await page.keyboard.press('Control+v');
        await page.waitForTimeout(400);
        await arrived(page);
        const keys = await page.evaluate(() => window.__wire.splice(0).some((e) => e.code === 'KeyV'));
        return { sent: page.sent.splice(0), keys };
      },
      /** The computer tells every screen that shows it. */
      async copiedThere(screens, frame) {
        await Promise.all(screens.map((page) => page.evaluate((bytes) => { window.__hostChannel.send(new Uint8Array(bytes)); window.__sent--; }, frame)));
        await pages[0].waitForTimeout(400);
      },
    };
  }
  const toast = (page) => page.evaluate(() => {
    const node = document.getElementById('transferToast');
    return node.classList.contains('visible') ? document.getElementById('transferToastText').textContent : '';
  });

  check('what was sent once is sent again when the other screen of that computer has copied something since', async () => {
    const d = await desk();
    const one = await d.screen();
    const two = await d.second(one);
    await d.copyHere('Y');
    assert.deepEqual(await d.paste(one.page), { sent: ['Y'], keys: true });
    assert.deepEqual(await d.paste(one.page), { sent: [], keys: true }, 'it is there already');
    await d.use(two);
    await d.copiedThere([one.page, two], textFrame('Z'));
    assert.equal(d.local['text/plain'], 'Z');
    assert.deepEqual(await d.paste(one.page), { sent: [], keys: true }, 'Z is there already');
    await d.copyHere('Y');
    assert.deepEqual(await d.paste(one.page), { sent: ['Y'], keys: true });
    // The same after a paste on the other screen, of which hosts say nothing.
    await d.copyHere('W');
    assert.deepEqual(await d.paste(two), { sent: ['W'], keys: true });
    await d.copyHere('Y');
    assert.deepEqual(await d.paste(one.page), { sent: ['Y'], keys: true });
    await one.close();
  });

  check('what someone else copied there does not count as sent from here; a picture of one’s own wins over older text', async () => {
    const d = await desk();
    const one = await d.screen();
    const two = await d.second(one);
    await d.copyHere('Y');
    await d.paste(one.page);
    await d.use(two);
    await d.copiedThere([one.page, two], RICH);
    assert.deepEqual(await d.paste(one.page), { sent: [], keys: true }, 'the picture is newer');
    await d.copyHere('Y');
    assert.deepEqual(await d.paste(one.page), { sent: ['Y'], keys: true });
    // Nobody looks at that computer when it happens.
    await one.page.evaluate(() => { const { now } = performance; performance.now = () => now.call(performance) + 5000; });
    await d.use(null);
    await d.copiedThere([one.page, two], textFrame('Z'));
    assert.deepEqual(await d.paste(one.page), { sent: ['Y'], keys: true });
    await one.close();
  });

  check('a file or picture that stayed on one computer is not silently replaced by something older on another', async () => {
    const d = await desk();
    const shop = await d.screen({ locale: 'ko-KR' });
    const office = await d.screen({ locale: 'ko-KR' });
    await d.copyHere('old');
    await d.paste(office.page);
    await d.use(shop.page);
    await d.copiedThere([shop.page], fileFrame('estimate.pdf'));
    assert.deepEqual(await d.paste(shop.page), { sent: [], keys: true }, 'on its own computer it is simply pasted');
    assert.deepEqual(await d.paste(office.page), { sent: [], keys: false });
    assert.match(await toast(office.page), /“estimate\.pdf” 파일은 Studio PC에 있어요/);
    await shot(office.page, 'file-left-there');
    // The browser's own paste event does not show it.
    await office.page.evaluate(() => document.getElementById('transferToastDismiss').click());
    await office.page.evaluate(() => {
      const stage = document.getElementById('stage');
      stage.dispatchEvent(new KeyboardEvent('keydown', { code: 'ControlLeft', key: 'Control', ctrlKey: true, bubbles: true, cancelable: true }));
      stage.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', ctrlKey: true, bubbles: true, cancelable: true }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }));
    });
    await office.page.waitForTimeout(400);
    assert.match(await toast(office.page), /estimate\.pdf/);
    await d.use(shop.page);
    await d.copiedThere([shop.page], RICH);
    assert.deepEqual(await d.paste(office.page), { sent: [], keys: false });
    assert.match(await toast(office.page), /그림/);
    // Something new here is pasted as ever.
    await d.copyHere('new');
    assert.deepEqual(await d.paste(office.page), { sent: ['new'], keys: true });
    await shop.close();
    await office.close();
  });

  check('a copy is announced once, on the screen in use', async () => {
    const d = await desk();
    const one = await d.screen();
    const two = await d.second(one);
    const both = [one.page, two];
    const seen = async () => Promise.all(both.map(toast));
    await d.use(two);
    // What comes sooner was copied before the screen was opened, and is not told.
    await two.waitForTimeout(3200);
    await d.copiedThere(both, textFrame('Z'));
    assert.deepEqual(await seen(), ['', 'Copied on Studio PC']);
    await two.waitForTimeout(1200);
    assert.equal((await seen())[0], '');
    await two.waitForTimeout(1000);
    assert.deepEqual(await seen(), ['', ''], 'and not for long');
    await d.copiedThere(both, fileFrame('a.txt'));
    await two.waitForTimeout(1000);
    assert.deepEqual((await seen()).map(Boolean), [false, true]);
    // Some hosts report what was pasted to the other screens.
    await d.copyHere('W');
    assert.deepEqual((await d.paste(two)).sent, ['W']);
    assert.equal((await seen())[0], '');
    await d.copiedThere([one.page], textFrame('W'));
    assert.equal((await seen())[0], '');
    await two.waitForTimeout(1000);
    assert.equal((await seen())[0], '');
    // No screen in use: one of them offers it.
    await two.waitForTimeout(1500);
    await two.evaluate(() => document.getElementById('transferToastDismiss').click());
    await d.use(null);
    await d.copiedThere(both, textFrame('V'));
    await two.waitForTimeout(1200);
    assert.equal((await seen()).filter(Boolean).length, 1);
    await one.close();
  });
}
