import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { fillXRange } from './demo-samples.mjs';
import { checkUtcDateTimeXLabels, checkUtcXLabels, checkXLabelOverlap } from './x-label-overlap-browser.mjs';
import { checkWasmModuleReuse, wasmRecoveryCases } from './wasm-module-browser.mjs';
import { checkDemoTouchReadout, setupTouchClickVariants } from './demo-touch-readout.mjs';

const bundle = 'dist/browser';
const prefixes = ['/examples/a/', '/nested/elsewhere/charts/'];
const wasmAsset = 'assets/bridge.wasm';
const runtime = ['renderer.js', 'assets/bridge.js', wasmAsset, 'assets/Cousine-Regular.ttf'];
const declaration = 'renderer.d.ts';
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
    [...demo, declaration, responsive, ...notices, 'assets', 'licenses'].sort());
  for (const [name, source] of [
    ['renderer.js', 'demo/renderer.js'],
    [declaration, 'demo/renderer.d.ts'],
    ['assets/bridge.js', '_build/js/release/build/bridge/bridge.js'],
    ['assets/bridge.wasm', '_build/wasm-gc/release/build/bridge/bridge.wasm'],
    ['assets/Cousine-Regular.ttf', 'vendor/cousine/Cousine-Regular.ttf'],
    ['licenses/Cousine-OFL.txt', 'vendor/cousine/OFL.txt'],
  ]) {
    assert.deepEqual(await readFile(join(bundle, name)), await readFile(source), name);
  }
  console.log('PASS browser bundle: exact file list, renderer declaration, release bridges, font and OFL');
}

