import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { alignSeries, loadRenderer } from '../demo/renderer.js';
import { barConfig } from './bars.mjs';
import { checkGridRows, gridConfig, gridDprs, gridModes } from './axis-grid.mjs';
import {
  borderConfig, borderStrokeConfigs, borderWidthConfig, checkBorderStrokes, checkBorderWidths,
} from './axis-border.mjs';
import { checkTickFrames, checkTickSizeFrames, tickConfig, tickModes, tickSizeModes } from './axis-ticks.mjs';
import { assertPlotBoxTransfers, assertViewRangesTransfers, measureSnapshotTransfers } from './browser-bundle.mjs';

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

function withSeriesJSON(transform, run, numericSpace = false) {
  const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'toJSON');
  let calls = 0;
  try {
    Object.defineProperty(Array.prototype, 'toJSON', { configurable: true, value(key) {
      if (key === 'space' && numericSpace) return 0;
      if (key !== 'series' || !this[0]?.color) return this;
      calls++;
      return transform(this);
    } });
    run();
    assert.equal(calls, 1);
  } finally {
    if (descriptor) Object.defineProperty(Array.prototype, 'toJSON', descriptor);
    else delete Array.prototype.toJSON;
  }
}

function mockBridgeFetch(t, target) {
  if (target === 'wasm-gc') {
    t.mock.method(globalThis, 'fetch', async url => {
      assert.equal(url.href, asset('/demo/assets/bridge.wasm').href);
      return new Response(readFileSync(asset('/_build/wasm-gc/release/build/bridge/bridge.wasm')), {
        headers: { 'Content-Type': 'application/wasm' },
      });
    });
  }
}

function chartConfig(overrides = {}) {
  return structuredClone({
    width, height, xAxis, yAxis, dpr: 1.25, series: cases[0].series,
    operations: [cases[0].operations[0], resize, { ...resize, width: 100 }],
    ...overrides,
  });
}

