import assert from 'node:assert/strict';

const nullGap = 'X 2 · Measured gap (null) · Reference gap (undefined)';

export async function fillXRange(page, min, max) {
  await page.getByRole('spinbutton', { name: 'Minimum X' }).fill(String(min));
  await page.getByRole('spinbutton', { name: 'Maximum X' }).fill(String(max));
}

async function openDemo(page, url, backend) {
  const target = page.getByLabel('Renderer');
  const selectBackend = async value => {
    await target.selectOption(value);
    await page.waitForFunction(() => !document.querySelector('#data').disabled);
  };
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('#data').disabled);
  if (backend !== 'js') await selectBackend(backend);
  return selectBackend;
}

// Watch actual canvas writes, pixels and live-region updates.
async function monitor(page) {
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const context = canvas.getContext('2d');
    const putImageData = context.putImageData.bind(context);
    const live = document.querySelector('#sample-announcement');
    const log = window.sampleTestLog = { draws: 0, mutations: [] };
    context.putImageData = (...args) => {
      log.draws++;
      putImageData(...args);
    };
    new MutationObserver(records => {
      for (const record of records) {
        log.mutations.push({
          text: record.target.textContent,
          removalOnly: record.type === 'childList' &&
            record.removedNodes.length > 0 && record.addedNodes.length === 0,
        });
      }
    }).observe(live, { childList: true, characterData: true, subtree: true });
  });
  const mutations = [];
  const snapshot = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      ...window.sampleTestLog,
      liveText: document.querySelector('#sample-announcement').textContent,
      size: [canvas.width, canvas.height, canvas.style.width, canvas.style.height],
      pixels: canvas.toDataURL(),
    };
  });
  function checkLiveRegion(current) {
    assert.deepEqual(current.mutations, mutations, 'unexpected live-region mutations');
    assert.equal(current.liveText, mutations.at(-1)?.text ?? '', 'unexpected live-region text');
  }
  let baseline = await snapshot();
  return {
    async check(index, readout) {
      if (index !== undefined) mutations.push({ text: `Sample ${index + 1}: ${readout}`, removalOnly: false });
      const current = await snapshot();
      checkLiveRegion(current);
      assert.equal(current.draws, baseline.draws, 'sample interaction redrew the canvas');
      assert.deepEqual(current.size, baseline.size);
      assert.ok(current.pixels === baseline.pixels, 'sample interaction changed the canvas pixels');
    },
    async afterPaint({ samePixels = false, cleared = false } = {}) {
      if (cleared) mutations.push({ text: '', removalOnly: true });
      const current = await snapshot();
      checkLiveRegion(current);
      assert.equal(current.draws, baseline.draws + 1);
      assert.deepEqual(current.size, baseline.size);
      assert.equal(current.pixels === baseline.pixels, samePixels);
      baseline = current;
    },
  };
}

async function checkAX(cdp, text, present) {
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const found = nodes.some(node => !node.ignored && node.name?.value?.includes(text));
  assert.equal(found, present, `Chromium AX tree ${present ? 'should expose' : 'still exposes'} ${text}`);
}

