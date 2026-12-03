import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { loadRenderer } from '../demo/renderer.js';

const asset = path => new URL('..' + path, import.meta.url);
const rendererUrl = asset('/demo/renderer.js').href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === rendererUrl && specifier === './assets/bridge.js') {
      return nextResolve(asset('/_build/js/release/build/bridge/bridge.js').href, context);
    }
    return nextResolve(specifier, context);
  },
});
after(() => hooks.deregister());

const font = readFileSync(asset('/vendor/cousine/Cousine-Regular.ttf'));
const { width, height, xAxis, yAxis, cases } = JSON.parse(readFileSync(asset('/fixtures/charts.json')));
const resize = { kind: 'resize', width: 416, height: 256 };
const allocationError = new Error('Injected ImageData allocation failure');

class Canvas {
  #width = 300;
  #height = 150;
  style = {};
  pixels;
  failAllocation = false;
  allocations = 0;
  context = {
    createImageData: (width, height) => {
      this.allocations++;
      if (this.failAllocation) throw allocationError;
      return { width, height, data: new Uint8ClampedArray(width * height * 4) };
    },
    putImageData: image => {
      assert.equal(image.width, this.width);
      assert.equal(image.height, this.height);
      this.pixels = Buffer.from(image.data);
    },
  };