async function setup(t, target, overrides) {
  mockBridgeFetch(t, target);
  const renderer = await loadRenderer(target, font);
  const canvas = new Canvas();
  const config = chartConfig(overrides);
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

function checkDestroyed(renderer, config, canvas) {
  const unread = new Proxy({}, { get() { assert.fail('destroyed renderer read input'); } });
  const index = { [Symbol.toPrimitive]() { assert.fail('destroyed renderer coerced input'); } };
  assert.equal(renderer.destroy(), undefined);
  assert.equal(renderer.prepare(unread, unread), undefined);
  assert.equal(renderer.prepare(config, canvas), undefined);
  assert.equal(renderer.create(), undefined);
  assert.equal(renderer.apply(index), undefined);
  assert.equal(renderer.apply(0), undefined);
  assert.equal(renderer.draw(), undefined);
  assert.equal(renderer.setSize(416, 256), false);
  assert.equal(renderer.setData([1, 2], [[3, 4]], unread), false);
  assert.equal(renderer.setXRange(1, 2), false);
  assert.equal(renderer.resetXRange(), false);
  let domainReads = 0;
  const unreadDomain = new Proxy([1, 2], {
    getOwnPropertyDescriptor(array, key) {
      domainReads++;
      return Reflect.getOwnPropertyDescriptor(array, key);
    },
  });
  assert.equal(renderer.setView(unreadDomain, unreadDomain), false);
  assert.equal(domainReads, 0);
  assert.equal(renderer.setSeriesVisible(0, false), false);
  assert.equal(renderer.layout(), null);
  assert.equal(renderer.plotBox(), null);
  assert.equal(renderer.xValToPos(index), null);
  assert.equal(renderer.nearestXSample(index), null);
  assert.equal(renderer.nearestSeriesSample(index, index, index), null);
  assert.equal(renderer.sampleAt(0), null);
  assert.equal(renderer.range(unread), null);
}

test('js: prepare discards a parse superseded inside UTF-8 decoding', async t => {
  const outer = chartConfig({ width: 480, height: 240, dpr: 1 });
  const nested = chartConfig({
    width: 256, height: 160, dpr: 1.25,
    operations: [{ kind: 'data', x: [11, 12], series: [[42, 43]] }],
  });
  const decode = TextDecoder.prototype.decode;
  for (const action of ['destroy', 'replace on same Canvas', 'replace on distinct Canvas']) {
    await t.test(action, async t => {
      const renderer = await loadRenderer('js', font);
      const candidate = new Canvas();
      const successor = action === 'replace on same Canvas' ? candidate : new Canvas();
      let entered = false;
      let acceptedLayout;
      const hook = t.mock.method(TextDecoder.prototype, 'decode', function (...args) {
        if (!entered) {
          entered = true;
          if (action === 'destroy') {
            renderer.destroy();
          } else {
            renderer.prepare(nested, successor);
            renderer.create();
            renderer.apply(0);
            acceptedLayout = renderer.layout();
          }
        }
        return Reflect.apply(decode, this, args);
      });
      try { renderer.prepare(outer, candidate); } finally { hook.mock.restore(); }
      assert.equal(entered, true);
      if (candidate !== successor) {
        assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
      }
      if (action === 'destroy') {
        checkDestroyed(renderer, outer, candidate);
      } else {
        assert.deepEqual(renderer.layout(), acceptedLayout);
        assert.deepEqual(renderer.sampleAt(0), [11, [42]]);
        renderer.create();
        renderer.apply(0);
        assert.deepEqual(renderer.layout(), acceptedLayout);
        assert.deepEqual(renderer.sampleAt(0), [11, [42]]);
        assert.deepEqual(successor.dimensions(), [320, 200, '256px', '160px']);
      }
    });
  }
});

test('js: generated RGBA bytes and observable fallback writes', async () => {
  const api = await import('../_build/js/release/build/bridge/bridge.js');
  function bridgeInput(bytes) {
    const input = api.new_input(bytes.length);
    for (let i = 0; i < bytes.length; i++) api.set_input_byte(input, i, bytes[i]);
    return input;
  }
  const config = chartConfig({ width: 224, height: 144, dpr: 1 });
  const handle = api.new_renderer(bridgeInput(font));
  api.commit_prepared(handle, api.parse_case(bridgeInput(Buffer.from(JSON.stringify(config)))));
  api.create(handle);
  api.apply(handle, 0);
  const pixels = api.render(handle);
  assert.equal(Object.getPrototypeOf(pixels), Uint8Array.prototype);
  assert.equal(pixels.length, config.width * config.height * 4);
  assert.ok(pixels.every((byte, i) => api.byte_at(pixels, i) === byte));

  const renderer = await loadRenderer('js', font);
  let reads = 0;
  let writes = 0;
  let draws = 0;
  let limit = 4;
  let destroyOnData = false;
  const data = new Proxy({}, {
    get(_, key) {
      assert.equal(key, 'length');
      reads++;
      return limit;
    },
    getPrototypeOf() { assert.fail('fallback inspected a proxy prototype'); },
    set(_, key, byte) {
      assert.equal(+key, writes);
      assert.equal(byte, pixels[writes++]);
      return true;
    },
  });
  const canvas = new Canvas();
  canvas.context.createImageData = (width, height) => ({
    width, height, get data() {
      if (destroyOnData) renderer.destroy();
      return data;
    },
  });
  canvas.context.putImageData = () => { draws++; };
  renderer.prepare(config, canvas);
  renderer.create();
  renderer.apply(0);
  renderer.draw();
  assert.deepEqual([reads, writes, draws], [5, 4, 1]);

  [reads, writes, limit] = [0, 0, pixels.length + 1];
  assert.throws(() => renderer.draw(), /Index out of bounds/);
  assert.deepEqual([reads, writes, draws], [pixels.length + 1, pixels.length, 1]);

  destroyOnData = true;
  renderer.draw();
  renderer.draw();
  assert.deepEqual([reads, writes, draws], [pixels.length + 1, pixels.length, 1]);
});

for (const target of ['js', 'wasm-gc']) {
  test(`${target}: per-axis grid pixels and legacy defaults`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const snapshot = () => {
      renderer.draw();
      return {
        layout: renderer.layout(), width: canvas.width, rgba: canvas.pixels,
        readouts: [renderer.plotBox(), renderer.viewRanges(), renderer.xValToPos(2),
          renderer.nearestXSample(renderer.xValToPos(2)), renderer.sampleAt(2)],
      };
    };
    try {
      for (const dpr of gridDprs) {
        const stages = gridModes.map(mode => {
          renderer.prepare(gridConfig(dpr, mode), canvas);
          renderer.create();
          renderer.apply(0);
          renderer.apply(1);
          return snapshot();
        });
        checkGridRows(stages, dpr, target);
      }
      const stagesByMode = gridModes.map(mode => {
        const config = gridConfig(1.25, mode);
        config.series = [{ color: '#005adc', width: 2, fill: '#11c6d277' }];
        renderer.prepare(config, canvas);
        renderer.create();
        renderer.apply(0);
        renderer.apply(1);
        return [
          () => renderer.setSize(360, 224, 1.25),
          () => renderer.setView([0, 4], [0, 80]),
          () => renderer.setData([0, 1, 2, 3, 4], [[1, 8, undefined, 4, 0]], { preserveView: true }),
          () => renderer.setSeriesVisible(0, false),
          () => renderer.setSeriesVisible(0, true),
        ].map(update => {
          assert.equal(update(), true);
          return snapshot();
        });
      });
      for (const i of stagesByMode[0].keys()) {
        checkGridRows(stagesByMode.map(stages => stages[i]), 1.25, `${target} update ${i}`, false);
      }
    } finally {
      renderer.destroy();
    }
  });

  test(`${target}: a hidden axis suppresses its border independently`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const snapshot = config => {
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      return [renderer.layout(), canvas.pixels];
    };
    try {
      for (const [hidden, visible] of [['xAxis', 'yAxis'], ['yAxis', 'xAxis']]) {
        const config = borderConfig(1.25, {
          options: [{ show: true, stroke: '#ff0000' }, { show: true, stroke: '#0000ff' }],
        });
        config[hidden].show = false;
        const bothOn = snapshot(config);
        config[hidden].border = { show: false };
        assert.deepEqual(snapshot(config), bothOn);
        config[visible].border = { show: false };
        const [layout, pixels] = snapshot(config);
        assert.deepEqual(layout, bothOn[0]);
        assert.notDeepEqual(pixels, bothOn[1]);
      }
    } finally {
      renderer.destroy();
    }
  });

  test(`${target}: border stroke colors reach the rasterizer independently`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    try {
      const rows = borderStrokeConfigs().map(config => {
        renderer.prepare(config, canvas);
        renderer.create();
        renderer.apply(0);
        renderer.apply(1);
        renderer.draw();
        return { layout: renderer.layout(), width: canvas.width, rgba: canvas.pixels };
      });
      checkBorderStrokes(rows, target);
    } finally {
      renderer.destroy();
    }
  });

  test(`${target}: fractional border widths preserve geometry and require show`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const frame = config => {
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      return { layout: renderer.layout(), width: canvas.width, rgba: canvas.pixels };
    };
    try {
      const config = borderWidthConfig();
      const base = frame(borderConfig(config.dpr));
      checkBorderWidths(frame(config), base, target);
      assert.equal(renderer.setSize(config.width, config.height, 1.5), true);
      renderer.draw();
      const resized = { layout: renderer.layout(), width: canvas.width, rgba: canvas.pixels };
      assert.deepEqual(resized, frame({ ...config, dpr: 1.5 }));
      delete config.xAxis.border.show;
      delete config.yAxis.border.show;
      assert.deepEqual(frame(config), base);
      const defaultWidths = borderConfig(config.dpr, {
        options: [{ show: true }, { show: true }],
      });
      const defaultFrame = frame(defaultWidths);
      defaultWidths.xAxis.border.width = 2;
      defaultWidths.yAxis.border.width = 2;
      assert.deepEqual(frame(defaultWidths), defaultFrame);
    } finally {
      renderer.destroy();
    }
  });

  test(`${target}: resize rolls back when a hidden border width becomes invalid at the new DPR`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const state = () => [canvas.dimensions(), canvas.pixels, renderer.layout(), renderer.sampleAt(2)];
    try {
      const config = borderWidthConfig();
      Object.assign(config.xAxis, { show: false, border: { show: true, width: 128 } });
      config.yAxis.border = { width: 0.0005 };
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      const { width, height } = config;
      assert.equal(renderer.setSize(width, height, 2), true);
      renderer.draw();
      const expected = state();
      for (const dpr of [2.01, 0.99]) {
        assert.equal(renderer.setSize(width + 10, height + 10, dpr), false);
        assert.deepEqual(state(), expected);
        renderer.draw();
        assert.deepEqual(state(), expected);
      }
      assert.equal(renderer.setSize(width + 10, height + 10, 1), true);
    } finally {
      renderer.destroy();
    }
  });

  test(`${target}: prepare validates the cloned border without re-reading the input`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const config = borderStrokeConfigs()[0];
    config.xAxis.border.width = 1.25;
    const snapshot = input => {
      renderer.prepare(input, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      return canvas.pixels;
    };
    try {
      const expected = snapshot(config);
      let axisReads = 0;
      let borderReads = 0;
      let strokeReads = 0;
      let widthReads = 0;
      const axis = { ...config.xAxis,
        get border() {
          assert.equal(++borderReads, 1);
          return {
            show: true,
            get stroke() {
              assert.equal(++strokeReads, 1);
              return config.xAxis.border.stroke;
            },
            get width() {
              assert.equal(++widthReads, 1);
              return config.xAxis.border.width;
            },
          };
        },
      };
      const input = { ...config,
        get xAxis() {
          assert.equal(++axisReads, 1);
          return axis;
        },
      };
      assert.deepEqual(snapshot(input), expected);
      assert.deepEqual([axisReads, borderReads, strokeReads, widthReads], [1, 1, 1, 1]);
    } finally {
      renderer.destroy();
    }
  });

  for (const part of ['grid', 'ticks', 'border']) {
    test(`${target}: ${part} validation preserves both the current canvas and prepared chart`, async t => {
      mockBridgeFetch(t, target);
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      const candidate = new Canvas();
      candidate.getContext = () => assert.fail(`invalid ${part} reached the candidate canvas`);
      const config = gridConfig(1);
      for (const axis of [config.xAxis, config.yAxis]) axis[part] = { show: part === 'border' };
      renderer.prepare(config, canvas);
      const render = () => {
        renderer.create();
        renderer.apply(0);
        renderer.apply(1);
        renderer.draw();
      };
      render();
      const expected = [canvas.dimensions(), canvas.pixels, renderer.layout(), renderer.sampleAt(2)];
      for (const axis of ['xAxis', 'yAxis']) {
        const invalid = [undefined, null, false, 1, 'false', [], new Map(), new Boolean(false),
          ...[undefined, null, 1, 'false', [], {}, new Boolean(false)].map(show => ({ show }))];
        if (part === 'ticks') {
          invalid.push(...[undefined, null, true, '5', [], {}, new Number(5),
            -0.01, 128.01, NaN, Infinity, -Infinity].map(size => ({ show: false, size })));
        }
        if (part === 'border') {
          invalid.push(...[undefined, null, true, 5, [], {}, new String('#ff0000')]
            .map(stroke => ({ show: false, stroke })));
          invalid.push(...[undefined, null, true, '2', [], {}, new Number(2), NaN, Infinity, -Infinity]
            .map(width => ({ show: false, width })));
        }
        for (const visibility of invalid) {
          const next = { ...config, [axis]: { ...config[axis], [part]: visibility } };
          assert.throws(() => renderer.prepare(next, candidate), TypeError);
          renderer.draw();
          assert.deepEqual([canvas.dimensions(), canvas.pixels, renderer.layout(), renderer.sampleAt(2)], expected);
        }
        if (part === 'border') {
          const untouched = new Canvas();
          for (const stroke of ['', '#xyz', 'rgba(0,0,0,0.5)junk']) {
            const next = { ...config, [axis]: { ...config[axis], border: { stroke } } };
            assert.throws(() => renderer.prepare(next, untouched));
            assert.equal(untouched.allocations, 0);
            renderer.draw();
            assert.deepEqual([canvas.dimensions(), canvas.pixels, renderer.layout(), renderer.sampleAt(2)], expected);
          }
          for (const [width, dpr] of [[0, 1], [-1, 1], [128.01, 1], [128, 2.01], [0.00049, 1]]) {
            const next = { ...config, dpr, [axis]: { ...config[axis], show: false, border: { width } } };
            assert.throws(() => renderer.prepare(next, untouched));
            assert.equal(untouched.allocations, 0);
            renderer.draw();
            assert.deepEqual([canvas.dimensions(), canvas.pixels, renderer.layout(), renderer.sampleAt(2)], expected);
          }
        }
      }
      render();
      assert.deepEqual([canvas.dimensions(), canvas.pixels, renderer.layout(), renderer.sampleAt(2)], expected);
      const empty = gridConfig(1);
      if (part === 'border') {
        empty.xAxis.border = {};
        empty.yAxis.border = { show: false };
      } else {
        empty.xAxis[part] = Object.create({ show: false, size: 0 });
        empty.yAxis[part] = Object.create({ show: false, size: 128 });
      }
      renderer.prepare(empty, canvas);
      render();
      const defaultPixels = canvas.pixels;
      renderer.prepare(gridConfig(1), canvas);
      render();
      assert.deepEqual(canvas.pixels, defaultPixels);
      assert.notDeepEqual(canvas.pixels, expected[1]);
      renderer.destroy();
    });
  }

  test(`${target}: per-axis ticks move label ink and persist across runtime updates`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const prepare = config => {
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
    };
    const snapshot = () => {
      renderer.draw();
      return {
        width: canvas.width, rgba: canvas.pixels, layout: renderer.layout(),
        readouts: [renderer.plotBox(), renderer.viewRanges(), renderer.sampleAt(2)],
      };
    };
    try {
      for (const dpr of gridDprs) {
        const frames = tickModes.map(mode => {
          prepare(tickConfig(dpr, mode));
          return snapshot();
        });
        checkTickFrames(frames, dpr, target);
      }
      const stagesByMode = tickModes.map(mode => {
        prepare(tickConfig(1.25, mode, false));
        return [
          () => renderer.setSize(360, 224, 1.25),
          () => renderer.setView([0, 4], [0, 80]),
          () => renderer.setData([0, 1, 2, 3, 4], [[1, 8, undefined, 4, 0]], { preserveView: true }),
          () => renderer.setSeriesVisible(0, false),
          () => renderer.setSeriesVisible(0, true),
        ].map(update => {
          assert.equal(update(), true);
          return snapshot();
        });
      });
      for (const index of stagesByMode[0].keys()) {
        checkTickFrames(stagesByMode.map(stages => stages[index]), 1.25, `${target} update ${index}`);
      }
      const resized = tickSizeModes.map(mode => {
        prepare(tickConfig(1, mode, false));
        assert.equal(renderer.setSize(360, 224, 1.25), true);
        const live = snapshot();
        prepare({ ...tickConfig(1.25, mode, false), width: 360, height: 224 });
        assert.deepEqual(live, snapshot(), `${target}: live DPR change for ${mode.name}`);
        return live;
      });
      checkTickSizeFrames(resized, 1.25, `${target} live DPR change`);
    } finally {
      renderer.destroy();
    }
  });

  test(`${target}: plotBox bridge work stays bounded as the rendered path grows`, async t => {
    const { renderer } = await setup(t, target);
    assertPlotBoxTransfers(target, measureSnapshotTransfers({ target, renderer, seriesCount: 1 }));
  });

  test(`${target}: viewRanges bridge work stays bounded as the rendered path grows`, async t => {
    const { renderer } = await setup(t, target);
    assertViewRangesTransfers(target, measureSnapshotTransfers({ target, renderer, seriesCount: 1, query: 'viewRanges' }));
  });

  test(`${target}: viewRanges follows the current resolved view without drawing`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const peer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const peerCanvas = new Canvas();
    const x = [0, 1, 2, 3, 4];
    const y = [[100, 0, 5, 10, 100]];
    const config = chartConfig({
      width: 640, height: 360, yAutoRange: 'tickAware',
      series: [{ color: '#005adc', width: 2 }],
      operations: [{ kind: 'data', x, series: y }],
    });
    const bounds = (xmin, xmax, ymin, ymax) => ({
      x_range: { min: xmin, max: xmax }, y_range: { min: ymin, max: ymax },
    });
    const empty = bounds(0, 100, 0, 100);
    const checkRanges = expected => {
      assert.deepEqual(renderer.viewRanges(), expected);
      const { x_range, y_range } = renderer.layout();
      assert.deepEqual(renderer.viewRanges(), { x_range, y_range });
    };

    assert.equal(renderer.viewRanges(), null);
    renderer.prepare(config, canvas);
    assert.equal(renderer.viewRanges(), null);
    renderer.create();
    checkRanges(empty);
    renderer.apply(0);
    renderer.draw();
    peer.prepare(config, peerCanvas);
    peer.create();
    peer.setView([20, 30], [40, 50]);
    peer.draw();

    assert.equal(renderer.setView([1, 3], null), true);
    const automatic = bounds(1, 3, 0, 12);
    const { pixels, allocations } = canvas;
    const dimensions = canvas.dimensions();
    const peerPixels = peerCanvas.pixels;
    const peerLayout = peer.layout();
    const draws = t.mock.method(canvas.context, 'putImageData');
    const snapshot = renderer.viewRanges();
    const another = renderer.viewRanges();
    assert.notEqual(snapshot, another);
    assert.notEqual(snapshot.x_range, another.x_range);
    assert.notEqual(snapshot.y_range, another.y_range);
    snapshot.x_range.min = -1;
    snapshot.y_range.max = -1;
    snapshot.x_range = { min: -2, max: -1 };
    assert.deepEqual(another, automatic);
    checkRanges(automatic);
    assert.equal(canvas.pixels, pixels);
    assert.equal(canvas.allocations, allocations);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.deepEqual(peer.viewRanges(), bounds(20, 30, 40, 50));
    assert.deepEqual(peer.layout(), peerLayout);
    assert.equal(peerCanvas.pixels, peerPixels);

    assert.equal(renderer.setSize(301.25, 200.75), true);
    checkRanges(bounds(1, 3, 0, 15));
    assert.equal(renderer.setSeriesVisible(0, false), true);
    checkRanges(bounds(1, 3, 0, 100));
    assert.equal(renderer.setSeriesVisible(0, true), true);
    checkRanges(bounds(1, 3, 0, 15));
    assert.equal(renderer.setView([1, 3], [-5, 20]), true);
    const explicit = bounds(1, 3, -5, 20);
    checkRanges(explicit);
    for (const reject of [
      () => renderer.setData([2, 1], [[0, 10]]),
      () => renderer.setView(null, [20, -5]),
      () => renderer.setXRange(3, 1),
      () => renderer.setSeriesVisible(1, false),
      () => renderer.setSize(100, 200),
    ]) {
      assert.equal(reject(), false);
      checkRanges(explicit);
    }
    assert.throws(() => renderer.prepare({ ...config, series: null }, canvas));
    checkRanges(explicit);
    assert.equal(renderer.setData(x, [[110, 1, 6, 11, 110]], { preserveView: true }), true);
    checkRanges(explicit);
    assert.equal(renderer.setData([10, 20], [[0, 10]]), true);
    checkRanges(bounds(10, 20, 0, 15));
    assert.equal(renderer.setXRange(30, 40), true);
    checkRanges(bounds(30, 40, 0, 100));
    assert.equal(renderer.resetXRange(), true);
    checkRanges(bounds(10, 20, 0, 15));
    assert.equal(draws.mock.callCount(), 0);

    assert.equal(renderer.setView([1, 3], [4, 7]), true);
    assert.deepEqual(renderer.viewRanges(), bounds(1, 3, 4, 7));
    const decode = TextDecoder.prototype.decode;
    const hook = t.mock.method(TextDecoder.prototype, 'decode', function (...args) {
      // Replace the live view while the old snapshot bytes are being decoded.
      hook.mock.restore();
      renderer.prepare(config, canvas);
      renderer.create();
      assert.equal(renderer.setView([30, 90], [0, 1]), true);
      return decode.apply(this, args);
    });
    assert.equal(renderer.viewRanges(), null);
    assert.deepEqual(renderer.viewRanges(), bounds(30, 90, 0, 1));
    renderer.destroy();
    assert.equal(renderer.viewRanges(), null);
    renderer.prepare(config, canvas);
    renderer.create();
    assert.equal(renderer.viewRanges(), null);
    const replacement = await loadRenderer(target, font);
    replacement.prepare(config, canvas);
    replacement.create();
    assert.deepEqual(replacement.viewRanges(), empty);
  });

  test(`${target}: plotBox reads detached backing geometry only while created`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const peer = await loadRenderer(target, font);
    const canvas = new Canvas();
    const config = chartConfig({ width: 501.25, height: 320.75 });
    assert.equal(renderer.plotBox(), null);
    renderer.prepare(config, canvas);
    assert.equal(renderer.plotBox(), null);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    peer.prepare(config, new Canvas());
    peer.create();

    const expected = { left: 115, top: 15, width: 397.25 * 1.25, height: 244.75 * 1.25 };
    const box = renderer.plotBox();
    assert.deepEqual(box, expected);
    assert.deepEqual(box, renderer.layout().plot);
    const canvasState = () => [canvas.dimensions(), canvas.allocations, canvas.pixels];
    const drawn = canvasState();
    box.width = 0;
    assert.deepEqual(renderer.plotBox(), expected);
    assert.deepEqual(canvasState(), drawn);
    assert.equal(canvas.pixels, drawn[2]);
    assert.equal(renderer.setData([7, 8, 9], [[3, 1, 2]]), true);
    assert.deepEqual(renderer.plotBox(), expected);
    assert.equal(renderer.setXRange(7.25, 8.75), true);
    assert.deepEqual(renderer.plotBox(), expected);
    assert.equal(renderer.setSeriesVisible(0, false), true);
    assert.deepEqual(renderer.plotBox(), expected);
    assert.deepEqual(canvasState(), drawn);
    assert.equal(renderer.setSize(301.25, 200.75), true);
    const resized = renderer.plotBox();
    assert.deepEqual(resized, { ...expected, width: 197.25 * 1.25, height: 124.75 * 1.25 });
    assert.deepEqual(resized, renderer.layout().plot);
    assert.equal(renderer.setSize(100, 200), false);
    assert.deepEqual(renderer.plotBox(), resized);
    renderer.apply(1);
    assert.deepEqual(renderer.plotBox(), renderer.layout().plot);
    const previousLayout = renderer.layout();
    assert.throws(() => renderer.prepare({ ...config, series: null }, canvas));
    assert.deepEqual(renderer.plotBox(), previousLayout.plot);
    renderer.prepare(config, canvas);
    assert.equal(renderer.plotBox(), null);
    assert.equal(renderer.layout(), null);
    renderer.create();
    assert.deepEqual(renderer.plotBox(), expected);
    assert.deepEqual(peer.plotBox(), expected);
    assert.equal(resized.width, 197.25 * 1.25);

    // Destroy during decoding and discard the in-flight result. Subsequent
    // queries must skip the snapshot path entirely.
    const decode = TextDecoder.prototype.decode;
    const hook = t.mock.method(TextDecoder.prototype, 'decode', function (...args) {
      renderer.destroy();
      return decode.apply(this, args);
    });
    try {
      assert.equal(renderer.plotBox(), null);
      assert.equal(renderer.plotBox(), null);
      assert.equal(hook.mock.callCount(), 1);
    } finally {
      hook.mock.restore();
    }
    assert.deepEqual(peer.plotBox(), expected);
  });

  test(`${target}: destroy is terminal before prepare, before create and after prepare fails`, async t => {
    mockBridgeFetch(t, target);
    const config = chartConfig();
    for (const phase of ['unprepared', 'prepared', 'failed prepare']) {
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      if (phase === 'prepared') renderer.prepare(config, canvas);
      if (phase === 'failed prepare') {
        // The detached parser rejects the config before allocating ImageData.
        assert.throws(() => renderer.prepare({ ...config, series: null }, canvas));
        assert.equal(canvas.allocations, 0);
      }
      const dimensions = canvas.dimensions();
      const allocations = canvas.allocations;
      assert.equal(renderer.destroy(), undefined, phase);
      checkDestroyed(renderer, config, canvas);
      assert.deepEqual(canvas.dimensions(), dimensions, phase);
      assert.equal(canvas.allocations, allocations, phase);
    }
  });

  test(`${target}: destroy after failed updates preserves canvas and cuts off stale calls`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const dimensions = canvas.dimensions();
    const pixels = canvas.pixels;
    canvas.failAllocation = true;
    assert.equal(renderer.setSize(416, 256), false);
    assert.throws(() => renderer.apply(1), error => error === allocationError);
    canvas.failAllocation = false;
    assert.throws(() => renderer.prepare({ ...config, series: null }, canvas));
    assert.equal(renderer.destroy(), undefined);
    assert.equal(canvas.pixels, pixels);
    assert.deepEqual(canvas.dimensions(), dimensions);
    const fresh = await loadRenderer(target, font);
    fresh.prepare({ ...config, ...resize }, canvas);
    fresh.create();
    fresh.apply(0);
    fresh.draw();
    const reused = [canvas.dimensions(), canvas.pixels, canvas.allocations, fresh.layout()];
    checkDestroyed(renderer, config, canvas);
    assert.deepEqual([canvas.dimensions(), canvas.pixels, canvas.allocations, fresh.layout()], reused);
    assert.equal(canvas.pixels, reused[1]);
  });

  test(`${target}: reentrant destroy cuts off prepare, resize, input and draw`, async t => {
    mockBridgeFetch(t, target);
    const config = chartConfig();
    function destroyOnAllocation(renderer, canvas) {
      const allocate = canvas.context.createImageData;
      canvas.context.createImageData = (...args) => {
        const image = allocate(...args);
        renderer.destroy();
        return image;
      };
    }
    const cases = {
      clone(renderer, canvas) {
        renderer.prepare({ ...config, get width() { renderer.destroy(); return width; } }, canvas);
        assert.equal(canvas.allocations, 0);
      },
      context(renderer, canvas) {
        canvas.getContext = () => { renderer.destroy(); return canvas.context; };
        renderer.prepare(config, canvas);
        assert.equal(canvas.allocations, 0);
      },
      prepareTransfer(renderer, canvas) {
        // Destroy while bytes are handed to the real bridge's input allocation.
        const bytes = new TextEncoder().encode(JSON.stringify(config));
        const replacement = new Proxy(bytes, { get(data, key) {
          if (key === '0') renderer.destroy();
          return data[key];
        } });
        const hook = t.mock.method(TextEncoder.prototype, 'encode', () => replacement);
        try { renderer.prepare(config, canvas); } finally { hook.mock.restore(); }
      },
      allocate(renderer, canvas) {
        destroyOnAllocation(renderer, canvas);
        assert.equal(renderer.setSize(416, 256), false);
      },
      resizeApply(renderer, canvas) {
        destroyOnAllocation(renderer, canvas);
        assert.equal(renderer.apply(1), undefined);
      },
      recreate(renderer, canvas) {
        destroyOnAllocation(renderer, canvas);
        assert.equal(renderer.create(), undefined);
      },
      canvasSetter(renderer, canvas) {
        const width = canvas.width;
        let called = false;
        Object.defineProperty(canvas, 'width', {
          get: () => width,
          set() { called = true; renderer.destroy(); },
        });
        assert.equal(renderer.setSize(416, 256), false);
        assert.equal(called, true);
      },
      index(renderer) {
        let calls = 0;
        assert.equal(renderer.apply({ [Symbol.toPrimitive](hint) {
          calls++;
          if (target === 'js' || hint === 'number') renderer.destroy();
          return 1;
        } }), undefined);
        assert.equal(calls, target === 'js' ? 1 : 2);
      },
      position(renderer) {
        assert.equal(renderer.xValToPos({ valueOf() { renderer.destroy(); return 0.5; } }), null);
      },
      input(renderer) {
        const x = new Proxy([1, 2], { getOwnPropertyDescriptor(array, key) {
          if (key === '0') renderer.destroy();
          return Reflect.getOwnPropertyDescriptor(array, key);
        } });
        assert.equal(renderer.setData(x, [[3, 4]]), false);
      },
      draw(renderer, canvas) {
        Object.defineProperty(canvas.context, 'putImageData', { get() {
          renderer.destroy();
          return () => assert.fail('draw continued after destroy');
        } });
        assert.equal(renderer.draw(), undefined);
      },
    };
    for (const [name, run] of Object.entries(cases)) {
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      if (!['clone', 'context', 'prepareTransfer'].includes(name)) {
        renderer.prepare(config, canvas);
        renderer.create();
        renderer.apply(0);
        if (name === 'recreate') assert.equal(renderer.setSize(416, 256), true);
        renderer.draw();
      }
      const dimensions = canvas.dimensions();
      const pixels = canvas.pixels;
      run(renderer, canvas);
      assert.equal(renderer.layout(), null, name);
      checkDestroyed(renderer, config, canvas);
      assert.deepEqual(canvas.dimensions(), dimensions, name);
      assert.equal(canvas.pixels, pixels, name);
    }
  });

  test(`${target}: runtime data is atomic, owned and drawn explicitly`, async t => {
    const { series: styles, operations } = cases[1];
    const { renderer, canvas, config } = await setup(t, target, { series: styles, operations });
    const peer = await loadRenderer(target, font);
    assert.equal(peer.setData([], [[], []]), false);
    const peerCanvas = new Canvas();
    peer.prepare(config, peerCanvas);
    peer.create();
    peer.apply(1);
    peer.draw();
    const peerLayout = peer.layout();
    const peerRow = peer.sampleAt(0);
    const peerPixels = peerCanvas.pixels;
    const peerDimensions = peerCanvas.dimensions();
    renderer.apply(2);
    assert.deepEqual(renderer.layout().x_range, { min: 0.6, max: 4.4 });
    assert.deepEqual(renderer.layout().y_range, { min: -1.1, max: 2.1 });
    renderer.draw();
    const original = canvas.pixels;
    const dimensions = canvas.dimensions();
    const allocations = canvas.allocations;
    const x = [10, 11, 11, 13];
    const first = [0, null, undefined, 5];
    const series = [first, [4, 8, 12, 10]];
    assert.equal(renderer.setData(x, series), true);
    x[0] = -100;
    first[0] = 99;
    series[1][2] = null;
    series[1] = [];
    series.length = 0;

    const rows = [[10, [0, 4]], [11, [null, 8]], [11, [undefined, 12]], [13, [5, 10]], null];
    const readRows = () => rows.map((_, i) => renderer.sampleAt(i));
    assert.deepEqual(readRows(), rows);
    assert.deepEqual(renderer.layout().x_range, { min: 10, max: 13 });
    assert.ok(renderer.layout().y_range.max >= 12);
    assert.equal(canvas.pixels, original);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.allocations, allocations);
    renderer.draw();
    assert.notDeepEqual(canvas.pixels, original);

    assert.equal(renderer.setXRange(10, 11), true);
    renderer.draw();
    const layout = renderer.layout();
    const pixels = canvas.pixels;
    let hooksCalled = 0;
    const disguised = { toJSON() { hooksCalled++; return null; } };
    const accessorRow = [0];
    Object.defineProperty(accessorRow, 0, { get() { hooksCalled++; return 1; } });
    const inheritedRow = Array(1);
    Object.setPrototypeOf(inheritedRow, Object.assign(Object.create(Array.prototype), { 0: undefined }));
    const invalid = [
      [null, []], [new BigInt64Array([1n]), [[0], [0]]], [[1], null],
      [[1], [[]]], [[1], [[0], [0], [0]]], [[1], [[0], []]],
      [[1], [[0], { 0: 0, length: 1 }]], [[1], [[0], new DataView(new ArrayBuffer(8))]],
      [[2, 1], [[0, 0], [0, 0]]], [[-Number.MAX_VALUE, Number.MAX_VALUE], [[0, 0], [0, 0]]],
      [Array(1), [[0], [0]]], [[1], Array(2)], [[1], [Array(1), [0]]],
      [[1], [inheritedRow, [0]]], [[1], [accessorRow, [0]]],
    ];
    const revoked = Proxy.revocable([0], {});
    revoked.revoke();
    invalid.push([[1], [revoked.proxy, [0]]]);
    for (const value of [NaN, Infinity, -Infinity, '0', false, {}, new Number(0), 0n, Symbol(), disguised]) {
      invalid.push([[value], [[0], [0]]], [[1], [[value], [0]]]);
    }
    invalid.push([[null], [[0], [0]]], [[undefined], [[0], [0]]], [[1], [[{ kind: 'undefined' }], [0]]]);
    for (const [badX, badY] of invalid) {
      assert.equal(renderer.setData(badX, badY), false);
      assert.deepEqual(renderer.layout(), layout);
      assert.deepEqual(readRows(), rows);
      assert.deepEqual(canvas.dimensions(), dimensions);
      assert.equal(canvas.pixels, pixels);
      assert.equal(canvas.allocations, allocations);
    }
    assert.equal(hooksCalled, 0);
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);

    // Serializing caller arrays directly would invoke these hooks.
    const hooked = array => Object.assign(array, { toJSON: disguised.toJSON, map: disguised.toJSON });
    assert.equal(renderer.setData(hooked([20]), hooked([hooked([0]), [undefined]])), true);
    assert.equal(hooksCalled, 0);
    assert.deepEqual(renderer.sampleAt(0), [20, [0, undefined]]);
    assert.equal(renderer.setData([], [[], []]), true);
    assert.deepEqual(renderer.layout().x_range, { min: 0, max: 100 });
    assert.deepEqual(renderer.layout().y_range, { min: 0, max: 100 });
    assert.equal(renderer.sampleAt(0), null);
    renderer.apply(0);
    assert.deepEqual(renderer.sampleAt(0), [0, operations[0].series.map(row => row[0])]);
    assert.deepEqual(peer.layout(), peerLayout);
    assert.deepEqual(peer.sampleAt(0), peerRow);
    assert.equal(peerCanvas.pixels, peerPixels);
    assert.deepEqual(peerCanvas.dimensions(), peerDimensions);
  });

  test(`${target}: numeric typed data columns use intrinsic brands and own their values`, async t => {
    const { renderer, canvas } = await setup(t, target, { series: cases[1].series, operations: cases[1].operations });
    const x = runInNewContext('new Float64Array([999, -0, 1, 2, 999]).subarray(1, 4)');
    const y = new Float32Array([999, -0, 2, 3, 999]).subarray(1, 4);
    let shadowReads = 0;
    for (const view of [x, y]) {
      for (const key of ['length', 'buffer', 'constructor', 'toJSON', Symbol.toStringTag, Symbol.iterator]) {
        Object.defineProperty(view, key, { get() { shadowReads++; throw new Error('Read a caller property'); } });
      }
    }
    const mixed = [0, null, undefined];
    assert.equal(renderer.setData([-0, 1, 2], [[-0, 2, 3], mixed]), true);
    const expected = [0, 1, 2].map(i => renderer.sampleAt(i));
    assert.equal(renderer.setData(x, [y, mixed]), true);
    x[0] = 99;
    y[2] = 99;
    mixed[0] = 99;
    const sampleRows = () => [0, 1, 2].map(i => renderer.sampleAt(i));
    assert.deepEqual(sampleRows(), expected);
    renderer.draw();
    const view = renderer.viewRanges();
    const pixels = canvas.pixels;

    const detached = new Float64Array(1);
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    const shrinking = new ArrayBuffer(16, { maxByteLength: 32 });
    const outOfBounds = new Float64Array(shrinking, 8, 1);
    shrinking.resize(0);
    const pretender = { 0: 1, length: 1, [Symbol.toStringTag]: 'Float64Array' };
    const proxied = new Proxy(new Uint8Array([1]), {
      get() { shadowReads++; throw new Error('Read a Proxy property'); },
    });
    for (const invalid of [detached, outOfBounds, new BigInt64Array(), new BigUint64Array(),
      new DataView(new ArrayBuffer(0)), pretender, proxied]) {
      assert.equal(renderer.setData(invalid, [[], []]), false);
      assert.equal(renderer.setData([], [[], invalid]), false);
    }
    for (const bad of [
      [new Float64Array([0, NaN]), [[1, 1], [1, 1]]],
      [[0, 1], [new Float64Array([Infinity, 0]), [1, 1]]],
      [new Float64Array([1, 0]), [[1, 1], [1, 1]]],
      [[0, 1], [[1, 1], new Uint32Array(1)]],
      [[0, 1], new Float32Array([1, 1])],
    ]) assert.equal(renderer.setData(...bad, { preserveView: true }), false);
    assert.equal(shadowReads, 0);
    assert.deepEqual(renderer.viewRanges(), view);
    assert.deepEqual(sampleRows(), expected);
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);

    for (const TypedArray of [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
      Int32Array, Uint32Array, globalThis.Float16Array, Float32Array, Float64Array].filter(Boolean)) {
      assert.equal(renderer.setData(new TypedArray([0, 1]), [new TypedArray([2, 3]), [0, null]]), true);
      assert.deepEqual(renderer.sampleAt(1), [1, [3, null]]);
    }
    assert.equal(renderer.setData(new Float64Array(0), [[], new Int16Array(0)]), true);
    assert.equal(renderer.sampleAt(0), null);
  });

  test(`${target}: data replacement preserves requested zoom and validates options first`, async t => {
    const { series: styles, operations } = cases[1];
    const { renderer, canvas, config } = await setup(t, target, { series: styles, operations });
    const peer = await loadRenderer(target, font);
    const peerCanvas = new Canvas();
    peer.prepare(config, peerCanvas);
    peer.create();
    peer.apply(1);
    peer.draw();
    const peerLayout = peer.layout();
    const peerRow = peer.sampleAt(0);
    const peerPixels = peerCanvas.pixels;
    const peerSize = peerCanvas.dimensions();
    const options = { preserveView: true };
    const x = [0, 1, 2, 3, 4];
    const next = [[-900, 0, null, undefined, 900], [900, 10, 20, 30, 900]];
    const range = { min: 1, max: 3 };
    assert.equal(renderer.setData(x, [[900, 20, 30, 40, 900], [0, 10, 20, 30, 0]]), true);
    assert.equal(renderer.setXRange(range.min, range.max), true);
    renderer.draw();
    const before = renderer.layout();
    const pixels = canvas.pixels;
    const size = canvas.dimensions();
    const allocations = canvas.allocations;

    assert.equal(renderer.setData(x, next, options), true);
    const accepted = renderer.layout();
    assert.deepEqual(accepted.x_range, range);
    assert.notDeepEqual(accepted.y_range, before.y_range);
    assert.deepEqual(accepted.y_range, { min: 0, max: 33 });
    assert.deepEqual(accepted.plot, before.plot);
    assert.deepEqual(renderer.nearestXSample(renderer.xValToPos(2)), [2, 2]);
    const readRows = () => x.map((_, i) => renderer.sampleAt(i));
    const rows = readRows();
    assert.deepEqual(rows, [
      [0, [-900, 900]], [1, [0, 10]], [2, [null, 20]], [3, [undefined, 30]], [4, [900, 900]],
    ]);
    assert.equal(canvas.pixels, pixels);
    renderer.draw();
    const newPixels = canvas.pixels;
    assert.notDeepEqual(newPixels, pixels);

    function unchanged() {
      assert.deepEqual(renderer.layout(), accepted);
      assert.deepEqual(readRows(), rows);
      assert.deepEqual(canvas.dimensions(), size);
      assert.equal(canvas.allocations, allocations);
      assert.equal(canvas.pixels, newPixels);
    }
    let calls = 0;
    const hook = () => { calls++; return true; };
    const unread = new Proxy([1], { getOwnPropertyDescriptor: hook });
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    for (const invalid of [
      null, true, [], () => {}, revoked.proxy, { get preserveView() { return hook(); } },
      ...['true', 1, null, undefined, new Boolean(true), { valueOf: hook, toJSON: hook }]
        .map(preserveView => ({ preserveView })),
    ]) {
      assert.equal(renderer.setData(unread, [[1], [2]], invalid), false);
      unchanged();
    }
    assert.equal(calls, 0);
    for (const [badX, badY] of [
      [[1], [[NaN], [0]]],
      [[1, 3], [[-Number.MAX_VALUE, Number.MAX_VALUE], [0, 0]]],
    ]) {
      assert.equal(renderer.setData(badX, badY, options), false);
      unchanged();
    }
    renderer.draw();
    assert.deepEqual(canvas.pixels, newPixels);

    for (const [otherX, otherY] of [[[10, 20], [[1, 2], [3, 4]]], [[], [[], []]]]) {
      assert.equal(renderer.setData(otherX, otherY, options), true);
      assert.deepEqual(renderer.layout().x_range, range);
      assert.deepEqual(renderer.layout().y_range, { min: 0, max: 100 });
      assert.equal(renderer.nearestXSample(0), null);
    }
    const inherited = Object.create({ get preserveView() { return hook(); } });
    for (const reset of [{ preserveView: false }, {}, inherited]) {
      assert.equal(renderer.setXRange(range.min, range.max), true);
      assert.equal(renderer.setData(x, next, reset), true);
      assert.deepEqual(renderer.layout().x_range, { min: 0, max: 4 });
      assert.ok(renderer.layout().y_range.max >= 900);
    }
    assert.equal(calls, 0);
    assert.deepEqual(peer.layout(), peerLayout);
    assert.deepEqual(peer.sampleAt(0), peerRow);
    assert.deepEqual(peerCanvas.dimensions(), peerSize);
    assert.equal(peerCanvas.pixels, peerPixels);
  });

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

  test(`${target}: explicit DPR is atomic and becomes the live resize ratio`, async t => {
    const { renderer, canvas, config } = await setup(t, target, { width: 480, height: 240, dpr: 1 });
    const baseline = [renderer.layout(), canvas.dimensions(), canvas.pixels];
    const allocations = canvas.allocations;
    for (const dpr of [0, -1, NaN, Infinity, 2n, '2', null, {}, new Number(2),
      Number.MIN_VALUE, Number.MAX_VALUE]) {
      assert.equal(renderer.setSize(480, 240, dpr), false);
    }
    for (const [width, height, dpr] of [
      [16_384.5, 100, 2], [120, 16_384.5, 2], [2048.25, 2047.75, 2],
    ]) {
      assert.equal(renderer.setSize(width, height, dpr), false);
    }
    assert.equal(renderer.setSize(480, 240, undefined), false);
    assert.equal(canvas.allocations, allocations);
    assert.equal(renderer.setSize(100, 240, 2), false); // No room for the axes.
    assert.equal(renderer.setSize(110, 80, 22), false); // Axis font exceeds 256 pixels.
    canvas.failAllocation = true;
    assert.equal(renderer.setSize(480, 240, 2), false);
    canvas.failAllocation = false;
    assert.deepEqual([renderer.layout(), canvas.dimensions(), canvas.pixels], baseline);
    assert.equal(canvas.pixels, baseline[2]);

    const encode = t.mock.method(TextEncoder.prototype, 'encode', () => assert.fail('resize encoded input'));
    try {
      assert.equal(renderer.setSize(480, 240, 1.25), true);
    } finally {
      encode.mock.restore();
    }
    assert.deepEqual(canvas.dimensions(), [600, 300, '480px', '240px']);
    assert.equal(canvas.pixels, undefined);
    assert.equal(renderer.setSize(480, 240, 1.2501), true);
    assert.deepEqual(canvas.dimensions(), [600, 300, '480px', '240px']);
    assert.equal(renderer.layout().plot.width, (480 - 104) * 1.2501);
    assert.equal(renderer.setSize(480.125, 240, undefined), true);
    assert.deepEqual(canvas.dimensions(), [600, 300, '480.125px', '240px']);
    assert.equal(renderer.setSize(480.125, 240), false);
    assert.equal(renderer.setSize(480, 240, 2), true);
    renderer.apply(1);
    assert.deepEqual(canvas.dimensions(), [832, 512, '416px', '256px']);
    assert.equal(renderer.setSize(480, 240), true);
    assert.deepEqual(canvas.dimensions(), [960, 480, '480px', '240px']);
    renderer.draw();
    assert.ok(canvas.pixels.some(value => value !== 255));
    renderer.create();
    assert.deepEqual(canvas.dimensions(), baseline[1]);
    assert.equal(renderer.setSize(480, 240), false);

    renderer.prepare({ ...config, series: [{ ...config.series[0], width: 150 }] }, canvas);
    assert.equal(renderer.layout(), null);
    assert.equal(renderer.setXRange(1, 2), false);
    renderer.draw();
    renderer.create();
    const layout = renderer.layout();
    assert.equal(renderer.setSize(480, 240, 2), false); // Effective series width exceeds 256 pixels.
    assert.deepEqual(renderer.layout(), layout);
    assert.deepEqual(canvas.dimensions(), baseline[1]);
  });

  test(`${target}: boxed prepared geometry is canonical for resize and create`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const config = chartConfig();
    const preparedSize = [600, 301, '480.25px', '240.5px'];
    for (const box of [value => new Number(value), value => runInNewContext('new Number(value)', { value })]) {
      const dpr = box(1.25);
      const canvas = new Canvas();
      renderer.prepare({ ...config, width: box(480.25), height: box(240.5), dpr }, canvas);
      renderer.create();
      assert.deepEqual(canvas.dimensions(), preparedSize);
      assert.equal(renderer.layout().plot.width, (480.25 - 104) * 1.25);
      assert.equal(renderer.layout().plot.height, (240.5 - 76) * 1.25);
      const allocations = canvas.allocations;
      assert.equal(renderer.setSize(480.25, 240.5), false);
      assert.equal(canvas.allocations, allocations);

      assert.equal(renderer.setSize(416, 256), true);
      assert.deepEqual(canvas.dimensions(), [520, 320, '416px', '256px']);
      assert.equal(renderer.layout().plot.width, (416 - 104) * 1.25);
      assert.equal(renderer.setSize(480, 240, dpr), false);
      assert.equal(renderer.setSize(416, 256, 2), true);
      assert.deepEqual(canvas.dimensions(), [832, 512, '416px', '256px']);

      renderer.create();
      assert.deepEqual(canvas.dimensions(), preparedSize);
      assert.equal(renderer.setSize(480.25, 240.5), false);
      assert.equal(renderer.setSize(416, 256), true);
      assert.deepEqual(canvas.dimensions(), [520, 320, '416px', '256px']);
    }
  });

  test(`${target}: boxed prepared dimensions preflight legacy CSS coercion`, async t => {
    mockBridgeFetch(t, target);
    const outer = chartConfig({ width: new Number(480), height: new Number(240), dpr: 1 });
    const nested = chartConfig({
      width: 256, height: 160, dpr: 1.25,
      operations: [{ kind: 'data', x: [11, 12], series: [[42, 43]] }],
    });
    const capture = canvas => [canvas.dimensions(), canvas.pixels];
    for (const action of ['accept', 'reject', 'destroy', 'replace on same Canvas', 'replace on peer Canvas']) {
      for (const stopAt of action === 'accept' ? [null] : [480, 240]) {
        const renderer = await loadRenderer(target, font);
        const canvas = new Canvas();
        const successor = action === 'replace on same Canvas' ? canvas : new Canvas();
        const untouched = capture(canvas);
        const coercions = [];
        const rejection = new Error('Rejected CSS coercion');
        let acceptedChart;
        let acceptedFrame;
        Object.defineProperty(Number.prototype, Symbol.toPrimitive, {
          configurable: true,
          value(hint) {
            const value = this.valueOf();
            coercions.push([hint, value]);
            if (hint === 'number') return value + 0.75;
            assert.equal(hint, 'default');
            assert.deepEqual(capture(canvas), untouched);
            if (value === stopAt) {
              if (action === 'reject') throw rejection;
              if (action === 'destroy') renderer.destroy();
              else {
                renderer.prepare(nested, successor);
                renderer.create();
                renderer.apply(0);
                renderer.draw();
                acceptedChart = renderer.layout();
                acceptedFrame = capture(successor);
              }
            }
            return '900';
          },
        });
        try {
          if (action === 'reject') {
            assert.throws(() => renderer.prepare(outer, canvas), error => error === rejection);
          } else {
            renderer.prepare(outer, canvas);
          }
          if (action === 'accept') {
            renderer.create();
            assert.deepEqual(canvas.dimensions(), [481, 241, '480.75px', '240.75px']);
            assert.equal(renderer.setSize(480.75, 240.75), false);
            assert.equal(renderer.setSize(416, 256), true);
            renderer.create();
            assert.deepEqual(canvas.dimensions(), [481, 241, '480.75px', '240.75px']);
          }
        } finally {
          delete Number.prototype[Symbol.toPrimitive];
        }
        assert.deepEqual(coercions, [
          ['number', 480], ['number', 240], ['default', 480],
          ...(stopAt === 480 ? [] : [['default', 240]]),
        ], action);
        if (action === 'accept') continue;
        if (successor !== canvas) assert.deepEqual(capture(canvas), untouched, action);
        if (action === 'destroy') checkDestroyed(renderer, outer, canvas);
        assert.deepEqual(renderer.layout(), acceptedChart ?? null, action);
        if (acceptedFrame) {
          assert.deepEqual(renderer.sampleAt(0), [11, [42]], action);
          assert.deepEqual(capture(successor), acceptedFrame, action);
          renderer.create();
          renderer.apply(0);
          renderer.draw();
          assert.deepEqual(renderer.layout(), acceptedChart, action);
          assert.deepEqual(capture(successor), acceptedFrame, action);
        }
      }
    }
  });

  test(`${target}: an in-flight resize cannot overwrite a newer geometry`, async t => {
    mockBridgeFetch(t, target);
    const config = chartConfig({ width: 480, height: 240, dpr: 1 });
    for (const action of ['getter', 'resize', 'create', 'prepare', 'destroy', 'image getter', 'setter prepare', 'setter resize']) {
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      const successor = new Canvas();
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      const allocate = canvas.context.createImageData;
      const width = Object.getOwnPropertyDescriptor(Canvas.prototype, 'width');
      // Force create() to allocate so this also tests competing allocations.
      assert.equal(renderer.setSize(480, 240, 1.25), true);
      if (action === 'getter') {
        Object.defineProperty(canvas.context, 'createImageData', {
          configurable: true,
          get() {
            delete canvas.context.createImageData;
            canvas.context.createImageData = allocate;
            renderer.apply(1);
            return () => assert.fail('stale allocator was called');
          },
        });
      } else if (action.startsWith('setter')) {
        Object.defineProperty(canvas, 'width', {
          configurable: true, get: width.get,
          set(value) {
            width.set.call(canvas, value);
            delete canvas.width;
            if (action === 'setter prepare') {
              renderer.prepare({ ...config, dpr: 1.5 }, successor);
              renderer.create();
              renderer.apply(0);
            } else {
              assert.equal(renderer.setSize(416, 256), true);
            }
            renderer.draw();
          },
        });
      } else {
        canvas.context.createImageData = (...args) => {
          canvas.context.createImageData = allocate;
          const image = allocate(...args);
          if (action === 'resize') assert.equal(renderer.setSize(416, 256, 1.5), true);
          if (action === 'create') renderer.create();
          if (action === 'prepare') renderer.prepare({ ...config, dpr: 1.5 }, successor);
          if (action === 'destroy') renderer.destroy();
          if (action === 'image getter') return {
            get width() { renderer.apply(1); return image.width; },
            get height() { assert.fail('stale image height was read'); },
          };
          return image;
        };
      }
      assert.equal(renderer.setSize(480, 240, 2), false, action);
      const dimensions = {
        getter: [520, 320, '416px', '256px'],
        resize: [624, 384, '416px', '256px'],
        create: [480, 240, '480px', '240px'],
        prepare: [600, 300, '480px', '240px'],
        destroy: [600, 300, '480px', '240px'],
        'image getter': [520, 320, '416px', '256px'],
        'setter prepare': [960, 300, '480px', '240px'],
        'setter resize': [832, 512, '416px', '256px'],
      };
      assert.deepEqual(canvas.dimensions(), dimensions[action], action);
      if (action === 'prepare' || action === 'destroy') assert.equal(renderer.layout(), null, action);
      if (action === 'prepare' || action === 'setter prepare') {
        assert.deepEqual(successor.dimensions(), [720, 360, '480px', '240px'], action);
        if (action === 'prepare') renderer.create();
        const allocations = successor.allocations;
        assert.equal(renderer.setSize(480, 240, 1.5), false, action);
        assert.equal(successor.allocations, allocations, action);
        assert.equal(renderer.setSize(500, 250), true, action);
        assert.deepEqual(successor.dimensions(), [750, 375, '500px', '250px'], action);
      }
      renderer.draw();
    }
  });

  for (const outcome of ['throw', 'return']) {
    test(`${target}: identical nested resize repairs a stale same-canvas width write after ${outcome}`, async t => {
      mockBridgeFetch(t, target);
      const config = chartConfig({ width: 480, height: 240, dpr: 1 });
      const width = Object.getOwnPropertyDescriptor(Canvas.prototype, 'width');
      const failure = new Error('stale width setter threw after writing');
      const nestedSize = [420, 210, 1.25];
      const nestedDimensions = [525, 263, '420px', '210px'];
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      Object.defineProperty(canvas, 'width', {
        configurable: true, get: width.get,
        set(value) {
          delete canvas.width;
          assert.equal(renderer.setSize(...nestedSize), true);
          assert.deepEqual(canvas.dimensions(), nestedDimensions);
          width.set.call(this, value);
          if (outcome === 'throw') throw failure;
        },
      });

      const resize = () => renderer.setSize(480, 240, 2);
      if (outcome === 'throw') assert.throws(resize, error => error === failure);
      else assert.equal(resize(), false);
      assert.deepEqual(canvas.dimensions(), [960, 263, '420px', '210px']);
      const committedLayout = renderer.layout();

      assert.equal(renderer.setSize(...nestedSize), true);
      assert.deepEqual(canvas.dimensions(), nestedDimensions);
      assert.deepEqual(renderer.layout(), committedLayout);
      renderer.draw();
      assert.ok(canvas.pixels);
      const pixels = canvas.pixels;
      const allocations = canvas.allocations;
      assert.equal(renderer.setSize(...nestedSize), false);
      assert.equal(canvas.allocations, allocations);
      assert.equal(canvas.pixels, pixels);
    });
  }

  test(`${target}: throwing borrowed width setter leaves a coherent committed DPR and image`, async t => {
    const { renderer, canvas } = await setup(t, target, { width: 480, height: 240, dpr: 1 });
    const width = Object.getOwnPropertyDescriptor(Canvas.prototype, 'width');
    const failure = new Error('width setter threw after writing');
    const put = canvas.context.putImageData;
    for (const [args, dpr] of [[[480, 240, 2], 2], [[490, 245], 2]]) {
      const [w, h] = args;
      Object.defineProperty(canvas, 'width', {
        configurable: true, get: width.get,
        set(value) { width.set.call(canvas, value); throw failure; },
      });
      const oldHeight = canvas.height;
      assert.throws(() => renderer.setSize(...args), error => error === failure);
      assert.equal(canvas.width, w * dpr);
      assert.equal(canvas.height, oldHeight);
      assert.equal(renderer.layout().plot.width, (w - 104) * dpr);
      delete canvas.width;

      let draws = 0;
      canvas.context.putImageData = image => {
        draws++;
        assert.deepEqual([image.width, image.height], [w * dpr, h * dpr]);
        assert.ok(image.data.every((value, index) => index % 4 !== 3 || value === 255));
      };
      renderer.draw();
      assert.equal(draws, 1);
      canvas.context.putImageData = put;
      assert.equal(renderer.setSize(w, h, undefined), true);
      assert.equal(renderer.setSize(w, h, undefined), false);
      renderer.apply(1);
      assert.deepEqual(canvas.dimensions(), [832, 512, '416px', '256px']);
      assert.equal(renderer.setSize(480, 240), true);
      renderer.draw();
    }
  });

  test(`${target}: identical resize repairs interrupted host geometry`, async t => {
    mockBridgeFetch(t, target);
    const config = chartConfig({ width: 480, height: 240, dpr: 1 });
    for (const [property, args, retry, dpr, partial] of [
      ['width', [416, 256], [416, 256], 1, [480, 240]],
      ['height', [416, 256, 2], [416, 256, 2], 2, [832, 240]],
      ['width', [416, 256, 2], [416, 256], 2, [480, 240]],
    ]) {
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      const failure = new Error(`${property} setter threw before writing`);
      const descriptor = Object.getOwnPropertyDescriptor(Canvas.prototype, property);
      Object.defineProperty(canvas, property, {
        configurable: true, get: descriptor.get,
        set() { throw failure; },
      });
      const put = t.mock.method(canvas.context, 'putImageData');
      assert.throws(() => renderer.setSize(...args), error => error === failure);
      assert.deepEqual(canvas.dimensions(), [...partial, '480px', '240px']);
      const committedLayout = renderer.layout();
      assert.equal(committedLayout.plot.width, (416 - 104) * dpr);
      delete canvas[property];

      assert.equal(renderer.setSize(...retry), true);
      assert.deepEqual(canvas.dimensions(), [416 * dpr, 256 * dpr, '416px', '256px']);
      assert.deepEqual(renderer.layout(), committedLayout);
      assert.equal(put.mock.callCount(), 0);
      renderer.draw();
      assert.equal(put.mock.callCount(), 1);
      const pixels = canvas.pixels;
      const allocations = canvas.allocations;
      for (const dimension of ['width', 'height']) {
        Object.defineProperty(canvas, dimension, {
          set() { assert.fail('synchronized resize wrote a backing dimension'); },
        });
        Object.defineProperty(canvas.style, dimension, {
          set() { assert.fail('synchronized resize wrote a CSS dimension'); },
        });
      }
      assert.equal(renderer.setSize(...retry), false);
      assert.equal(canvas.allocations, allocations);
      assert.equal(canvas.pixels, pixels);
    }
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

  test(`${target}: runtime XY views are atomic and follow the chart lifecycle`, async t => {
    const mixed = cases.find(({ id }) => id === 'mixed');
    const initial = mixed.operations[0];
    const x = [2.25, 2.75];
    const y = [-2.9, 4.3];
    const zoom = { kind: 'view', x, y };
    const { renderer, canvas, config } = await setup(t, target, {
      series: mixed.series, operations: [initial, zoom, resize],
    });
    const peer = await loadRenderer(target, font);
    const peerCanvas = new Canvas();
    assert.equal(peer.setView(x, y), false);
    peer.prepare(config, peerCanvas);
    assert.equal(peer.setView(x, y), false);
    peer.create();
    peer.apply(0);
    peer.draw();
    const auto = peer.layout();
    const initialPixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const draws = t.mock.method(canvas.context, 'putImageData');
    const allocations = canvas.allocations;

    assert.equal(renderer.setXRange(...x), true);
    assert.deepEqual(renderer.layout().y_range, { min: 0, max: 100 });
    assert.deepEqual(renderer.layout().paths, [[], []]);
    assert.equal(renderer.setView(x, y), true);
    const explicit = renderer.layout();
    assert.deepEqual(explicit.x_range, { min: x[0], max: x[1] });
    assert.deepEqual(explicit.y_range, { min: y[0], max: y[1] });
    assert.deepEqual(explicit.paths.map(paths => paths.map(path => path.length)), [[], [2]]);
    assert.equal(renderer.nearestXSample(0), null);
    let reads = 0;
    const accessor = [0, 1];
    Object.defineProperty(accessor, '0', { get() { reads++; return 0; } });
    const inherited = Object.setPrototypeOf([, 2], [1, 2]);
    const revoked = Proxy.revocable([0, 1], {});
    revoked.revoke();
    const invalid = [
      undefined, 1, '0,1', { 0: 0, 1: 1, length: 2 }, new Float64Array([0, 1]),
      [], [0], [0, 1, 2], [, 1], [0, ,], inherited, accessor, revoked.proxy,
      ['0', 1], [0, null], [0, undefined], [NaN, 1], [-Infinity, 1], [0, Infinity],
      [1, 1], [1, 0], [-Number.MAX_VALUE, Number.MAX_VALUE],
    ];
    for (const domain of invalid) {
      for (const args of [[domain, [-10, 10]], [[1, 3], domain], [domain, null], [null, domain]]) {
        assert.equal(renderer.setView(...args), false);
        assert.deepEqual(renderer.layout(), explicit);
        assert.equal(renderer.nearestXSample(0), null);
      }
    }
    assert.equal(reads, 0);
    assert.equal(canvas.pixels, initialPixels);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.allocations, allocations);
    assert.equal(draws.mock.callCount(), 0);
    assert.deepEqual(peer.layout(), auto);
    assert.deepEqual(peerCanvas.pixels, initialPixels);
    renderer.draw();
    peer.apply(1);
    peer.draw();
    assert.deepEqual(renderer.layout(), peer.layout());
    assert.deepEqual(canvas.pixels, peerCanvas.pixels);
    assert.notDeepEqual(canvas.pixels, initialPixels);

    assert.equal(renderer.setView(null, y), true);
    assert.deepEqual(renderer.layout().x_range, auto.x_range);
    assert.deepEqual(renderer.layout().y_range, explicit.y_range);
    assert.equal(renderer.setView(x, null), true);
    assert.deepEqual(renderer.layout().y_range, { min: 0, max: 100 });
    assert.equal(renderer.setView(null, null), true);
    assert.deepEqual(renderer.layout(), auto);
    const [foreignX, foreignY] = runInNewContext(JSON.stringify([x, y]));
    assert.equal(renderer.setView(foreignX, foreignY), true);
    assert.deepEqual(renderer.layout(), explicit);
    const replacement = mixed.operations[1];
    assert.equal(renderer.setData(replacement.x, replacement.series, { preserveView: true }), true);
    assert.deepEqual(renderer.sampleAt(2), [2, [0, 1]]);
    assert.deepEqual(renderer.layout().x_range, explicit.x_range);
    assert.deepEqual(renderer.layout().y_range, explicit.y_range);
    assert.equal(peer.setData(replacement.x, replacement.series, { preserveView: true }), true);
    assert.equal(renderer.setSize(resize.width, resize.height), true);
    peer.apply(2);
    assert.deepEqual(renderer.layout(), peer.layout());
    assert.equal(renderer.setData(initial.x, initial.series), true);
    assert.deepEqual(renderer.layout().x_range, auto.x_range);
    assert.deepEqual(renderer.layout().y_range, auto.y_range);

    // Both arguments are valid, but Auto Y cannot lay out the visible values.
    assert.equal(renderer.setView([0, 1], y), true);
    const extreme = [-Number.MAX_VALUE, Number.MAX_VALUE];
    assert.equal(renderer.setData([0, 1], [extreme, [0, 1]], { preserveView: true }), true);
    renderer.draw();
    const before = renderer.layout();
    const beforePixels = canvas.pixels;
    const beforeDimensions = canvas.dimensions();
    assert.equal(renderer.setView(null, null), false);
    assert.equal(renderer.setView([0, 2], null), false);
    assert.deepEqual(renderer.layout(), before);
    assert.deepEqual(renderer.nearestXSample(0), [0, 0]);
    assert.equal(canvas.pixels, beforePixels);
    assert.deepEqual(canvas.dimensions(), beforeDimensions);

    renderer.prepare(config, canvas);
    assert.equal(renderer.setView(x, y), false);
    renderer.create();
    assert.equal(renderer.setView(x, y), true);
    const reentrant = action => new Proxy([...x], {
      getOwnPropertyDescriptor(array, key) {
        if (key === 'length') action();
        return Reflect.getOwnPropertyDescriptor(array, key);
      },
    });
    assert.equal(renderer.setView(reentrant(() => renderer.create()), y), false);
    assert.deepEqual(renderer.layout().x_range, { min: 0, max: 100 });
    assert.equal(renderer.setView(x, reentrant(() => renderer.destroy())), false);
    checkDestroyed(renderer, config, canvas);
    assert.deepEqual(peer.layout().y_range, explicit.y_range);
  });

  test(`${target}: runtime XY rejects a reentrant create that throws after replacing the chart`, async t => {
    const { renderer, canvas } = await setup(t, target);
    assert.notEqual(renderer.sampleAt(0), null);
    assert.equal(renderer.setSize(width + 16, height + 16), true);
    const dimensions = canvas.dimensions();
    const draws = t.mock.method(canvas.context, 'putImageData');
    const widthGetter = Object.getOwnPropertyDescriptor(Canvas.prototype, 'width').get;
    Object.defineProperty(canvas, 'width', {
      get: widthGetter,
      set() { throw allocationError; },
    });
    let createError;
    const x = new Proxy([1, 2], {
      getOwnPropertyDescriptor(array, key) {
        if (key === 'length') {
          try { renderer.create(); } catch (error) { createError = error; }
        }
        return Reflect.getOwnPropertyDescriptor(array, key);
      },
    });
    const accepted = renderer.setView(x, [-1, 1]);
    assert.equal(createError, allocationError);
    assert.equal(renderer.sampleAt(0), null);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(draws.mock.callCount(), 0);
    assert.equal(accepted, false);
    const { x_range, y_range } = renderer.layout();
    assert.deepEqual([x_range, y_range], [{ min: 0, max: 100 }, { min: 0, max: 100 }]);
  });

  test(`${target}: setView skips JSON and UTF-8 codecs`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const pixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const allocations = canvas.allocations;
    const draws = t.mock.method(canvas.context, 'putImageData');
    const replacement = new Canvas();
    const decode = TextDecoder.prototype.decode;
    let decodeCalls = 0;
    const codecs = [
      t.mock.method(globalThis, 'TextEncoder'),
      t.mock.method(TextEncoder.prototype, 'encode'),
      t.mock.method(globalThis, 'TextDecoder'),
      t.mock.method(JSON, 'parse'),
      t.mock.method(JSON, 'stringify'),
      t.mock.method(TextDecoder.prototype, 'decode', function (...args) {
        // The previous JS bridge reached this hook after capturing the chart.
        if (++decodeCalls === 1) renderer.prepare(config, replacement);
        return Reflect.apply(decode, this, args);
      }),
    ];
    let accepted;
    try {
      accepted = renderer.setView([1, 3], [-1, 10]);
    } finally {
      for (const codec of codecs) codec.mock.restore();
    }
    assert.deepEqual(codecs.map(codec => codec.mock.callCount()), [0, 0, 0, 0, 0, 0]);
    assert.equal(accepted, true);
    const { x_range, y_range } = renderer.layout();
    assert.deepEqual(x_range, { min: 1, max: 3 });
    assert.deepEqual(y_range, { min: -1, max: 10 });
    assert.equal(replacement.allocations, 0);
    assert.equal(canvas.pixels, pixels);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.allocations, allocations);
    assert.equal(draws.mock.callCount(), 0);
  });

  test(`${target}: generated set_view validates primitive modes and ranges atomically`, async () => {
    const api = target === 'js' ? await import('../_build/js/release/build/bridge/bridge.js') :
      (await WebAssembly.instantiate(readFileSync(asset('/_build/wasm-gc/release/build/bridge/bridge.wasm'))))
        .instance.exports;
    function bridgeInput(bytes) {
      const input = api.new_input(bytes.length);
      for (let i = 0; i < bytes.length; i++) api.set_input_byte(input, i, bytes[i]);
      return input;
    }
    const handle = api.new_renderer(bridgeInput(font));
    const view = (...args) => !!api.set_view(handle, ...args);
    const layout = () => {
      const snapshot = api.layout_snapshot(handle);
      const bytes = Uint8Array.from({ length: api.snapshot_size(snapshot) },
        (_, i) => api.snapshot_byte(snapshot, i));
      return JSON.parse(new TextDecoder().decode(bytes));
    };
    assert.equal(view(0, 0, 0, 0, 0, 0), false);
    api.commit_prepared(handle, api.parse_case(bridgeInput(Buffer.from(JSON.stringify(chartConfig())))));
    api.create(handle);
    api.apply(handle, 0);
    const auto = layout();
    assert.equal(view(1, 1, 3, 1, -1, 10), true);
    const explicit = layout();
    assert.deepEqual(explicit.x_range, { min: 1, max: 3 });
    assert.deepEqual(explicit.y_range, { min: -1, max: 10 });

    for (const invalid of [-1, 2, 0x7fff_ffff]) {
      assert.equal(view(invalid, 0, 4, 1, -2, 11), false);
      assert.deepEqual(layout(), explicit);
      assert.equal(view(1, 0, 4, invalid, -2, 11), false);
      assert.deepEqual(layout(), explicit);
    }
    for (const [min, max] of [
      [NaN, 3], [1, NaN], [-Infinity, 3], [1, Infinity], [3, 1], [1, 1],
      [-Number.MAX_VALUE, Number.MAX_VALUE],
    ]) {
      assert.equal(view(1, min, max, 1, -2, 11), false);
      assert.deepEqual(layout(), explicit);
      assert.equal(view(1, 0, 4, 1, min, max), false);
      assert.deepEqual(layout(), explicit);
    }

    assert.equal(view(0, NaN, Infinity, 1, -1, 10), true);
    const mixed = layout();
    assert.deepEqual(mixed.x_range, auto.x_range);
    assert.deepEqual(mixed.y_range, explicit.y_range);
    assert.equal(view(0, Infinity, NaN, 0, 3, 1), true);
    assert.deepEqual(layout(), auto);
  });

  test(`${target}: xPosToVal reads the current plot without coercion, snapshots, or drawing`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const canvas = new Canvas();
    assert.equal(renderer.xPosToVal(0), null);
    renderer.prepare(chartConfig({ width: 501.25, height: 320.75 }), canvas);
    assert.equal(renderer.xPosToVal(0), null);
    renderer.create();
    assert.equal(renderer.setData([10, 1010], [[1, 2]]), true);
    renderer.draw();

    const plotWidth = 397.25;
    const before = renderer.layout();
    const pixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const allocations = canvas.allocations;
    const draws = t.mock.method(canvas.context, 'putImageData');
    const decode = t.mock.method(TextDecoder.prototype, 'decode');
    const reentrant = {
      [Symbol.toPrimitive]() {
        renderer.destroy();
        assert.fail('xPosToVal coerced its input');
      },
    };
    try {
      for (const [fraction, expected] of [[-0.25, -240], [0, 10], [0.375, 385], [1, 1010], [1.25, 1260]]) {
        assert.equal(renderer.xPosToVal(plotWidth * fraction), expected);
      }
      assert.equal(renderer.xPosToVal(Number.MAX_VALUE), null);
      assert.equal(renderer.xPosToVal(-Number.MAX_VALUE), null);
      for (const invalid of [NaN, Infinity, -Infinity, '0', null, undefined, false, 0n, Symbol(), new Number(0), reentrant]) {
        assert.equal(renderer.xPosToVal(invalid), null);
      }
    } finally {
      decode.mock.restore();
    }
    assert.equal(decode.mock.callCount(), 0);
    assert.equal(draws.mock.callCount(), 0);
    assert.deepEqual(renderer.layout(), before);
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.pixels, pixels);
    assert.equal(canvas.allocations, allocations);

    assert.equal(renderer.setXRange(110, 910), true);
    assert.equal(renderer.xPosToVal(plotWidth * 0.375), 410);
    assert.equal(renderer.setSize(431.5, 280.25), true);
    assert.equal(renderer.xPosToVal((431.5 - 104) * 0.375), 410);
    assert.equal(draws.mock.callCount(), 0);
    renderer.destroy();
    assert.equal(renderer.xPosToVal(0), null);
    assert.equal(renderer.xPosToVal(reentrant), null);
  });

  test(`${target}: Y conversions read the current plot without coercion, transfers, or drawing`, async t => {
    mockBridgeFetch(t, target);
    const axis = { ...xAxis, show: false };
    const invalidInputs = [NaN, Infinity, -Infinity, '0', null, undefined, false, 0n, Symbol(), new Number(0), {
      [Symbol.toPrimitive]() { assert.fail('Y conversion coerced its input'); },
    }];
    for (const reverseY of [false, true]) {
      const renderer = await loadRenderer(target, font);
      const canvas = new Canvas();
      const queries = [renderer.yValToPos, renderer.yPosToVal];
      for (const query of queries) assert.equal(query(0), null);
      renderer.prepare(chartConfig({
        width: 424, height: 320, xAxis: axis, yAxis: axis, reverseY,
      }), canvas);
      for (const query of queries) assert.equal(query(0), null);
      renderer.create();
      renderer.apply(0);
      assert.equal(renderer.setView(null, [-10, 30]), true);
      renderer.draw();

      const plotHeight = 296;
      const pixels = canvas.pixels;
      const allocations = canvas.allocations;
      const draws = t.mock.method(canvas.context, 'putImageData');
      const transfers = t.mock.method(Uint8Array, 'from');
      const decodes = t.mock.method(TextDecoder.prototype, 'decode');
      try {
        for (const fraction of [-0.25, 0, 0.375, 1, 1.25]) {
          const value = -10 + 40 * fraction;
          const position = plotHeight * (reverseY ? fraction : 1 - fraction);
          assert.equal(renderer.yValToPos(value), position);
          assert.equal(renderer.yPosToVal(position), value);
        }
        for (const query of queries) {
          for (const invalid of invalidInputs) assert.equal(query(invalid), null);
        }
        assert.equal(renderer.yValToPos(Number.MAX_VALUE), null);
        assert.equal(renderer.yValToPos(-Number.MAX_VALUE), null);
      } finally {
        transfers.mock.restore();
        decodes.mock.restore();
      }
      assert.equal(transfers.mock.callCount(), 0);
      assert.equal(decodes.mock.callCount(), 0);
      assert.equal(canvas.pixels, pixels);
      assert.equal(canvas.allocations, allocations);

      assert.equal(renderer.setView(null, [-1000, 3000]), true);
      assert.equal(renderer.yPosToVal(Number.MAX_VALUE), null);
      assert.equal(renderer.yPosToVal(-Number.MAX_VALUE), null);
      assert.equal(renderer.setSize(432, 264), true);
      assert.equal(renderer.yValToPos(500), reverseY ? 90 : 150);
      assert.equal(renderer.yPosToVal(reverseY ? 90 : 150), 500);
      assert.equal(draws.mock.callCount(), 0);
      renderer.destroy();
      for (const query of queries) assert.equal(query(0), null);
    }
  });

  test(`${target}: linear Y conversions preserve finite results at floating-point limits`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    const axis = { ...xAxis, show: false };
    try {
      for (const [span, value] of [[0.5, 1e308], [256, 1e-322], [216, Number.MAX_VALUE]]) {
        renderer.prepare(chartConfig({
          width: 424, height: 24 + span, dpr: 2, xAxis: axis, yAxis: axis, reverseY: true,
        }), new Canvas());
        renderer.create();
        assert.equal(renderer.setView(null, [0, span]), true);
        assert.equal(renderer.plotBox().height / 2, span);
        for (const sign of [-1, 1]) {
          assert.equal(renderer.yValToPos(sign * value), sign * value);
          assert.equal(renderer.yPosToVal(sign * value), sign * value);
        }
      }
      const wide = [3 * 2 ** 970, Number.MAX_VALUE];
      renderer.prepare(chartConfig({
        width: 280, height: 280, dpr: 1, xAxis: axis, yAxis: axis, reverseY: true,
      }), new Canvas());
      renderer.create();
      assert.equal(renderer.setView(wide, wide), true);
      const { width: wideWidth, height: wideHeight } = renderer.plotBox();
      assert.equal(renderer.xPosToVal(0), wide[0]);
      assert.equal(renderer.xPosToVal(wideWidth), wide[1]);
      assert.equal(renderer.yPosToVal(0), wide[0]);
      assert.equal(renderer.yPosToVal(wideHeight), wide[1]);
      assert.equal(renderer.setSize(240, 240), true);
      const cancelling = [-Number.MAX_VALUE, 0];
      assert.equal(renderer.setView(cancelling, cancelling), true);
      assert.equal(renderer.xPosToVal(432), Number.MAX_VALUE);
      assert.equal(renderer.yPosToVal(432), Number.MAX_VALUE);

      renderer.prepare(chartConfig({
        width: 424, height: 280, dpr: 2, xAxis: axis, yAxis: axis, reverseY: false,
      }), new Canvas());
      renderer.create();
      assert.equal(renderer.setView(null, [-256, 0]), true);
      for (const value of [1e-322, -1e-322]) {
        assert.equal(renderer.yValToPos(-value), value);
        assert.equal(renderer.yPosToVal(value), -value);
      }
    } finally {
      renderer.destroy();
    }
  });

  if (target === 'js') {
    test(`${target}: coordinate readouts return null after bridge lifecycle reentry`, async t => {
      const { renderer, config } = await setup(t, target);
      const queries = [renderer.xPosToVal, renderer.yValToPos, renderer.yPosToVal];
      const mathFloor = Math.floor;
      const insideBridge = (reenter, call) => {
        let entered = false;
        Math.floor = function (value) {
          if (!entered && new Error().stack.includes(asset('/_build/js/release/build/bridge/bridge.js').href)) {
            entered = true;
            Math.floor = mathFloor;
            reenter();
          }
          return mathFloor(value);
        };
        try {
          call();
        } finally {
          Math.floor = mathFloor;
        }
        assert.equal(entered, true, 'the callback must run within the bridge');
      };
      for (const query of queries) assert.notEqual(query(0), null);
      insideBridge(() => renderer.prepare(config, new Canvas()), () => renderer.setSize(420, 260));
      for (const query of queries) assert.equal(query(0), null, 'a prepared replacement is not a live chart');
      renderer.create();
      for (const query of queries) assert.notEqual(query(0), null);
      insideBridge(() => renderer.destroy(), () => renderer.create());
      for (const query of queries) assert.equal(query(0), null, 'a destroyed renderer has no live chart');
    });
  }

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

  test(`${target}: prepare requires a boolean showIsolatedPoints when present`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const candidate = new Canvas();
    const dimensions = candidate.dimensions();
    const before = renderer.layout();
    const pixels = canvas.pixels;
    for (const value of [null, undefined, 0, 1, 'true', [], {}, new Boolean(true)]) {
      const series = config.series.map(style => ({ ...style, showIsolatedPoints: value }));
      assert.throws(() => renderer.prepare({ ...config, series }, candidate), TypeError);
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(candidate.dimensions(), dimensions);
      assert.deepEqual(renderer.layout(), before);
      assert.equal(canvas.pixels, pixels);
    }
    for (const showIsolatedPoints of [false, true]) {
      const series = config.series.map(style => ({ ...style, showIsolatedPoints }));
      renderer.prepare({ ...config, series }, candidate);
      renderer.create();
      renderer.apply(0);
      assert.deepEqual(renderer.layout(), before);
    }
    renderer.destroy();
  });

  test(`${target}: signed point space takes one configuration snapshot`, async t => {
    const { renderer, config } = await setup(t, target);
    t.after(() => renderer.destroy());
    const title = 'Quoted "series" [] {} \\ with "points" and "space":0';
    const frames = [];
    for (const space of [0, -0]) {
      const candidate = new Canvas();
      const original = String.prototype.toString;
      let calls = 0;
      String.prototype.toString = function () {
        const value = original.call(this);
        return value !== title || ++calls === 1 ? value : 'Wrong second title';
      };
      try {
        renderer.prepare({
          ...config,
          xAxis: { ...config.xAxis, title: new String(title) },
          series: [{ color: '#005adc', width: 1, points: { show: 'auto', space } }],
          operations: [{
            kind: 'data', x: [0, 1, 2, 3, 4], series: [[1, 1, 1, 1, 1]],
          }, { kind: 'view', x: [0, 4], y: [0, 2] }],
        }, candidate);
      } finally {
        String.prototype.toString = original;
      }
      assert.equal(calls, 1);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      frames.push(barFrame(renderer, candidate));
    }
    assert.deepEqual(frames[0].dimensions, frames[1].dimensions);
    assert.notDeepEqual(frames[0].pixels, frames[1].pixels);
  });

  test(`${target}: signed point spaces follow the serialized series order`, async t => {
    const { renderer, config } = await setup(t, target);
    t.after(() => renderer.destroy());
    const canvas = new Canvas();
    const first = { color: '#005adc', width: 1, points: { show: 'auto', space: -0 } };
    const second = { color: '#bf340d', width: 1, points: { show: 'auto', space: 0 } };
    const base = { ...config, operations: [
      { kind: 'data', x: [0, 1, 2, 3, 4], series: [[1, 1, 1, 1, 1], [2, 2, 2, 2, 2]] },
      { kind: 'view', x: [0, 4], y: [0, 3] },
    ] };
    function frame(series, transform) {
      if (transform) withSeriesJSON(transform, () => renderer.prepare({ ...base, series }, canvas));
      else renderer.prepare({ ...base, series }, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      return canvas.pixels;
    }
    const expected = frame([second, first]);
    assert.notDeepEqual(frame([{ ...second, points: first.points }, { ...first, points: second.points }]), expected);
    const reverse = styles => styles.toReversed();
    assert.deepEqual(frame([first, second], reverse), expected);

    const bar = { color: second.color, width: 1, pathStyle: 'bars', barWidthX: 0.5 };
    const positive = { ...first, points: second.points };
    // Keep the line above the bars in either drawing order.
    for (const series of [[first, bar], [bar, first]]) {
      const direct = series.toReversed();
      base.operations[0].series = direct.map(style => Array(5).fill(style === bar ? 1 : 2));
      const mixed = frame(direct);
      assert.notDeepEqual(frame(direct.map(style => style === first ? positive : style)), mixed);
      assert.deepEqual(frame(series, reverse), mixed);
      const stringify = t.mock.method(JSON, 'stringify');
      let reads = 0;
      assert.deepEqual(frame(series, styles => styles.toReversed().map(item =>
        item.points ? { ...item, get points() { reads++; return item.points; } }
          : { ...item, get barWidthX() { reads++; return item.barWidthX; } })), mixed);
      assert.equal(stringify.mock.callCount(), 1);
      stringify.mock.restore();
      assert.equal(reads, 4); // Both getters run during serialization and raw validation.
      assert.deepEqual(frame(series, styles => styles.toReversed().map(style =>
        style.points ? { ...style, points: { ...style.points, space: -0 } } : style)), mixed);
    }
  });

  test(`${target}: a numeric size getter survives raw validation`, async t => {
    const { renderer, config } = await setup(t, target);
    t.after(() => renderer.destroy());
    const stringify = t.mock.method(JSON, 'stringify');
    let reads = 0;
    withSeriesJSON(series => {
      series[0].points = { get size() { reads++; return 2; } };
      return series;
    }, () => renderer.prepare(config, new Canvas()));
    assert.equal(stringify.mock.callCount(), 1);
    assert.equal(reads, 2);
  });

  test(`${target}: invalid series styles preserve the active and prepared chart`, async t => {
    const style = { color: '#005adc', width: 1, pathStyle: 'stepBefore' };
    const operations = [
      { kind: 'data', x: [0, 1, 2, 3, 4], series: [[2, 2, null, 2, 2]] },
      { kind: 'view', x: [0, 4], y: [0, 4] },
    ];
    const { renderer, canvas, config } = await setup(t, target, {
      series: [{ ...style, points: { show: 'auto', size: 12, space: 0 } }], operations,
    });
    t.after(() => renderer.destroy());
    renderer.apply(1);
    renderer.draw();
    const prepared = barFrame(renderer, canvas);
    assert.equal(renderer.setSeriesVisible(0, false), true);
    renderer.draw();
    const hidden = barFrame(renderer, canvas);
    assert.notDeepEqual(hidden.pixels, prepared.pixels);

    const bar = { ...style, pathStyle: 'bars', barWidthX: 0.5 };
    const invalid = [
      ...[{}, { show: false }, { show: true }, { show: 'auto' }].flatMap(points =>
        [undefined, null, '10', true, new Number(10), -1, NaN, Infinity, -Infinity]
          .map(space => ({ ...style, points: { ...points, space } }))),
      { ...bar, points: { space: undefined } },
      { ...bar, points: { space: 0 } },
      { ...bar, points: Object.assign([], { space: 0 }) },
      { ...bar, pathStyle: new String('bars'), points: { space: undefined } },
    ];
    const candidate = new Canvas();
    for (const style of invalid) {
      assert.throws(() => renderer.prepare({ ...config, series: [style] }, candidate));
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
      assert.deepEqual(barFrame(renderer, canvas), hidden);
    }
    for (const enumerable of [false, true]) {
      let reads = 0;
      withSeriesJSON(series => {
        Object.defineProperty(series[0].points, 'space', {
          enumerable,
          get() { reads++; return enumerable ? undefined : -1; },
        });
        return series;
      }, () => {
        assert.throws(() => renderer.prepare(config, candidate), /points\.space/);
      });
      assert.equal(reads, enumerable ? 2 : 1);
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(barFrame(renderer, canvas), hidden);
    }

    const stringify = t.mock.method(JSON, 'stringify');
    const cases = [
      [{ ...style, points: { size: -1 } }, /points\.size/],
      [{ ...style, points: { show: 3 } }, /points\.show/],
      [{ ...style, points: [] }, /points must/],
      [{ ...style, points: { extra: undefined } }, /points accepts/],
      [{ ...style, dash: [1, new Number(2)] }, /dash/],
      [{ ...style, fillTo: new Number(0) }, /fillTo/],
      [{ ...bar, barWidthX: new Number(0.5) }, /barWidthX/],
      [{ ...bar, barWidthX: 0 }, /barWidthX/],
      [{ ...bar, dash: undefined }, /dash/],
      [{ ...bar, points: { size: undefined } }, /points\.size/],
      [{ ...bar, points: { space: undefined } }, /points\.space/],
    ];
    for (const [bad, pattern] of cases) {
      for (const transform of [
        () => [style],
        series => series.slice(1),
        ([original]) => {
          for (const key of Object.keys(original)) delete original[key];
          return [Object.assign(original, style)];
        },
      ]) {
        const before = stringify.mock.callCount();
        withSeriesJSON(transform, () => {
          assert.throws(() => renderer.prepare({ ...config, series: [bad, style] }, candidate), pattern);
        });
        assert.equal(stringify.mock.callCount() - before, 1);
      }
      withSeriesJSON(() => [bad], () => {
        assert.throws(() => renderer.prepare(config, candidate));
      });
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(barFrame(renderer, canvas), hidden);
    }
    for (const series of [[style, bar], [bar, style]]) {
      const invalid = series.map(item => item === bar ? { ...bar, points: undefined } : item);
      withSeriesJSON(() => [style], () => {
        assert.throws(() => renderer.prepare({ ...config, series: invalid }, candidate), /Mixed bars/);
      });
    }
    for (const key of ['size', 'show']) {
      let reads = 0;
      const before = stringify.mock.callCount();
      withSeriesJSON(([line]) => [{ ...line, points: { get [key]() { reads++; return undefined; } } }], () => {
        assert.throws(() => renderer.prepare(config, candidate), new RegExp('points[.]' + key));
      });
      assert.equal(stringify.mock.callCount() - before, 1);
      assert.equal(reads, 2); // Serialization and raw validation.
    }
    for (const [item, key, value, pattern] of [
      [{ ...style, points: {} }, 'size', 2, /points\.size/],
      [{ ...style, points: {} }, 'show', true, /points\.show/],
      [{ ...style, points: {} }, 'space', 0, /points\.space/],
      [{ ...style, dash: [1, 2] }, '0', 1, /dash/],
      [{ ...style }, 'fillTo', 0, /fillTo/],
      [{ ...bar }, 'barWidthX', 0.5, /barWidthX/],
    ]) {
      let reads = 0, conversions = 0;
      const before = stringify.mock.callCount();
      withSeriesJSON(() => {
        Object.defineProperty(item.points ?? item.dash ?? item, key, {
          enumerable: true,
          get() {
            reads++;
            return { toJSON() { conversions++; return value; } };
          },
        });
        return [item];
      }, () => assert.throws(() => renderer.prepare(config, candidate), pattern));
      assert.equal(stringify.mock.callCount() - before, 1);
      assert.equal(conversions, 1);
      assert.equal(reads, 2);
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(barFrame(renderer, canvas), hidden);
    }
    for (const drop of [true, false]) {
      let reads = 0;
      const invalidLine = { ...style, points: { get space() { reads++; return []; } } };
      const series = drop ? [invalidLine, ...config.series] : [invalidLine];
      const before = stringify.mock.callCount();
      withSeriesJSON(([line, ...rest]) => drop ? rest : [{ ...line, points: { space: 0 } }], () => {
        assert.throws(() => renderer.prepare({ ...config, series }, candidate), /points\.space/);
      });
      assert.equal(stringify.mock.callCount() - before, 1);
      assert.equal(reads, 1);
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
      assert.deepEqual(barFrame(renderer, canvas), hidden);
    }
    stringify.mock.restore();

    withSeriesJSON(series => series, () => {
      const line = { ...style, points: { space: [] } };
      assert.throws(() => renderer.prepare({ ...config, series: [line] }, candidate), /points\.space/);
    }, true);
    assert.equal(candidate.allocations, 0);
    assert.deepEqual(barFrame(renderer, canvas), hidden);
    for (const space of [new Number(-0), undefined]) {
      withSeriesJSON(([line]) => [{ ...line, points: { ...line.points, space } }], () => {
        assert.throws(() => renderer.prepare(config, candidate), /points\.space/);
      });
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
      assert.deepEqual(barFrame(renderer, canvas), hidden);
    }
    renderer.create();
    operations.forEach((_, i) => renderer.apply(i));
    renderer.draw();
    assert.deepEqual(barFrame(renderer, canvas), prepared);
  });

  test(`${target}: crossing Auto Y is opt-in and tracks replacement data and visibility`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const x = [0, 25, 50, 75, 100];
    const view = [25, 75];
    const style = { color: '#005adc', width: 2 };
    const values = [1000, null, undefined, null, 2000];
    const rows = [values, [1000, 10, null, 20, 2000]];
    const next = { ...config, series: [{ ...style, spanGaps: true }, style], operations: [] };
    const range = () => renderer.viewRanges().y_range;
    const padded = (min, max) => renderer.range({ min, max, padding: 0.1, zeroAffinity: true });
    for (const options of [{}, { autoYFromCrossingSegments: false }, { autoYFromCrossingSegments: true }]) {
      renderer.prepare({ ...next, ...options }, canvas);
      renderer.create();
      assert.equal(renderer.setData([0, 100], [[1000, 2000], [null, null]]), true);
      assert.equal(renderer.setView(view, null), true);
      assert.deepEqual(range(), options.autoYFromCrossingSegments ? { min: 900, max: 2100 } : { min: 0, max: 100 });
      assert.equal(renderer.nearestXSample(0), null);
      assert.deepEqual(renderer.sampleAt(0), [0, [1000, null]]);
      assert.deepEqual(renderer.sampleAt(1), [100, [2000, null]]);
      assert.equal(renderer.sampleAt(2), null);
    }

    assert.equal(renderer.setData(x, rows, { preserveView: true }), true);
    assert.deepEqual(range(), padded(10, 20));
    assert.equal(renderer.setSeriesVisible(1, false), true);
    assert.deepEqual(range(), padded(1000, 2000));
    assert.deepEqual(renderer.nearestXSample(renderer.xValToPos(50)), [2, 50]);
    assert.deepEqual(renderer.sampleAt(1), [25, [null, 10]]);
    assert.deepEqual(renderer.sampleAt(2), [50, [undefined, null]]);
    assert.equal(renderer.setData(x, [values.map(y => y == null ? y : -y), rows[1]], { preserveView: true }), true);
    assert.deepEqual(range(), padded(-2000, -1000));
    assert.equal(renderer.setSeriesVisible(0, false), true);
    assert.deepEqual(range(), { min: 0, max: 100 });
    assert.equal(renderer.setSeriesVisible(1, true), true);
    assert.deepEqual(range(), padded(10, 20));
    renderer.destroy();
  });

  for (const name of ['autoYFromCrossingSegments', 'hideOverlappingXLabels']) {
    test(`${target}: prepare requires a boolean ${name} when present`, async t => {
      const { renderer, canvas, config } = await setup(t, target);
      const candidate = new Canvas();
      const before = renderer.layout();
      const pixels = canvas.pixels;
      for (const value of [null, undefined, 0, 1, 'true', [], {}, new Boolean(true)]) {
        assert.throws(() => renderer.prepare({ ...config, [name]: value }, candidate), TypeError);
        assert.equal(candidate.allocations, 0);
        assert.deepEqual(renderer.layout(), before);
        assert.equal(canvas.pixels, pixels);
      }
      renderer.destroy();
    });
  }

  test(`${target}: UTC X labels follow generated ticks across views and live sizes`, async t => {
    mockBridgeFetch(t, target);
    const fixture = JSON.parse(readFileSync(asset('/fixtures/x-label-overlap.json')));
    const canvas = new Canvas();
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const render = (mode, { view, width = 360, dpr = 1, thin = true } = {}) => {
      const format = mode === undefined ? {} : { xLabelFormat: mode };
      renderer.prepare({ ...fixture, ...format, width, dpr, hideOverlappingXLabels: thin }, canvas);
      renderer.create();
      fixture.operations.forEach((_, i) => renderer.apply(i));
      if (view) assert.equal(renderer.setView(view, [0, 4]), true);
      renderer.draw();
      return {
        layout: renderer.layout(), pixels: canvas.pixels,
        sample: renderer.sampleAt(2), nearest: renderer.nearestXSample(renderer.xValToPos(1700000002)),
      };
    };
    const labels = frame => frame.layout.x_ticks.map(tick => tick.label);
    const numeric = render(undefined);
    assert.deepEqual(render('numeric'), numeric);
    const utc = render('utcUnixSeconds');
    assert.deepEqual(labels(utc), ['22:13:20', '22:13:21', '22:13:22', '22:13:23', '22:13:24']);
    assert.deepEqual(utc.layout.x_ticks.map(tick => tick.position), [63, 123, 183, 243, 303]);
    assert.deepEqual({
      ...utc.layout,
      x_ticks: utc.layout.x_ticks.map((tick, i) => ({ ...tick, label: numeric.layout.x_ticks[i].label })),
    }, numeric.layout);
    assert.deepEqual([utc.sample, utc.nearest], [numeric.sample, numeric.nearest]);
    const split = 161 * 360 * 4;
    assert.ok(utc.pixels.subarray(0, split).equals(numeric.pixels.subarray(0, split)));
    assert.ok(!utc.pixels.subarray(split).equals(numeric.pixels.subarray(split)));
    assert.ok(utc.pixels.equals(render('utcUnixSeconds', { thin: false }).pixels));

    // Resize the same view from integer to fractional ticks and back, including a live DPR change.
    const midnight = render('utcUnixSeconds', { view: [-2, 2] });
    assert.deepEqual(labels(midnight), ['23:59:58', '23:59:59', '00:00:00', '00:00:01', '00:00:02']);
    assert.equal(renderer.setSize(640, 200, 2), true);
    renderer.draw();
    const wide = { layout: renderer.layout(), pixels: canvas.pixels };
    assert.ok(wide.layout.x_ticks.some(tick => !Number.isInteger(tick.value)));
    assert.equal(renderer.setSize(360, 200, 1.25), true);
    assert.deepEqual(labels({ layout: renderer.layout() }), labels(midnight));
    const wideNumeric = render('numeric', { view: [-2, 2], width: 640, dpr: 2 });
    assert.deepEqual(wide, { layout: wideNumeric.layout, pixels: wideNumeric.pixels });

    for (const view of [
      [1700000000, 1700000001], [1700000000.25, 1700000000.75], [0, 86400], [0, 86401],
      [Number.MAX_SAFE_INTEGER - 5, Number.MAX_SAFE_INTEGER + 2],
    ]) {
      assert.deepEqual(render('utcUnixSeconds', { view }), render('numeric', { view }), JSON.stringify(view));
    }
    for (const min of [-43199.999999999985, -43199.99999999999, -43200, -43200.00000000001]) {
      const view = [min, 43200];
      const frame = render('utcUnixSeconds', { view });
      const baseline = render('numeric', { view });
      assert.deepEqual(frame.layout.x_range, { min, max: 43200 });
      assert.deepEqual(frame.layout.x_ticks.map(tick => tick.value), [-40000, -20000, 0, 20000, 40000]);
      if (min > -43200) {
        assert.deepEqual(labels(frame), ['12:53:20', '18:26:40', '00:00:00', '05:33:20', '11:06:40'], String(min));
        assert.ok(frame.pixels.subarray(0, split).equals(baseline.pixels.subarray(0, split)));
        assert.ok(!frame.pixels.subarray(split).equals(baseline.pixels.subarray(split)));
      } else {
        assert.deepEqual(labels(frame), ['-40,000', '-20,000', '0', '20,000', '40,000'], String(min));
        assert.deepEqual(frame, baseline, String(min));
      }
    }
    for (const view of [[-86402, -86398], [1700000000, 1700000004]]) {
      const frame = render('utcUnixSeconds', { view });
      assert.ok(frame.layout.x_ticks.length >= 3);
      for (const { value, label } of frame.layout.x_ticks) {
        assert.equal(label, new Date(value * 1000).toISOString().slice(11, 19));
      }
    }
    for (const [value, view, label] of [
      [-Number.MAX_SAFE_INTEGER, [-Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER + 4], '16:23:29'],
      [Number.MAX_SAFE_INTEGER, [Number.MAX_SAFE_INTEGER - 4, Number.MAX_SAFE_INTEGER], '07:36:31'],
    ]) {
      const frame = render('utcUnixSeconds', { view });
      assert.equal(frame.layout.x_ticks.find(tick => tick.value === value)?.label, label);
    }

    const candidate = new Canvas();
    const before = renderer.layout();
    const pixels = canvas.pixels;
    for (const xLabelFormat of [null, undefined, true, 1, 'UTC', [], {}, new String('numeric')]) {
      assert.throws(() => renderer.prepare({ ...fixture, xLabelFormat }, candidate), {
        name: 'TypeError', message: /xLabelFormat/,
      });
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(renderer.layout(), before);
      assert.equal(canvas.pixels, pixels);
    }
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

  test(`${target}: fill preparation is strict and atomic`, async t => {
    const { renderer, canvas, config } = await setup(t, target);
    const before = renderer.layout();
    const pixels = canvas.pixels;
    const candidate = new Canvas();
    const dimensions = candidate.dimensions();
    const invalidStyles = [
      ...[undefined, null, true, 1, {}, [], new String('red'), '', 'invalid', '#abcdz']
        .map(fill => ({ fill })),
      { fill: 'invalid', pathStyle: 'stepAfter' },
      { fill: undefined, pathStyle: 'stepBefore' },
      { fill: '#abc', pathStyle: 'bars' },
    ];
    const withStyle = style => ({
      ...config, series: config.series.map((series, i) => i === 0 ? style : series),
    });
    for (const invalid of invalidStyles) {
      assert.throws(() => renderer.prepare(withStyle({ ...config.series[0], ...invalid }), candidate));
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(candidate.dimensions(), dimensions);
      assert.deepEqual(renderer.layout(), before);
      assert.equal(canvas.pixels, pixels);
    }
    // A failed attempt also leaves the prepared configuration available.
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);

    const inherited = Object.assign(Object.create({ fill: undefined }), config.series[0]);
    renderer.prepare(withStyle(inherited), canvas);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    assert.deepEqual(canvas.pixels, pixels);

    const outer = {
      ...config.series[0],
      get fill() {
        renderer.prepare(config, canvas);
        renderer.create();
        renderer.apply(0);
        renderer.draw();
        return undefined;
      },
    };
    renderer.prepare(withStyle(outer), candidate);
    assert.equal(candidate.allocations, 0);
    assert.deepEqual(renderer.layout(), before);
    assert.deepEqual(canvas.pixels, pixels);
  });

  test(`${target}: fillTo validates line options and keeps bar metadata inert`, async t => {
    const x = [0, 1, 2];
    const line = { color: '#005adc', width: 0, fill: '#11c6d277', fillTo: 50 };
    const operations = [
      { kind: 'data', x, series: [[40, 60, 40]] },
      { kind: 'view', x: [0, 2], y: [0, 100] },
    ];
    const { renderer, canvas, config } = await setup(t, target, { series: [line], operations });
    const withStyle = style => ({ ...config, series: [style] });
    function drawPrepared() {
      renderer.create();
      operations.forEach((_, i) => renderer.apply(i));
      renderer.draw();
      return [renderer.layout(), canvas.dimensions(), canvas.pixels];
    }

    const active = drawPrepared();
    assert.notDeepEqual(drawPreparedAfter(withStyle({ ...line, fillTo: 0 }))[2], active[2]);
    assert.deepEqual(drawPreparedAfter(config), active);
    const candidate = new Canvas();
    for (const pathStyle of ['linear', 'stepAfter', 'stepBefore']) {
      for (const width of [0, 2]) {
        for (const fillTo of [undefined, null, '50', true, new Boolean(false), new Number(50), NaN, Infinity, -Infinity]) {
          const invalid = withStyle({ color: line.color, width, pathStyle, fillTo });
          assert.throws(() => renderer.prepare(invalid, candidate), `${pathStyle} width ${width}: ${fillTo}`);
        }
      }
    }
    assert.deepEqual([renderer.layout(), canvas.dimensions(), canvas.pixels], active);
    assert.equal(candidate.allocations, 0);
    assert.deepEqual(drawPrepared(), active);

    const bar = { color: line.color, width: 2, pathStyle: 'bars', barWidthX: 0.5 };
    const bars = drawPreparedAfter(withStyle(bar));
    for (const pathStyle of ['bars', new String('bars')]) {
      for (const fillTo of [undefined, null, '50', new Boolean(true), new Number(50), 50]) {
        assert.deepEqual(drawPreparedAfter(withStyle({ ...bar, pathStyle, fillTo })), bars);
      }
      assert.throws(() => renderer.prepare(withStyle({ ...bar, pathStyle, fillTo: Infinity }), candidate),
        /Chart configuration numbers must be finite/);
      assert.deepEqual(drawPrepared(), bars);
    }

    function drawPreparedAfter(next) {
      renderer.prepare(next, canvas);
      return drawPrepared();
    }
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

for (const target of ['js', 'wasm-gc']) {
  test(`${target}: series visibility is strict, persistent and atomic`, async t => {
    const x = [0, 1, 1, 2, 3, 4];
    const samples = [[900, 0, null, { kind: 'undefined' }, 10, 900], [100, 200, 210, 250, 300, 400]];
    const data = { kind: 'data', x, series: samples };
    const autoY = { kind: 'view', x: [1, 3], y: null };
    const explicit = { ...autoY, y: [-10, 500] };
    const { renderer, canvas, config } = await setup(t, target, {
      series: cases[1].series, operations: [data, autoY, explicit, resize],
    });
    const peer = await loadRenderer(target, font);
    assert.equal(peer.setSeriesVisible(1, false), false);
    const peerCanvas = new Canvas();
    peer.prepare(config, peerCanvas);
    assert.equal(peer.setSeriesVisible(1, false), false);
    peer.create();
    peer.apply(0);
    peer.draw();
    const peerLayout = peer.layout();
    const peerPixels = peerCanvas.pixels;

    renderer.apply(2);
    renderer.draw();
    const before = renderer.layout();
    const pixels = canvas.pixels;
    const dimensions = canvas.dimensions();
    const allocations = canvas.allocations;
    let coercions = 0;
    const trap = { valueOf() { coercions++; return 1; } };
    for (const args of [[-1, false], [2, false], [1.5, false], [NaN, false], [Infinity, false],
      [2 ** 31, false], [2 ** 32 + 1, false], [1n, false], ['1', false], [trap, false],
      [1], [1, 0], [1, null], [1, 'false'], [1, new Boolean(false)], [1, trap], [1, true]]) {
      assert.equal(renderer.setSeriesVisible(...args), false);
    }
    assert.equal(coercions, 0);
    assert.deepEqual(renderer.layout(), before);
    assert.equal(renderer.setSeriesVisible(1, false), true);
    assert.equal(renderer.setSeriesVisible(1, false), false);
    assert.deepEqual(renderer.layout(), { ...before, paths: [before.paths[0], []] });
    assert.deepEqual(canvas.dimensions(), dimensions);
    assert.equal(canvas.allocations, allocations);
    assert.equal(canvas.pixels, pixels);
    renderer.draw();
    assert.notDeepEqual(canvas.pixels, pixels);

    renderer.apply(1);
    assert.deepEqual(renderer.layout().y_range, renderer.range({ min: 0, max: 10, padding: 0.1, zeroAffinity: true }));
    assert.equal(renderer.setSeriesVisible(0, false), true);
    assert.deepEqual(renderer.layout().paths, [[], []]);
    assert.deepEqual(renderer.layout().x_range, { min: 1, max: 3 });
    assert.deepEqual(renderer.layout().y_range, { min: 0, max: 100 });
    assert.deepEqual(renderer.sampleAt(1), [1, [0, 200]]);
    assert.deepEqual(renderer.sampleAt(2), [1, [null, 210]]);
    assert.deepEqual(renderer.sampleAt(3), [2, [undefined, 250]]);
    assert.deepEqual(renderer.nearestXSample(0), [1, 1]);

    assert.equal(renderer.setSeriesVisible(0, true), true);
    const extreme = [-1.7e308, -1.7e308, 0, 0, 1.7e308, 1.7e308];
    const next = [[80, 0, null, undefined, 15, 90], extreme];
    assert.equal(renderer.setData(x, next, { preserveView: true }), true);
    assert.deepEqual(renderer.layout().x_range, { min: 1, max: 3 });
    assert.equal(renderer.setData(x, next), true);
    assert.deepEqual(renderer.layout().x_range, { min: 0, max: 4 });
    assert.equal(renderer.setSize(325.5, 201.25), true);
    renderer.apply(3);
    renderer.draw();
    const accepted = renderer.layout();
    const drawn = canvas.pixels;
    const size = canvas.dimensions();
    const allocated = canvas.allocations;
    assert.equal(renderer.setSeriesVisible(1, true), false);
    assert.equal(renderer.setSeriesVisible(1, false), false);
    assert.deepEqual(renderer.layout(), accepted);
    assert.deepEqual(renderer.sampleAt(1), [1, [0, -1.7e308]]);
    assert.deepEqual(canvas.dimensions(), size);
    assert.equal(canvas.allocations, allocated);
    assert.equal(canvas.pixels, drawn);
    renderer.draw();
    assert.deepEqual(canvas.pixels, drawn);

    renderer.apply(0);
    assert.deepEqual(renderer.layout().paths[1], []);
    renderer.create();
    renderer.apply(0);
    assert.ok(renderer.layout().paths[1].length);
    assert.equal(renderer.setSeriesVisible(1, false), true);
    renderer.prepare(config, canvas);
    assert.equal(renderer.setSeriesVisible(1, true), false);
    renderer.create();
    renderer.apply(0);
    assert.ok(renderer.layout().paths[1].length);
    assert.deepEqual(peer.layout(), peerLayout);
    assert.equal(peerCanvas.pixels, peerPixels);
  });
}

function barFrame(renderer, canvas) {
  return { layout: renderer.layout(), ranges: renderer.viewRanges(), sample: renderer.sampleAt(0),
    pixels: canvas.pixels, dimensions: canvas.dimensions() };
}

for (const target of ['js', 'wasm-gc']) {
  test(`${target}: mixed bar prepare validates both declaration orders before allocation`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
    const line = { color: '#dc3000', width: 3 };
    for (const reverse of [false, true]) {
      const ordered = (bars, lines) => reverse ? [lines, bars] : [bars, lines];
      const config = chartConfig({
        series: ordered(bar, line),
        operations: [{ kind: 'data', x: [1, 2, 3, 4], series: ordered([4, 9, 12, 6], [8, 8, 8, 8]) }],
      });
      const canvas = new Canvas();
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.draw();
      const prepared = barFrame(renderer, canvas);
      assert.deepEqual(prepared.layout.paths[reverse ? 1 : 0], []);
      assert.ok(prepared.layout.paths[reverse ? 0 : 1].length);
      assert.equal(renderer.setView([1.1, 3.3], [0, 10]), true);
      renderer.draw();
      const active = barFrame(renderer, canvas);
      const invalid = [
        { ...config, series: [bar, bar] },
        { ...config, series: ordered(bar, { ...line, pathStyle: 'stepAfter', barWidthX: .6 }) },
        { ...config, series: ordered(bar, { ...line, scale: 'y2' }) },
        { ...config, series: ordered(bar, { ...line, points: { show: true, radius: 22 } }) },
        { ...config, series: ordered(bar, { ...line, points: new Boolean(true) }) },
        { ...config, series: ordered(bar, { ...line, fillTo: new Number(8) }) },
        ...[{ dash: [6, 4] }, { fillTo: 10 }, { fill: 22 }, { stacked: true },
          { barWidthX: new Number(.6) }, { points: undefined }, { points: { space: 0 } }].map(option =>
          ({ ...config, series: ordered({ ...bar, ...option }, line) })),
        { ...config, operations: [...config.operations, {
          kind: 'data', x: [1, 1.5], series: [[1, null], [8, 8]],
        }] },
      ];
      const candidate = new Canvas();
      for (const bad of invalid) {
        assert.throws(() => renderer.prepare(bad, candidate));
        assert.equal(candidate.allocations, 0);
        assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
        renderer.draw();
        assert.deepEqual(barFrame(renderer, canvas), active);
      }
      renderer.create();
      renderer.apply(0);
      renderer.draw();
      assert.deepEqual(barFrame(renderer, canvas), prepared);
    }
  });

  test(`${target}: one bar at any index with two lines preserves sparse rows and rejects overlaps`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const axis = { ...xAxis, show: false };
    const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
    const step = { color: '#dc3000', width: 3, pathStyle: 'stepAfter' };
    const forecast = { color: '#008000', width: 3, pathStyle: 'linear' };
    const x = [1, 2, 3, 4];
    const sparseX = [1, 2, 2.2, 3, 4];
    for (const order of [[0, 1, 2], [1, 0, 2], [1, 2, 0]]) {
      const barIndex = order.indexOf(0);
      const stepIndex = order.indexOf(1);
      const forecastIndex = order.indexOf(2);
      const ordered = values => order.map(i => values[i]);
      const config = chartConfig({
        width: 400, height: 200, xAxis: axis, yAxis: axis,
        series: ordered([bar, step, forecast]),
        operations: [
          { kind: 'data', x, series: ordered([[4, 9, 12, 6], [8, 8, 10, 10], [3, 4, 5, 6]]) },
          { kind: 'view', x: [.5, 4.5], y: [0, 14] },
        ],
      });
      const canvas = new Canvas();
      renderer.prepare(config, canvas);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      const prepared = barFrame(renderer, canvas);
      assert.deepEqual(prepared.layout.paths.map(paths => paths.length), ordered([0, 1, 1]));
      assert.deepEqual(renderer.nearestSeriesSample(barIndex, renderer.xValToPos(3), 0), [2, 3, 12]);
      assert.deepEqual(renderer.nearestSeriesSample(forecastIndex, renderer.xValToPos(3), 0), [2, 3, 5]);

      const sparse = ordered([[4, 9, undefined, 12, 6], [8, 8, undefined, 10, 10], [3, 4, 20, 5, 6]]);
      assert.equal(renderer.setData(sparseX, sparse, { preserveView: true }), true);
      const extraPosition = renderer.xValToPos(2.2);
      assert.deepEqual(renderer.sampleAt(2), [2.2, ordered([undefined, undefined, 20])]);
      assert.deepEqual(renderer.nearestXSample(extraPosition), [2, 2.2]);
      assert.equal(renderer.nearestSeriesSample(barIndex, extraPosition, 0), null);
      assert.deepEqual(renderer.nearestSeriesSample(forecastIndex, extraPosition, 0), [2, 2.2, 20]);
      assert.deepEqual(renderer.nearestSeriesSample(barIndex, renderer.xValToPos(3), 0), [3, 3, 12]);
      assert.deepEqual(renderer.nearestSeriesSample(forecastIndex, renderer.xValToPos(3), 0), [3, 3, 5]);

      assert.equal(renderer.setView([2.1, 2.6], null), true);
      let yRange = renderer.viewRanges().y_range;
      assert.ok(yRange.min <= 0 && yRange.max >= 20);
      assert.equal(renderer.setSeriesVisible(forecastIndex, false), true);
      assert.equal(renderer.setSeriesVisible(stepIndex, false), true);
      yRange = renderer.viewRanges().y_range;
      assert.ok(yRange.min <= 0 && yRange.max >= 9 && yRange.max < 20);
      renderer.draw();
      const { plot } = renderer.layout();
      const col = Math.floor(plot.left + (2.2 - 2.1) / .5 * plot.width);
      const row = Math.floor(plot.top + (yRange.max - 4) / (yRange.max - yRange.min) * plot.height);
      const offset = (row * canvas.width + col) * 4;
      assert.deepEqual([...canvas.pixels.subarray(offset, offset + 4)], [20, 113, 218, 255]);
      assert.equal(renderer.setSeriesVisible(barIndex, false), true);
      assert.equal(renderer.setSeriesVisible(forecastIndex, true), true);
      assert.deepEqual(renderer.viewRanges().y_range,
        renderer.range({ min: 20, max: 20, padding: .1, zeroAffinity: true }));
      assert.equal(renderer.setSeriesVisible(barIndex, true), true);
      renderer.draw();

      const active = barFrame(renderer, canvas);
      const invalid = sparse.map(values => values.slice());
      invalid[barIndex][2] = null;
      assert.equal(renderer.setData(sparseX, invalid, { preserveView: true }), false);
      const candidate = new Canvas();
      assert.throws(() => renderer.prepare({ ...config, series: ordered([bar, step, bar]) }, candidate));
      assert.equal(candidate.allocations, 0);
      renderer.draw();
      assert.deepEqual(barFrame(renderer, canvas), active);
      assert.deepEqual(renderer.sampleAt(2), [2.2, ordered([undefined, undefined, 20])]);
      assert.deepEqual(renderer.nearestSeriesSample(forecastIndex, renderer.xValToPos(2.2), 0), [2, 2.2, 20]);
      renderer.create();
      renderer.apply(0);
      renderer.apply(1);
      renderer.draw();
      assert.deepEqual(barFrame(renderer, canvas), prepared);
    }
  });

  test(`${target}: mixed stepped target renders and zooms in both declaration orders`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const canvas = new Canvas();
    const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
    const bars = [4, 9, 7, 6], targets = [3, 3, 8, 8];
    const red = [220, 48, 0, 255], blue = [20, 113, 218, 255], white = [255, 255, 255, 255];
    function activate(series, samples) {
      renderer.prepare(chartConfig({
        width: 400, height: 200, dpr: 1,
        xAxis: { ...xAxis, show: false }, yAxis: { ...yAxis, show: false },
        autoYFromCrossingSegments: true,
        series, operations: [{ kind: 'data', x: [1, 2, 3, 4], series: samples }],
      }), canvas);
      renderer.create();
      renderer.apply(0);
      assert.equal(renderer.setView([.5, 4.5], [0, 12]), true);
      renderer.draw();
      return canvas.pixels;
    }
    function rgba(x, y) {
      const { left, top, height } = renderer.plotBox();
      const col = Math.floor(left + renderer.xValToPos(x));
      const row = Math.floor(top + height * (1 - y / 12));
      const offset = (row * canvas.width + col) * 4;
      return [...canvas.pixels.subarray(offset, offset + 4)];
    }
    const barPixels = activate([bar], [bars]);
    for (const [pathStyle, plateau] of [['stepAfter', 3], ['stepBefore', 8]]) {
      const line = { color: '#dc3000', width: 3, pathStyle };
      const linePixels = activate([line], [targets]);
      assert.equal(renderer.setView([2.4, 2.6], null), true);
      const lineRange = renderer.viewRanges().y_range;
      for (const barFirst of [true, false]) {
        const [barIndex, lineIndex] = barFirst ? [0, 1] : [1, 0];
        if (barFirst) activate([bar, line], [bars, targets]);
        else activate([line, bar], [targets, bars]);
        const { paths } = renderer.layout();
        assert.deepEqual(paths[barIndex], []);
        assert.ok(paths[lineIndex].length);
        assert.deepEqual(rgba(2.5, plateau), red);
        assert.deepEqual(rgba(2.5, 5.5), white);
        assert.deepEqual(rgba(2, 1), blue);
        assert.deepEqual(rgba(1.9, 3), barFirst ? red : blue);
        assert.equal(renderer.setSeriesVisible(barIndex, false), true);
        renderer.draw();
        assert.deepEqual(canvas.pixels, linePixels);
        assert.equal(renderer.setSeriesVisible(barIndex, true), true);
        assert.equal(renderer.setSeriesVisible(lineIndex, false), true);
        renderer.draw();
        assert.deepEqual(canvas.pixels, barPixels);
        assert.equal(renderer.setSeriesVisible(lineIndex, true), true);
        // The zoom excludes all bar bands and sample centers.
        assert.equal(renderer.setView([2.4, 2.6], null), true);
        assert.deepEqual(renderer.viewRanges().y_range, lineRange);
      }
    }
  });

  test(`${target}: mixed bar fill matches standalone with the line hidden in both orders`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const canvas = new Canvas();
    const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
    const filled = { ...bar, fill: '#369' };
    const line = { color: '#dc3000', width: 3 };
    const bars = [4, 9, 12, 6], targets = [8, 8, 8, 8];
    function activate(series, samples) {
      renderer.prepare(chartConfig({
        series, operations: [{ kind: 'data', x: [1, 2, 3, 4], series: samples }],
      }), canvas);
      renderer.create();
      renderer.apply(0);
      renderer.draw();
      return canvas.pixels;
    }
    const defaultFill = activate([bar], [bars]);
    const customFill = activate([filled], [bars]);
    assert.notDeepEqual(customFill, defaultFill);
    for (const lineIndex of [0, 1]) {
      const visible = lineIndex === 0
        ? activate([line, filled], [targets, bars])
        : activate([filled, line], [bars, targets]);
      assert.notDeepEqual(visible, customFill);
      assert.equal(renderer.setSeriesVisible(lineIndex, false), true);
      renderer.draw();
      assert.deepEqual(canvas.pixels, customFill);
    }
  });

  test(`${target}: standalone line and bar accept arrays with shadowed entries`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const line = { color: '#dc3000', width: 3 };
    const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
    for (const [style, invalidOption] of [[line, { fillTo: null }], [bar, { barWidthX: 0 }]]) {
      const config = chartConfig({
        series: [style], operations: [{ kind: 'data', x: [1, 2, 3, 4], series: [[4, 9, 12, 6]] }],
      });
      const canvas = new Canvas();
      function activate() {
        renderer.create();
        renderer.apply(0);
        renderer.draw();
        return barFrame(renderer, canvas);
      }
      renderer.prepare(config, canvas);
      const original = activate();
      renderer.prepare({ ...config, series: Object.assign([style], { entries: 2 }) }, canvas);
      assert.deepEqual(activate(), original);

      const candidate = new Canvas();
      const series = Object.assign([{ ...style, ...invalidOption }], { entries: 2 });
      assert.throws(() => renderer.prepare({ ...config, series }, candidate));
      assert.equal(candidate.allocations, 0);
      assert.deepEqual(barFrame(renderer, canvas), original);
      assert.deepEqual(activate(), original);
    }
  });

  test(`${target}: fixed-width bar domains and atomic chart updates`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const canvas = new Canvas();
    const base = barConfig(1.25);
    renderer.prepare(base, canvas);
    renderer.create();
    renderer.apply(0);

    const ranges = () => {
      const { x_range: x, y_range: y } = renderer.viewRanges();
      return [[x.min, x.max], [y.min, y.max]];
    };
    const frame = () => {
      renderer.draw();
      return { layout: renderer.layout(), pixels: canvas.pixels, dimensions: canvas.dimensions(),
        samples: [0, 1, 2, 3, 4].map(index => renderer.sampleAt(index)) };
    };
    assert.deepEqual(ranges(), [[-.5, 7.75], [-4.8, 4.8]]);
    assert.deepEqual(frame().samples, [[0, [4]], [1.25, [0]], [3, [null]], [5, [-4]], [7.25, [undefined]]]);
    assert.deepEqual(renderer.layout().paths, [[]]);

    assert.equal(renderer.setView([.27, .5], null), true);
    assert.deepEqual(ranges(), [[.27, .5], [0, 4.4]]);
    assert.equal(renderer.setView([.5, .75], null), true);
    assert.deepEqual(ranges(), [[.5, .75], [0, 100]], 'touching a viewport boundary has zero area');
    assert.equal(renderer.setView([.27, .5], null), true);
    assert.equal(renderer.setData([0, 1.25, 5], [[2, 0, -40]], { preserveView: true }), true);
    assert.deepEqual(ranges(), [[.27, .5], [0, 2.2]]);
    assert.equal(renderer.setSeriesVisible(0, false), true);
    assert.deepEqual(ranges(), [[.27, .5], [0, 100]]);
    assert.deepEqual(renderer.sampleAt(0), [0, [2]]);
    assert.equal(renderer.setSeriesVisible(0, true), true);
    assert.deepEqual(ranges(), [[.27, .5], [0, 2.2]]);
    assert.equal(renderer.setView([.27, .5], [-1, 3]), true);
    assert.equal(renderer.setData([0, 1.25, 5], [[3, null, -4]], { preserveView: true }), true);
    assert.deepEqual(ranges(), [[.27, .5], [-1, 3]]);
    const visible = frame();
    assert.equal(renderer.setSeriesVisible(0, false), true);
    const hidden = frame();
    assert.deepEqual(hidden.layout, visible.layout);
    assert.notDeepEqual(hidden.pixels, visible.pixels);
    assert.equal(renderer.setSeriesVisible(0, true), true);
    assert.deepEqual(frame(), visible);
    assert.equal(renderer.setSize(352, 224, 2), true);
    assert.deepEqual(ranges(), [[.27, .5], [-1, 3]]);
    assert.deepEqual(canvas.dimensions(), [704, 448, '352px', '224px']);
    const accepted = frame();

    for (const x of [[0, .75], [0, 0], [2 ** 53], [1e308], [1, 0]]) {
      assert.equal(renderer.setData(x, [x.map(() => 1)], { preserveView: true }), false, String(x));
      assert.deepEqual(frame(), accepted);
    }
    assert.equal(renderer.setView([2, 2], null), false);
    assert.equal(renderer.setSize(20, 20), false);
    assert.deepEqual(frame(), accepted);

    const other = new Canvas();
    const badWidths = [undefined, null, 0, -1, NaN, Infinity, '1', new Number(1), Number.MIN_VALUE];
    for (const config of [
      ...badWidths.map(barWidthX => ({ ...base, series: [{ ...base.series[0], barWidthX }] })),
      { ...base, series: [{ ...base.series[0], width: 0 }] },
      { ...base, series: [{ ...base.series[0], pathStyle: new String('bars'), barWidthX: new Number(1) }] },
      { ...base, series: [...base.series, ...base.series] },
      { ...base, operations: [...base.operations, { kind: 'data', x: [0, .75], series: [[5, null]] }] },
      { ...base, operations: [...base.operations, { kind: 'resize', width: 20, height: 20 }] },
    ]) {
      assert.throws(() => renderer.prepare(config, other));
      assert.deepEqual(other.dimensions(), [300, 150, undefined, undefined]);
      assert.deepEqual(frame(), accepted);
    }
    assert.equal(renderer.setData([0, 1], [[-2, -4]]), true);
    assert.deepEqual(ranges(), [[-.5, 1.5], [-4.4, 0]]);
  });

  test(`${target}: late scripted bar overlap rejects before ImageData allocation`, async t => {
    const { renderer, canvas } = await setup(t, target, barConfig(1, [10], [9]));
    t.after(() => renderer.destroy());
    const prepared = barFrame(renderer, canvas);
    assert.equal(renderer.setView([9, 11], [0, 12]), true);
    renderer.draw();
    const active = barFrame(renderer, canvas);
    const candidate = new Canvas();
    candidate.pixels = Buffer.from([1, 2, 3, 4]);
    const candidateDimensions = candidate.dimensions();
    const candidatePixels = candidate.pixels;
    const invalid = { ...barConfig(1, [20], [3]), width: 2048, height: 2048 };
    invalid.operations.push(
      { kind: 'data', x: [30, 32], series: [[4, 5]] },
      { kind: 'data', x: [40, 40.75], series: [[6, 7]] },
    );

    assert.throws(() => renderer.prepare(invalid, candidate));
    assert.equal(candidate.allocations, 0);
    assert.deepEqual(candidate.dimensions(), candidateDimensions);
    assert.equal(candidate.pixels, candidatePixels);
    assert.deepEqual(barFrame(renderer, canvas), active);
    renderer.draw();
    assert.deepEqual(barFrame(renderer, canvas), active);

    renderer.create();
    renderer.apply(0);
    renderer.draw();
    assert.deepEqual(barFrame(renderer, canvas), prepared);

    renderer.prepare(barConfig(1, [20], [3]), candidate);
    assert.equal(candidate.allocations, 1);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    assert.deepEqual(renderer.sampleAt(0), [20, [3]]);
  });

  test(`${target}: scripted bars backing caps preserve active and prepared charts`, async t => {
    mockBridgeFetch(t, target);
    const renderer = await loadRenderer(target, font);
    t.after(() => renderer.destroy());
    const active = new Canvas();
    const candidate = new Canvas();
    const base = barConfig(1, [10], [9]);
    base.operations.push({ kind: 'resize', width: 16385, height: 100 });
    renderer.prepare(base, active);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    const snapshot = () => ({ layout: renderer.layout(), sample: renderer.sampleAt(0),
      pixels: active.pixels, dimensions: active.dimensions() });
    const accepted = snapshot();

    const invalid = barConfig(1, [0], [1]);
    invalid.operations.push({ kind: 'resize', width: 32769, height: 100 });
    for (const canvas of [active, candidate]) {
      assert.throws(() => renderer.prepare(invalid, canvas), RangeError);
      assert.deepEqual(snapshot(), accepted);
      renderer.draw();
      assert.deepEqual(snapshot(), accepted);
    }
    assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    assert.deepEqual(snapshot(), accepted);

    assert.equal(renderer.setSize(base.width, base.height, 2), true);
    renderer.draw();
    const changedDpr = snapshot();
    assert.throws(() => renderer.apply(1), RangeError);
    assert.deepEqual(snapshot(), changedDpr);
  });
}