async function keyboardAndPointer(page, url, backend, prompt) {
  const switchTo = await openDemo(page, url, backend);
  const previous = page.getByRole('button', { name: 'Previous sample' });
  const next = page.getByRole('button', { name: 'Next sample' });
  const minimum = page.getByRole('spinbutton', { name: 'Minimum X' });
  const maximum = page.getByRole('spinbutton', { name: 'Maximum X' });
  const apply = page.getByRole('button', { name: 'Apply X range' });
  const reset = page.getByRole('button', { name: 'Reset X range' });
  const reference = page.getByRole('checkbox', { name: 'Show reference series' });
  const status = page.getByRole('status');
  const error = page.getByRole('alert').and(page.locator('#x-range-error'));
  const canvas = page.getByRole('img');
  const sample = page.locator('#sample');
  const log = await monitor(page);
  const readout = async text => assert.equal(await sample.innerText(), text);
  const focused = button => button.evaluate(node => document.activeElement === node);
  async function point(x) {
    const rect = await canvas.boundingBox();
    await page.mouse.move(rect.x + x, rect.y + 40);
  }
  async function step(action, index, expected) {
    await action();
    await readout(expected);
    await log.check(index, expected);
  }

  await readout(prompt);
  await reset.focus();
  await page.keyboard.press('Tab');
  assert.ok(await focused(reference));
  assert.ok(await reference.isChecked());
  await page.keyboard.press('Tab');
  assert.ok(await focused(previous));
  await step(() => page.keyboard.press('Enter'), 4, 'X 4 · Measured 5 · Reference gap (null)');
  await page.keyboard.press('Tab');
  assert.ok(await focused(next), 'the disabled edge remains in the tab order');
  assert.ok(await next.isDisabled());
  await step(async () => {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await next.click({ force: true });
  }, undefined, 'X 4 · Measured 5 · Reference gap (null)');
  assert.ok(await focused(next));

  await step(() => previous.click(), 3, 'X 3 · Measured 4 · Reference 2.5');
  await step(() => page.keyboard.press('Space'), 2, nullGap);
  await step(() => point(226), undefined, 'X 1 · Measured 2 · Reference 3');
  await step(() => point(15), undefined, nullGap); // Canvas margin, outside the plot.
  await step(() => point(226), undefined, 'X 1 · Measured 2 · Reference 3');
  await step(() => page.mouse.move(1, 1), undefined, nullGap);
  await step(() => point(226), undefined, 'X 1 · Measured 2 · Reference 3');
  await page.setViewportSize({ width: 760, height: 640 });
  await page.waitForFunction(text => document.querySelector('#sample').textContent === text, nullGap);
  await log.check();
  await step(() => point(627), undefined, 'X 4 · Measured 5 · Reference gap (null)');

  // Tab through the labeled controls and submit a non-preset range from the number field.
  await page.getByRole('button', { name: 'Update data' }).focus();
  await page.keyboard.press('Tab');
  assert.ok(await focused(minimum));
  await page.keyboard.type('0.375');
  await page.keyboard.press('Tab');
  assert.ok(await focused(maximum));
  await page.keyboard.type('3.625');
  await page.keyboard.press('Enter');
  assert.match(await status.innerText(), /^X 0.375 to 3.625 · Y 1.8 to 4.2$/);
  assert.ok(await focused(maximum));
  await readout(nullGap);
  await log.afterPaint();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Accessibility.enable');
  const retained = 'Sample 3: ' + nullGap;
  const confirmed = await status.innerText();
  for (const [min, max, message] of [
    ['', 3, /finite number/],
    [2, 2, /must be less/],
    [3, 2, /must be less/],
    ['-1e308', '1e308', /cannot be displayed/],
  ]) {
    await fillXRange(page, min, max);
    await apply.click();
    assert.match(await error.innerText(), message);
    assert.equal(await minimum.getAttribute('aria-invalid'), 'true');
    assert.equal(await status.innerText(), confirmed);
    await readout(nullGap);
    await checkAX(cdp, retained, true);
    await log.check();
  }
  await minimum.fill('');
  await minimum.press('e');
  assert.ok(await minimum.evaluate(input => input.validity.badInput));
  await minimum.press('Enter');
  assert.match(await error.innerText(), /finite number/);
  assert.equal(await status.innerText(), confirmed);
  await readout(nullGap);
  await checkAX(cdp, retained, true);
  await log.check();

  await fillXRange(page, 7.25, 8.75);
  await switchTo(backend === 'js' ? 'wasm-gc' : 'js');
  assert.equal(await status.innerText(), confirmed);
  assert.equal(await minimum.inputValue(), '0.375');
  assert.equal(await maximum.inputValue(), '3.625');
  await checkAX(cdp, retained, true);
  await readout(nullGap);
  await log.afterPaint({ samePixels: true });
  await step(() => next.click(), 3, 'X 3 · Measured 4 · Reference 2.5');
  assert.ok(await next.isDisabled());
  assert.ok(await focused(next));
  await step(() => page.keyboard.press('Space'), undefined, 'X 3 · Measured 4 · Reference 2.5');
  await step(() => previous.click(), 2, nullGap);
  await step(() => page.keyboard.press('Enter'), 1, 'X 1 · Measured 2 · Reference 3');
  assert.ok(await previous.isDisabled());
  assert.ok(await focused(previous), 'reaching the first visible sample must retain focus');
  await step(async () => {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await previous.click({ force: true });
  }, undefined, 'X 1 · Measured 2 · Reference 3');
  assert.ok(await focused(previous));

  await reset.focus();
  await page.keyboard.press('Space');
  assert.match(await status.innerText(), /^X 0 to 4 /);
  assert.deepEqual([await minimum.inputValue(), await maximum.inputValue()], ['', '']);
  await readout('X 1 · Measured 2 · Reference 3');
  await log.afterPaint();
  await step(() => previous.click(), 0, 'X 0 · Measured 1 · Reference 2');
  const excluded = 'Sample 1: X 0 · Measured 1 · Reference 2';
  await checkAX(cdp, excluded, true);
  await fillXRange(page, 0.5, 3.5);
  await apply.click();
  await readout(prompt);
  await log.afterPaint({ cleared: true });
  await checkAX(cdp, excluded, false);
  await step(() => next.click(), 1, 'X 1 · Measured 2 · Reference 3');
  const replaced = 'Sample 2: X 1 · Measured 2 · Reference 3';
  await checkAX(cdp, replaced, true);
  await page.getByRole('button', { name: 'Update data' }).click();
  assert.match(await status.innerText(), /^X 0 to 4 · Y 1.5 to 7.5$/);
  assert.deepEqual([await minimum.inputValue(), await maximum.inputValue()], ['', '']);
  await readout(prompt);
  await log.afterPaint({ cleared: true });
  await checkAX(cdp, replaced, false);
  await cdp.detach();
  await step(() => next.click(), 0, 'X 0 · Measured 2 · Reference 3');
  await step(() => next.click(), 1, 'X 1 · Measured 3 · Reference 4');
}

