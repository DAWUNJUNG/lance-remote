// After any choice in the toolbar or a panel the very next key belongs to the remote computer.
export default function ({ check, open, wire, assert }) {
  const SPACE = '+Space:0 -Space:0';
  const start = async (options) => {
    const session = await open({ client: 'macos', storage: { 'tailremote.pinBar': '1' }, ...options });
    const cdp = await session.context.newCDPSession(session.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 12 });
    return { ...session, cdp };
  };
  /** A real click with a Space right behind it: both are on their way before the page has handled either. */
  const clickAndType = async ({ page, cdp }, target) => {
    const box = await target.boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, button: 'left', clickCount: 1 };
    await page.mouse.move(at.x, at.y);
    await wire(page);
    const key = { code: 'Space', key: ' ', windowsVirtualKeyCode: 32 };
    await Promise.all([
      cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at }),
      cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at }),
      cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', ...key }),
      cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }),
    ]);
    await page.waitForTimeout(300);
    return wire(page);
  };
  const panelOpen = (page) => page.evaluate(() => document.getElementById('panel').open);

  check('a key right after choosing in a panel goes to the remote', async () => {
    const session = await start({ host: { platform: 'macos' } });
    const { page, close } = session;
    const enter = page.locator('[data-combo=app-switch]');
    const sent = '+MetaLeft:8 +Tab:8 -Tab:8 -MetaLeft:0 ' + SPACE;
    await page.locator('#keysButton').click();
    assert.equal(await clickAndType(session, enter), sent, 'special key');
    // The panel stays open while another button takes it over; closing goes back to the first one.
    await page.locator('#qualityButton').click();
    await page.locator('#keysButton').click();
    assert.equal(await clickAndType(session, enter), sent, 'special key after another panel');
    for (const id of ['keysButton', 'qualityButton', 'displayMoreButton']) {
      await page.locator('#' + id).click();
      assert.equal(await clickAndType(session, page.locator('#' + id)), SPACE, `${id} closing its panel`);
      assert.equal(await panelOpen(page), false);
    }
    await close();
  });

  check('a key right after a toolbar button goes to the remote', async () => {
    const session = await start();
    const { page, cdp, close } = session;
    // Full screen is only offered when the page does not fill the screen already.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 700, screenWidth: 1280, screenHeight: 900, deviceScaleFactor: 1, mobile: false });
    // Starting to play may take a while.
    await page.evaluate(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function () { await new Promise((resolve) => setTimeout(resolve, 1000)); return play.call(this); };
    });
    for (const id of ['sound', 'sound', 'pinBarButton', 'pinBarButton', 'full']) {
      assert.equal(await clickAndType(session, page.locator('#' + id)), SPACE, id);
    }

    // The browser wants a click before it takes what was copied on the remote computer.
    await page.evaluate(() => {
      let refused = false;
      navigator.clipboard.writeText = async () => {
        if (!refused) { refused = true; throw new Error('needs a click'); }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      };
      window.__hostChannel.send(new Uint8Array([0x12, 0, 2, 0, 0, 0, 104, 105])); // copied text "hi"
    });
    const copy = page.locator('#transferToastAction');
    await copy.waitFor();
    await page.waitForTimeout(500);
    assert.equal(await clickAndType(session, copy), SPACE, 'copy in the toast');
    await close();
  });

  check('choosing with the keyboard sends the choice, not the key that made it', async () => {
    const { page, close } = await start({ host: { platform: 'macos' } });
    for (const key of ['Enter', 'Space']) {
      await page.locator('#keysButton').click();
      await page.locator('[data-combo=app-switch]').focus();
      await wire(page);
      await page.keyboard.press(key);
      assert.equal(await wire(page), '+MetaLeft:8 +Tab:8 -Tab:8', key);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'stage');
      await page.waitForTimeout(1300);
      assert.equal(await wire(page), '-MetaLeft:0', key);
    }
    await close();
  });
}
