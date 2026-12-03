import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { fillXRange } from './demo-samples.mjs';

const bundle = 'dist/browser';
const prefixes = ['/examples/a/', '/nested/elsewhere/charts/'];
const runtime = ['renderer.js', 'assets/bridge.js', 'assets/bridge.wasm', 'assets/Cousine-Regular.ttf'];
const demo = ['index.html', 'app.js', 'demo.css', ...runtime];
const responsive = 'responsive.html';
const notices = [
  'licenses/Cousine-OFL.txt', 'licenses/MoonBit-LICENSE.txt',
  'licenses/MoonBit-NOTICE.txt', 'licenses/NOTICE.txt',
];
const mime = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.txt': 'text/plain',
};

export async function checkBundleFiles() {
  const entries = await readdir(bundle, { recursive: true, withFileTypes: true });
  assert.ok(entries.every(entry => entry.isFile() || entry.isDirectory()));
  assert.deepEqual(entries.map(entry => relative(bundle, join(entry.parentPath, entry.name))).sort(),
    [...demo, responsive, ...notices, 'assets', 'licenses'].sort());
  for (const [name, source] of [
    ['assets/bridge.js', '_build/js/release/build/bridge/bridge.js'],
    ['assets/bridge.wasm', '_build/wasm-gc/release/build/bridge/bridge.wasm'],
    ['assets/Cousine-Regular.ttf', 'vendor/cousine/Cousine-Regular.ttf'],
    ['licenses/Cousine-OFL.txt', 'vendor/cousine/OFL.txt'],
  ]) {
    assert.deepEqual(await readFile(join(bundle, name)), await readFile(source), name);
  }
  console.log('PASS browser bundle: exact file list, release bridges, font and OFL');
}