async function touch(page, url, backend) {
  await openDemo(page, url, backend);
  assert.ok(await page.evaluate(() => navigator.maxTouchPoints > 0));
  const previous = page.getByRole('button', { name: 'Previous sample' });
  const next = page.getByRole('button', { name: 'Next sample' });
  const sample = page.locator('#sample');
  const log = await monitor(page);
  await next.tap();
  assert.equal(await sample.innerText(), 'X 0 · Measured 1 · Reference 2');
  await log.check(0, 'X 0 · Measured 1 · Reference 2');
  assert.ok(await previous.isDisabled());
  await previous.tap({ force: true });
  assert.equal(await sample.innerText(), 'X 0 · Measured 1 · Reference 2');
  await log.check();
  await next.tap();
  await log.check(1, 'X 1 · Measured 2 · Reference 3');
  await next.tap();
  assert.equal(await sample.innerText(), nullGap);
  await log.check(2, nullGap);

  const canvas = page.getByRole('img');
  await canvas.evaluate(node => {
    node.addEventListener('pointermove', event => {
      if (event.isTrusted && event.pointerType === 'touch') {
        window.sampleDuringTouch = document.querySelector('#sample').textContent;
      }
    });
  });
  const rect = await canvas.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const y = rect.y + 40;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rect.x + 140, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: rect.x + 160, y }] });
  assert.equal(await page.evaluate(() => window.sampleDuringTouch), nullGap);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await log.check();
  await previous.tap();
  assert.equal(await sample.innerText(), 'X 1 · Measured 2 · Reference 3');
  await log.check(1, 'X 1 · Measured 2 · Reference 3');

  const minimum = page.getByRole('spinbutton', { name: 'Minimum X' });
  await minimum.tap();
  assert.ok(await minimum.evaluate(input => input === document.activeElement));
  await fillXRange(page, 1.25, 3.875);
  await page.getByRole('button', { name: 'Apply X range' }).tap();
  assert.match(await page.getByRole('status').innerText(), /^X 1.25 to 3.875 /);
  await log.afterPaint({ cleared: true });
  await next.tap();
  assert.equal(await sample.innerText(), nullGap);
  await log.check(2, nullGap);
  await page.getByRole('button', { name: 'Reset X range' }).tap();
  assert.match(await page.getByRole('status').innerText(), /^X 0 to 4 /);
  assert.equal(await sample.innerText(), nullGap);
  await log.afterPaint();
}

async function sharedXVariants(page, url, backend, prompt) {
  // Supply inputs that the public demo's built-in datasets do not contain.
  // The app, its bridge and canvas still run their normal handlers.
  await page.route('**/demo/app.js', async route => {
    const original = await route.fetch();
    const source = await original.text();
    const operations = /^  operations: \[[\s\S]*?^  \],$/m;
    assert.match(source, operations);
    const inputs = [
      { kind: 'data', x: [0, 1, 1, 2, 3, 4],
        series: [[1, 2, 2, null, { kind: 'undefined' }, 5], [2, 3, 3.5, { kind: 'undefined' }, 4, null]] },
      { kind: 'data', x: [0, 4], series: [[1, 5], [2, 4]] },
    ];
    await route.fulfill({
      contentType: 'text/javascript',
      body: source.replace(operations, `  operations: ${JSON.stringify(inputs)},`),
    });
  });
  await openDemo(page, url, backend);
  const previous = page.getByRole('button', { name: 'Previous sample' });
  const next = page.getByRole('button', { name: 'Next sample' });
  const sample = page.locator('#sample');
  const log = await monitor(page);
  await fillXRange(page, 1, 3);
  await page.getByRole('button', { name: 'Apply X range' }).click();
  await log.afterPaint();
  for (const [index, text] of [
    [1, 'X 1 · Measured 2 · Reference 3'], [2, 'X 1 · Measured 2 · Reference 3.5'], [3, nullGap], [4, 'X 3 · Measured gap (undefined) · Reference 4'],
  ]) {
    await next.click();
    assert.equal(await sample.innerText(), text);
    await log.check(index, text);
  }
  assert.ok(await next.isDisabled());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Accessibility.enable');
  const replaced = 'Sample 5: X 3 · Measured gap (undefined) · Reference 4';
  await checkAX(cdp, replaced, true);
  await page.getByRole('button', { name: 'Update data' }).click();
  await log.afterPaint({ cleared: true });
  await checkAX(cdp, replaced, false);
  await fillXRange(page, 1, 3);
  await page.getByRole('button', { name: 'Apply X range' }).click();
  await log.afterPaint();
  await checkAX(cdp, replaced, false);
  await cdp.detach();
  assert.ok(await previous.isDisabled() && await next.isDisabled());
  await next.click({ force: true });
  await page.getByRole('img').hover();
  assert.equal(await sample.innerText(), prompt);
  await log.check();
}

