// What a person sees and what a shell is told when the link drops.
export default function ({ check, open, shot, connected, assert }) {
  const native = { kind: 'android', clientPlatform: 'android', settings: { keymap: 'smart', capsHangul: false } };
  const card = (page) => page.evaluate(() => !document.getElementById('connection').hidden && document.getElementById('connectionTitle').textContent);
  const phases = (page) => page.evaluate(() => window.__states.splice(0).map((s) => s.phase + (s.healing ? '+healing' : '')));
  const until = (page, fn, ms = 15000) => page.waitForFunction(fn, null, { timeout: ms, polling: 50 });
  // The fake host's first frames trickle in on a busy machine; these checks start from a running picture.
  const flowing = (page) => until(page, () => document.getElementById('screen').getVideoPlaybackQuality().totalVideoFrames > 12);
  /** What is really on the glass in the middle of the page: the fake desktop's white window. */
  const pixel = async (page) => page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const ctx = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(image.width / 2, image.height * 0.55, 1, 1).data[0];
  }, (await page.screenshot()).toString('base64'));
  /** Records whether the card ever showed and whether the screen ever went black. */
  const watch = (page) => page.evaluate(() => {
    window.__seen = { card: false, blank: false };
    const tick = () => {
      const video = document.getElementById('screen');
      window.__seen.card ||= !document.getElementById('connection').hidden;
      window.__seen.blank ||= (!video.videoWidth && !video.poster) || video.getBoundingClientRect().width < 50;
      requestAnimationFrame(tick);
    };
    tick();
  });

  check('a short drop heals behind the last frame, and the shell is told the truth', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    await flowing(page);
    await phases(page);
    await watch(page);
    assert.ok(await pixel(page) > 200);
    server.offerStatus = 503;
    await page.evaluate(() => window.__hostPeer.close());
    await until(page, () => window.trViewer.state().phase === 'connecting');
    await page.waitForTimeout(1200);
    await shot(page, 'healing-silently');
    assert.ok(await pixel(page) > 200, 'the last frame is gone');
    server.offerStatus = 0;
    await until(page, () => window.__hostPeer.connectionState !== 'closed');
    assert.ok(await pixel(page) > 200, 'the last frame is gone while the new session starts');
    await until(page, () => window.trViewer.state().phase === 'connected');
    assert.deepEqual(await page.evaluate(() => window.__seen), { card: false, blank: false });
    assert.deepEqual(await phases(page), ['connecting+healing', 'connected']);
    assert.equal(await page.evaluate(() => document.getElementById('screen').hasAttribute('poster')), false);
    await close();
  });

  check('a long outage is announced after five seconds', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    server.offerStatus = 503;
    await page.evaluate(() => { window.__at = performance.now(); window.__hostPeer.close(); });
    await until(page, () => !document.getElementById('connection').hidden);
    const waited = await page.evaluate(() => performance.now() - window.__at);
    assert.ok(waited > 4500 && waited < 8500, `card after ${waited} ms`);
    assert.match(await card(page), /Connecting to Studio PC/);
    server.offerStatus = 0;
    await connected(page);
    assert.equal((await phases(page)).at(-1), 'connected');
    await close();
  });

  check('a first connection and a refusal show at once', async () => {
    const { page, server, close } = await open({ native, wait: false, expectErrors: true });
    await until(page, () => !document.getElementById('connection').hidden, 3000);
    await connected(page);
    server.offerStatus = 401;
    await page.evaluate(() => { window.__at = performance.now(); window.__hostPeer.close(); });
    await until(page, () => !document.getElementById('authForm').hidden);
    const waited = await page.evaluate(() => performance.now() - window.__at);
    assert.ok(waited < 3500, `sign-in after ${waited} ms`);
    assert.equal((await phases(page)).at(-1), 'auth');
    const before = server.offers.length;
    server.offerStatus = 0;
    await page.evaluate(() => window.trViewer.nudge('resume'));
    await page.waitForTimeout(500);
    assert.equal(server.offers.length, before, 'nudge must not go round a sign-in');
    await close();
  });

  check('nudge leaves a live session alone and replaces a dead one once', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    await flowing(page);
    const first = server.offers.length;
    await page.evaluate(() => { trViewer.nudge('resume'); trViewer.nudge('network'); });
    await page.waitForTimeout(1600);
    assert.equal(server.offers.length, first);
    await watch(page);
    await page.evaluate(() => window.__hostPeer.getSenders().find((s) => s.track.kind === 'video').replaceTrack(null));
    await page.waitForTimeout(300);
    await page.evaluate(() => { for (const why of ['resume', 'network', 'resume']) trViewer.nudge(why); });
    await until(page, () => window.trViewer.state().healing, 2500);
    await until(page, () => window.trViewer.state().phase === 'connected');
    assert.equal(server.offers.length, first + 1);
    assert.deepEqual(await page.evaluate(() => window.__seen), { card: false, blank: false });
    await close();
  });

  check('nudge retries a host that was unreachable from the start', async () => {
    const { page, server, close } = await open({ native, wait: false, expectErrors: true, host: { statusCode: 503 } });
    await until(page, () => window.trViewer?.state().phase === 'failed');
    server.statusCode = 0;
    server.statusCalls = 0;
    await page.evaluate(() => { trViewer.nudge('network'); trViewer.nudge('network'); });
    await connected(page);
    assert.equal(server.statusCalls, 1);
    await close();
  });
}
