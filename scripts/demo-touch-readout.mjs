import assert from 'node:assert/strict';

const prompt = 'Use the sample buttons or move the pointer over the plot to inspect a sample.';
const gap = 'X 2 · Measured gap (null) · Reference gap (undefined)';

export async function checkDemoTouchReadout(page, initialTarget) {
  const chart = page.locator('.chart');
  const canvas = page.locator('canvas');
  const target = page.locator('#target');
  const data = page.locator('#data');
  const sample = page.locator('#sample');
  const announcement = page.locator('#sample-announcement');
  const reference = page.getByRole('checkbox', { name: 'Show reference series' });
  const next = page.getByRole('button', { name: 'Next sample' });
  const previous = page.getByRole('button', { name: 'Previous sample' });
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const ready = () => page.waitForFunction(() => !document.querySelector('#data').disabled);
  const read = async () => [await sample.textContent(), await announcement.textContent()];
  const session = await page.context().newCDPSession(page);
  try {
    await ready();
    if (initialTarget !== 'js') {
      await target.selectOption(initialTarget);
      await ready();
    }
    const positions = async () => {
      await canvas.scrollIntoViewIfNeeded();
      await frame();
      return canvas.evaluate(node => {
        const { left, top, width, height } = node.getBoundingClientRect();
        // The demo has an explicit 640×360 CSS plot fixture with fixed axes.
        const cssX = position => Math.round(left + width * position / 640);
        const cssY = position => Math.round(top + height * position / 360);
        const point = index => [cssX(92 + 536 * index / 4), cssY(112)];
        return {
          one: point(1), two: point(2),
          below: [point(1)[0], cssY(315)],
          left: [cssX(36), point(1)[1]],
        };
      });
    };
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      window.tapReadoutEvents = [];
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'pointermove', 'click']) {
        canvas.addEventListener(type, e => {
          window.tapReadoutEvents.push([type, e.pointerType, e.isTrusted, e.defaultPrevented]);
        });
      }
    });
    const trace = () => page.evaluate(() => window.tapReadoutEvents.splice(0));
    const status = await page.locator('#chart-status').textContent();
    const tap = async coords => {
      await page.touchscreen.tap(...coords);
      await frame();
    };
    assert.deepEqual(await read(), [prompt, '']);
    assert.equal(await canvas.evaluate(node => getComputedStyle(node).touchAction), 'auto');
    await tap((await positions()).one);
    assert.deepEqual(await read(), ['X 1 · Measured 2 · Reference 3', 'Sample 2: X 1 · Measured 2 · Reference 3']);
    const genuine = await trace();
    assert.ok(genuine.some(event => event.join() === 'click,touch,true,false'));
    assert.equal(await next.getAttribute('aria-disabled'), 'false');
    assert.equal(await previous.getAttribute('aria-disabled'), 'false');
    await next.tap();
    assert.deepEqual(await read(), [gap, `Sample 3: ${gap}`]);
    await previous.tap();
    assert.match(await sample.textContent(), /^X 1 ·/);
    await tap((await positions()).two);
    const selectedGap = [gap, `Sample 3: ${gap}`];
    assert.deepEqual(await read(), selectedGap);

    for (const point of ['below', 'left']) {
      await tap((await positions())[point]);
      assert.deepEqual(await read(), selectedGap, 'axis tap selected a sample');
    }
    await page.locator('#chart-status').tap();
    assert.deepEqual(await read(), selectedGap, 'tap outside the canvas selected a sample');

    let [x, y] = (await positions()).one;
    await canvas.evaluate((node, [clientX, clientY]) => {
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        node.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 42, clientX, clientY,
        }));
      }
    }, [x, y]);
    assert.deepEqual(await read(), selectedGap, 'untrusted tap selected a sample');

    const touch = (type, points = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    const a = (x, y) => ({ id: 7, x, y });
    await touch('touchStart', [a(x, y)]);
    await touch('touchMove', [a(x + 2, y + 1)]);
    await touch('touchEnd');
    await frame();
    assert.match(await sample.textContent(), /^X 1 ·/, 'small tap jitter rejected a trusted touch click');
    await tap((await positions()).two);
    assert.deepEqual(await read(), selectedGap);
    [x, y] = (await positions()).one;
    await trace();
    await touch('touchStart', [a(x, y)]);
    await touch('touchMove', [a(x + 6, y)]);
    await touch('touchMove', [a(x, y)]);
    await touch('touchEnd');
    await frame();
    assert.deepEqual(await read(), selectedGap, 'out-and-back finger motion selected a sample');
    const motion = await trace();
    assert.ok(motion.some(event => event.join() === 'pointermove,touch,true,false'), 'motion was not delivered');
    assert.ok(motion.some(event => event.join() === 'click,touch,true,false'), 'expected Chromium to still dispatch a click after this short drag');

    await touch('touchStart', [a(x, y)]);
    await touch('touchCancel');
    await frame();
    assert.deepEqual(await read(), selectedGap, 'pointer cancellation selected a sample');
    assert.ok((await trace()).some(event => event.join() === 'pointercancel,touch,true,false'));

    await touch('touchStart', [a(x, y)]);
    await touch('touchStart', [a(x, y), { id: 8, x: 5, y }]);
    await touch('touchEnd', [a(x, y)]); // Lift the extra finger first.
    await touch('touchEnd');
    await frame();
    assert.deepEqual(await read(), selectedGap, 'two fingers selected a sample');

    const beforeScroll = await chart.evaluate(node => node.scrollLeft);
    await touch('touchStart', [a(x, y)]);
    for (const distance of [18, 44, 85, 120]) {
      await touch('touchMove', [a(x - distance, y)]);
      await frame();
    }
    await touch('touchEnd');
    await page.waitForFunction(before => document.querySelector('.chart').scrollLeft > before, beforeScroll);
    assert.deepEqual(await read(), selectedGap, 'native horizontal pan selected a sample');
    await chart.evaluate(node => { node.scrollLeft = 0; });
    await frame();
    assert.equal(await page.locator('#chart-status').textContent(), status, 'tap or pan changed the X range');

    await reference.uncheck();
    assert.deepEqual(await read(), selectedGap);
    await page.setViewportSize({ width: 410, height: 720 });
    await frame();
    assert.deepEqual(await read(), selectedGap, 'resize lost the persistent touch sample');
    const other = initialTarget === 'js' ? 'wasm-gc' : 'js';
    await target.selectOption(other);
    await ready();
    assert.equal(await target.inputValue(), other);
    assert.equal(await reference.isChecked(), false);
    assert.deepEqual(await read(), selectedGap, 'backend switch lost the persistent touch sample');
    await data.tap();
    assert.deepEqual(await read(), [prompt, ''], 'new dataset retained the old selection');
    await tap((await positions()).two);
    const newGap = 'X 2 · Measured gap (null) · Reference 4';
    assert.deepEqual(await read(), [newGap, `Sample 3: ${newGap}`]);
    assert.equal(await canvas.evaluate(node => getComputedStyle(node).touchAction), 'auto');
  } finally {
    await session.detach();
  }
}