async function rendererReadout(page, url, backend, prompt) {
  await page.route('**/demo/renderer.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    assert.match(source, /export async function loadRenderer\(/);
    await route.fulfill({
      contentType: 'text/javascript',
      body: source.replace('export async function loadRenderer(', 'async function loadRendererImpl(') + `
        export async function loadRenderer(...args) {
          const renderer = await loadRendererImpl(...args);
          const { prepare, layout, sampleAt } = renderer;
          const trace = window.readoutTrace = { layouts: 0, indices: [] };
          renderer.prepare = (config, canvas) => {
            const input = structuredClone(config);
            // Change the accepted row without changing the demo's fixture.
            input.operations[0].x[1] = 1.125;
            input.operations[0].series[0][1] = 2.25;
            input.operations[0].series[1][1] = 3.125;
            prepare(input, canvas);
          };
          renderer.layout = () => {
            trace.layouts++;
            return layout();
          };
          renderer.sampleAt = index => {
            trace.indices.push(index);
            return sampleAt(index);
          };
          return renderer;
        }
      `,
    });
  });
  await openDemo(page, url, backend);
  const key = page.getByRole('list', { name: 'Chart series' }).getByRole('listitem');
  assert.deepEqual(await key.allTextContents(), ['Measured', 'Show reference series']);
  const swatches = await key.evaluateAll(labels =>
    labels.map(label => getComputedStyle(label, '::before').borderTopColor));
  assert.deepEqual(swatches, ['rgb(0, 90, 220)', 'rgb(164, 73, 0)']);
  const log = await monitor(page);
  const canvas = await page.getByRole('img').boundingBox();
  const sample = page.locator('#sample');
  const text = 'X 1.125 · Measured 2.25 · Reference 3.125';
  const layouts = await page.evaluate(() => window.readoutTrace.layouts);
  const checkTrace = async (indices, phase) => {
    assert.deepEqual(await page.evaluate(() => window.readoutTrace), { layouts, indices }, phase);
  };
  await page.mouse.move(canvas.x + 243, canvas.y + 40);
  assert.equal(await sample.innerText(), text);
  await log.check();
  await checkTrace([1], 'hover reads row 1 once');
  await page.mouse.move(1, 1);
  assert.equal(await sample.innerText(), prompt);
  const next = page.getByRole('button', { name: 'Next sample' });
  // Keep the pointer outside the canvas and avoid a scroll-triggered restore.
  await next.evaluate(button => button.focus({ preventScroll: true }));
  assert.ok(await next.evaluate(button => document.activeElement === button));
  await log.check();
  await checkTrace([1], 'leaving the canvas and focusing Next add no reads');

  const firstText = 'X 0 · Measured 1 · Reference 2';
  await page.keyboard.press('Enter');
  assert.equal(await sample.innerText(), firstText);
  await log.check(0, firstText);
  await checkTrace([1, 0], 'Enter reads row 0 once');

  await page.keyboard.press('Space');
  assert.equal(await sample.innerText(), text);
  await log.check(1, text);
  await checkTrace([1, 0, 1], 'Space reads row 1 once');
}

export async function checkSampleControls(browser, url, backends, prompt) {
  for (const backend of backends) {
    for (const [check, options] of [
      [keyboardAndPointer, { viewport: { width: 800, height: 640 } }],
      [touch, { viewport: { width: 375, height: 680 }, hasTouch: true, isMobile: true }],
      [sharedXVariants, { viewport: { width: 800, height: 640 } }],
      [rendererReadout, { viewport: { width: 800, height: 640 } }],
    ]) {
      const page = await browser.newPage(options);
      try {
        await check(page, url, backend, prompt);
      } finally {
        await page.close();
      }
    }
    console.log(`PASS standalone demo ${backend}: renderer rows, sample controls, keyboard focus, touch, hover, live region and canvas guards`);
  }
}
