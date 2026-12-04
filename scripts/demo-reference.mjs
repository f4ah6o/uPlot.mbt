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
  // Instrument only this test page, leaving the real load, prepare and paint paths in place.
  await page.route('**/demo/renderer.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    assert.match(source, /export async function loadRenderer\(/);
    await route.fulfill({ contentType: 'text/javascript', body: source.replace(
      'export async function loadRenderer(', 'async function loadActualRenderer(') + `
      export async function loadRenderer(target, font) {
        await window.delayReferenceLoad;
        const candidate = await loadActualRenderer(target, font);
        const { draw, setSeriesVisible } = candidate;
        candidate.draw = () => { window.referenceDraws++; draw(); };
        candidate.setSeriesVisible = (index, visible) => {
          window.visibilityCalls++;
          return !window.rejectReference && setSeriesVisible(index, visible);
        };
        return candidate;
      }
    ` });
  });
  let release;
  let arrived;
  const unblock = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { arrived = resolve; });
  await page.route('**/demo/assets/bridge.wasm', async route => {
    arrived();
    await unblock;
    await route.abort();
  }, { times: 1 });
  await page.addInitScript(() => {
    window.referenceDraws = window.visibilityCalls = 0;
  });
  await page.goto(url);
  await ready(page);
  const input = page.getByRole('checkbox', { name });
  const label = page.locator('label[for="show-reference"]');
  const target = page.getByLabel('Renderer');
  const next = page.getByRole('button', { name: 'Next sample' });
  await fillXRange(page, 1, 2);
  await page.getByRole('button', { name: 'Apply X range' }).click();
  await next.click();
  await label.click();
  const snapshot = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      draws: window.referenceDraws, pixels: canvas.toDataURL(),
      size: [canvas.width, canvas.height, canvas.style.width, canvas.style.height],
      text: ['#chart-status', '#sample', '#sample-announcement'].map(
        selector => document.querySelector(selector).textContent),
      range: [document.querySelector('#x-min').value, document.querySelector('#x-max').value],
    };
  });
  const baseline = await snapshot();
  const unchanged = async (draws = baseline.draws) => {
    const { pixels, ...state } = await snapshot();
    const { pixels: expectedPixels, ...expected } = baseline;
    assert.equal(pixels === expectedPixels, true, 'retained canvas pixels');
    assert.deepEqual(state, { ...expected, draws });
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

  // Cancel a pending switch and ensure completion also restores the checkbox.
  await page.evaluate(() => {
    window.delayReferenceLoad = new Promise(resolve => { window.resumeReferenceLoad = resolve; });
  });
  await target.selectOption('wasm-gc');
  assert.ok(await input.isDisabled());
  await target.evaluate(select => { select.value = 'js'; });
  await input.evaluate(node => { node.checked = true; });
  await page.evaluate(() => { window.resumeReferenceLoad(); });
  await ready(page);
  await unchanged();
  assert.equal(await calls(), 2);

  // Preparation clears the borrowed canvas before visibility restoration rejects.
  await target.selectOption('wasm-gc');
  await ready(page);
  assert.equal(await calls(), 3);
  assert.equal(await target.inputValue(), 'js');
  await unchanged();
  await page.evaluate(() => { window.rejectReference = false; });
  await target.selectOption('wasm-gc');
  await ready(page);
  assert.equal(await target.inputValue(), 'wasm-gc');
  await unchanged(baseline.draws + 1);
  await next.click();
  assert.match(await page.locator('#sample').innerText(), /^X 2 ·/);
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
  console.log('PASS Reference visibility: touch, rejected changes, backend rollback, responsive and pinned upstream');
}