function withDetachedBarFloor(prepare, hook) {
  const floor = Math.floor;
  const stackTraceLimit = Error.stackTraceLimit;
  try {
    Error.stackTraceLimit = 30;
    Math.floor = value => {
      // Ignore other Math.floor calls and hook the generated JS bridge's validation.
      if (/validate__prepared__bars\b.*\/bridge\.js:/.test(new Error().stack)) {
        Math.floor = floor;
        hook();
      }
      return floor(value);
    };
    prepare();
  } finally {
    Math.floor = floor;
    Error.stackTraceLimit = stackTraceLimit;
  }
}

test('js: throwing detached bars validation preserves active and prepared charts', async t => {
  const { renderer, canvas } = await setup(t, 'js', barConfig(1, [10], [9]));
  t.after(() => renderer.destroy());
  const prepared = barFrame(renderer, canvas);
  assert.equal(renderer.setView([9, 11], [0, 12]), true);
  renderer.draw();
  const active = barFrame(renderer, canvas);
  const candidate = new Canvas();
  const failure = new Error('Injected detached validation failure');

  assert.throws(() => withDetachedBarFloor(
    () => renderer.prepare(barConfig(1, [0], [1]), candidate),
    () => { throw failure; },
  ), error => error === failure);
  assert.equal(candidate.allocations, 0);
  assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
  assert.deepEqual(barFrame(renderer, canvas), active);
  renderer.draw();
  assert.deepEqual(barFrame(renderer, canvas), active);
  renderer.create();
  renderer.apply(0);
  renderer.draw();
  assert.deepEqual(barFrame(renderer, canvas), prepared);
});

