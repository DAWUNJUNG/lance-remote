// What a person sees and what a shell is told when the link drops.
export default function ({ check, open, shot, connected, assert }) {
  const native = { kind: 'android', clientPlatform: 'android', settings: { keymap: 'smart', capsHangul: false } };
  const card = (page) => page.evaluate(() => !document.getElementById('connection').hidden && document.getElementById('connectionTitle').textContent);
  const phases = (page) => page.evaluate(() => window.__states.splice(0).map((s) => s.phase + (s.healing ? '+healing' : '')));
  const until = (page, fn, ms = 15000) => page.waitForFunction(fn, null, { timeout: ms, polling: 50 });
  // The fake host's first frames trickle in on a busy machine; these checks start from a running picture.
  const flowing = (page) => until(page, () => document.getElementById('screen').getVideoPlaybackQuality().totalVideoFrames > 12);
  /** What is really on the glass, by default in the middle of the page: the fake desktop's white window. */
  const pixel = async (page, y = 0.55) => page.evaluate(async ([png, at]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const ctx = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(image.width / 2, image.height * at, 1, 1).data[0];
  }, [(await page.screenshot()).toString('base64'), y]);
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

  check('a full host says so and offers a way in; the device that lost its place is told', async () => {
    const first = await open({ native, host: { slots: 1 }, locale: 'ko-KR' });
    await flowing(first.page);
    const second = await open({ server: first.server, native, locale: 'ko-KR', wait: false, expectErrors: true });
    await until(second.page, () => window.trViewer?.state().phase === 'failed');
    assert.match(await card(second.page), /자리가 다 찼어요/);
    await shot(second.page, 'host-full');
    await second.page.locator('#reconnect').click();
    await second.page.waitForTimeout(500);
    assert.equal(first.server.sessions.length, 1, 'a plain retry must not push anyone out');
    await until(second.page, () => !document.getElementById('takeOver').hidden);
    await second.page.locator('#takeOver').click();
    await connected(second.page);
    await first.page.evaluate(() => window.__hostChannel.send('session-replaced'));
    await until(first.page, () => window.trViewer.state().phase === 'failed');
    assert.match(await card(first.page), /다른 기기가 연결하면서/);
    await first.page.waitForTimeout(1500);
    assert.equal(first.server.offers.length, 2, 'the two must not fight over the place');
    await second.close();
    await first.close();
  });

  check('a forgotten tab gives its place back, one that is being listened to does not', async () => {
    const { page, server, context, close } = await open({ wait: false });
    await context.addInitScript(() => {
      const later = window.setTimeout;
      window.setTimeout = (fn, ms, ...rest) => later(fn, ms === 600000 ? 700 : ms, ...rest);
      let state = 'visible';
      Object.defineProperty(Document.prototype, 'visibilityState', { get: () => state });
      window.__show = (next) => { state = next; document.dispatchEvent(new Event('visibilitychange')); };
    });
    await page.reload();
    await connected(page);
    await flowing(page);
    const before = server.offers.length;
    const kept = server.sessions.length;
    await page.evaluate(() => { document.getElementById('screen').muted = false; window.__show('hidden'); });
    await page.waitForTimeout(2500);
    assert.equal(server.sessions.length, kept, 'someone is listening');
    await page.evaluate(() => window.__hostTone.stop());
    await page.waitForTimeout(2500);
    assert.equal(server.sessions.length, kept - 1);
    assert.equal(server.offers.length, before);
    await watch(page);
    await page.evaluate(() => window.__show('visible'));
    await until(page, () => window.trViewer.state().phase === 'connected');
    assert.equal(server.offers.length, before + 1);
    assert.deepEqual(await page.evaluate(() => window.__seen), { card: false, blank: false });
    await close();
  });

  check('coming back online replaces a session that only looks alive', async () => {
    const { page, server, close } = await open({});
    await flowing(page);
    const before = server.offers.length;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(1600);
    assert.equal(server.offers.length, before);
    await page.evaluate(() => window.__hostPeer.getSenders().find((s) => s.track.kind === 'video').replaceTrack(null));
    await page.waitForTimeout(300);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(3000);
    assert.equal(server.offers.length, before + 1);
    await close();
  });

  // Three answers to "is it still there?" on the way back from another app, from a still desktop.
  // At this speed a picture takes far longer than the page waits, however small it was compressed.
  const CRAWL = { delay: 100, kbps: 16 };
  const RETURNS = {
    'fast link: the same session goes on, without the picture that stood in': [{}, async ({ page, after, offers, decoded, before }) => {
      await after(2500);
      assert.ok(await decoded() > before);
      assert.equal(offers(), 0);
      assert.equal(await page.evaluate(() => document.getElementById('screen').hasAttribute('poster')), false, 'an old picture could come back');
    }],
    'slow but arriving: the session is kept until its picture is there': [CRAWL, async ({ page, after, offers, decoded, before, link }) => {
      await after(9000);
      assert.equal(offers(), 0);
      assert.equal(await decoded(), before, 'the link is not slow enough to tell');
      link.kbps = 0;
      await after(12000);
      assert.ok(await decoded() > before);
      assert.equal(offers(), 0);
      assert.equal(await page.evaluate(() => document.getElementById('screen').hasAttribute('poster')), false, 'an old picture could come back');
    }],
    'nothing arrives: replaced as fast as ever': [{ down: true }, async ({ after, offers }) => {
      await after(1000);
      assert.equal(offers(), 0);
      await after(2200);
      assert.equal(offers(), 1);
    }],
    'arriving without end: replaced after twenty seconds': [CRAWL, async ({ after, offers }) => {
      await after(18000);
      assert.equal(offers(), 0);
      await after(23000);
      assert.equal(offers(), 1);
    }],
  };
  const PICTURE = 0.33; // on its lower edge, below the text
  for (const [name, [slow, look]] of Object.entries(RETURNS)) check(`return, ${name}`, async () => {
    const link = {};
    const { page, server, close } = await open({ native, size: { width: 390, height: 844 }, touch: true, host: { link }, expectErrors: true });
    // Past the moving start of the fake desktop.
    await until(page, () => document.getElementById('screen').getVideoPlaybackQuality().totalVideoFrames > 35);
    await page.evaluate(() => {
      window.__still = true;
      const { getStats } = RTCPeerConnection.prototype;
      RTCPeerConnection.prototype.getStats = function (...args) { window.__viewerPeer = this; return getStats.apply(this, args); };
    });
    await page.waitForTimeout(3000);
    const offers = server.offers.length;
    const decoded = () => page.evaluate(async () => [...(await window.__viewerPeer.getStats()).values()].find((r) => r.type === 'inbound-rtp' && r.kind === 'video').framesDecoded);
    Object.assign(link, slow);
    const before = await decoded();
    await watch(page);
    const start = Date.now();
    const after = (ms) => page.waitForTimeout(start + ms - Date.now());
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await after(300);
    assert.ok(await pixel(page, PICTURE) > 100, 'the last picture is gone');
    await shot(page, `return-${Object.keys(RETURNS).indexOf(name)}`);
    await look({ page, link, after, decoded, before, offers: () => server.offers.length - offers });
    assert.deepEqual(await page.evaluate(() => window.__seen), { card: false, blank: false });
    await close();
  });

  for (const arrives of [true, false]) check(`first picture, ${arrives ? 'slow but arriving: the session is kept' : 'nothing arrives: tried again after four seconds'}`, async () => {
    const link = { delay: 100 };
    const { page, server, context, close } = await open({ native, wait: false, host: { link }, expectErrors: true });
    // Fast until the two are connected, then the picture has to come through.
    await context.exposeFunction('__connected', () => { Object.assign(link, CRAWL); });
    await context.addInitScript((video) => {
      window.__still = true;
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(...args) {
          super(...args);
          this.addEventListener('connectionstatechange', () => {
            if (this !== window.__hostPeer || this.connectionState !== 'connected') return;
            window.__connected();
            if (!video) this.getSenders().find((s) => s.track?.kind === 'video').replaceTrack(null);
          });
        }
      };
    }, arrives);
    await page.goto('about:blank');
    const before = server.offers.length;
    await page.goto(server.url);
    await until(page, () => window.__hostPeer?.connectionState === 'connected');
    await page.waitForTimeout(3000);
    assert.equal(server.offers.length, before + 1);
    await page.waitForTimeout(arrives ? 8000 : 3000);
    assert.equal(server.offers.length, before + (arrives ? 1 : 2));
    if (arrives) {
      assert.equal(await card(page) && true, true, 'the link is not slow enough to tell');
      link.kbps = 0;
      await connected(page);
      assert.equal(server.offers.length, before + 1);
    }
    await close();
  });
}
