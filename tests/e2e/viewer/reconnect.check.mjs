// What a person sees and what a shell is told when the link drops.
export default function ({ check, open, shot, connected, assert }) {
  const native = { kind: 'android', clientPlatform: 'android', settings: { keymap: 'smart', capsHangul: false } };
  const card = (page) => page.evaluate(() => !document.getElementById('connection').hidden && document.getElementById('connectionTitle').textContent);
  const phases = (page) => page.evaluate(() => window.__states.splice(0).map((s) => s.phase + (s.healing ? '+healing' : '')));
  const until = (page, fn, ms = 25000, arg = null) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });
  /** The host has been asked `count` times in all, the last time no sooner than `from` ms after `since`.
      How late is up to the machine: only a page that never asks runs into the limit. */
  const offered = async (server, count, since, from) => {
    for (const end = Date.now() + 25000; server.offers.length < count && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(server.offers.length, count);
    const took = server.offeredAt[count - 1] - since;
    assert.ok(took >= from, `asked again after ${took} ms`);
  };
  /** Stretches the five seconds before an outage is announced, so that a busy machine cannot run into them. */
  const patient = (context) => context.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = (fn, ms, ...rest) => later(fn, ms === 5000 ? 60000 : ms, ...rest);
  });
  // The fake host's first frames trickle in on a busy machine; these checks start from a running picture.
  const flowing = (page) => until(page, () => document.getElementById('screen').getVideoPlaybackQuality().totalVideoFrames > 12);
  /** From a moving desktop to a still one that has nothing left to send. */
  const still = async (page) => {
    const frames = () => page.evaluate(() => document.getElementById('screen').getVideoPlaybackQuality().totalVideoFrames);
    await flowing(page);
    await page.evaluate(() => { window.__still = true; });
    let last;
    for (const end = Date.now() + 25000; last !== (last = await frames()); await page.waitForTimeout(2500)) assert.ok(Date.now() < end, 'the desktop does not come to rest');
  };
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
    const { page, server, context, close } = await open({ native, wait: false, expectErrors: true });
    await patient(context);
    await page.reload();
    await connected(page);
    await flowing(page);
    await phases(page);
    await watch(page);
    assert.ok(await pixel(page) > 200);
    await page.evaluate(() => {
      const video = document.getElementById('screen');
      new MutationObserver(() => { if (!video.poster) window.__covered = !document.getElementById('lastPicture').hidden; }).observe(video, { attributes: true, attributeFilter: ['poster'] });
    });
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
    // Playing starts before anything is painted: without the last frame over it the picture flashes black.
    assert.equal(await page.evaluate(() => window.__covered), true);
    await until(page, () => document.getElementById('lastPicture').hidden);
    await close();
  });

  check('a busy host is waited for: a late answer, a late first picture', async () => {
    for (const late of [{ answerAfter: 7000 }, { pictureAfter: 7000 }]) {
      const { page, server, close } = await open({ wait: false, expectErrors: true, host: { statusCode: 503 } });
      Object.assign(server, late, { statusCode: 0 });
      await page.reload();
      // Coming back to the page meanwhile is no reason to begin again either.
      await until(page, () => window.__hostPeer?.connectionState === 'connected');
      await page.waitForTimeout(500);
      await page.evaluate(() => trViewer.nudge('resume'));
      await connected(page);
      assert.equal(server.offers.length, 1, `${Object.keys(late)}: another session only makes a busy host start again`);
      await close();
    }
  });

  check('a first picture that came just before the page looks is given time to be decoded', async () => {
    // The page looks 4 s and 6.5 s after connecting: the picture comes 0.5 s before that and takes 1 s to decode.
    for (const comes of [3500, 6000]) {
      const { page, server, context, close } = await open({ wait: false, expectErrors: true, host: { statusCode: 503 } });
      await context.addInitScript((comes) => {
        const { getStats } = RTCPeerConnection.prototype;
        const width = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'videoWidth').get;
        let connectedAt = Infinity;
        const since = () => performance.now() - connectedAt;
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(...args) {
            super(...args);
            this.addEventListener('connectionstatechange', () => {
              if (this !== window.__hostPeer && this.connectionState === 'connected') connectedAt = Math.min(connectedAt, performance.now());
            });
          }
        };
        RTCPeerConnection.prototype.getStats = async function (...args) {
          const stats = await getStats.apply(this, args);
          if (this === window.__hostPeer || since() > comes + 1000) return stats;
          const here = Number(since() > comes);
          return new Map([['v', { type: 'inbound-rtp', kind: 'video', framesDecoded: 0, framesReceived: here, bytesReceived: here * 90000, packetsReceived: here * 80, packetsLost: 0 }]]);
        };
        Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { get() { return since() > comes + 1000 ? width.call(this) : 0; } });
      }, comes);
      server.statusCode = 0;
      await page.goto('about:blank');
      await page.goto(server.url);
      await connected(page);
      assert.equal(server.offers.length, 1, `${comes} ms: hanging up loses the picture`);
      await close();
    }
  });

  check('a screen that comes back into view while its first picture is on the way keeps its session', async () => {
    const { page, server, context, close } = await open({ wait: false, host: { statusCode: 503 }, expectErrors: true });
    await context.addInitScript(() => {
      let state = 'visible';
      Object.defineProperty(Document.prototype, 'visibilityState', { get: () => state });
      window.__show = (next) => { state = next; document.dispatchEvent(new Event('visibilitychange')); };
    });
    Object.assign(server, { statusCode: 0, pictureAfter: 5000 });
    await page.reload();
    await until(page, () => window.__hostPeer?.connectionState === 'connected');
    await page.waitForTimeout(300);
    for (const state of ['hidden', 'visible']) await page.evaluate((next) => window.__show(next), state);
    await connected(page);
    assert.equal(server.offers.length, 1);
    await close();
  });

  check('pagehide ends the session on the host, connected or still being answered', async () => {
    // The desktop app sends this event itself before it closes a screen, and waits for the requests.
    const { page, server, close } = await open({ expectErrors: true });
    const hide = () => page.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
    const ended = async (count) => {
      for (let i = 0; i < 50 && server.deleted.length < count; i++) await page.waitForTimeout(100);
      assert.deepEqual([server.deleted.length, server.sessions], [count, []]);
    };
    await hide();
    await ended(1);
    server.answerAfter = 1500;
    await page.reload();
    for (let i = 0; i < 50 && server.offers.length < 2; i++) await page.waitForTimeout(100);
    await hide();
    await ended(2);
    await close();
  });

  check('an answer without a usable address is not waited for until the browser gives up', async () => {
    const { page, server, close } = await open({ wait: false, expectErrors: true, host: { statusCode: 503 } });
    Object.assign(server, { unreachable: 'none', statusCode: 0 });
    await page.reload();
    await offered(server, 1, 0, 0);
    await until(page, () => document.getElementById('connectionSub').textContent === 'Connecting to the remote computer…');
    server.unreachable = 'dead';
    await offered(server, 2, server.offeredAt[0], 9900);
    await page.waitForTimeout(1000);
    server.unreachable = '';
    // Longer each time: a computer that is only very busy must get there as well.
    await offered(server, 3, server.offeredAt[1], 14900);
    await connected(page);
    assert.equal(server.offers.length, 3);
    await close();
  });

  check('a host that takes a request and never answers is asked again, and leaves a way forward', async () => {
    const { page, server, context, close } = await open({ expectErrors: true });
    // The half minute it has to answer, ten times as fast.
    await context.addInitScript(() => {
      const { timeout } = AbortSignal;
      AbortSignal.timeout = (ms) => timeout.call(AbortSignal, ms === 30000 ? 3000 : ms);
    });
    server.silent = '/api/offer';
    const before = server.offers.length;
    await page.reload();
    await offered(server, before + 2, 0, 0);
    assert.ok(server.offeredAt[before + 1] - server.offeredAt[before] > 2900);
    assert.match(await card(page), /Connecting to Studio PC/);
    server.silent = '';
    await connected(page);
    server.silent = '/api/status';
    await page.evaluate(() => document.getElementById('reconnect').click());
    await page.locator('#connection.failed #reconnect').waitFor();
    server.silent = '';
    await page.locator('#reconnect').click();
    await connected(page);
    await close();
  });

  check('a long outage is announced after five seconds', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    server.offerStatus = 503;
    await page.evaluate(() => { window.__at = performance.now(); window.__hostPeer.close(); });
    await until(page, () => !document.getElementById('connection').hidden);
    const waited = await page.evaluate(() => performance.now() - window.__at);
    assert.ok(waited > 4500, `card after ${waited} ms`);
    assert.match(await card(page), /Connecting to Studio PC/);
    server.offerStatus = 0;
    await connected(page);
    assert.equal((await phases(page)).at(-1), 'connected');
    await close();
  });

  check('a first connection and a refusal show at once', async () => {
    const { page, server, context, close } = await open({ native, wait: false, expectErrors: true });
    // Whatever shows now does not wait for the five seconds.
    await patient(context);
    await page.reload();
    await until(page, () => !document.getElementById('connection').hidden);
    await connected(page);
    server.offerStatus = 401;
    await page.evaluate(() => window.__hostPeer.close());
    await until(page, () => !document.getElementById('authForm').hidden);
    assert.equal((await phases(page)).at(-1), 'auth');
    const before = server.offers.length;
    server.offerStatus = 0;
    await page.evaluate(() => window.trViewer.nudge('resume'));
    await page.waitForTimeout(500);
    assert.equal(server.offers.length, before, 'nudge must not go round a sign-in');
    await close();
  });

  check('nudge leaves a live session alone and replaces a dead one once', async () => {
    const { page, server, context, close } = await open({ native, wait: false, expectErrors: true });
    await patient(context);
    await page.reload();
    await connected(page);
    await flowing(page);
    const first = server.offers.length;
    await page.evaluate(() => { trViewer.nudge('resume'); trViewer.nudge('network'); });
    await page.waitForTimeout(1600);
    assert.equal(server.offers.length, first);
    await watch(page);
    await page.evaluate(() => window.__hostPeer.getSenders().find((s) => s.track.kind === 'video').replaceTrack(null));
    await page.waitForTimeout(300);
    await page.evaluate(() => { for (const why of ['resume', 'network', 'resume']) trViewer.nudge(why); });
    await until(page, () => window.trViewer.state().healing);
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
    assert.match(await card(first.page), /다른 기기가 연결해서/);
    await first.page.waitForTimeout(1500);
    assert.equal(first.server.offers.length, 2, 'the two must not fight over the place');
    await second.close();
    await first.close();
  });

  check('disconnecting the others keeps the screens that are open here', async () => {
    const other = await open({ native, host: { slots: 2 } });
    const mine = await open({ server: other.server, native });
    await flowing(mine.page);
    const second = await mine.context.newPage();
    await second.goto(`${other.server.url}/display/d2`);
    await until(second, () => !document.getElementById('takeOver')?.hidden);
    await second.locator('#takeOver').click();
    await connected(second);
    for (const { page } of [other, mine]) await page.evaluate(() => window.__hostChannel.send('session-replaced'));
    await until(other.page, () => window.trViewer.state().phase === 'failed');
    for (const end = Date.now() + 25000; other.server.sessions.length < 2 && Date.now() < end;) await second.waitForTimeout(50);
    await until(mine.page, () => window.trViewer.state().phase === 'connected' && !window.trViewer.state().healing);
    assert.equal(await card(mine.page), false);
    assert.equal(other.server.sessions.length, 2);
    await mine.close();
    await other.close();
  });

  check('a session that ended while offline is ended on the host as soon as it can be reached', async () => {
    const { page, server, context, close } = await open({ native, expectErrors: true });
    await flowing(page);
    const [{ id }] = server.sessions;
    await page.locator('#stage').focus();
    await page.keyboard.down('Control');
    await context.setOffline(true);
    await page.evaluate(() => window.__hostPeer.close());
    await page.keyboard.up('Control');
    await until(page, () => window.trViewer.state().healing);
    await page.waitForTimeout(1000);
    assert.deepEqual(server.deleted, []);
    await context.setOffline(false);
    await until(page, () => window.trViewer.state().phase === 'connected');
    for (const end = Date.now() + 25000; server.sessions.length > 1 && Date.now() < end;) await page.waitForTimeout(50);
    assert.ok(server.deleted.length && server.deleted.every((path) => path.endsWith(`/${id}`)), `ended: ${server.deleted}`);
    const asked = server.deleted.length;
    await page.evaluate(() => window.trViewer.selectDisplay('d2'));
    await page.waitForTimeout(1000);
    assert.ok(!server.deleted.slice(asked).some((path) => path.endsWith(`/${id}`)), 'it goes on asking');
    await close();
  });

  check('a new attempt after giving up is shown as one', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    await flowing(page);
    server.offerStatus = 503;
    await page.evaluate(() => window.__hostPeer.close());
    await until(page, () => window.trViewer.state().healing);
    // Two minutes later.
    await page.evaluate(() => { const { now } = Date; Date.now = () => now() + 130000; });
    await until(page, () => window.trViewer.state().phase === 'failed');
    Object.assign(server, { offerStatus: 0, answerAfter: 8000 });
    await page.evaluate(() => window.trViewer.nudge('network'));
    await until(page, () => window.trViewer.state().phase !== 'failed', 6000);
    assert.match(await card(page), /Connecting to Studio PC/);
    await connected(page);
    await close();
  });

  check('back after a drop, a host whose places are all taken is asked again until the own old one is free', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    await flowing(page);
    server.offerStatus = 429;
    const before = server.offers.length;
    await page.evaluate(() => window.__hostPeer.close());
    for (const end = Date.now() + 25000; !server.refusedAt.length && Date.now() < end;) await page.waitForTimeout(50);
    await page.waitForTimeout(7500);
    assert.notEqual((await phases(page)).at(-1), 'failed');
    server.offerStatus = 0;
    await until(page, () => window.trViewer.state().phase === 'connected');
    assert.equal(server.offers.length, before + 1);
    await close();
  });

  check('a host that stays full says so, at once to a new visitor and soon to one that dropped', async () => {
    const { page, server, close } = await open({ native, expectErrors: true });
    await flowing(page);
    server.offerStatus = 429;
    const full = () => until(page, () => !document.getElementById('takeOver').hidden);
    await page.evaluate(() => window.__hostPeer.close());
    // Coming back to the page meanwhile does not begin the count again.
    await page.waitForTimeout(5000);
    await page.evaluate(() => trViewer.nudge('resume'));
    await full();
    const tries = server.refusedAt.length;
    const took = server.refusedAt.at(-1) - server.refusedAt[0];
    assert.ok(tries >= 7 && tries <= 8 && took > 9000, `${tries} tries in ${took} ms`);
    assert.match(await card(page), /another connection/);
    await page.waitForTimeout(3000);
    assert.equal(server.refusedAt.length, tries, 'it goes on asking');
    // Asked for by hand, or by someone new, the answer comes with the first try.
    const refusedAtOnce = async (count) => {
      for (const end = Date.now() + 25000; server.refusedAt.length < count && Date.now() < end;) await page.waitForTimeout(50);
      await full();
      assert.equal(server.refusedAt.length, count);
    };
    await page.locator('#reconnect').click();
    await refusedAtOnce(tries + 1);
    await page.reload();
    await refusedAtOnce(tries + 2);
    await close();
  });

  check('what the card says first is in the language of the person, however late that arrives', async () => {
    const { page, context, server, close } = await open({ locale: 'ko-KR', wait: false, expectErrors: true });
    await context.route('**/i18n-ko.js*', async (route) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await route.continue(); });
    server.offerStatus = 429;
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await until(page, () => !document.getElementById('takeOver').hidden);
    assert.match(await card(page), /자리가 다 찼어요/);
    await close();
  });

  // An app mutes a screen when another one of that computer is the one to be heard.
  for (const [how, quiet] of [['silent', () => window.__hostTone.stop()], ['muted by the app', () => window.trViewer.setMuted(true)]]) {
    check(`a forgotten tab gives its place back when ${how}, one that is being listened to does not`, async () => {
      const { page, server, context, close } = await open({ wait: false });
      await context.addInitScript(() => {
        const later = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => later(fn, ms === 600000 ? 700 : ms === 5000 ? 60000 : ms, ...rest);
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
      await page.evaluate(quiet);
      for (let t = 0; server.sessions.length === kept && t < 200; t++) await page.waitForTimeout(100);
      assert.equal(server.sessions.length, kept - 1);
      assert.equal(server.offers.length, before);
      await watch(page);
      await page.evaluate(() => window.__show('visible'));
      await until(page, () => window.trViewer.state().phase === 'connected');
      assert.equal(server.offers.length, before + 1);
      assert.deepEqual(await page.evaluate(() => window.__seen), { card: false, blank: false });
      await close();
    });
  }

  check('coming back online replaces a session that only looks alive', async () => {
    const { page, server, close } = await open({});
    await flowing(page);
    const before = server.offers.length;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(1600);
    assert.equal(server.offers.length, before);
    await page.evaluate(() => window.__hostPeer.getSenders().find((s) => s.track.kind === 'video').replaceTrack(null));
    await page.waitForTimeout(300);
    const start = Date.now();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await offered(server, before + 1, start, 1000);
    await close();
  });

  // Three answers to "is it still there?" on the way back from another app, from a still desktop.
  // At this speed a picture takes far longer than the page waits, however small it was compressed.
  // That is some 40 kB, or twenty seconds: what has to happen before it is there gets less.
  const CRAWL = { delay: 100, kbps: 16 };
  // The page gives a picture minutes; the checks make that time pass.
  const skipAhead = (page) => page.evaluate(() => { const now = performance.now.bind(performance); performance.now = () => now() + 180000; });
  const slowNote = (page) => page.evaluate(() => {
    const shown = (id) => document.getElementById(id).checkVisibility();
    return shown('connectionSub') && shown('reconnect') && document.getElementById('connectionSub').textContent;
  });
  const SLOW = 'The connection is slow. The picture is on its way…';
  /** After a return the old picture stays in sight, marked as old, and what the person does already works. */
  const oldNote = (page) => page.evaluate(() => document.getElementById('screen').classList.contains('old') &&
    document.getElementById('transferToastAction').checkVisibility() && document.getElementById('transferToastText').textContent);
  const OLD = 'Slow connection: this is an old picture. Clicks and keys already work.';
  const noted = async (page) => {
    await until(page, () => document.getElementById('screen').classList.contains('old'));
    assert.equal(await oldNote(page), OLD);
    await until(page, () => getComputedStyle(document.getElementById('transferToast')).opacity === '1');
  };
  const inputWorks = async (page) => {
    await page.evaluate(() => window.__wire.splice(0));
    const box = await page.locator('#screen').boundingBox();
    await page.mouse.click(box.x + box.width / 3, box.y + box.height / 3);
    await page.keyboard.press('a');
    await until(page, () => [2, 3, 'KeyA'].every((it) => window.__wire.some((e) => (e.code || e.bytes[0]) === it)));
  };
  const RETURNS = {
    'fast link: the same session goes on, without the picture that stood in': [{}, async ({ page, after, offers, decoded, before }) => {
      await decoded(before);
      await after(2500);
      assert.equal(offers(), 0);
      assert.equal(await page.evaluate(() => document.getElementById('screen').hasAttribute('poster') || !document.getElementById('lastPicture').hidden), false, 'an old picture could come back');
    }],
    'slow but arriving: the session is kept until its picture is there': [CRAWL, async ({ page, after, offers, decoded, before, link }) => {
      await after(3500);
      assert.equal(await oldNote(page), false, 'too soon to call it slow');
      await noted(page);
      assert.equal(offers(), 0);
      assert.equal(await decoded(), before, 'the link is not slow enough to tell');
      await shot(page, 'return-slow');
      await inputWorks(page);
      link.kbps = 0;
      await decoded(before);
      await until(page, () => !document.getElementById('screen').classList.contains('old') && document.getElementById('transferToast').hidden);
      assert.equal(offers(), 0);
      // The note goes when the picture is decoded, the old picture when the new one is there.
      await until(page, () => !document.getElementById('screen').hasAttribute('poster') && document.getElementById('lastPicture').hidden);
    }],
    'nothing arrives: replaced as fast as ever': [{ down: true }, async ({ replaced }) => replaced(1100)],
    'arriving without end: replaced in the end': [CRAWL, async ({ page, after, offers, replaced }) => {
      await after(7000);
      assert.equal(offers(), 0);
      await skipAhead(page);
      await replaced(7000);
    }],
  };
  const PICTURE = 0.34; // in the bar at its lower edge: just above it, a letter may be there
  for (const [name, [slow, look]] of Object.entries(RETURNS)) check(`return, ${name}`, async () => {
    const link = {};
    const { page, server, context, close } = await open({ native, size: { width: 390, height: 844 }, touch: true, wait: false, host: { link }, expectErrors: true });
    await patient(context);
    await page.reload();
    await connected(page);
    await page.evaluate(() => {
      const { getStats } = RTCPeerConnection.prototype;
      RTCPeerConnection.prototype.getStats = function (...args) { window.__viewerPeer = this; return getStats.apply(this, args); };
    });
    await still(page);
    const offers = server.offers.length;
    /** Pictures so far, once there are more than `than`. */
    const decoded = async (than = -1) => {
      for (const end = Date.now() + 25000; ; await page.waitForTimeout(50)) {
        const n = await page.evaluate(async () => [...(await window.__viewerPeer.getStats()).values()].find((r) => r.type === 'inbound-rtp' && r.kind === 'video').framesDecoded);
        if (n > than) return n;
        assert.ok(Date.now() < end, 'no picture');
      }
    };
    Object.assign(link, slow);
    const before = await decoded();
    await watch(page);
    const start = Date.now();
    const after = (ms) => page.waitForTimeout(start + ms - Date.now());
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    // Looked at all the way through the change from the last picture to the new one, not at one moment of it.
    while (Date.now() < start + 900) {
      const red = await pixel(page, PICTURE);
      if (red > 100) continue;
      await shot(page, 'return-dark');
      assert.fail(`the last picture is gone: ${await page.evaluate(([value, ms]) => {
        const video = document.getElementById('screen');
        return JSON.stringify({ value, ms, old: video.className, poster: video.poster.length, covered: !document.getElementById('lastPicture').hidden,
          width: video.videoWidth, ready: video.readyState, stream: Boolean(video.srcObject), seen: window.__seen });
      }, [red, Date.now() - start])}`);
    }
    await shot(page, `return-${Object.keys(RETURNS).indexOf(name)}`);
    await look({ page, link, after, decoded, before, offers: () => server.offers.length - offers, replaced: (from) => offered(server, offers + 1, start, from) });
    assert.deepEqual(await page.evaluate(() => window.__seen), { card: false, blank: false });
    await close();
  });

  check('return: a picture that comes before the video is ready for it is not lost', async () => {
    const { page, close } = await open({ native, size: { width: 390, height: 844 }, touch: true, wait: false });
    await connected(page);
    await still(page);
    await page.evaluate(() => {
      const { requestAnimationFrame: soon } = window;
      window.requestAnimationFrame = (fn) => { window.requestAnimationFrame = soon; return setTimeout(fn, 600); };
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(700);
    await until(page, () => !document.getElementById('screen').poster && document.getElementById('lastPicture').hidden, 4000);
    await close();
  });

  check('return, slow, on a computer: the note goes when the picture comes', async () => {
    const link = {};
    const { page, server, close } = await open({ host: { link }, expectErrors: true });
    await still(page);
    const offers = server.offers.length;
    Object.assign(link, CRAWL);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await noted(page);
    await shot(page, 'return-slow-computer');
    await inputWorks(page);
    link.kbps = 0;
    await until(page, () => !document.getElementById('screen').classList.contains('old') && document.getElementById('transferToast').hidden);
    assert.equal(server.offers.length, offers);
    await close();
  });

  for (const arrives of [true, false]) check(`first picture, ${arrives ? 'slow but arriving: the session is kept' : 'nothing arrives: tried again after four seconds'}`, async () => {
    const link = { ...CRAWL };
    const { page, server, context, close } = await open({ native, wait: false, host: { link }, expectErrors: true });
    await context.addInitScript((video) => {
      window.__still = true;
      window.RTCPeerConnection = class extends RTCPeerConnection {
        addTrack(track, ...rest) { const sender = super.addTrack(track, ...rest); if (!video && track.kind === 'video') sender.replaceTrack(null); return sender; }
        // Empty packets that only probe the link are no picture. Chromium sends some now and then; here always.
        async getStats(...args) {
          const stats = await super.getStats(...args);
          if (video) return stats;
          return new Map([...stats].map(([id, r]) => [id, r.type === 'inbound-rtp' && r.kind === 'video' ? { ...r, packetsReceived: Math.round(performance.now()) } : r]));
        }
      };
    }, arrives);
    await page.goto('about:blank');
    const before = server.offers.length;
    await page.goto(server.url);
    await until(page, () => window.__hostPeer?.connectionState === 'connected');
    const start = Date.now();
    if (!arrives) await offered(server, before + 2, start, 3000);
    else {
      await until(page, (text) => document.getElementById('connectionSub').textContent === text, 20000, SLOW);
      assert.equal(await slowNote(page), SLOW);
      await page.waitForTimeout(start + 9000 - Date.now());
      assert.equal(server.offers.length, before + 1);
      await shot(page, 'first-slow');
      const failed = () => page.evaluate(() => document.getElementById('connection').classList.contains('failed'));
      await page.locator('#reconnect').click();
      await offered(server, before + 2, start, 9000);
      await until(page, () => window.__hostPeer?.connectionState === 'connected');
      await page.waitForTimeout(5000);
      assert.equal(await failed(), false);
      // Minutes later it is still not whole: it is not lost, but too slow.
      await skipAhead(page);
      await until(page, () => document.getElementById('connection').classList.contains('failed'));
      assert.equal(await card(page), 'The connection is too slow for a picture.');
      assert.equal(await page.locator('#reconnect').isVisible(), true);
      await shot(page, 'first-too-slow');
      assert.equal(server.offers.length, before + 2);
    }
    await close();
  });

  check('a picture that comes in whole but cannot be decoded falls back to H.264 as fast as ever', async () => {
    const { page, server, context, close } = await open({ wait: false, expectErrors: true });
    await context.addInitScript(() => {
      const { getStats } = RTCPeerConnection.prototype;
      const began = performance.now();
      RTCPeerConnection.prototype.getStats = async function (...args) {
        const stats = await getStats.apply(this, args);
        if (this === window.__hostPeer) return stats;
        const frames = Math.round((performance.now() - began) / 66);
        return new Map([...stats].filter(([, r]) => !(r.type === 'inbound-rtp' && r.kind === 'video')).concat([
          ['c', { type: 'codec', mimeType: 'video/H265' }],
          ['v', { type: 'inbound-rtp', kind: 'video', codecId: 'c', framesDecoded: 0, framesReceived: frames, bytesReceived: frames * 20000, packetsReceived: frames * 20, packetsLost: 0 }],
        ]));
      };
      window.RTCPeerConnection = class extends RTCPeerConnection {
        addTrack(track, ...rest) { const sender = super.addTrack(track, ...rest); if (track.kind === 'video') sender.replaceTrack(null); return sender; }
      };
    });
    await page.goto('about:blank');
    const before = server.offers.length;
    await page.goto(server.url);
    await until(page, () => /H\.264/.test(document.getElementById('transferToastText').textContent), 40000);
    // As fast as ever: the second session that shows nothing is the last one with H.265.
    await offered(server, before + 3, 0, 0);
    await close();
  });

  check('given up, a page left open still finds the computer again by itself', async () => {
    const { page, server, context, close } = await open({ wait: false, expectErrors: true, host: { statusCode: 503 } });
    await context.addInitScript(() => {
      const every = window.setInterval;
      window.setInterval = (fn, ms, ...rest) => every(fn, ms === 15000 ? 300 : ms, ...rest);
    });
    await page.reload();
    await until(page, () => document.getElementById('connection').classList.contains('failed'));
    server.statusCode = 0;
    await connected(page);
    await close();
  });

  check('a new session for a monitor that was unplugged: a browser tab goes to another one, the desktop app says so', async () => {
    for (const shell of [null, { ...native, kind: 'desktop', clientPlatform: 'windows' }]) {
      const { page, server, close } = await open({ at: '/display/d2', native: shell, host: { displays: 2 }, expectErrors: true });
      server.displays = server.displays.slice(0, 1);
      await page.evaluate(() => window.__hostPeer.close());
      if (shell) {
        await until(page, () => /off or unplugged/.test(document.getElementById('connectionTitle').textContent));
        await page.waitForTimeout(500); // it fades in
        await shot(page, 'monitor-gone');
        assert.equal(new URL(page.url()).pathname, '/display/d2');
        await page.click('#otherDisplays button');
      }
      await until(page, () => location.pathname === '/display/d1');
      await connected(page);
      await close();
    }
  });
}