// This server knows only its document root and standard directory indexes.
async function startStaticServer(root) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
    try {
      const bytes = await readFile(file);
      response.writeHead(200, { 'Content-Type': mime[extname(file)] }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

async function checkPage(browser, origin, prefix, entry, assets, check, {
  fixture, dpr = 1, width = 1000, setup,
} = {}) {
  const page = await browser.newPage({
    viewport: { width, height: 720 }, deviceScaleFactor: dpr, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(10_000);
  const urls = new Set([entry, ...assets].map(name => origin + prefix + name));
  const seen = new Set();
  const errors = [];
  const entryUrl = origin + prefix + entry;
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!urls.has(url)) {
      errors.push(`Unexpected request: ${url}`);
      return route.abort();
    }
    // The host document is a test fixture. It imports all its assets from the static server.
    if (fixture && url === entryUrl) return route.fulfill({ contentType: 'text/html', body: fixture });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(`Failed request: ${request.url()}`));
  page.on('response', response => {
    const url = response.url();
    seen.add(url);
    const pathname = new URL(url).pathname;
    const expected = pathname.endsWith('/') ? mime['.html'] : mime[extname(pathname)];
    const actual = response.headers()['content-type'];
    if (response.status() !== 200 || actual !== expected) {
      errors.push(`${url}: expected 200 ${expected}, got ${response.status()} ${actual}`);
    }
  });
  try {
    if (setup) await setup(page);
    await page.goto(entryUrl);
    await check(page);
    assert.deepEqual(seen, urls);
  } catch (error) {
    if (errors.length) throw new AggregateError([error, ...errors.map(message => new Error(message))]);
    throw error;
  } finally {
    await page.close();
  }
  assert.deepEqual(errors, []);
}

async function checkDemo(page) {
  const status = page.getByRole('status');
  const canvas = page.getByRole('img');
  const image = () => canvas.evaluate(node => node.toDataURL());
  await page.waitForFunction(() => !document.querySelector('#data').disabled);
  assert.match(await status.innerText(), /X 0 to 4/);
  const initial = await image();
  await fillXRange(page, 1, 3);
  await page.getByRole('button', { name: 'Apply X range' }).click();
  assert.match(await status.innerText(), /X 1 to 3/);
  const zoomed = await image();
  assert.notEqual(zoomed, initial);
  await page.getByLabel('Renderer').selectOption('wasm-gc');
  await page.waitForFunction(() => !document.querySelector('#data').disabled);
  assert.match(await status.innerText(), /X 1 to 3/);
  assert.equal(await image(), zoomed);
  const { x, y } = await canvas.boundingBox();
  await page.mouse.move(x + 360, y + 40);
  await page.waitForFunction(() =>
    document.querySelector('#sample').textContent === 'X 2 · Measured gap (null) · Reference gap (undefined)');
}

async function checkEmbed(page) {
  await page.waitForFunction(() => window.charts);
  const before = await page.evaluate(() => Object.fromEntries(Object.entries(window.charts).map(([target, renderer]) => {
    const canvas = document.getElementById(target);
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const hasInk = data.some((value, i) => i % 4 === 0 && value === 0 && data[i + 1] === 90 && data[i + 2] === 220);
    return [target, { range: renderer.layout().x_range, image: canvas.toDataURL(), hasInk }];
  })));
  assert.ok(before.js.hasInk && before['wasm-gc'].hasInk);
  assert.deepEqual(before.js.range, { min: 0, max: 4 });
  assert.deepEqual(before['wasm-gc'].range, { min: 10, max: 14 });
  const after = await page.evaluate(() => {
    const js = window.charts.js;
    const accepted = js.setXRange(1, 3);
    js.draw();
    return {
      accepted, range: js.layout().x_range,
      otherRange: window.charts['wasm-gc'].layout().x_range,
      jsImage: document.getElementById('js').toDataURL(),
      wasmImage: document.getElementById('wasm-gc').toDataURL(),
      outside: js.sampleAt(0), jsGap: js.sampleAt(2), wasmGap: window.charts['wasm-gc'].sampleAt(2),
    };
  });
  assert.equal(after.accepted, true);
  assert.deepEqual(after.range, { min: 1, max: 3 });
  assert.deepEqual(after.otherRange, before['wasm-gc'].range);
  assert.notEqual(after.jsImage, before.js.image);
  assert.equal(after.wasmImage, before['wasm-gc'].image);
  assert.deepEqual(after.outside, [0, [1, 8]]);
  assert.deepEqual(after.jsGap, [2, [null, undefined]]);
  assert.deepEqual(after.wasmGap, [12, [null, undefined]]);

  for (const [target, value] of [['js', 2], ['wasm-gc', 12]]) {
    const point = await page.evaluate(({ target, value }) => {
      const renderer = window.charts[target];
      const { left, top, height } = renderer.layout().plot;
      const rect = document.getElementById(target).getBoundingClientRect();
      return [rect.x + left / devicePixelRatio + renderer.xValToPos(value),
        rect.y + (top + height / 2) / devicePixelRatio];
    }, { target, value });
    await page.mouse.move(...point);
    await page.waitForFunction(text => document.querySelector('#sample').textContent === text,
      `${target} ${value} null undefined`);
  }
}

async function checkEmbedResize(page, dpr) {
  await page.waitForFunction(() => window.charts);
  await page.evaluate(dpr => {
    function check(condition, message) {
      if (!condition) throw new Error(`DPR ${dpr}: ${message}`);
    }
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const targets = Object.keys(window.charts);
    function capture(target) {
      const canvas = document.getElementById(target);
      return {
        size: [canvas.width, canvas.height, canvas.style.width, canvas.style.height],
        layout: window.charts[target].layout(),
        image: canvas.toDataURL(),
      };
    }

    check(devicePixelRatio === dpr, 'unexpected browser DPR');
    // Exercise the actual Canvas backing store at each inclusive axis limit.
    for (const [width, height] of [[32_768, 50], [50, 32_768]]) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const pixel = context.createImageData(1, 1);
      pixel.data.set([23, 45, 67, 255]);
      context.putImageData(pixel, width - 1, height - 1);
      check(equal(Array.from(context.getImageData(width - 1, height - 1, 1, 1).data), [23, 45, 67, 255]) &&
        canvas.toDataURL() !== 'data:,', `Canvas backing is unusable at ${width} × ${height}`);
    }
    for (const [target, peer] of [targets, targets.toReversed()]) {
      const renderer = window.charts[target];
      const canvas = document.getElementById(target);
      const context = canvas.getContext('2d');
      const createImageData = context.createImageData.bind(context);
      const putImageData = context.putImageData.bind(context);
      let allocations = 0;
      let draws = 0;
      let failAllocation = false;
      context.createImageData = (...args) => {
        allocations++;
        if (failAllocation) throw new Error('Injected ImageData allocation failure');
        return createImageData(...args);
      };
      context.putImageData = (...args) => {
        draws++;
        putImageData(...args);
      };
      const offset = target === 'js' ? 0 : 10;
      const range = { min: offset + 1, max: offset + 3 };
      check(renderer.setXRange(range.min, range.max), `${target}: zoom was rejected`);
      renderer.draw();
      const original = capture(target);
      const untouched = capture(peer);
      const row = renderer.sampleAt(0);
      for (const [width, height] of [[643, 323], [211, 151]]) {
        const beforeDraws = draws;
        const beforeAllocations = allocations;
        check(renderer.setSize(width, height) === true, `${target}: resize was rejected`);
        const { size, layout } = capture(target);
        check(equal(size, [Math.round(width * dpr), Math.round(height * dpr), width + 'px', height + 'px']),
          `${target}: wrong backing or CSS size ${size}`);
        const rect = canvas.getBoundingClientRect();
        check(rect.width === width && rect.height === height, `${target}: wrong rendered CSS size`);
        check(equal(layout.x_range, range) && equal(layout.y_range, original.layout.y_range),
          `${target}: resize changed accepted range`);
        const gap = renderer.sampleAt(2);
        check(equal(renderer.sampleAt(0), row) && gap[0] === offset + 2 && gap[1][0] === null &&
          gap[1][1] === undefined, `${target}: resize changed data`);
        check(layout.plot.width === (width - 104) * dpr && layout.plot.height === (height - 76) * dpr &&
          renderer.xValToPos(range.max) === width - 104 && renderer.nearestXSample(width - 104)[1] === range.max,
          `${target}: plot and coordinate mapping did not resize`);
        check((layout.x_ticks.length - original.layout.x_ticks.length) * (width - 320) > 0 &&
          !equal(layout.y_ticks, original.layout.y_ticks), `${target}: ticks did not resize`);
        const readPixels = () => context.getImageData(0, 0, canvas.width, canvas.height).data;
        check(allocations === beforeAllocations + 1 && draws === beforeDraws && readPixels().every(byte => byte === 0),
          `${target}: resize implicitly drew or misallocated`);
        renderer.draw();
        const pixels = readPixels();
        check(pixels[3] === 255 && pixels.some((byte, i) => i % 4 === 0 && byte < 255),
          `${target}: explicit draw left a blank canvas`);

        const drawn = capture(target);
        for (const [badWidth, badHeight] of [
          [width, height], [0, height], [width, NaN], ['211', height], [2 ** 32 + 211, height],
          [4096.5, 4095.5], [100, height],
        ]) {
          check(renderer.setSize(badWidth, badHeight) === false, `${target}: accepted same/invalid size`);
          check(equal(capture(target), drawn), `${target}: same/invalid size mutated state`);
        }
        check(allocations === beforeAllocations + 2, `${target}: only the core rejection should attempt allocation`);
        failAllocation = true;
        check(renderer.setSize(width + 1, height) === false, `${target}: accepted failed allocation`);
        failAllocation = false;
        check(allocations === beforeAllocations + 3 && draws === beforeDraws + 1 && equal(capture(target), drawn),
          `${target}: allocation failure mutated state`);
        renderer.draw();
        check(equal(capture(target), drawn) && equal(capture(peer), untouched),
          `${target}: redraw after rejection changed pixels or peer`);
      }
      const drawn = capture(target);
      const beforeAllocations = allocations;
      const beforeDraws = draws;
      const long = (dpr === 1 ? 65_536 : 32_768.5) / dpr;
      // The chart is now 211 × 151 CSS px. Either long side fits the core's
      // axes and area budget, including after rounding at DPR 2.
      for (const [axis, width, height] of [['width', long, 151], ['height', 211, long]]) {
        check(renderer.setSize(width, height) === false, `${target}: accepted oversized backing ${axis}`);
        check(allocations === beforeAllocations && draws === beforeDraws &&
          equal(capture(target), drawn) && equal(renderer.sampleAt(0), row),
          `${target}: rejected backing ${axis} changed state, canvas, or allocations`);
      }
      renderer.draw();
      check(equal(capture(target), drawn) && equal(capture(peer), untouched),
        `${target}: redraw after backing limit rejection changed pixels or peer`);
      context.createImageData = createImageData;
      context.putImageData = putImageData;
    }
  }, dpr);
}

async function checkEmbedData(page, dpr) {
  await page.waitForFunction(() => window.charts);
  await page.evaluate(dpr => {
    const fingerprint = value => JSON.stringify(value, (_, entry) =>
      entry === undefined ? { undefined: true } : entry);
    const equal = (a, b) => fingerprint(a) === fingerprint(b);
    function check(condition, message) {
      if (!condition) throw new Error(`Runtime data at DPR ${dpr}: ${message}`);
    }
    const draws = { js: 0, 'wasm-gc': 0 };
    function capture(target) {
      const renderer = window.charts[target];
      const canvas = document.getElementById(target);
      const { width, height } = canvas.getBoundingClientRect();
      return {
        size: [canvas.width, canvas.height, canvas.style.width, canvas.style.height, width, height],
        image: canvas.toDataURL(), layout: renderer.layout(), draws: draws[target],
        rows: Array.from({ length: 6 }, (_, i) => renderer.sampleAt(i)),
      };
    }
    check(devicePixelRatio === dpr, 'unexpected browser DPR');
    for (const target of Object.keys(draws)) {
      const ctx = document.getElementById(target).getContext('2d');
      const put = ctx.putImageData.bind(ctx);
      ctx.putImageData = (...args) => { draws[target]++; put(...args); };
    }
    for (const [target, peer, offset] of [['js', 'wasm-gc', 0], ['wasm-gc', 'js', 10]]) {
      const renderer = window.charts[target];
      check(renderer.setSize(313.5, 196.25), `${target}: resize rejected`);
      check(renderer.setXRange(offset + 1, offset + 3), `${target}: zoom rejected`);
      renderer.draw();
      const before = capture(target);
      const peerBefore = capture(peer);
      const x = [20, 21, 21, 23];
      const row = [0, null, undefined, 9];
      const series = [row, [100, 105, 102, 106]];
      check(renderer.setData(x, series) === true, `${target}: valid data rejected`);
      x.reverse();
      row[0] = 99;
      series[1] = [];
      const accepted = capture(target);
      check(equal(accepted.rows, [
        [20, [0, 100]], [21, [null, 105]], [21, [undefined, 102]], [23, [9, 106]], null, null,
      ]), `${target}: data alias or sample type changed`);
      check(equal(accepted.layout.x_range, { min: 20, max: 23 }) &&
        accepted.layout.y_range.max >= 106, `${target}: automatic ranges missing`);
      check(equal(accepted.size, before.size) && accepted.draws === before.draws &&
        accepted.image === before.image, `${target}: replacement changed the Canvas before draw`);
      renderer.draw();
      check(capture(target).image !== before.image, `${target}: replacement did not draw`);
      check(renderer.setXRange(20, 21), `${target}: replacement zoom rejected`);
      renderer.draw();
      const zoomed = capture(target);
      for (const [badX, badSeries] of [
        [[21, 20], [[0, 1], [2, 3]]], [[20], [[NaN], [0]]],
        [[20], [[0], Array(1)]], [[20], [[0]]],
      ]) {
        check(renderer.setData(badX, badSeries) === false, `${target}: invalid data accepted`);
        check(equal(capture(target), zoomed), `${target}: rejection changed chart or painted`);
      }
      renderer.draw();
      check(equal(capture(target), { ...zoomed, draws: zoomed.draws + 1 }),
        `${target}: redraw after rejection differs`);

      const toPreserve = capture(target);
      const nextX = [19, 20, 20.25, 20.5, 21, 22];
      const nextY = [[-900, 0, null, undefined, 20, 900], [900, 10, 15, 20, 30, 900]];
      const options = { preserveView: true };
      check(renderer.setData(nextX, nextY, options) === true, `${target}: opted-in data rejected`);
      const preserved = capture(target);
      check(equal(preserved.layout.x_range, toPreserve.layout.x_range) &&
        equal(preserved.layout.y_range, { min: 0, max: 33 }) &&
        equal(preserved.layout.plot, toPreserve.layout.plot), `${target}: wrong viewport after replacement`);
      check(equal(renderer.nearestXSample(renderer.xValToPos(20.5)), [3, 20.5]) &&
        equal(preserved.rows, nextX.map((x, i) => [x, nextY.map(row => row[i])])),
        `${target}: replaced visible or raw samples differ`);
      check(equal(preserved.size, toPreserve.size) && preserved.image === toPreserve.image &&
        preserved.draws === toPreserve.draws, `${target}: opted-in data changed the Canvas before draw`);
      renderer.draw();
      const updated = capture(target);
      check(updated.image !== toPreserve.image && updated.draws === toPreserve.draws + 1,
        `${target}: replacement did not paint on draw`);
      for (const [badX, badY, option] of [
        [nextX, nextY, { preserveView: 'true' }],
        [[20], [[NaN], [0]], options],
        [[20, 21], [[-Number.MAX_VALUE, Number.MAX_VALUE], [0, 0]], options],
      ]) {
        check(renderer.setData(badX, badY, option) === false, `${target}: invalid opted-in data accepted`);
        check(equal(capture(target), updated), `${target}: opted-in rejection changed chart or painted`);
      }
      renderer.draw();
      check(equal(capture(target), { ...updated, draws: updated.draws + 1 }),
        `${target}: redraw after opted-in rejection differs`);
      check(renderer.setData(nextX, nextY, { preserveView: false }) === true &&
        equal(renderer.layout().x_range, { min: 19, max: 22 }) && renderer.layout().y_range.max >= 900,
        `${target}: false did not reset both domains`);
      renderer.apply(0);
      renderer.draw();
      const scripted = capture(target);
      check(equal(scripted.rows[2], [offset + 2, [null, undefined]]) &&
        equal(scripted.layout.x_range, { min: offset, max: offset + 4 }) &&
        equal(scripted.size, before.size), `${target}: scripted apply changed behavior`);
      check(equal(capture(peer), peerBefore), `${target}: peer changed`);
    }
  }, dpr);
}

async function trackResponsive(page) {
  await page.addInitScript(() => {
    const counts = window.responsiveCounts = { observers: 0, deliveries: 0, disconnects: 0, draws: 0 };
    const Observer = window.ResizeObserver;
    window.ResizeObserver = class extends Observer {
      constructor(callback) {
        super((entries, observer) => {
          counts.deliveries++;
          callback(entries, observer);
        });
        counts.observers++;
      }
      disconnect() {
        counts.disconnects++;
        super.disconnect();
      }
    };
    const put = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (...args) {
      if (this.canvas.id === 'chart') counts.draws++;
      return put.apply(this, args);
    };
  });
}

async function checkResponsive(page) {
  const host = page.locator('#host');
  // Pixels must still be inspectable while the whole sizing host is hidden.
  const canvas = page.locator('#chart');
  const stop = page.getByRole('button', { name: 'Stop resizing' });
  const counts = () => page.evaluate(() => window.responsiveCounts);
  const image = () => canvas.evaluate(node => node.toDataURL());
  async function checkWidth(width, draws) {
    await page.waitForFunction(width => document.querySelector('#chart').style.width === width + 'px', width);
    assert.deepEqual(await canvas.evaluate(node => [node.width, node.height]), [width, 240]);
    assert.equal((await host.boundingBox()).width, width);
    assert.equal((await counts()).draws, draws);
  }
  await page.waitForFunction(() => window.responsiveCounts.deliveries > 0);
  await checkWidth(280, 1); // Initial observer delivery matches the prepared size.
  await page.setViewportSize({ width: 601, height: 720 });
  await checkWidth(585, 2);
  await page.setViewportSize({ width: 362, height: 720 });
  await checkWidth(346, 3);
  const drawn = await image();
  for (const property of ['display', 'width']) {
    const before = await counts();
    await host.evaluate((node, property) => {
      node.style[property] = property === 'display' ? 'none' : '0px';
    }, property);
    await page.waitForFunction(previous => window.responsiveCounts.deliveries > previous, before.deliveries);
    assert.equal(await image(), drawn);
    assert.deepEqual(await canvas.evaluate(node => [node.width, node.height]), [346, 240]);
    assert.equal((await counts()).draws, 3);
    const hidden = await counts();
    await host.evaluate((node, property) => node.style.removeProperty(property), property);
    await page.waitForFunction(previous => window.responsiveCounts.deliveries > previous, hidden.deliveries);
    await checkWidth(346, 3);
  }

  await stop.click();
  assert.equal(await page.getByRole('button', { name: 'Resizing stopped' }).isDisabled(), true);
  const disconnected = await counts();
  assert.equal(disconnected.observers, 1);
  assert.equal(disconnected.disconnects, 1);
  await page.setViewportSize({ width: 500, height: 720 });
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  });
  assert.equal((await host.boundingBox()).width, 484);
  assert.equal(await canvas.evaluate(node => node.style.width), '346px');
  assert.equal(await image(), drawn);
  assert.deepEqual(await counts(), disconnected);

  const update = page.getByRole('button', { name: 'Generate new data' });
  await update.focus();
  await update.press('Enter');
  assert.notEqual(await image(), drawn);
  assert.equal((await counts()).draws, disconnected.draws + 1);
  assert.deepEqual(await canvas.evaluate(node => [node.width, node.height]), [346, 240]);

  const toggle = page.getByRole('checkbox', { name: 'Show reference series' });
  const referenceInk = () => canvas.evaluate(node => {
    const { data } = node.getContext('2d').getImageData(0, 0, node.width, node.height);
    return data.some((value, i) => i % 4 === 0 && value === 164 && data[i + 1] === 73 && data[i + 2] === 0);
  });
  const both = await image();
  assert.equal(await toggle.isChecked(), true);
  assert.ok(await referenceInk());
  await toggle.press('Space');
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await referenceInk(), false);
  assert.notEqual(await image(), both);
  await toggle.press('Space');
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await image(), both);
  await toggle.press('Space');
  await update.press('Enter');
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await referenceInk(), false);
  await toggle.press('Space');
  assert.ok(await referenceInk());
  assert.equal((await counts()).draws, disconnected.draws + 6);
}