// Serve files and standard directory indexes with optional Wasm test responses.
async function startStaticServer(root, wasmResponses) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
    try {
      const bytes = await readFile(file);
      const wasm = wasmResponses.get(path);
      if (wasm) {
        wasm.requests.push(request.method);
        const reply = wasm.requests.length === 1 && wasm.first ? { ...wasm, ...wasm.first } : wasm;
        const headers = { 'Cache-Control': 'no-store' };
        if (reply.contentType !== undefined) headers['Content-Type'] = reply.contentType;
        response.writeHead(reply.status, headers).end(reply.body ?? bytes);
        return;
      }
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': mime[extname(file)] }).end(bytes);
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
  fixture, dpr = 1, width = 1000, setup, wasmResponse, timezoneId, hasTouch, isMobile,
} = {}) {
  const page = await browser.newPage({
    viewport: { width, height: 720 }, deviceScaleFactor: dpr, serviceWorkers: 'block', timezoneId, hasTouch, isMobile,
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
    const expectedWasm = wasmResponse && url === origin + prefix + wasmAsset ? wasmResponse : null;
    const expected = expectedWasm ? expectedWasm.contentType
      : pathname.endsWith('/') ? mime['.html'] : mime[extname(pathname)];
    const expectedStatus = expectedWasm?.status ?? 200;
    const actual = response.headers()['content-type'];
    if (response.status() !== expectedStatus || actual !== expected) {
      errors.push(`${url}: expected ${expectedStatus} ${expected}, got ${response.status()} ${actual}`);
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

async function trackDemoLayoutDecodes(page) {
  await page.addInitScript(() => {
    const decode = TextDecoder.prototype.decode;
    const snapshots = window.demoLayoutDecodes = {
      full: 0,
      restore() {
        TextDecoder.prototype.decode = decode;
        delete window.demoLayoutDecodes;
      },
    };
    TextDecoder.prototype.decode = function (...args) {
      const wire = decode.apply(this, args);
      // Only the full layout snapshot carries both ticks and rendered paths.
      if (wire.includes('"x_ticks":') && wire.includes('"paths":')) snapshots.full++;
      return wire;
    };
  });
}

async function checkDemo(page) {
  const status = page.getByRole('status');
  const canvas = page.getByRole('img');
  const image = () => canvas.evaluate(node => node.toDataURL());
  const fullLayouts = () => page.evaluate(() => window.demoLayoutDecodes.full);
  try {
    await page.waitForFunction(() => !document.querySelector('#data').disabled);
    assert.ok(await status.isVisible());
    assert.match(await status.innerText(), /X 0 to 4/);
    const initial = await image();
    assert.equal(await fullLayouts(), 0, 'initial demo paint decoded a full layout');
    await fillXRange(page, 1, 3);
    await page.getByRole('button', { name: 'Apply X range' }).click();
    assert.match(await status.innerText(), /X 1 to 3/);
    const zoomed = await image();
    assert.notEqual(zoomed, initial);
    assert.equal(await fullLayouts(), 0, 'demo zoom repaint decoded a full layout');
    await page.getByLabel('Renderer').selectOption('wasm-gc');
    await page.waitForFunction(() => !document.querySelector('#data').disabled);
    assert.match(await status.innerText(), /X 1 to 3/);
    assert.equal(await image(), zoomed);
    assert.equal(await fullLayouts(), 0, 'demo backend switch decoded a full layout');
    const { x, y } = await canvas.boundingBox();
    await page.mouse.move(x + 360, y + 40);
    await page.waitForFunction(() =>
      document.querySelector('#sample').textContent === 'X 2 · Measured gap (null) · Reference gap (undefined)');
  } finally {
    await page.evaluate(() => window.demoLayoutDecodes.restore());
  }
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
      const { left, top, height } = renderer.plotBox();
      const canvas = document.getElementById(target);
      canvas.style.width = '157.75px';
      canvas.style.height = '119.25px';
      const rect = canvas.getBoundingClientRect();
      const x = left + renderer.xValToPos(value) * devicePixelRatio;
      const y = top + height / 2;
      return [rect.x + x * rect.width / canvas.width,
        rect.y + y * rect.height / canvas.height];
    }, { target, value });
    await page.mouse.move(...point);
    await page.waitForFunction(text => document.querySelector('#sample').textContent === text,
      `${target} ${value} null undefined`);

    const view = await page.evaluate(({ target, value }) => {
      const canvas = document.getElementById(target);
      const renderer = window.charts[target];
      const before = canvas.toDataURL();
      const accepted = renderer.setView([value - 0.5, value + 0.5], [-1, 9]);
      const deferred = canvas.toDataURL() === before;
      renderer.draw();
      const { x_range, y_range } = renderer.layout();
      return { accepted, deferred, changed: canvas.toDataURL() !== before, x_range, y_range };
    }, { target, value });
    assert.deepEqual(view, {
      accepted: true, deferred: true, changed: true,
      x_range: { min: value - 0.5, max: value + 0.5 }, y_range: { min: -1, max: 9 },
    });
  }
}

// Runs with the release bridges in both the detached browser and Node.
export function measureSnapshotTransfers({
  target, renderer = window.charts[target], seriesCount = 2, query = 'plotBox',
}) {
  function capture(query) {
    let reads = 0;
    const wires = [];
    const from = Uint8Array.from;
    const decode = TextDecoder.prototype.decode;
    Uint8Array.from = function (source, read, ...args) {
      return from.call(this, source, (value, index) => {
        reads++;
        return read(value, index);
      }, ...args);
    };
    TextDecoder.prototype.decode = function (bytes) {
      const wire = decode.call(this, bytes);
      wires.push({ bytes: bytes.byteLength, wire });
      return wire;
    };
    try {
      const value = query();
      return { ...wires[0], snapshots: wires.length, reads, value };
    } finally {
      Uint8Array.from = from;
      TextDecoder.prototype.decode = decode;
    }
  }

  const ranges = query === 'viewRanges';
  return (ranges ? [8, 100, 10_000] : [8, 8192]).map(samples => {
    const x = Array.from({ length: samples }, (_, i) => ranges ? i * 100 / (samples - 1) : i);
    const series = Array.from({ length: seriesCount }, (_, j) => ranges ? x : x.map(i => i + j));
    if (!renderer.setData(x, series)) throw new Error('Could not set transfer test data');
    if (!ranges) renderer.draw();
    const old = capture(() => renderer.layout());
    const points = old.value.paths.flat(2).length;
    const { plot, x_range, y_range } = old.value;
    const expected = ranges ? { x_range, y_range } : plot;
    const readout = capture(() => renderer[query]());
    return { samples, points, layout: { bytes: old.bytes, reads: old.reads, snapshots: old.snapshots }, expected, readout };
  });
}

export function assertPlotBoxTransfers(target, rows) {
  const [small, large] = rows;
  assert.ok(large.points >= large.samples && large.points > small.points * 100);
  assert.ok(large.layout.bytes > small.layout.bytes * 100);
  assert.deepEqual(large.readout, small.readout);
  for (const { layout, expected: plot, readout: box } of rows) {
    assert.deepEqual(box.value, plot);
    assert.deepEqual(Object.keys(JSON.parse(box.wire)).sort(), ['height', 'left', 'top', 'width']);
    assert.deepEqual(JSON.parse(box.wire), plot);
    assert.ok(box.bytes < 128);
    for (const wire of [layout, box]) {
      assert.equal(wire.snapshots, 1);
      assert.equal(wire.reads, wire.bytes);
    }
  }
  console.log(`PASS ${target} plotBox transfer (rendered points, layout bytes/reads, plotBox bytes/reads): ` +
    rows.map(({ points, layout, readout }) => `${points}, ${layout.bytes}, ${readout.bytes}`).join(' -> ') +
    `; one snapshot per query; plotBox JSON ${large.readout.wire}`);
}

export function assertViewRangesTransfers(target, rows) {
  const [small, medium, large] = rows;
  assert.ok(large.points > medium.points && large.layout.bytes > medium.layout.bytes * 10);
  const bounds = { x_range: { min: 0, max: 100 }, y_range: { min: 0, max: 110 } };
  for (const { layout, expected, readout } of rows) {
    assert.deepEqual(expected, bounds);
    assert.deepEqual(readout.value, expected);
    assert.deepEqual(JSON.parse(readout.wire), bounds);
    assert.deepEqual(readout, small.readout);
    assert.ok(readout.bytes < 128);
    for (const wire of [layout, readout]) {
      assert.equal(wire.snapshots, 1);
      assert.equal(wire.reads, wire.bytes);
    }
  }
  console.log(`PASS ${target} viewRanges transfer (samples, rendered points, layout bytes/reads, viewRanges bytes/reads): ` +
    rows.map(({ samples, points, layout, readout }) => `${samples}, ${points}, ${layout.bytes}, ${readout.bytes}`).join(' -> ') +
    `; one snapshot per query; viewRanges JSON ${small.readout.wire}`);
}

async function checkEmbedReadouts(page) {
  await checkEmbed(page);
  for (const target of ['js', 'wasm-gc']) {
    assertPlotBoxTransfers(target, await page.evaluate(measureSnapshotTransfers, { target }));
    assertViewRangesTransfers(target, await page.evaluate(measureSnapshotTransfers, { target, query: 'viewRanges' }));
  }
}

async function checkEmbedDestroy(page) {
  await page.waitForFunction(() => window.charts);
  await page.evaluate(async () => {
    const { loadFont, loadRenderer } = await import(new URL('../renderer.js', location.href).href);
    const font = await loadFont();
    const charts = window.charts;
    const check = (condition, step) => { if (!condition) throw new Error(step); };
    const canvasState = canvas => JSON.stringify([
      canvas.width, canvas.height, canvas.style.cssText, canvas.toDataURL(),
    ]);
    const chartState = target => JSON.stringify([
      charts[target].layout(), canvasState(document.getElementById(target)),
    ]);
    const config = {
      width: 285.25, height: 179.5, dpr: devicePixelRatio,
      xAxis: { title: 'Time', size: 28, titleSize: 24, spacing: 50, fontSize: 12 },
      yAxis: { title: 'Value', size: 56, titleSize: 24, spacing: 30, fontSize: 12 },
      series: [{ color: '#a52043', width: 2 }],
      operations: [{ kind: 'data', x: [20, 21, 22], series: [[5, 2, 17]] }],
    };

    check(devicePixelRatio === 1.25, 'Unexpected device scale factor');
    for (const [target, peer] of [['js', 'wasm-gc'], ['wasm-gc', 'js']]) {
      const stale = charts[target];
      const canvas = document.getElementById(target);
      const parent = canvas.parentNode;
      const context = canvas.getContext('2d');
      const peerBefore = chartState(peer);
      const original = canvasState(canvas);
      const fresh = await loadRenderer(target, font);
      const unprepared = await loadRenderer(target, font);
      const prepared = await loadRenderer(target, font);
      const scratch = document.createElement('canvas');
      let allocated = 0;
      let written = 0;
      const allocate = context.createImageData.bind(context);
      const put = context.putImageData.bind(context);
      context.createImageData = (...args) => { allocated++; return allocate(...args); };
      context.putImageData = (...args) => { written++; put(...args); };

      function checkStale(renderer) {
        check(renderer.destroy() === undefined, `${target}: repeated destroy`);
        check(renderer.prepare(config, canvas) === undefined && renderer.create() === undefined &&
          renderer.apply(0) === undefined && renderer.draw() === undefined, `${target}: stale commands`);
        check([renderer.setSize(416, 256), renderer.setData([1, 2], [[3, 4]]), renderer.setXRange(1, 2),
          renderer.resetXRange(), renderer.setSeriesVisible(0, false)].every(value => value === false),
        `${target}: stale setters`);
        check([renderer.layout(), renderer.plotBox(), renderer.viewRanges(), renderer.xValToPos(1), renderer.nearestXSample(0), renderer.sampleAt(0),
          renderer.range({ min: 1, max: 2, padding: 0.1, zeroAffinity: true })].every(value => value === null),
        `${target}: stale queries`);
      }

      prepared.prepare(config, scratch);
      for (const renderer of [unprepared, prepared]) {
        renderer.destroy();
        checkStale(renderer);
      }
      let rejected = false;
      try { stale.prepare({ ...config, width: 0 }, canvas); } catch (error) { rejected = error instanceof RangeError; }
      check(rejected, `${target}: expected prepare to fail`);
      check(stale.setSize(100, 256) === false, `${target}: expected layout resize to fail after allocation`);
      check(allocated === 1 && written === 0, `${target}: preparation or failed resize touched canvas`);

      const onResize = () => {
        if (stale.setSize(416, 256)) stale.draw();
        checkStale(stale);
      };
      const observer = new ResizeObserver(onResize);
      observer.observe(parent);
      const queued = new Promise(resolve => requestAnimationFrame(resolve)).then(onResize);
      observer.disconnect();
      stale.destroy();
      check(canvas.parentNode === parent && canvasState(canvas) === original, `${target}: destroy changed borrowed canvas`);
      canvas.remove();
      check(!canvas.isConnected, `${target}: host did not detach canvas`);

      fresh.prepare(config, canvas);
      fresh.create();
      fresh.apply(0);
      check(fresh.xPosToVal(0) === 20, `${target}: bundled X position conversion failed`);
      const yMax = fresh.viewRanges().y_range.max;
      check(fresh.yValToPos(yMax) === 0 && fresh.yPosToVal(0) === yMax,
        `${target}: bundled Y position conversions failed`);
      fresh.draw();
      check(canvas.width === 357 && canvas.height === 224 && canvas.style.width === '285.25px' &&
        canvas.style.height === '179.5px', `${target}: fractional reuse dimensions`);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const hasInk = pixels.some((byte, i) => i % 4 === 0 && byte === 165 && pixels[i + 1] === 32 && pixels[i + 2] === 67);
      check(fresh.sampleAt(0)?.[0] === 20 && written === 1 && hasInk, `${target}: fresh chart did not render`);
      parent.append(canvas);
      charts[target] = fresh;
      const reused = chartState(target);
      const counts = [allocated, written];
      await queued;
      check(canvas.parentNode === parent && chartState(target) === reused &&
        allocated === counts[0] && written === counts[1], `${target}: queued stale work touched reused canvas`);
      charts[peer].draw();
      check(chartState(peer) === peerBefore, `${target}: peer changed`);

      // Allocate with the real context, then unmount during the wrapper and
      // synchronously draw a replacement before the stale resize resumes.
      const successor = await loadRenderer(target, font);
      let successorState;
      const countedAllocate = context.createImageData;
      context.createImageData = (...args) => {
        const image = countedAllocate(...args);
        context.createImageData = countedAllocate;
        fresh.destroy();
        successor.prepare(config, canvas);
        successor.create();
        successor.apply(0);
        successor.draw();
        charts[target] = successor;
        successorState = chartState(target);
        return image;
      };
      check(fresh.setSize(416, 256) === false && successorState && chartState(target) === successorState,
        `${target}: reentrant allocation touched the replacement`);
      checkStale(fresh);
      check(chartState(target) === successorState && chartState(peer) === peerBefore,
        `${target}: stale call changed the replacement or peer`);
    }
  });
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
  await page.evaluate(async dpr => {
    const { loadFont } = await import(new URL('../renderer.js', location.href).href);
    const face = await new FontFace('Chart', await loadFont()).load();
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
    check(face.status === 'loaded', 'FontFace could not load the bundled font');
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
      check(renderer.setData(x, series, { source: 'cached' }) === true, `${target}: cached data rejected`);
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
      const options = { preserveView: true, source: 'cached', [Symbol('metadata')]: { hits: 1 } };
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

async function checkEmbedLiveDpr(page) {
  await page.waitForFunction(() => window.charts);
  await page.evaluate(async () => {
    const { loadFont, loadRenderer } = await import(new URL('../renderer.js', location.href).href);
    const font = await loadFont();
    const axis = { title: '', size: 28, titleSize: 0, spacing: 50, fontSize: 12 };
    const data = { kind: 'data', x: [0, 1, 2, 3, 4], series: [[20, 0, 5, 10, 20], [90, 80, 70, 60, 50]] };
    const config = {
      width: 480, height: 240, dpr: 1, yAutoRange: 'tickAware',
      xAxis: axis, yAxis: { ...axis, size: 56 },
      series: [{ color: '#005adc', width: 2 }, { color: '#a44900', width: 2 }],
      operations: [data, { kind: 'resize', width: 416, height: 256 }],
    };
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const dimensions = canvas => [canvas.width, canvas.height, canvas.style.width, canvas.style.height];
    for (const target of ['js', 'wasm-gc']) {
      const check = (condition, message) => { if (!condition) throw new Error(`${target}: ${message}`); };
      async function create(dpr) {
        const renderer = await loadRenderer(target, font);
        const canvas = document.createElement('canvas');
        renderer.prepare({ ...config, dpr }, canvas);
        renderer.create();
        renderer.apply(0);
        check(renderer.setSeriesVisible(1, false) && renderer.setView([1, 3], [-1, 12]), 'zoom or hide failed');
        return { renderer, canvas };
      }
      const { renderer, canvas } = await create(1);
      const context = canvas.getContext('2d');
      const put = context.putImageData.bind(context);
      let draws = 0;
      context.putImageData = (...args) => { draws++; put(...args); };
      const pixels = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      for (const [step, dpr] of [1, 1.25, 2, 1].entries()) {
        const before = draws;
        if (step > 0) check(renderer.setSize(480, 240, dpr), `DPR ${dpr} rejected`);
        check(equal(dimensions(canvas), [480 * dpr, 240 * dpr, '480px', '240px']), `DPR ${dpr} dimensions`);
        check(renderer.setSize(480, 240, undefined) === false && draws === before, 'implicit draw or no-op accepted');
        check(equal(renderer.sampleAt(2), [2, [5, 70]]) && renderer.nearestXSample(renderer.xValToPos(2))[0] === 2,
          'data or CSS coordinates changed');
        const fresh = await create(dpr);
        check(equal(renderer.layout(), fresh.renderer.layout()), `DPR ${dpr} layout differs from fresh`);
        renderer.draw();
        fresh.renderer.draw();
        const actual = pixels(canvas);
        const expected = pixels(fresh.canvas);
        check(actual.length === expected.length && actual.every((byte, i) => byte === expected[i]),
          `DPR ${dpr} raw RGBA differs from fresh`);
        fresh.renderer.destroy();
      }

      check(renderer.setSize(480, 240, 1.25), 'observer setup DPR rejected');
      check(renderer.setSize(480.125, 240, 1.2501) &&
        equal(dimensions(canvas), [600, 300, '480.125px', '240px']), 'rounded-equal fractional resize');
      check(renderer.setSize(480, 240, 1.25), 'could not restore geometry for observer');
      const host = document.createElement('div');
      host.style.cssText = 'width: 484px; height: 244px';
      host.append(canvas);
      document.body.append(host);
      await new Promise((resolve, reject) => {
        const observer = new ResizeObserver(([{ contentRect }]) => {
          observer.disconnect();
          try {
            check(renderer.setSize(contentRect.width, contentRect.height), 'two-argument observer resize failed');
            resolve();
          } catch (error) { reject(error); }
        });
        observer.observe(host);
      });
      check(equal(dimensions(canvas), [605, 305, '484px', '244px']), 'observer lost live DPR');
      check(renderer.setData(data.x, data.series, { preserveView: true }) && renderer.setView([1, 3], null),
        'data or view transition failed');
      renderer.apply(1);
      check(equal(dimensions(canvas), [520, 320, '416px', '256px']), 'scripted resize lost live DPR');

      const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
      const error = new Error('borrowed width setter threw after native write');
      Object.defineProperty(canvas, 'width', {
        configurable: true, get: width.get,
        set(value) { width.set.call(canvas, value); throw error; },
      });
      try {
        renderer.setSize(480, 240, 2);
        check(false, 'throwing setter returned normally');
      } catch (caught) {
        check(caught === error, 'wrong setter error');
      } finally {
        delete canvas.width;
      }
      check(canvas.width === 960 && canvas.height === 320, 'unexpected partial host write');
      let imageSize;
      context.putImageData = (image, ...args) => { imageSize = [image.width, image.height]; put(image, ...args); };
      renderer.draw();
      check(equal(imageSize, [960, 480]) && renderer.layout().plot.width === 800,
        'draw and layout lost the committed DPR after setter threw');
      renderer.apply(1);
      check(equal(dimensions(canvas), [832, 512, '416px', '256px']), 'scripted resize after setter threw');
      check(renderer.setSize(480, 240), 'ordinary resize after setter threw');
      check(equal(dimensions(canvas), [960, 480, '480px', '240px']), 'ordinary resize lost DPR after setter threw');
      renderer.create();
      check(equal(dimensions(canvas), [480, 240, '480px', '240px']), 'create did not restore prepared DPR');
      renderer.destroy();
      host.remove();
    }
  });
}

async function trackResponsive(page) {
  await page.addInitScript(() => {
    const counts = window.responsiveCounts = {
      observers: 0, deliveries: 0, disconnects: 0, draws: 0, mediaAdds: 0, mediaRemoves: 0, cancels: 0,
    };
    const queries = window.responsiveMedia = [];
    const match = window.matchMedia;
    window.matchMedia = function (condition) {
      const query = match.call(this, condition);
      if (condition.startsWith('(resolution: ')) {
        queries.push(query);
        const add = query.addEventListener, remove = query.removeEventListener;
        query.addEventListener = function (type, ...args) {
          if (type === 'change') counts.mediaAdds++;
          return add.call(this, type, ...args);
        };
        query.removeEventListener = function (type, ...args) {
          if (type === 'change') counts.mediaRemoves++;
          return remove.call(this, type, ...args);
        };
      }
      return query;
    };
    const cancel = window.cancelAnimationFrame;
    window.cancelAnimationFrame = function (frame) {
      counts.cancels++;
      return cancel.call(this, frame);
    };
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

async function checkResponsiveLiveDpr(page) {
  const canvas = page.locator('#chart');
  const update = page.getByRole('button', { name: 'Generate new data' });
  const reference = page.getByRole('checkbox', { name: 'Show reference series' });
  const state = () => page.evaluate(() => ({
    ...window.responsiveCounts,
    flags: window.responsiveMedia.map(query => query.matches),
  }));
  const image = () => canvas.evaluate(node => node.toDataURL());
  const waitFrames = () => page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  });
  const session = await page.context().newCDPSession(page);
  const device = async (dpr, width = 920) => {
    await session.send('Emulation.setDeviceMetricsOverride', {
      width, height: 720, deviceScaleFactor: dpr, mobile: false,
      screenOrientation: { type: 'landscapePrimary', angle: 0 },
    });
    await page.waitForFunction(expected => window.devicePixelRatio === expected, dpr);
  };
  const waitSize = (width, dpr) => page.waitForFunction(({ width, dpr }) => {
    const node = document.querySelector('#chart');
    return node.style.width === `${width}px` && node.style.height === '240px' &&
      node.width === Math.round(width * dpr) && node.height === Math.round(240 * dpr);
  }, { width, dpr });
  const countInk = () => canvas.evaluate(node => {
    const { data } = node.getContext('2d').getImageData(0, 0, node.width, node.height);
    let measured = 0, reference = 0;
    for (let p = 0; p < data.length; p += 4) {
      const [r, g, b] = data.subarray(p, p + 3);
      if (r === 0 && g === 90 && b === 220) measured++;
      if (r === 164 && g === 73 && b === 0) reference++;
    }
    return { measured, reference };
  });
  try {
    await waitSize(720, 1);
    const initial = await image();
    await update.click();
    await reference.uncheck();
    const edited = await image();
    assert.notEqual(edited, initial);

    // Chromium's CDP override needs a changed viewport to dispatch media
    // query updates. Above the width cap the chart's CSS size is unchanged.
    for (const [dpr, cssWidth, viewport] of [
      [2, 720, 900], [1.25, 720, 940], [1, 720, 920], [2, 624, 640], [2, 644, 660],
    ]) {
      const before = await state();
      await device(dpr, viewport);
      await waitSize(cssWidth, dpr);
      await waitFrames();
      const after = await state();
      assert.equal(after.draws, before.draws + 1, 'one repaint per completed update');
      assert.equal(after.mediaAdds - after.mediaRemoves, 1, 'one active resolution listener');
      assert.equal(after.flags.at(-1), true, 'watch the current resolution');
      assert.equal(await reference.isChecked(), false);
      const ink = await countInk();
      assert.ok(ink.measured > 0, 'measured path survived');
      assert.equal(ink.reference, 0, 'hidden series stayed hidden');
      if (dpr === 1) assert.equal(await image(), edited, 'edited frame returned pixel-identically at the old DPR');
    }

    const host = page.locator('#host');
    await host.evaluate(node => { node.style.display = 'none'; });
    await waitFrames();
    const hidden = await state(), beforeHiddenChange = await image();
    await device(1.25, 640);
    await waitFrames();
    assert.equal((await state()).mediaAdds, hidden.mediaAdds + 1, 'renewal while the host has no area');
    assert.equal((await state()).draws, hidden.draws);
    assert.equal(await image(), beforeHiddenChange);
    await host.evaluate(node => node.style.removeProperty('display'));
    await waitSize(624, 1.25);

    const shown = await state(), beforeInvalid = await image();
    await page.evaluate(() => {
      const descriptor = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
      window.restoreResponsiveDpr = () => {
        if (descriptor) Object.defineProperty(window, 'devicePixelRatio', descriptor);
        else delete window.devicePixelRatio;
      };
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: NaN });
      document.querySelector('#host').style.width = '550px';
    });
    await waitFrames();
    assert.equal((await state()).draws, shown.draws, 'did not rasterize with invalid DPR');
    assert.equal(await image(), beforeInvalid);
    await page.evaluate(() => {
      window.restoreResponsiveDpr();
      document.querySelector('#host').style.removeProperty('width');
    });
    await waitFrames();
    await waitSize(624, 1.25);

    // Queue a real demo callback, then stop it before the next animation frame.
    const beforeStop = await state(), stoppedImage = await image();
    await page.evaluate(() => {
      window.responsiveMedia.at(-1).dispatchEvent(new Event('change'));
      document.querySelector('#disconnect').click();
    });
    const stopped = await state();
    assert.equal(stopped.disconnects, beforeStop.disconnects + 1);
    assert.equal(stopped.mediaRemoves, beforeStop.mediaRemoves + 1);
    assert.equal(stopped.mediaAdds, stopped.mediaRemoves);
    assert.equal(stopped.cancels, beforeStop.cancels + 1);
    await device(2, 800);
    await waitFrames();
    assert.equal(await page.getByRole('button', { name: 'Resizing stopped' }).isDisabled(), true);
    await waitSize(624, 1.25);
    assert.deepEqual((await state()).draws, stopped.draws);
    assert.equal((await state()).mediaAdds, stopped.mediaAdds);
    assert.equal(await image(), stoppedImage);

    await update.click();
    assert.notEqual(await image(), stoppedImage, 'stop still allows data updates');
    await reference.check();
    assert.ok((await countInk()).reference > 0, 'stop still allows changing series visibility');
    await waitSize(624, 1.25);
  } finally {
    await session.detach();
  }
}

async function checkEmbedPointOptions(page) {
  await page.waitForFunction(() => window.charts);
  await page.evaluate(async () => {
    const { loadFont, loadRenderer } = await import(new URL('../renderer.js', location.href).href);
    const font = await loadFont();
    const axis = { title: '', size: 28, titleSize: 0, spacing: 50, fontSize: 12 };
    for (const target of ['js', 'wasm-gc']) {
      const renderer = await loadRenderer(target, font);
      const canvas = document.createElement('canvas');
      for (const [style, samples, enabled] of [
        [{ showIsolatedPoints: false }, [0, null], false],
        [{ showIsolatedPoints: true }, [0, null], true],
        [{ points: {} }, [0, { kind: 'undefined' }], false],
        [{ points: { show: true } }, [0, { kind: 'undefined' }], true],
      ]) {
        renderer.prepare({
          width: 320, height: 200, dpr: devicePixelRatio, xAxis: axis, yAxis: axis,
          series: [{ color: '#ff0000', width: 2, ...style }],
          operations: [
            { kind: 'data', x: [0, 1], series: [samples] },
            { kind: 'view', x: [-1, 2], y: [-1, 1] },
          ],
        }, canvas);
        renderer.create();
        renderer.apply(0);
        renderer.apply(1);
        renderer.draw();
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        const marker = data.some((value, i) => i % 4 === 0 && value > data[i + 2]);
        if (marker !== enabled) throw new Error(`${target}: static bundle point option`);
      }
      renderer.destroy();
    }
  });
}

const wasmCases = [
  { name: 'canonical', contentType: 'application/wasm', streaming: true },
  { name: 'capitalized', contentType: 'Application/Wasm', streaming: true },
  { name: 'octet-stream', contentType: 'application/octet-stream' },
  { name: 'absent' },
  { name: 'parameters', contentType: 'application/wasm; charset=utf-8' },
  { name: 'forbidden', contentType: 'application/wasm', status: 403 },
  { name: 'missing', contentType: 'application/octet-stream', status: 404 },
  { name: 'corrupt', contentType: 'application/wasm', streaming: true, body: 'corrupt wasm' },
  { name: 'html', contentType: 'text/html', body: '<!doctype html><title>Wrong file</title>' },
];
const wasmHost = 'loader.html';

async function captureRendererLoad(page, target) {
  return page.evaluate(async target => {
    const { loadFont, loadRenderer } = await import('./renderer.js');
    const font = await loadFont();
    const calls = { compileStreaming: 0, arrayBuffer: 0, compile: 0, instantiate: 0 };
    let fetchedResponse;
    let nativeError;
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      fetchedResponse = await fetch(...args);
      return fetchedResponse;
    };
    const arrayBuffer = Response.prototype.arrayBuffer;
    Response.prototype.arrayBuffer = function () {
      calls.arrayBuffer++;
      if (this !== fetchedResponse) throw new Error('Expected to read the fetched response');
      return arrayBuffer.call(this);
    };
    for (const method of ['compileStreaming', 'compile', 'instantiate']) {
      const native = WebAssembly[method];
      WebAssembly[method] = async (...args) => {
        calls[method]++;
        if (method === 'compileStreaming' && args[0] !== fetchedResponse) {
          throw new Error('Expected to stream the fetched response');
        }
        if (method === 'instantiate' && !(args[0] instanceof WebAssembly.Module)) {
          throw new Error('Expected to instantiate a compiled module');
        }
        try {
          return await native(...args);
        } catch (error) {
          nativeError = error;
          throw error;
        }
      };
    }

    let renderer;
    try {
      renderer = await loadRenderer(target, font);
    } catch (error) {
      return { calls, error: {
        name: error.name, message: error.message, bodyUsed: fetchedResponse?.bodyUsed,
        nativeCompileError: error === nativeError && error instanceof WebAssembly.CompileError,
      } };
    }
    const canvas = document.querySelector('canvas');
    const axis = { size: 42, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
    renderer.prepare({
      width: 320, height: 200, dpr: 1, xAxis: axis, yAxis: axis,
      series: [{ color: '#c1121f', width: 2 }],
      operations: [{ kind: 'data', x: [0, 1, 2], series: [[1, 3, 1]] }],
    }, canvas);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const output = {
      size: [canvas.width, canvas.height], sample: renderer.sampleAt(1),
      red: rgba.some((value, i) => i % 4 === 0 && value > rgba[i + 2]),
      rgbaHash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', rgba))),
    };
    renderer.destroy();
    return { calls, output };
  }, target);
}

async function checkWasmLoads(browser, origin, scenarios) {
  const noWasmCalls = { compileStreaming: 0, arrayBuffer: 0, compile: 0, instantiate: 0 };
  let reference;
  for (const wasm of scenarios) {
    if (wasm.name === 'canonical') {
      await checkPage(browser, origin, wasm.prefix, wasmHost,
        runtime.filter(name => name !== wasmAsset), async page => {
          const { calls, output, error } = await captureRendererLoad(page, 'js');
          assert.equal(error, undefined);
          assert.deepEqual(calls, noWasmCalls);
          assert.deepEqual(output.size, [320, 200]);
          assert.deepEqual(output.sample, [1, [3]]);
          assert.equal(output.red, true);
          reference = output;
        });
      assert.deepEqual(wasm.requests, []);
    }

    await checkPage(browser, origin, wasm.prefix, wasmHost,
      runtime.filter(name => name !== 'assets/bridge.js'), async page => {
        const { calls, output, error } = await captureRendererLoad(page, 'wasm-gc');
        if (wasm.status !== 200) {
          assert.deepEqual(calls, noWasmCalls, wasm.name);
          assert.equal(error?.name, 'Error', wasm.name);
          assert.match(error.message, new RegExp(`\\b${wasm.status}\\b`));
          assert.equal(error.bodyUsed, false, wasm.name);
          return;
        }
        const instantiate = wasm.body === undefined ? 1 : 0;
        assert.deepEqual(calls, wasm.streaming
          ? { compileStreaming: 1, arrayBuffer: 0, compile: 0, instantiate }
          : { compileStreaming: 0, arrayBuffer: 1, compile: 1, instantiate }, wasm.name);
        if (wasm.body !== undefined) {
          assert.equal(error?.nativeCompileError, true, wasm.name);
        } else {
          assert.equal(error, undefined, wasm.name);
          assert.deepEqual(output, reference, wasm.name);
        }
      }, { wasmResponse: wasm });
    assert.deepEqual(wasm.requests, ['GET'], wasm.name);
  }
  console.log('PASS detached WasmGC loads under /apps/: exact RGBA and sample, MIME dispatch, HTTP errors and native compile failures');
}

async function withStaticBundle(check) {
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp('test-results/browser-static-');
  let server;
  try {
    for (const prefix of prefixes) {
      await cp(bundle, join(root, prefix), { recursive: true });
    }
    const wasmResponses = new Map();
    for (const scenario of [...wasmCases, ...wasmRecoveryCases]) {
      const prefix = `/apps/${scenario.name}/nested/charts/`;
      await cp(bundle, join(root, prefix), { recursive: true });
      await writeFile(join(root, prefix, wasmHost),
        '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><canvas></canvas>');
      wasmResponses.set(prefix + wasmAsset, { status: 200, ...scenario, prefix, requests: [] });
    }
    server = await startStaticServer(root, wasmResponses);
    await check(server.origin, wasmResponses);
  } finally {
    if (server) await server.close();
    await rm(root, { recursive: true, force: true });
  }
}

async function checkStaticWasm(browser, origin, wasmResponses) {
  const scenarios = [...wasmResponses.values()];
  await checkWasmLoads(browser, origin, scenarios.filter(wasm => !wasm.recovery));
  await checkWasmModuleReuse(browser, origin, scenarios, wasmHost);
}

async function checkStaticResponsive(browser, origin, prefix) {
  await checkPage(browser, origin, prefix, responsive,
    runtime.filter(name => !name.endsWith('.wasm')), checkResponsive, { width: 296, setup: trackResponsive });
  await checkPage(browser, origin, prefix, responsive,
    runtime.filter(name => !name.endsWith('.wasm')), checkResponsiveLiveDpr, { width: 920, setup: trackResponsive });
  console.log(`PASS detached responsive demo at ${prefix}: repeated live DPR, CSS resize, unchanged data and observer cleanup`);
}

async function checkStaticTouchReadout(browser, origin, prefix) {
  for (const target of ['js', 'wasm-gc']) {
    await checkPage(browser, origin, prefix, 'index.html', demo.slice(1),
      page => checkDemoTouchReadout(page, target),
      { width: 420, dpr: 2, hasTouch: true, isMobile: true, setup: setupTouchClickVariants });
  }
  console.log(`PASS detached mobile demo at ${prefix}: trusted touch readout, native pan, gaps and backend continuity`);
}

export async function checkTouchReadoutArtifacts(browser) {
  await withStaticBundle(async origin => {
    for (const prefix of prefixes) await checkStaticTouchReadout(browser, origin, prefix);
  });
}

export async function checkResponsiveDprArtifacts(browser) {
  await withStaticBundle(async origin => {
    for (const prefix of prefixes) {
      await checkStaticResponsive(browser, origin, prefix);
    }
  });
}

export async function checkDetachedWasm(browser) {
  await withStaticBundle((origin, wasmResponses) => checkStaticWasm(browser, origin, wasmResponses));
}

export async function checkStaticBundle(browser, checkIntegrity) {
  const fixture = await readFile(new URL('./browser-embed.html', import.meta.url), 'utf8');
  await withStaticBundle(async (origin, wasmResponses) => {
    await checkStaticWasm(browser, origin, wasmResponses);
    for (const [index, prefix] of prefixes.entries()) {
      for (const name of ['', 'index.html']) {
        const response = await fetch(origin + prefix + name);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'text/html');
        assert.equal(await response.text(), await readFile(join(bundle, 'index.html'), 'utf8'));
      }
      for (const path of ['/', '/demo/renderer.js', '/_build/js/release/build/bridge/bridge.js',
        '/vendor/cousine/Cousine-Regular.ttf', '/scripts/oracle.html']) {
        const response = await fetch(origin + path);
        assert.equal(response.status, 404, path);
      }
      await checkPage(browser, origin, prefix, index === 0 ? '' : 'index.html',
        demo.slice(1), checkDemo, { setup: trackDemoLayoutDecodes });
      console.log(`PASS detached demo at ${prefix}: no full layout decoded on initial paint, zoom, or backend switch`);
      await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
        checkEmbedReadouts, { fixture, dpr: 1.25 });
      await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
        checkEmbedPointOptions, { fixture });
      await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
        checkEmbedLiveDpr, { fixture });
      console.log(`PASS detached browser bundle at ${prefix}: live DPR, exact fresh RGBA/layout and observer reuse`);
      for (const dpr of [1, 2, 1.25]) {
        if (index === 0) {
          await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
            page => checkXLabelOverlap(page, dpr), { fixture, dpr });
          console.log(`PASS detached browser bundle: JS/WasmGC X label overlap, exact RGBA at DPR ${dpr}`);
          const utcFrames = [];
          for (const timezoneId of ['UTC', 'Asia/Tokyo']) {
            await checkPage(browser, origin, prefix, 'host/embed.html', runtime, async page => {
              utcFrames.push([
                await checkUtcXLabels(page, dpr, timezoneId),
                await checkUtcDateTimeXLabels(page, dpr, timezoneId),
              ]);
            }, { fixture, dpr, timezoneId });
          }
          assert.deepEqual(utcFrames[0], utcFrames[1], 'UTC X label RGBA across host timezones');
          console.log(`PASS detached browser bundle: UTC X labels on JS/WasmGC in UTC/Asia/Tokyo at DPR ${dpr}`);
        }
        await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
          page => checkEmbedResize(page, dpr), { fixture, dpr });
        await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
          page => checkEmbedData(page, dpr), { fixture, dpr });
      }
      await checkPage(browser, origin, prefix, 'host/embed.html', runtime,
        checkEmbedDestroy, { fixture, dpr: 1.25 });
      console.log(`PASS detached browser bundle at ${prefix}: JS/WasmGC destroy and borrowed Canvas reuse at DPR 1.25`);
      await checkStaticResponsive(browser, origin, prefix);
      await checkStaticTouchReadout(browser, origin, prefix);
      console.log(`PASS detached browser bundle at ${prefix}: demo, independent JS/WasmGC resizing and data replacement (DPR 1, 2, 1.25), keyboard visibility toggle and observer disconnect`);
    }
    await checkIntegrity(origin + prefixes.at(-1) + responsive);
  });
}
