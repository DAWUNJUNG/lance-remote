// Who may connect: a new device asks, one that may sees the list, and a computer serves one device at a time.
export default function ({ check, open, shot, assert }) {
  const shows = (page, id, pattern) => page.waitForFunction(([id, source]) => {
    const el = document.getElementById(id);
    return el.checkVisibility() && new RegExp(source).test(el.textContent);
  }, [id, pattern.source], { timeout: 15000, polling: 50 });
  const person = { locale: 'ko-KR', wait: false, expectErrors: true };
  const connected = (page) => page.waitForFunction(() => document.getElementById('connection').hidden, null, { timeout: 25000 });

  check('a device that is new to a computer asks on a press and is told the number', async () => {
    const { page, server, close } = await open(person);
    const notYet = { status: 401, body: { error: 'This device is not allowed yet.', code: 'device', authRequired: true } };
    server.answers['/api/status'] = notYet;
    await page.reload();
    await shows(page, 'connectionTitle', /^이 컴퓨터에 처음 연결하는 기기예요$/);
    assert.equal(await page.locator('#authForm').isVisible(), false, 'no code helps here');
    await shot(page, 'device-ask');
    const ask = page.locator('#askPhone');
    assert.equal(await ask.textContent(), '연결 요청하기');

    // The computer does not know yet who this is: it can be asked again.
    server.answers['/api/ask'] = notYet;
    await ask.click();
    await shows(page, 'connectionTitle', /^이 컴퓨터에 처음/);
    server.answers['/api/ask'] = { status: 200, body: { id: 'q', number: '47', waiting: true } };
    await ask.click();
    await shows(page, 'connectionSub', /47/);
    await shot(page, 'device-asked');
    server.answers['/api/ask'] = { status: 403, body: { error: 'x', code: 'refused' } };
    await shows(page, 'connectionTitle', /^허용하지 않았거나/);
    server.answers['/api/ask'] = { status: 429, body: { error: 'x', code: 'refused' } };
    await ask.click();
    await shows(page, 'connectionTitle', /^1분 뒤에/);
    server.answers['/api/ask'] = { status: 200, body: { id: 'q', number: '12', waiting: false } };
    delete server.answers['/api/status'];
    await ask.click();
    await connected(page);
    await close();
  });

  check('a computer that another device uses says which one, and is taken over only on a press', async () => {
    const { page, server, close } = await open(person);
    server.answers['/api/offer'] = { status: 409, body: { error: 'Another device is using this computer.', code: 'in-use', by: 'Living room' } };
    await page.reload();
    await shows(page, 'connectionTitle', /^Living room에서 이 컴퓨터를 쓰고 있어요$/);
    await shows(page, 'connectionSub', /한 번에 한 기기만/);
    await shot(page, 'in-use');
    const before = server.offers.length;
    delete server.answers['/api/offer'];
    await page.waitForTimeout(3000);
    assert.equal(server.offers.length, before, 'it does not try by itself');
    await page.locator('#takeOver').click();
    await connected(page);
    assert.equal(server.offers.at(-1).takeOver, true);
    assert.equal(server.offers.at(-1).clientId, undefined, 'the other windows of this device stay');
    await page.reload();
    await connected(page);
    assert.equal(server.offers.at(-1).takeOver, undefined);
    await close();
  });

  check('the devices of a computer are answered, removed and remembered from its page', async () => {
    const { page, server, context, close } = await open(person);
    const now = Math.floor(Date.now() / 1000);
    const list = {
      on: true,
      asking: [{ id: 'q', name: 'New <b>phone</b>', number: '47', left: 100 }],
      allowed: [{ id: 'n1', name: 'MacBook', since: now, online: true, here: true }, { id: 'n2', name: 'Old phone', since: now, online: false, here: false }],
      log: [{ at: now, id: 'n1', name: 'MacBook', what: 'connected' }, { at: now - 90, id: 'n2', name: 'Old phone', what: 'allowed' }],
    };
    server.answers['/api/devices'] = { status: 200, body: list };
    const sent = [];
    page.on('request', (request) => { if (request.url().endsWith('/api/devices') && request.method() === 'POST') sent.push(request.postDataJSON()); });
    await page.reload();
    await connected(page);
    await page.locator('#qualityButton').click();
    const box = page.locator('.devices');
    await box.getByText('New <b>phone</b>에서 연결하려고 해요').waitFor({ timeout: 5000 }); // opens by itself, and a name is only text
    await shot(page, 'devices');
    await box.getByRole('button', { name: /^허용: New/ }).click();
    assert.deepEqual(sent.pop(), { allow: 'q' });
    assert.equal(await box.getByRole('button', { name: /MacBook/ }).count(), 0, 'nobody removes the device in their hand');
    await box.getByRole('button', { name: '빼기: Old phone' }).click();
    assert.deepEqual(sent, [], 'asks once more');
    await page.waitForTimeout(3500); // the list is read again and stays as it is
    await box.getByRole('button', { name: '정말 뺄까요? Old phone' }).click();
    assert.deepEqual(sent.pop(), { remove: 'n2' });
    await box.getByRole('button', { name: '바로 허용' }).click();
    assert.deepEqual(sent.pop(), { on: false });

    // A computer without such a list shows nothing of it.
    server.answers['/api/devices'] = { status: 404, body: { error: 'x' } };
    await context.setOffline(false);
    await page.reload();
    await connected(page);
    await page.locator('#qualityButton').click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.devices').isVisible(), false);
    await close();
  });
}