export async function checkStaticBundle(browser, checkIntegrity) {
  const fixture = await readFile(new URL('./browser-embed.html', import.meta.url), 'utf8');
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp('test-results/browser-static-');
  let server;
  try {
    for (const prefix of prefixes) {
      await cp(bundle, join(root, prefix), { recursive: true });
    }
    server = await startStaticServer(root);
    for (const [index, prefix] of prefixes.entries()) {
      for (const name of ['', 'index.html']) {
        const response = await fetch(server.origin + prefix + name);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'text/html');
        assert.equal(await response.text(), await readFile(join(bundle, 'index.html'), 'utf8'));
      }
      for (const path of ['/', '/demo/renderer.js', '/_build/js/release/build/bridge/bridge.js',
        '/vendor/cousine/Cousine-Regular.ttf', '/scripts/oracle.html']) {
        const response = await fetch(server.origin + path);
        assert.equal(response.status, 404, path);
      }
      await checkPage(browser, server.origin, prefix, index === 0 ? '' : 'index.html',
        demo.slice(1), checkDemo);
      await checkPage(browser, server.origin, prefix, 'host/embed.html', runtime, checkEmbed, { fixture });
      for (const dpr of [1, 2, 1.25]) {
        await checkPage(browser, server.origin, prefix, 'host/embed.html', runtime,
          page => checkEmbedResize(page, dpr), { fixture, dpr });
        await checkPage(browser, server.origin, prefix, 'host/embed.html', runtime,
          page => checkEmbedData(page, dpr), { fixture, dpr });
      }
      await checkPage(browser, server.origin, prefix, responsive,
        runtime.filter(name => !name.endsWith('.wasm')), checkResponsive, { width: 296, setup: trackResponsive });
      console.log(`PASS detached browser bundle at ${prefix}: demo, independent JS/WasmGC resizing and data replacement (DPR 1, 2, 1.25), keyboard visibility toggle and observer disconnect`);
    }
    await checkIntegrity(server.origin + prefixes.at(-1) + responsive);
  } finally {
    if (server) await server.close();
    await rm(root, { recursive: true, force: true });
  }
}
