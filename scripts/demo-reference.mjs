import assert from 'node:assert/strict';
import { fillXRange } from './demo-samples.mjs';

const name = 'Show reference series';
const row = 'X 1 · Measured 2 · Reference 3';

async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#show-reference')?.disabled === false);
}

async function watchFrames(page) {
  await page.addInitScript(() => {
    const frames = window.demoReferenceFrames = [];
    const putImageData = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (frame, ...args) {
      if (this.canvas === document.querySelector('canvas')) {
        let reference = 0;
        let measured = 0;
        const rgba = frame.data;
        for (let i = 0; i < rgba.length; i += 4) {
          const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
          if (!rgba[i + 3]) continue;
          if (r > g + 35 && g > b + 35) reference++;
          if (b > r + 60 && g > r + 20) measured++;
        }
        frames.push({ reference, measured });
      }
      return putImageData.call(this, frame, ...args);
    };
  });
}

async function mainDemo(page, url, backend, backends, prompt) {
  await watchFrames(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(url);
  await ready(page);
  const target = page.getByLabel('Renderer');
  const reference = page.getByRole('checkbox', { name });
  const label = page.locator('label[for="show-reference"]');
  const status = page.getByRole('status');
  const sample = page.locator('#sample');
  const next = page.getByRole('button', { name: 'Next sample' });
  const minimum = page.getByRole('spinbutton', { name: 'Minimum X' });
  const maximum = page.getByRole('spinbutton', { name: 'Maximum X' });
  const frames = () => page.evaluate(() => window.demoReferenceFrames);
  let count = (await frames()).length;
  async function painted(visible) {
    const all = await frames();
    assert.equal(all.length, ++count, 'exactly one canvas write per accepted operation');
    assert.equal(all.at(-1).reference > 0, visible, 'Reference ink in first paint');
    assert.ok(all.at(-1).measured > 0, 'Measured ink in first paint');
    assert.equal(await reference.isChecked(), visible);
  }
  async function switchTo(value, visible) {
    await target.selectOption(value);
    await ready(page);
    assert.equal(await target.inputValue(), value, 'backend switch committed');
    await painted(visible);
  }
  if (backend !== 'js') await switchTo(backend, true);
  assert.ok(await reference.isChecked());
  await fillXRange(page, 0, 2);
  await page.getByRole('button', { name: 'Apply X range' }).click();
  await painted(true);
  const visibleStatus = await status.innerText();
  assert.equal(visibleStatus, 'X 0 to 2 · Y 0.8 to 3.2');
  await next.click();
  await next.click();
  const retained = async () => {
    assert.equal(await sample.innerText(), row);
    assert.equal(await page.locator('#sample-announcement').textContent(), 'Sample 2: ' + row);
    assert.deepEqual([await minimum.inputValue(), await maximum.inputValue()], ['0', '2']);
  };
  await retained();

  await label.click();
  await painted(false);
  await retained();
  const hiddenStatus = await status.innerText();
  assert.equal(hiddenStatus, 'X 0 to 2 · Y 0.9 to 2.1');

  await page.getByRole('button', { name: 'Reset X range' }).focus();
  await page.keyboard.press('Tab');
  const focused = () => reference.evaluate(input => input === document.activeElement);
  assert.ok(await focused());
  await page.keyboard.press('Space');
  assert.ok(await focused());
  await painted(true);
  assert.equal(await status.innerText(), visibleStatus);
  await retained();
  await page.keyboard.press('Space');
  assert.ok(await focused());
  await painted(false);
  assert.equal(await status.innerText(), hiddenStatus);

  for (const value of [backends.find(value => value !== backend), backend]) {
    await switchTo(value, false);
    assert.equal(await status.innerText(), hiddenStatus);
    await retained();
  }

  await page.getByRole('button', { name: 'Update data' }).click();
  await painted(false);
  assert.match(await status.innerText(), /^X 0 to 4 · Y /);
  assert.equal(await sample.innerText(), prompt);
  assert.deepEqual([await minimum.inputValue(), await maximum.inputValue()], ['', '']);
  await next.click();
  const updatedRow = 'X 0 · Measured 2 · Reference 3';
  assert.equal(await sample.innerText(), updatedRow);
  await label.click();
  await painted(true);
  assert.equal(await sample.innerText(), updatedRow);
  assert.deepEqual(errors, []);
}

async function rejectedSwitch(page, url) {
  const startupFailureUrl = new URL(url);
  startupFailureUrl.searchParams.set('reject-initial-frame', '1');

  // Instrument only this test page, leaving the real load, prepare and paint paths in place.
  await page.route('**/demo/renderer.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const bootstrap = 'return wrapRenderer(target, api, api.new_renderer(transfer(api, font)));';
    assert.match(source, /export async function loadRenderer\(/);
    assert.ok(source.includes(bootstrap));
    await route.fulfill({ contentType: 'text/javascript', body: source
      .replace(bootstrap, `
        if ((target === 'wasm-gc' && window.rejectFrameReadout) ||
            (target === 'js' && window.rejectInitialFrame)) {
          api = { ...api, view_ranges_snapshot: undefined };
        }
        ${bootstrap}
      `)
      .replace('export async function loadRenderer(', 'async function loadActualRenderer(') + `
      export async function loadRenderer(target, font) {
        await window.delayReferenceLoad;
        const candidate = await loadActualRenderer(target, font);
        const { draw, setSeriesVisible } = candidate;
        candidate.draw = () => {
          const switcher = document.querySelector('#target');
          const phase = !switcher.disabled ? 'normal' :
            switcher.value === target ? 'candidate' : 'rollback';
          window.referenceDrawing = phase + ':' + target;
          try { draw(); } finally { window.referenceDrawing = undefined; }
        };
        candidate.setSeriesVisible = (index, visible) => {
          window.visibilityCalls++;
          return !window.rejectReference && setSeriesVisible(index, visible);
        };
        return candidate;
      }
    ` });
  });
  async function delayMissingBridge() {
    let release;
    let arrived;
    const unblock = new Promise(resolve => { release = resolve; });
    const requested = new Promise(resolve => { arrived = resolve; });
    await page.route('**/demo/assets/bridge.wasm', async route => {
      arrived();
      await unblock;
      await route.fulfill({ status: 404, body: 'Missing bridge' });
    }, { times: 1 });
    return { requested, release };
  }
  await page.addInitScript(() => {
    window.visibilityCalls = 0;
    window.referenceWrites = [];
    window.rejectedReadbacks = 0;
    window.rejectInitialFrame = new URL(location.href).searchParams.has('reject-initial-frame');
    CanvasRenderingContext2D.prototype.getImageData = () => {
      window.rejectedReadbacks++;
      throw new DOMException('Canvas readback blocked by the test page.', 'SecurityError');
    };
    const putImageData = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (...args) {
      putImageData.apply(this, args);
      if (this.canvas === document.querySelector('canvas')) {
        window.referenceWrites.push(window.referenceDrawing ?? 'untracked');
      }
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await ready(page);
  const input = page.getByRole('checkbox', { name });
  const label = page.locator('label[for="show-reference"]');
  const target = page.getByLabel('Renderer');
  const rendererError = page.locator('#renderer-error');
  const rendererAlert = page.getByRole('alert').and(rendererError);
  const switchError = 'Could not switch to WasmGC. Still using JavaScript.';
  const next = page.getByRole('button', { name: 'Next sample' });
  const update = page.getByRole('button', { name: 'Update data' });
  const apply = page.getByRole('button', { name: 'Apply X range' });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  const controlsEnabled = async () => {
    for (const control of [target, input, update, apply]) assert.ok(await control.isEnabled());
  };
  const failureVisible = async message => {
    await rendererAlert.waitFor({ state: 'visible' });
    assert.equal(await rendererAlert.innerText(), message);
  };
  const samplePrompt = await page.locator('#sample').textContent();
  assert.equal(await rendererError.textContent(), '');
  await rendererError.evaluate(node => {
    window.rendererAlerts = [];
    new MutationObserver(() => window.rendererAlerts.push(node.textContent))
      .observe(node, { childList: true });
  });
  await fillXRange(page, 1, 2);
  await apply.click();
  await next.click();
  await label.click();
  const snapshot = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      writes: window.referenceWrites, pixels: canvas.toDataURL(),
      size: [canvas.width, canvas.height, canvas.style.width, canvas.style.height],
      text: ['#chart-status', '#sample', '#sample-announcement'].map(
        selector => document.querySelector(selector).textContent),
      range: [document.querySelector('#x-min').value, document.querySelector('#x-max').value],
    };
  });
  const baseline = await snapshot();
  const unchanged = async (extraWrites = [], expectedFrame = baseline) => {
    const { pixels, ...state } = await snapshot();
    const { pixels: expectedPixels, ...expected } = expectedFrame;
    assert.equal(pixels === expectedPixels, true, 'retained canvas pixels');
    assert.deepEqual(state, { ...expected, writes: [...expected.writes, ...extraWrites] });
    assert.equal(await input.isChecked(), false);
  };
  const calls = () => page.evaluate(() => window.visibilityCalls);
  assert.equal(await calls(), 1);
  await input.dispatchEvent('change');
  await unchanged();
  assert.equal(await calls(), 1);

  await page.evaluate(() => { window.rejectReference = true; });
  await label.click();
  await unchanged();
  assert.equal(await calls(), 2);

  const cancelled = await delayMissingBridge();
  await target.focus();
  await target.selectOption('wasm-gc');
  try {
    await cancelled.requested;
    assert.ok(await target.isDisabled());
    await target.evaluate(select => {
      select.value = 'js';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  } finally {
    cancelled.release();
  }
  await ready(page);
  assert.equal(await target.inputValue(), 'js');
  await unchanged();
  assert.equal(await calls(), 2);
  await controlsEnabled();
  assert.ok(await focused(target));
  assert.equal(await rendererError.textContent(), '');
  assert.equal(await rendererError.isVisible(), false);
  assert.deepEqual(await page.evaluate(() => window.rendererAlerts), []);

  const { requested, release } = await delayMissingBridge();
  await target.focus();
  await target.selectOption('wasm-gc');
  try {
    await requested;
    assert.ok(await input.isDisabled());
    await label.click({ force: true });
    await input.evaluate(node => {
      node.checked = true;
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await unchanged();
    assert.equal(await calls(), 2);
  } finally {
    release();
  }
  await ready(page);
  assert.equal(await target.inputValue(), 'js');
  await unchanged();
  await failureVisible(switchError);
  await controlsEnabled();
  assert.ok(await focused(target));

  // Cancel a pending switch and ensure completion also restores the checkbox.
  await page.evaluate(() => {
    window.delayReferenceLoad = new Promise(resolve => { window.resumeReferenceLoad = resolve; });
  });
  await target.focus();
  await target.selectOption('wasm-gc');
  assert.ok(await input.isDisabled());
  await next.focus();
  await target.evaluate(select => { select.value = 'js'; });
  await input.evaluate(node => { node.checked = true; });
  await page.evaluate(() => { window.resumeReferenceLoad(); });
  await ready(page);
  await unchanged();
  assert.equal(await calls(), 2);
  assert.ok(await focused(next));

  // Preparation clears the borrowed canvas before visibility restoration rejects.
  await target.selectOption('wasm-gc');
  await ready(page);
  assert.equal(await calls(), 3);
  assert.equal(await target.inputValue(), 'js');
  await unchanged(['rollback:js']);

  // A stale bridge can write its first frame but lack the range snapshot export.
  await page.evaluate(() => {
    window.rejectReference = false;
    window.rejectFrameReadout = true;
  });
  await next.focus();
  await target.selectOption('wasm-gc');
  await ready(page);
  assert.equal(await target.inputValue(), 'js');
  await unchanged(['rollback:js', 'candidate:wasm-gc', 'rollback:js']);
  await failureVisible(switchError);
  await controlsEnabled();
  assert.ok(await focused(next));

  const rolledBack = await snapshot();
  await update.click();
  const updated = await snapshot();
  assert.deepEqual(updated.writes, [...rolledBack.writes, 'normal:js']);
  assert.notEqual(updated.text[0], rolledBack.text[0]);
  assert.notEqual(updated.pixels, rolledBack.pixels);

  await fillXRange(page, 1, 2);
  await apply.click();
  await next.click();
  const retryFrame = await snapshot();
  await page.evaluate(() => { window.rejectFrameReadout = false; });
  await target.selectOption('wasm-gc');
  await ready(page);
  assert.equal(await target.inputValue(), 'wasm-gc');
  await unchanged(['candidate:wasm-gc'], retryFrame);
  assert.equal(await rendererError.textContent(), '');
  assert.equal(await rendererError.isVisible(), false);
  await next.click();
  assert.match(await page.locator('#sample').innerText(), /^X 2 ·/);
  assert.deepEqual(await page.evaluate(() => window.rendererAlerts), [switchError, switchError, switchError, '']);
  assert.equal(await page.evaluate(() => window.rejectedReadbacks), 0);

  // A failed first frame must also roll back when there is no incumbent to redraw.
  await page.goto(startupFailureUrl.href);
  await failureVisible('Could not start JavaScript. Choose another renderer to try again.');
  assert.ok(await target.isEnabled());
  assert.equal(await target.inputValue(), 'js');
  assert.ok(await input.isChecked());
  for (const control of [input, update, apply, next]) assert.ok(await control.isDisabled());
  const failedStartup = await snapshot();
  assert.deepEqual(failedStartup.writes, ['candidate:js']);
  assert.deepEqual(failedStartup.size, [300, 150, '', '']);
  assert.equal(failedStartup.pixels, await page.evaluate(() => document.createElement('canvas').toDataURL()));
  assert.equal(failedStartup.text[0], 'No chart is loaded.');
  assert.equal(failedStartup.text[1], samplePrompt);
  assert.equal(failedStartup.text[2], '');
  assert.deepEqual(failedStartup.range, ['', '']);
  await target.selectOption('wasm-gc');
  await ready(page);
  await controlsEnabled();
  assert.equal(await rendererError.textContent(), '');
  assert.deepEqual((await snapshot()).writes, ['candidate:js', 'candidate:wasm-gc']);
  assert.equal(await page.evaluate(() => window.rejectedReadbacks), 0);
  assert.deepEqual(errors, []);
}

async function obsoleteStartup(page, url, missingBridge) {
  const jsBridge = '**/demo/assets/bridge.js';
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(jsBridge, async route => {
    await held;
    return missingBridge ? route.fulfill({ status: 404, body: 'Missing JS bridge' }) : route.continue();
  }, { times: 1 });
  await page.route('**/demo/renderer.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const loader = 'export async function loadRenderer(';
    assert.ok(source.includes(loader));
    await route.fulfill({ contentType: 'text/javascript', body: source.replace(loader,
      'async function loadActualRenderer(') + `
      const calls = window.startupRendererCalls = [];
      export async function loadRenderer(target, font) {
        calls.push('load:' + target);
        const candidate = await loadActualRenderer(target, font);
        calls.push('loaded:' + target);
        for (const method of ['viewRanges', 'draw']) {
          const original = candidate[method];
          candidate[method] = (...args) => {
            calls.push(method + ':' + target);
            return original(...args);
          };
        }
        return candidate;
      }
    ` });
  });
  await watchFrames(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const target = page.getByLabel('Renderer');
  const status = page.locator('#chart-status');
  const error = page.locator('#renderer-error');
  try {
    await Promise.all([
      page.waitForRequest(jsBridge),
      page.goto(url, { waitUntil: 'commit' }),
    ]);
    assert.ok(await target.isDisabled());
    assert.equal(await target.inputValue(), 'js');
    assert.equal(await status.innerText(), 'Loading chart…');
    await error.evaluate(node => {
      window.startupAlerts = [];
      new MutationObserver(() => window.startupAlerts.push(node.textContent))
        .observe(node, { childList: true });
    });
    await target.evaluate(select => { select.value = 'wasm-gc'; });
  } finally {
    release();
  }

  await page.waitForFunction(() => !document.querySelector('#target').disabled);
  assert.equal(await status.innerText(), 'No chart is loaded.');
  assert.equal(await target.inputValue(), 'wasm-gc');
  assert.equal(await error.textContent(), '');
  assert.equal(await error.isVisible(), false);
  assert.deepEqual(await page.evaluate(() => window.startupAlerts), []);

  const reference = page.getByRole('checkbox', { name });
  const controls = [reference, ...['Update data', 'Apply X range', 'Reset X range',
    'Previous sample', 'Next sample'].map(name => page.getByRole('button', { name }))];
  for (const control of controls) assert.ok(await control.isDisabled());
  assert.ok(await reference.isChecked());
  const calls = () => page.evaluate(() => window.startupRendererCalls);
  const frames = () => page.evaluate(() => window.demoReferenceFrames);
  const obsoleteCalls = missingBridge ? ['load:js'] : ['load:js', 'loaded:js'];
  assert.deepEqual(await calls(), obsoleteCalls);
  assert.deepEqual(await frames(), []);

  // selectOption dispatches change for the explicitly chosen, already displayed renderer.
  await target.selectOption('wasm-gc');
  await ready(page);
  assert.equal(await target.inputValue(), 'wasm-gc');
  assert.equal(await error.textContent(), '');
  assert.match(await status.innerText(), /^X 0 to 4 · Y /);
  for (const control of controls) assert.ok(await control.isEnabled());
  assert.ok(await reference.isChecked());
  assert.deepEqual(await calls(), [...obsoleteCalls,
    'load:wasm-gc', 'loaded:wasm-gc', 'draw:wasm-gc', 'viewRanges:wasm-gc']);
  const painted = await frames();
  assert.equal(painted.length, 1);
  assert.ok(painted[0].measured > 0 && painted[0].reference > 0);
  assert.deepEqual(errors, []);
}

async function retryFont(page, url) {
  let fonts = 0;
  let wasm = 0;
  await page.route('**/demo/assets/Cousine-Regular.ttf', route => {
    if (++fonts === 1) return route.fulfill({ status: 404, body: 'Missing font' });
    return route.continue();
  });
  await page.route('**/demo/assets/bridge.wasm', route => {
    wasm++;
    return route.continue();
  });
  await watchFrames(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const target = page.getByLabel('Renderer');
  const reference = page.getByRole('checkbox', { name });
  const error = page.locator('#renderer-error');
  const status = page.locator('#chart-status');
  const frames = () => page.evaluate(() => window.demoReferenceFrames);
  await error.waitFor({ state: 'visible' });
  assert.equal(await error.innerText(), 'Could not start JavaScript. Choose another renderer to try again.');
  assert.equal(await status.innerText(), 'No chart is loaded.');
  assert.equal(await target.inputValue(), 'js');
  assert.ok(await target.isEnabled());
  assert.ok(await reference.isDisabled());
  assert.deepEqual(await frames(), []);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual([fonts, wasm], [1, 0], 'no background retry after startup failure');

  for (const [backend, writes] of [['wasm-gc', 1], ['js', 2]]) {
    await target.selectOption(backend);
    await ready(page);
    assert.equal(await target.inputValue(), backend);
    assert.ok(await reference.isChecked());
    assert.equal(await error.textContent(), '');
    assert.equal(await error.isVisible(), false);
    const painted = await frames();
    assert.equal(painted.length, writes);
    assert.ok(painted.at(-1).measured > 0);
    assert.ok(painted.at(-1).reference > 0);
    assert.deepEqual([fonts, wasm], [2, 1], 'one explicit font retry, then reuse');
  }
  assert.deepEqual(errors, []);
}

async function touchDemo(page, url) {
  await page.goto(url);
  await ready(page);
  const label = page.locator('label[for="show-reference"]');
  const reference = page.getByRole('checkbox', { name });
  assert.ok((await label.boundingBox()).height >= 44);
  assert.ok(await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth === clientWidth;
  }));
  await page.getByRole('button', { name: 'Next sample' }).tap();
  await label.tap();
  assert.equal(await reference.isChecked(), false);
  assert.equal(await page.locator('#sample').innerText(), 'X 0 · Measured 1 · Reference 2');
  await label.tap();
  assert.ok(await reference.isChecked());
}

async function existingExamples(page, demoUrl, oracleUrl) {
  await watchFrames(page);
  await page.goto(demoUrl + '/demo/responsive.html');
  await ready(page);
  const input = page.getByRole('checkbox', { name });
  const frame = () => page.evaluate(() => window.demoReferenceFrames.at(-1));
  assert.ok((await frame()).reference > 0);
  await input.uncheck();
  assert.equal((await frame()).reference, 0);
  assert.ok((await frame()).measured > 0);
  await input.check();
  assert.ok((await frame()).reference > 0);

  await page.goto(oracleUrl + '/scripts/oracle.html');
  await page.evaluate(() => {
    window.referenceOracle = new uPlot({
      width: 320, height: 192, legend: { show: true }, scales: { x: { time: false } },
      series: [{}, { label: 'Measured', stroke: '#005adc', width: 2 },
        { label: 'Reference', stroke: '#a44900', width: 2 }],
    }, [[0, 1, 2, 3, 4], [1, 3, 2, 5, 4], [8, 7, 9, 8, 7]], document.querySelector('#upstream'));
  });
  const state = () => page.evaluate(() => {
    const chart = window.referenceOracle;
    return [chart.series[2].show, chart.scales.y.max];
  });
  const [shown, max] = await state();
  assert.equal(shown, true);
  const upstreamLabel = page.locator('#upstream .u-series .u-label').getByText('Reference', { exact: true });
  await upstreamLabel.click();
  await page.waitForFunction(max => window.referenceOracle.scales.y.max < max, max);
  assert.equal((await state())[0], false);
  await upstreamLabel.click();
  await page.waitForFunction(max => window.referenceOracle.scales.y.max === max, max);
  assert.equal((await state())[0], true);
}

export async function checkDemoReference(browser, demoUrl, oracleUrl, backends, prompt) {
  const main = demoUrl + '/demo/index.html';
  for (const deviceScaleFactor of [1, 1.25, 2]) {
    for (const backend of backends) {
      const page = await browser.newPage({ deviceScaleFactor, viewport: { width: 800, height: 720 } });
      try {
        await mainDemo(page, main, backend, backends, prompt);
      } finally {
        await page.close();
      }
      console.log(`PASS main demo ${backend} DPR ${deviceScaleFactor}: Reference visibility, ink, range and raw samples`);
    }
    const page = await browser.newPage({ deviceScaleFactor });
    try {
      await existingExamples(page, demoUrl, oracleUrl);
    } finally {
      await page.close();
    }
  }
  const mobile = await browser.newPage({
    viewport: { width: 280, height: 680 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
  });
  try {
    await touchDemo(mobile, main);
  } finally {
    await mobile.close();
  }
  const synthetic = await browser.newPage();
  try {
    await rejectedSwitch(synthetic, main);
  } finally {
    await synthetic.close();
  }
  for (const missingBridge of [false, true]) {
    const page = await browser.newPage();
    try {
      await obsoleteStartup(page, main, missingBridge);
    } finally {
      await page.close();
    }
    console.log(`PASS obsolete JavaScript startup (${missingBridge ? '404' : 'success'}): terminal status and explicit recovery`);
  }
  const transientFont = await browser.newPage();
  try {
    await retryFont(transientFont, main);
  } finally {
    await transientFont.close();
  }
  console.log('PASS renderer recovery: transient font 404 and cancelled WasmGC 404');
  console.log('PASS Reference visibility: touch, rejected changes, backend rollback, responsive and pinned upstream');
}
