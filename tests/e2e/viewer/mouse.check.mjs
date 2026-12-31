export default function ({ check, open, arrived, assert }) {
  const raw = async (page) => {
    await arrived(page);
    return page.evaluate(() => window.__wire.splice(0).filter((e) => e.op === 'raw').map(({ bytes }) => {
      const data = new DataView(new Uint8Array(bytes).buffer);
      return bytes[0] === 4 ? { dx: data.getFloat32(7, true), dy: data.getFloat32(11, true) }
        : bytes[0] === 1 ? { x: data.getUint16(2, true) / 65535, y: data.getUint16(4, true) / 65535 } : {};
    }));
  };

  check('a flick into the black bar takes the pointer to the edge of the picture', async () => {
    // 16:9 in a tall window: bars above and below.
    const { page, close } = await open({ client: 'windows', size: { width: 1000, height: 900 } });
    await page.evaluate(() => {
      const move = (y) => document.getElementById('stage').dispatchEvent(new MouseEvent('mousemove', { clientX: 500, clientY: y, bubbles: true }));
      window.__move = move;
      move(450);
      move(700);
    });
    assert.ok((await raw(page)).at(-1).y < 0.97);
    await page.evaluate(() => window.__move(880));
    assert.equal((await raw(page)).at(-1)?.y, 1);
    await page.evaluate(() => { window.__move(870); window.__move(860); });
    assert.deepEqual((await raw(page)).filter((e) => e.y < 1), [], 'and stays there');
    await close();
  });

  check('between two whole pixels of the page there is another one of the screen', async () => {
    const { page, close } = await open({ client: 'windows' });
    const at = [];
    for (const x of [600, 600.4, 600.8]) {
      await page.mouse.move(x, 400);
      at.push((await raw(page)).findLast((e) => 'x' in e)?.x);
    }
    assert.ok(at[0] < at[1] && at[1] < at[2], at.join());
    await page.mouse.down();
    await page.mouse.up();
    await close();
  });

  check('a notch of the wheel is 100 px from Firefox too, which counts in lines', async () => {
    const { page, close } = await open({ client: 'windows' });
    await raw(page);
    await page.evaluate(() => document.getElementById('stage').dispatchEvent(new WheelEvent('wheel', {
      clientX: 600, clientY: 400, deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true })));
    assert.deepEqual((await raw(page)).filter((e) => 'dy' in e).map((e) => Math.round(e.dy)), [100]);
    await close();
  });
}