for (const throws of [false, true]) {
  test(`js: reentrant detached bars validation preserves the successor${throws ? ' after throwing' : ''}`, async t => {
    const { renderer } = await setup(t, 'js', barConfig(1, [0], [1]));
    t.after(() => renderer.destroy());
    const candidate = new Canvas();
    const successor = new Canvas();
    const outer = barConfig(1, [1], [2]);
    const inner = { ...barConfig(1, [10], [9]), width: 260 };
    const failure = new Error('Injected failure after preparing the successor');
    let accepted;
    const prepare = () => withDetachedBarFloor(() => renderer.prepare(outer, candidate), () => {
      renderer.prepare(inner, successor);
      renderer.create();
      renderer.apply(0);
      renderer.draw();
      accepted = barFrame(renderer, successor);
      if (throws) throw failure;
    });
    if (throws) assert.throws(prepare, error => error === failure);
    else prepare();

    assert.deepEqual(accepted?.sample, [10, [9]], 'detached validation ran the one-shot hook');
    assert.ok(accepted.layout && accepted.pixels);
    assert.equal(candidate.allocations, 0);
    assert.deepEqual(candidate.dimensions(), [300, 150, undefined, undefined]);
    assert.deepEqual(barFrame(renderer, successor), accepted);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    assert.deepEqual(barFrame(renderer, successor), accepted);
  });
}

