// In each language the owner asked for: nothing of another language is left, no Korean word is broken in its middle and nothing is cut off.
const LANGUAGES = [
  { lang: 'ko', locale: 'ko-KR', name: 'Korean', font: 'Malgun Gothic', foreign: '[ぁ-んァ-ヶ]', notes: '화면이 더 빨라요.' },
  { lang: 'ja', locale: 'ja-JP', name: 'Japanese', font: 'Yu Gothic UI', foreign: '[가-힣]', notes: '画面が速くなりました。' },
  { lang: 'zh-Hans', locale: 'zh-CN', name: 'Simplified Chinese', font: 'Microsoft YaHei UI', foreign: '[가-힣ぁ-んァ-ヶ]', notes: '画面更快。' },
  { lang: 'zh-Hant', locale: 'zh-TW', name: 'Traditional Chinese', font: 'Microsoft JhengHei UI', foreign: '[가-힣ぁ-んァ-ヶ]', notes: '畫面更快。' },
];
export default function (tools) {
  for (const language of LANGUAGES) inLanguage(tools, language);
  choosing(tools);
}
function inLanguage({ check, open, shot, connected, assert }, { lang, locale, name: LANGUAGE, font, foreign, notes }) {
  const DISPLAYS = ['Built-in Display', 'Virtual Display', 'Display 3', 'DELL U2723QE'];
  const NAMES = 'Studio PC|DELL U2723QE|Lance Version Viewer|Lance Version|Tailscale|GitHub|Spotlight|Mission Control|Retina|LAN|VPN|QR|AI|HDR|Mbps|MB|KB|PrtSc|Win|Super|Space|Enter|Tab|Esc|Ctrl|Alt|Shift|Del|Caps Lock|Home|End|PgUp|PgDn|Ins|Fn|root|macOS|Mac|ms|px|libvpx|VP8|H\\.?26[45]|ExternalDecoder|SimpleEncoderAdapter|FFmpeg|VideoToolbox|OpenH264|v?\\d[\\d.]*' + (lang === 'ko' ? '' : '|fps');
  /** Every text that can be seen, heard or shown by the pointer; and those broken or cut off. */
  const look = (frame) => frame.evaluate(([names, foreign]) => {
    const english = new Set(); const cut = new Set();
    const known = new RegExp(`(?<![A-Za-z])(?:${names})(?![A-Za-z])`, 'g');
    const read = (text, where) => { if (/[A-Za-z]{2}/.test(text.replace(known, '')) || new RegExp(foreign).test(text)) english.add(`${where}: ${text}`); };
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
          const group = box.tagName === 'BUTTON' && box.closest('.segmented')?.getBoundingClientRect();
          if (group && (r.left < group.left - 1 || r.right > group.right + 1)) cut.add(`${where} sticks out of its group: ${node.data.trim()}`);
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
  }, [NAMES, foreign]);
  const all = async (page, name, frames = [page]) => {
    await page.waitForTimeout(300);
    await shot(page, `${lang}-${name}`);
    for (const frame of frames) {
      assert.deepEqual(await look(frame), { english: [], cut: [] }, name);
      assert.deepEqual(await frame.evaluate((font) => [document.documentElement.lang, getComputedStyle(document.body).fontFamily.includes(font)], font), [lang, true]);
    }
  };
  const start = async (options) => {
    const it = await open({ locale, wait: false, ...options, host: { displays: 4, ...options.host } });
    DISPLAYS.forEach((name, i) => { if (it.server.displays[i]) it.server.displays[i].name = name; });
    it.server.displays[1].isVirtual = true;
    it.server.answers['/api/displays/d2/mode'] = { status: 200, body: it.server.displays[1] };
    await it.page.reload();
    return it;
  };
  const press = (page, id) => page.evaluate((id) => document.getElementById(id).click(), id);
  async function panels(page, name) {
    await all(page, name);
    for (const id of ['displayButton', 'qualityButton', 'keysButton', 'updateButton']) {
      await press(page, id);
      await page.waitForFunction(() => document.getElementById('panel').open);
      await page.evaluate(() => { for (const d of document.querySelectorAll('#panel details:not(.licenses)')) d.open = true; });
      if (id === 'qualityButton') await page.waitForTimeout(2300);
      await all(page, `${name}-${id}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('panel').open);
    }
  }
  const update = { available: '9.9.9', current: '9.9.8', state: 'available', notes, canInstall: true };

  for (const platform of lang === 'ko' ? ['macos', 'windows', 'linux'] : ['macos']) {
    check(`${LANGUAGE}: the page and its panels, on ${platform}`, async () => {
      const { page, server, close } = await start({ host: { platform }, client: platform, storage: { 'tailremote.keymap': 'smart' } });
      server.status = { update };
      await page.reload();
      await connected(page);
      await page.mouse.move(640, 20);
      await panels(page, platform);
      await close();
    });
  }
  for (const width of lang === 'ko' ? [360, 390, 412] : [360]) {
    check(`${LANGUAGE}: the page and its panels, on a phone ${width} px wide`, async () => {
      const { page, server, close } = await start({ size: { width, height: 800 }, touch: true });
      server.status = { update };
      await page.reload();
      await connected(page);
      await panels(page, `phone-${width}`);
      await close();
    });
  }
  for (const [name, size, touch] of [['desktop', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    check(`${LANGUAGE}: four panes, on a ${name}`, async () => {
      const { page, close } = await start({ size, touch, at: '/?split=4' });
      await page.waitForFunction(() => document.querySelectorAll('iframe').length === 4);
      const panes = page.frames().slice(1);
      for (const pane of panes) await connected(pane);
      await all(page, `panes-${name}`, [page, ...panes]);
      for (const id of ['displayButton', 'qualityButton', 'keysButton']) {
        await press(panes[0], id);
        await all(page, `panes-${name}-${id}`, [panes[0]]);
        await panes[0].evaluate(() => document.getElementById('panel').close());
      }
      await close();
    });
  }
  check(`${LANGUAGE}: the cards for a code, a password, a missing monitor and no connection`, async () => {
    for (const width of [360, 1280]) {
      const { page, server, close } = await start({ size: { width, height: 760 }, touch: width < 600, expectErrors: true });
      const card = async (name, set, unset) => {
        set();
        await page.goto(`${server.url}${name === 'missing' ? '/display/gone' : '/'}`);
        await page.waitForTimeout(name === 'down' ? 6000 : 1500);
        await all(page, `card-${name}-${width}`);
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
  check(`${LANGUAGE}: no English word is shown before the texts are there`, async () => {
    const { page, context, close } = await start({});
    await connected(page);
    await page.evaluate(() => localStorage.clear());
    let arrive;
    const waiting = new Promise((resolve) => { arrive = resolve; });
    await context.route(`**/i18n-${lang}.js*`, async (route) => { await waiting; await route.continue(); });
    await page.reload({ waitUntil: 'commit' });
    await page.waitForTimeout(700);
    await shot(page, `${lang}-first`);
    assert.deepEqual((await look(page)).english.filter((line) => !line.includes('aria-label')), []);
    arrive();
    await connected(page);
    await close();
  });
}

function choosing({ check, open, shot, connected, assert }) {
  const said = (frame) => frame.evaluate(() => [document.documentElement.lang, document.getElementById('displayButton').title]);
  const choose = async (page, frame, lang) => {
    await frame.evaluate(() => document.getElementById('qualityButton').click());
    await frame.locator('#panel select').selectOption(lang);
    await page.waitForTimeout(500);
  };
  check('the language can be chosen, by its own name, for all open screens and for the next time', async () => {
    const { page, close } = await open({ locale: 'ko-KR', at: '/?split=2', wait: false });
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 2);
    const [, one, two] = page.frames();
    await connected(one);
    await connected(two);
    await one.evaluate(() => document.getElementById('qualityButton').click());
    assert.deepEqual(await one.locator('#panel select option').allTextContents(), ['자동', 'English', '한국어', '日本語', '简体中文', '繁體中文', 'Deutsch', 'Español', 'Français', 'Português']);
    await shot(page, 'language-choice');
    await one.evaluate(() => document.getElementById('qualityButton').click());
    await choose(page, one, 'ja');
    for (const frame of [one, two]) assert.deepEqual(await said(frame), ['ja', 'ディスプレイと解像度']);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ja');
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 2);
    await connected(page.frames()[1]);
    assert.deepEqual(await said(page.frames()[1]), ['ja', 'ディスプレイと解像度']);
    await choose(page, page.frames()[1], '');
    assert.equal((await said(page.frames()[1]))[0], 'ko');
    await close();
  });
  check('an app says which language to use, and then the page does not ask', async () => {
    for (const [lang, title] of [['zh-TW', '顯示器與解析度'], ['tlh', 'Monitor & resolution']]) {
      const native = { kind: 'desktop', clientPlatform: 'macos', settings: { keymap: 'smart', capsHangul: false, lang } };
      const { page, close } = await open({ locale: 'ko-KR', native });
      await connected(page);
      assert.equal((await said(page))[1], title);
      await page.evaluate(() => document.getElementById('qualityButton').click());
      assert.equal(await page.locator('#panel select').count(), 0);
      await page.evaluate(() => window.trViewer.setSettings({ lang: 'ja' }));
      await page.waitForFunction(() => document.documentElement.lang === 'ja');
      await close();
    }
  });
  check('a system in a language the page does not have gets English; what is new is shown as the host sends it', async () => {
    const { page, server, close } = await open({ locale: 'sv-SE' });
    await connected(page);
    assert.deepEqual(await said(page), ['en', 'Monitor & resolution']);
    await page.evaluate(() => localStorage.setItem('tailremote.language', 'ja'));
    server.status = { update: { available: '9.9.9', current: '9.9.8', state: 'available', notes: 'Faster pictures.', canInstall: true } };
    await page.reload();
    await connected(page);
    await page.evaluate(() => document.getElementById('updateButton').click());
    assert.equal(await page.locator('.updateNotes').textContent(), 'Faster pictures.');
    await close();
  });
}