  get width() { return this.#width; }
  get height() { return this.#height; }
  set width(value) { this.#width = value; this.pixels = undefined; }
  set height(value) { this.#height = value; this.pixels = undefined; }
  getContext() { return this.context; }

  dimensions() { return [this.width, this.height, this.style.width, this.style.height]; }
}

async function setup(t, target, overrides = {}) {
  if (target === 'wasm-gc') {
    t.mock.method(globalThis, 'fetch', async url => {
      assert.equal(url.href, asset('/demo/assets/bridge.wasm').href);
      return new Response(readFileSync(asset('/_build/wasm-gc/release/build/bridge/bridge.wasm')), {
        headers: { 'Content-Type': 'application/wasm' },
      });
    });
  }
  const renderer = await loadRenderer(target, font);
  const canvas = new Canvas();
  const config = structuredClone({
    width, height, xAxis, yAxis, dpr: 1.25, series: cases[0].series,
    operations: [cases[0].operations[0], resize, { ...resize, width: 100 }],
    ...overrides,
  });
  renderer.prepare(config, canvas);
  renderer.create();
  renderer.apply(0);
  renderer.draw();
  return { renderer, canvas, config };
}

function checkResize(renderer, canvas) {
  renderer.apply(1);
  renderer.draw();
  assert.deepEqual(canvas.dimensions(), [520, 320, '416px', '256px']);
  assert.equal(renderer.layout().plot.width, (416 - 104) * 1.25);
}

for (const target of ['js', 'wasm-gc']) {
  test(`${target}: public size commits only after allocation and core validation`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const { x } = config.operations[0];
    const min = x[0] + 0.375;
    const max = x.at(-1) - 0.25;
    assert.equal(renderer.setXRange(min, max), true);
    renderer.draw();
    const layout = renderer.layout();
    const dimensions = canvas.dimensions();
    const pixels = canvas.pixels;
    const allocations = canvas.allocations;
    function unchanged() {
      assert.deepEqual(renderer.layout(), layout);
      assert.deepEqual(canvas.dimensions(), dimensions);
      assert.equal(canvas.pixels, pixels);
    }

    assert.equal(renderer.setSize(width, height), false);
    for (const invalid of [0, -1, NaN, Infinity, '416', null, 416n, 2 ** 32 + 416]) {
      assert.equal(renderer.setSize(invalid, height), false);
      assert.equal(renderer.setSize(width, invalid), false);
    }
    assert.equal(canvas.allocations, allocations);
    unchanged();

    canvas.failAllocation = true;
    assert.equal(renderer.setSize(416, 256), false);
    assert.equal(canvas.allocations, allocations + 1);
    unchanged();
    canvas.failAllocation = false;
    // These dimensions fit ImageData but cannot fit the configured axes.
    assert.equal(renderer.setSize(100, 256), false);
    assert.equal(canvas.allocations, allocations + 2);
    unchanged();
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);

    const row = renderer.sampleAt(0);
    assert.equal(renderer.setSize(416.25, 256.5), true);
    assert.deepEqual(canvas.dimensions(), [520, 321, '416.25px', '256.5px']);
    assert.equal(canvas.pixels, undefined);
    assert.deepEqual(renderer.layout().x_range, { min, max });
    assert.deepEqual(renderer.sampleAt(0), row);
    // CSS dimensions still change when their backing dimensions round to the same pixels.
    assert.equal(renderer.setSize(416.375, 256.5), true);
    assert.deepEqual(canvas.dimensions(), [520, 321, '416.375px', '256.5px']);
    renderer.draw();
    assert.ok(canvas.pixels.some(value => value !== 255));

    // Scripted resize also updates the current size, and create restores preparation.
    checkResize(renderer, canvas);
    assert.equal(renderer.setSize(416, 256), false);
    renderer.create();
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(renderer.sampleAt(0), null);
    assert.equal(renderer.setSize(width, height), false);
    assert.equal(renderer.setSize(416, 256), true);
    renderer.prepare(config, canvas);
    assert.equal(renderer.setSize(416, 256), false);
    renderer.create();
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(renderer.setSize(width, height), false);
  });

  test(`${target}: public size rejects a valid backing size with excessive tick density`, async t => {
    const { renderer, canvas } = await setup(t, target);
    const axis = { title: '', size: 0, titleSize: 0, spacing: 50, fontSize: 12 };
    renderer.prepare({
      width: 1024, height: 2000, dpr: 0.001, yAutoRange: 'tickAware',
      xAxis: axis, yAxis: axis, series: [{ color: '#005adc', width: 2 }],
      operations: [{ kind: 'data', x: [0, 1], series: [[0, 2]] }],
    }, canvas);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    const layout = renderer.layout();
    const pixels = canvas.pixels;
    const allocations = canvas.allocations;
    assert.equal(renderer.setSize(1024, 10_000_100), false);
    assert.equal(canvas.allocations, allocations + 1);
    assert.deepEqual(canvas.dimensions(), [1, 2, '1024px', '2000px']);
    assert.deepEqual(renderer.layout(), layout);
    assert.equal(canvas.pixels, pixels);
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);
  });

  for (const dpr of [1, 1.25]) {
    test(`${target}: Canvas backing limits preserve the drawn chart at DPR ${dpr}`, async t => {
      const axis = { title: '', size: 0, titleSize: 0, spacing: 50, fontSize: 12 };
      const short = 50 / dpr;
      // At fractional DPR, the scaled side is only half a pixel over the
      // limit. The at-limit case below scales above it but rounds down.
      const long = (dpr === 1 ? 65_536 : 32_768.5) / dpr;
      const oversized = [{ width: long, height: short }, { width: short, height: long }];
      const { renderer, canvas, config } = await setup(t, target, {
        dpr, xAxis: axis, yAxis: axis,
        operations: [cases[0].operations[0], ...oversized.map(size => ({ kind: 'resize', ...size }))],
      });
      const layout = renderer.layout();
      const row = renderer.sampleAt(0);
      const dimensions = canvas.dimensions();
      const pixels = canvas.pixels;
      const allocations = canvas.allocations;
      assert.ok(pixels[3] === 255 && pixels.some((value, i) => i % 4 === 0 && value < 255));

      for (const [index, size] of oversized.entries()) {
        const rejections = [
          () => assert.equal(renderer.setSize(size.width, size.height), false),
          () => assert.throws(() => renderer.apply(index + 1), RangeError),
          () => assert.throws(() => renderer.prepare({ ...config, ...size }, canvas), RangeError),
        ];
        for (const reject of rejections) {
          reject();
          assert.equal(canvas.allocations, allocations);
          assert.deepEqual(canvas.dimensions(), dimensions);
          assert.deepEqual(renderer.layout(), layout);
          assert.deepEqual(renderer.sampleAt(0), row);
          assert.equal(canvas.pixels, pixels);
        }
      }
      renderer.draw();
      assert.deepEqual(canvas.pixels, pixels);

      const limit = (32_768 + (dpr === 1 ? 0 : 0.25)) / dpr;
      assert.equal(renderer.setSize(limit, short), true);
      assert.deepEqual(canvas.dimensions(), [32_768, 50, `${limit}px`, `${short}px`]);
      assert.equal(renderer.setSize(short, limit), true);
      assert.deepEqual(canvas.dimensions(), [50, 32_768, `${short}px`, `${limit}px`]);
      renderer.create();
      renderer.apply(0);
      renderer.draw();
      assert.deepEqual(canvas.dimensions(), dimensions);
      assert.deepEqual(canvas.pixels, pixels);
    });
  }

  test(`${target}: sampleAt reads owned raw rows from the current chart`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const other = await loadRenderer(target, font);
    assert.equal(other.sampleAt(0), null);
    const series = [
      [1.2345678901234567, null, 4],
      [{ kind: 'undefined' }, 3, null],
    ];
    const valid = { kind: 'data', x: [0, 1, 2], series };
    renderer.prepare({
      ...config, series: [{ color: '#005adc', width: 2 }, { color: '#a44900', width: 2 }],
      operations: [valid, { ...valid, x: [2, 1, 0] }],
    }, canvas);
    renderer.create();
    assert.equal(renderer.sampleAt(0), null);
    renderer.apply(0);
    renderer.draw();
    const pixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    series[0][0] = 99;
    const first = renderer.sampleAt(0);
    assert.deepEqual(first, [0, [1.2345678901234567, undefined]]);
    first[0] = 99;
    first[1][1] = null;
    assert.deepEqual(renderer.sampleAt(0), [0, [1.2345678901234567, undefined]]);
    assert.deepEqual(renderer.sampleAt(1), [1, [null, 3]]);
    assert.deepEqual(renderer.sampleAt(2), [2, [4, null]]);
    for (const invalid of [
      -1, 3, 0.5, NaN, Infinity, -Infinity, 2 ** 31, 2 ** 32, 2 ** 32 + 1,
      '0', null, undefined, false, 0n, { valueOf() { throw new Error('coerced'); } },
    ]) {
      assert.equal(renderer.sampleAt(invalid), null);
    }
    assert.equal(renderer.setXRange(0.5, 1.5), true);
    assert.deepEqual(renderer.sampleAt(0), [0, [1.2345678901234567, undefined]]);
    assert.deepEqual(renderer.sampleAt(2), [2, [4, null]]);
    assert.throws(() => renderer.apply(1));
    for (const invalid of [NaN, Infinity, -Infinity]) {
      assert.throws(() => renderer.prepare({
        ...config, operations: [{ ...valid, series: [[invalid, 1, 2]] }],
      }, canvas), /must be finite/);
      assert.deepEqual(renderer.sampleAt(1), [1, [null, 3]]);
    }
    assert.equal(other.sampleAt(0), null);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.pixels, pixels);
  });

  test(`${target}: runtime X is atomic and requires an explicit draw`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const auto = renderer.layout();
    const originalPixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const { x } = config.operations[0];
    const min = x[0] + 0.375;
    const max = x.at(-1) - 0.25;
    assert.equal(renderer.setXRange(min, max), true);
    const explicit = renderer.layout();
    assert.deepEqual(explicit.x_range, { min, max });
    assert.equal(canvas.pixels, originalPixels);
    renderer.draw();
    const drawn = canvas.pixels;
    assert.notDeepEqual(drawn, originalPixels);
    const nearest = renderer.nearestXSample(0);
    assert.ok(nearest[1] >= min && nearest[1] <= max);

    for (const [badMin, badMax] of [
      ['', max], [undefined, max], [NaN, max], [min, Infinity], [-Infinity, max],
      [min, min], [max, min], [-Number.MAX_VALUE, Number.MAX_VALUE],
    ]) {
      assert.equal(renderer.setXRange(badMin, badMax), false);
      assert.deepEqual(renderer.layout(), explicit);
      assert.deepEqual(renderer.nearestXSample(0), nearest);
      assert.deepEqual(canvas.dimensions(), dimensions);
      assert.equal(canvas.pixels, drawn);
    }
    assert.equal(renderer.resetXRange(), true);
    assert.deepEqual(renderer.layout(), auto);
    assert.equal(canvas.pixels, drawn);
    renderer.draw();
    assert.deepEqual(canvas.pixels, originalPixels);
  });

  test(`${target}: nearest X follows the chart without drawing or changing its canvas`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const x = config.operations[0].x;
    const plotWidth = width - 104;
    const pixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const before = renderer.layout();
    assert.equal(renderer.xValToPos(before.x_range.max), plotWidth);
    assert.deepEqual(renderer.nearestXSample(0), [0, x[0]]);
    assert.deepEqual(renderer.nearestXSample(plotWidth), [x.length - 1, x.at(-1)]);
    for (const invalid of [NaN, Infinity, -Infinity, -1, plotWidth + 1]) {
      assert.equal(renderer.nearestXSample(invalid), null);
    }
    assert.deepEqual(renderer.layout(), before);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.pixels, pixels);
    renderer.apply(1);
    assert.equal(renderer.nearestXSample(plotWidth), null);
    const resizedWidth = renderer.xValToPos(before.x_range.max);
    assert.equal(resizedWidth, resize.width - 104);
    assert.deepEqual(renderer.nearestXSample(resizedWidth), [x.length - 1, x.at(-1)]);
    renderer.create();
    assert.equal(renderer.nearestXSample(0), null);
  });

  test(`${target}: renderer owns the prepared configuration`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    config.operations[1].width = 300;
    config.dpr = 2;
    config.width = 500;
    checkResize(renderer, canvas);
    renderer.create();
    renderer.draw();
    assert.deepEqual(canvas.dimensions(), [800, 450, '640px', '360px']);
    assert.equal(renderer.layout().plot.width, (640 - 104) * 1.25);
  });

  test(`${target}: rejected preparation preserves the accepted chart and canvas`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const candidate = new Canvas();
    const before = renderer.layout();
    const pixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const candidateDimensions = candidate.dimensions();
    const invalid = { ...config, operations: [{ kind: 'unknown' }] };
    assert.throws(() => renderer.prepare(invalid, candidate));
    candidate.failAllocation = true;
    assert.throws(() => renderer.prepare({ ...config, operations: [] }, candidate), allocationError);
    assert.deepEqual(renderer.layout(), before);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.pixels, pixels);
    assert.deepEqual(candidate.dimensions(), candidateDimensions);
    checkResize(renderer, canvas);
  });

  test(`${target}: failed resize preserves layout, dimensions and drawn pixels`, async t => {
    const { renderer, canvas } = await setup(t, target);
    const layout = renderer.layout();
    const dimensions = canvas.dimensions();
    const pixels = canvas.pixels;
    assert.ok(pixels.some(value => value !== 255), 'expected a drawn chart');

    canvas.failAllocation = true;
    assert.throws(() => renderer.apply(1), allocationError);
    canvas.failAllocation = false;
    assert.throws(() => renderer.apply(2));
    assert.deepEqual(renderer.layout(), layout);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.pixels, pixels);
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);
    checkResize(renderer, canvas);
  });
}