test('alignSeries returns owned dense columns without changing finite values or missing markers', () => {
  const x = Object.freeze([-0, 2, 4]);
  const y = Object.freeze([0, null, undefined]);
  const foreign = runInNewContext('new Float32Array([1, 4])');
  const data = alignSeries(Object.freeze([
    Object.freeze({ x, y }),
    Object.freeze({ x: foreign, y: new Int16Array([10, 40]) }),
    Object.freeze({ x: [], y: [] }),
  ]));
  assert.deepEqual(data, {
    x: [0, 1, 2, 4],
    series: [[0, undefined, null, undefined], [undefined, 10, undefined, 40], [
      undefined, undefined, undefined, undefined,
    ]],
  });
  assert.ok(Object.hasOwn(data.series[0], 1), 'missing cells must be ordinary own entries');
  data.x[0] = 42;
  data.series[1][1] = 21;
  assert.equal(foreign[0], 1);
  assert.equal(y[0], 0);
  assert.deepEqual(alignSeries([]), { x: [], series: [] });
  assert.deepEqual(alignSeries([{ x: [], y: [] }]), { x: [], series: [[]] });
});

test('alignSeries rejects malformed snapshots without calling accessors', () => {
  let accessed = 0;
  function getter() {
    accessed++;
    return 1;
  }
  const badValue = Object.defineProperty([0], 0, { get: getter });
  const badColumn = Object.defineProperty({ y: [] }, 'x', { get: getter });
  const detached = new Float64Array([1]);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  const invalid = [
    null, {}, [null], [{ x: [0], y: [] }], [{ x: [], y: [0] }],
    [{ x: [-0, 0], y: [0, 0] }], [{ x: [2, 1], y: [0, 0] }],
    [{ x: [Infinity], y: [0] }], [{ x: [0], y: [NaN] }], [{ x: ['0'], y: [0] }],
    [{ x: [0], y: ['0'] }], [{ x: [0], y: new Array(1) }],
    [{ x: [0], y: badValue }], [badColumn], new Array(1),
    [{ x: detached, y: [] }], [{ x: new BigInt64Array(0), y: [] }],
    [{ x: new DataView(new ArrayBuffer(0)), y: [] }],
  ];
  for (const input of invalid) assert.throws(() => alignSeries(input), TypeError);
  assert.equal(accessed, 0);
});

test('alignSeries counts the actual union before allocating at the dense cap', () => {
  assert.throws(() => alignSeries(Array.from({ length: 65 }, () => ({ x: [], y: [] }))), TypeError);
  const x = Float64Array.from({ length: 15_384 }, (_, i) => i);
  const y = new Float64Array(x.length);
  const inputs = new Array(64).fill({ x, y });
  const data = alignSeries(inputs);
  assert.equal(data.x.length, 15_384);
  assert.equal(data.series.at(-1).at(-1), 0);
  inputs[63] = { x: [15_384], y: [0] };
  assert.throws(() => alignSeries(inputs), RangeError);
});
