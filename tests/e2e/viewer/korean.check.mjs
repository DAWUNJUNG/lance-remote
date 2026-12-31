// On a Korean system: nothing English is left, no word is broken in its middle and nothing is cut off.
export default function ({ check, open, shot, connected, assert }) {
  const DISPLAYS = ['Built-in Display', 'Virtual Display', 'Display 3', 'DELL U2723QE'];
  const NAMES = 'Studio PC|DELL U2723QE|Lance Version Viewer|Lance Version|Tailscale|GitHub|Spotlight|Mission Control|Retina|LAN|VPN|QR|AI|HDR|Mbps|MB|KB|PrtSc|Win|Super|Space|Enter|Tab|Esc|Ctrl|Alt|Shift|Del|Caps Lock|Home|End|PgUp|PgDn|Ins|Fn|root|macOS|Mac|ms|px|libvpx|VP8|H\\.?26[45]|ExternalDecoder|SimpleEncoderAdapter|FFmpeg|VideoToolbox|OpenH264|v?\\d[\\d.]*';
  /** Every text that can be seen, heard or shown by the pointer; and those broken or cut off. */
  const look = (frame) => frame.evaluate((names) => {
    const english = new Set(); const cut = new Set();
    const known = new RegExp(`(?<![A-Za-z])(?:${names})(?![A-Za-z])`, 'g');
    const read = (text, where) => { if (/[A-Za-z]{2}/.test(text.replace(known, ''))) english.add(`${where}: ${text}`); };
    for (const el of document.body.querySelectorAll('*')) {
      if (/^(SCRIPT|STYLE|PRE|OPTION)$/.test(el.tagName) || el.closest('.licenses pre') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const where = el.id || el.className?.baseVal || el.className || el.tagName;
      for (const name of ['title', 'aria-label', 'placeholder', 'alt', 'aria-valuetext']) read(el.getAttribute(name) || '', `${where} ${name}`);
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
        read(node.data.trim(), where);
        const range = document.createRange();
        range.selectNodeContents(node);
        const { left, right, width } = range.getBoundingClientRect();
        if (width < 2) continue;
        if (left < -0.5 || right > innerWidth + 0.5) cut.add(`${where} leaves the window: ${node.data.trim()}`);
        for (let box = el; box !== document.body; box = box.parentElement) {
          const style = getComputedStyle(box);
          const r = box.getBoundingClientRect();
          if (style.overflowX !== 'visible' && style.display !== 'inline' && (left < r.left - 1 || right > r.right + 1)) cut.add(`${where} is cut off: ${node.data.trim()}`);
          if (box.tagName === 'BUTTON' && (left < r.left - 1 || right > r.right + 1)) cut.add(`${where} sticks out of its button: ${node.data.trim()}`);
        }
        for (const word of node.data.matchAll(/[가-힣]+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) cut.add(`${where} breaks the word ${word[0]}: ${node.data.trim()}`);
        }
      }
    }
    return { english: [...english], cut: [...cut] };
  }, NAMES);
  const korean = async (page, name, frames = [page]) => {
    await page.waitForTimeout(300);
    await shot(page, `ko-${name}`);
    for (const frame of frames) assert.deepEqual(await look(frame), { english: [], cut: [] }, name);
  };
  const start = async (options) => {
    const it = await open({ locale: 'ko-KR', wait: false, ...options, host: { displays: 4, ...options.host } });
    DISPLAYS.forEach((name, i) => { if (it.server.displays[i]) it.server.displays[i].name = name; });
    it.server.displays[1].isVirtual = true;
    it.server.answers['/api/displays/d2/mode'] = { status: 200, body: it.server.displays[1] };
    await it.page.reload();
    return it;
  };
  const press = (page, id) => page.evaluate((id) => document.getElementById(id).click(), id);
  async function panels(page, name) {
    await korean(page, name);
    for (const id of ['displayButton', 'qualityButton', 'keysButton', 'updateButton']) {
      await press(page, id);
      await page.waitForFunction(() => document.getElementById('panel').open);
      await page.evaluate(() => { for (const d of document.querySelectorAll('#panel details:not(.licenses)')) d.open = true; });
      if (id === 'qualityButton') await page.waitForTimeout(2300);
      await korean(page, `${name}-${id}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('panel').open);
    }
  }
  const update = { available: '9.9.9', current: '9.9.8', state: 'available', notes: 'Faster pictures and small fixes.', canInstall: true };

  for (const platform of ['macos', 'windows', 'linux']) {
    check(`Korean: the page and its panels, on ${platform}`, async () => {
      const { page, server, close } = await start({ host: { platform }, client: platform, storage: { 'tailremote.keymap': 'smart' } });
      server.status = { update };
      await page.reload();
      await connected(page);
      await page.mouse.move(640, 20);
      await panels(page, platform);
      await close();
    });
  }
  for (const width of [360, 390, 412]) {
    check(`Korean: the page and its panels, on a phone ${width} px wide`, async () => {
      const { page, server, close } = await start({ size: { width, height: 800 }, touch: true });
      server.status = { update };
      await page.reload();
      await connected(page);
      await panels(page, `phone-${width}`);
      await close();
    });
  }
  for (const [name, size, touch] of [['desktop', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    check(`Korean: four panes, on a ${name}`, async () => {
      const { page, close } = await start({ size, touch, at: '/?split=4' });
      await page.waitForFunction(() => document.querySelectorAll('iframe').length === 4);
      const panes = page.frames().slice(1);
      for (const pane of panes) await connected(pane);
      await korean(page, `panes-${name}`, [page, ...panes]);
      for (const id of ['displayButton', 'qualityButton', 'keysButton']) {
        await press(panes[0], id);
        await korean(page, `panes-${name}-${id}`, [panes[0]]);
        await panes[0].evaluate(() => document.getElementById('panel').close());
      }
      await close();
    });
  }
  check('Korean: the cards for a code, a password, a missing monitor and no connection', async () => {
    for (const width of [360, 1280]) {
      const { page, server, close } = await start({ size: { width, height: 760 }, touch: width < 600, expectErrors: true });
      const card = async (name, set, unset) => {
        set();
        await page.goto(`${server.url}${name === 'missing' ? '/display/gone' : '/'}`);
        await page.waitForTimeout(name === 'down' ? 6000 : 1500);
        await korean(page, `card-${name}-${width}`);
        unset?.();
      };
      await card('code', () => { server.locked = true; }, () => { server.locked = false; });
      await card('password', () => { server.status = { sessionLocked: true, canUnlock: true }; }, () => { server.status = {}; });
      await card('refused', () => { server.offerStatus = 500; server.offerError = 'Windows capture failed: no such thing'; }, () => { server.offerStatus = 0; });
      await card('missing', () => {});
      await card('down', () => { server.statusCode = 503; });
      await close();
    }
  });
  check('Korean: no English word is shown before the texts are there', async () => {
    const { page, context, close } = await start({});
    await connected(page);
    await page.evaluate(() => localStorage.clear());
    let arrive;
    const waiting = new Promise((resolve) => { arrive = resolve; });
    await context.route('**/i18n-ko.js*', async (route) => { await waiting; await route.continue(); });
    await page.reload({ waitUntil: 'commit' });
    await page.waitForTimeout(700);
    await shot(page, 'ko-first');
    assert.deepEqual((await look(page)).english.filter((line) => !line.includes('aria-label')), []);
    arrive();
    await connected(page);
    await close();
  });
}
