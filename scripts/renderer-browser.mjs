import assert from 'node:assert/strict';
import { compareLayout, compareRange, compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkPrepareReentry(browser, url, { xAxis, yAxis }) {
  const page = await browser.newPage();
  try {
    await page.goto(url + '/scripts/oracle.html');
    await page.evaluate(async ({ xAxis, yAxis }) => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const font = await loadFont();
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
      const createCanvas = () => document.createElement('canvas');
      const capture = canvas => [
        canvas.width, canvas.height, canvas.style.width, canvas.style.height, canvas.toDataURL(),
      ];
      const outer = {
        width: 480, height: 240, dpr: 1, xAxis, yAxis,
        series: [{ color: '#005adc', width: 2 }],
        operations: [{ kind: 'data', x: [0, 1], series: [[2, 3]] }],
      };
      const nested = {
        ...outer, width: 256, height: 160, dpr: 1.25,
        series: [{ color: '#a44900', width: 3 }],
        operations: [{ kind: 'data', x: [11, 12], series: [[42, 43]] }],
      };

      for (const [target, host, method, stopAt] of [
        ['js', TextDecoder.prototype, 'decode'],
        ['wasm-gc', TextEncoder.prototype, 'encode'],
        ['js', Number.prototype, Symbol.toPrimitive, outer.width],
        ['js', Number.prototype, Symbol.toPrimitive, outer.height],
        ['wasm-gc', Number.prototype, Symbol.toPrimitive, outer.width],
        ['wasm-gc', Number.prototype, Symbol.toPrimitive, outer.height],
      ]) {
        const descriptor = Object.getOwnPropertyDescriptor(host, method);
        const attempt = stopAt === undefined ? outer : {
          ...outer, width: new Number(outer.width), height: new Number(outer.height),
        };
        const source = stopAt === undefined ? method : `boxed ${stopAt === outer.width ? 'width' : 'height'}`;
        for (const [action, sameCanvas] of [
          ['destroy', false],
          ['prepare', true], ['prepare', false],
          ['create', true], ['create', false],
        ]) {
          const label = `${target} ${source} / ${action} / ${sameCanvas ? 'same' : 'distinct'} Canvas`;
          const renderer = await loadRenderer(target, font);
          const candidate = createCanvas();
          const successor = sameCanvas ? candidate : createCanvas();
          const old = createCanvas();
          renderer.prepare(outer, old);
          renderer.create();
          renderer.apply(0);
          renderer.draw();
          const oldFrame = capture(old);
          const candidateFrame = capture(candidate);
          const readChart = () => [renderer.layout(), renderer.sampleAt(0)];
          const oldChart = readChart();
          const startChart = () => {
            renderer.create();
            renderer.apply(0);
            renderer.draw();
          };
          let entered = false;
          let acceptedCanvases;
          let acceptedChart;
          const interrupt = () => {
            if (!entered) {
              entered = true;
              if (action === 'destroy') {
                renderer.destroy();
              } else {
                renderer.prepare(nested, successor);
                if (action === 'create') startChart();
              }
              acceptedCanvases = [capture(candidate), capture(successor)];
              acceptedChart = readChart();
            }
          };
          const defaultCoercions = [];
          Object.defineProperty(host, method, {
            ...descriptor, configurable: true,
            value(...args) {
              if (stopAt === undefined) {
                interrupt();
                return Reflect.apply(descriptor.value, this, args);
              }
              const value = this.valueOf();
              if (args[0] === 'number') return value;
              check(args[0] === 'default', `${label}: unexpected coercion hint`);
              defaultCoercions.push(value);
              if (value === stopAt) {
                check(equal(capture(candidate), candidateFrame), `${label}: Canvas changed before coercion`);
                check(equal(readChart(), oldChart), `${label}: chart committed before coercion`);
                interrupt();
              }
              return '900';
            },
          });
          try {
            renderer.prepare(attempt, candidate);
          } finally {
            if (descriptor) Object.defineProperty(host, method, descriptor);
            else delete host[method];
          }

          check(entered, `${label}: host hook did not run`);
          if (stopAt !== undefined) {
            const expected = stopAt === outer.width ? [outer.width] : [outer.width, outer.height];
            check(equal(defaultCoercions, expected), `${label}: unexpected CSS coercions`);
          }
          check(equal([capture(candidate), capture(successor)], acceptedCanvases),
            `${label}: outer prepare changed Canvas state`);
          check(equal(readChart(), acceptedChart), `${label}: outer prepare replaced the current chart`);
          if (action === 'destroy') {
            renderer.create();
            check(equal(readChart(), [null, null]), `${label}: current chart restored after destroy`);
          } else {
            check(equal(acceptedChart[1], action === 'create' ? [11, [42]] : null),
              `${label}: unexpected current raw data after nested action`);
            if (action === 'prepare') {
              check(acceptedChart[0] === null, `${label}: chart became current before create`);
            }
            startChart();
            const recreated = readChart();
            check(recreated[0] && equal(recreated[1], [11, [42]]),
              `${label}: later create lost the nested prepared chart`);
            check(equal(capture(successor).slice(0, 4), [320, 200, '256px', '160px']),
              `${label}: later create lost the nested dimensions or DPR`);
            if (action === 'create') {
              check(equal(recreated, acceptedChart) && equal(capture(successor), acceptedCanvases[1]),
                `${label}: later create changed the nested chart or frame`);
            }
          }
          check(equal(capture(old), oldFrame), `${label}: changed the previously bound Canvas`);
          if (!sameCanvas) {
            check(equal(capture(candidate), candidateFrame), `${label}: changed the abandoned Canvas`);
          }
          renderer.destroy();
        }
      }
    }, { xAxis, yAxis });
    console.log('PASS prepare reentry: codecs and boxed dimensions on JS/WasmGC with real canvases');
  } finally {
    await page.close();
  }
}

export async function checkScriptedResizePreflight(browser, url, { xAxis, yAxis }) {
  const page = await browser.newPage();
  try {
    await page.goto(url + '/scripts/oracle.html');
    await page.evaluate(async ({ xAxis, yAxis }) => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const font = await loadFont();
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
      const createCanvas = () => document.createElement('canvas');
      const capture = canvas => [
        canvas.width, canvas.height, canvas.style.width, canvas.style.height, canvas.toDataURL(),
      ];
      const outer = {
        width: 480, height: 240, dpr: 1, xAxis, yAxis,
        series: [{ color: '#005adc', width: 2 }],
        operations: [
          { kind: 'data', x: [0, 1], series: [[2, 3]] },
          { kind: 'resize', width: new Number(420), height: new Number(210) },
        ],
      };
      const nested = {
        ...outer, width: 256, height: 160, dpr: 1.25,
        operations: [{ kind: 'data', x: [11, 12], series: [[42, 43]] }],
      };
      const method = Symbol.toPrimitive;
      const descriptor = Object.getOwnPropertyDescriptor(Number.prototype, method);
      for (const target of ['js', 'wasm-gc']) {
        for (const [action, stopAt] of [
          ['accept', null], ['destroy', 420], ['destroy', 210],
          ['same Canvas', 420], ['same Canvas', 210],
          ['peer Canvas', 420], ['peer Canvas', 210],
        ]) {
          const label = `${target} scripted resize / ${action} / ${stopAt}`;
          const renderer = await loadRenderer(target, font);
          const canvas = createCanvas();
          const successor = action === 'same Canvas' ? canvas : createCanvas();
          const readChart = () => [renderer.layout(), renderer.sampleAt(0)];
          const startChart = () => {
            renderer.create();
            renderer.apply(0);
            renderer.draw();
          };
          let applying = false;
          let baselineFrame;
          let baselineChart;
          let acceptedFrame;
          let acceptedChart;
          const coercions = [];
          Object.defineProperty(Number.prototype, method, {
            configurable: true,
            value(hint) {
              const value = this.valueOf();
              if (hint === 'number') {
                check(!applying, `${label}: repeated numeric coercion after serialization`);
                return value === 420 ? 420.25 : 210.5;
              }
              check(applying && hint === 'default', `${label}: unexpected coercion`);
              check(equal(capture(canvas), baselineFrame), `${label}: Canvas changed before coercion`);
              check(equal(readChart(), baselineChart), `${label}: chart committed before coercion`);
              coercions.push(value);
              if (value === stopAt) {
                if (action === 'destroy') {
                  renderer.destroy();
                } else {
                  renderer.prepare(nested, successor);
                  startChart();
                  acceptedFrame = capture(successor);
                  acceptedChart = readChart();
                }
              }
              return '900';
            },
          });
          try {
            renderer.prepare(outer, canvas);
            startChart();
            check(renderer.setSize(480, 240, 1.5), `${label}: live DPR change rejected`);
            renderer.draw();
            baselineFrame = capture(canvas);
            baselineChart = readChart();
            applying = true;
            renderer.apply(1);
          } finally {
            if (descriptor) Object.defineProperty(Number.prototype, method, descriptor);
            else delete Number.prototype[method];
          }

          check(equal(coercions, stopAt === 420 ? [420] : [420, 210]), `${label}: unexpected CSS coercions`);
          if (action === 'accept') {
            check(equal(capture(canvas).slice(0, 4), [630, 316, '420.25px', '210.5px']),
              `${label}: CSS or backing dimensions differ from the serialized size at live DPR`);
            check(renderer.setSize(420.25, 210.5) === false, `${label}: scripted size was not current`);
            renderer.draw();
            check(equal(renderer.sampleAt(0), [0, [2]]), `${label}: scripted resize lost data`);
          } else if (action === 'destroy') {
            renderer.create();
            check(equal(readChart(), [null, null]), `${label}: chart restored after destroy`);
            check(equal(capture(canvas), baselineFrame), `${label}: stale write after destroy`);
          } else {
            check(equal(readChart(), acceptedChart) && equal(renderer.sampleAt(0), [11, [42]]),
              `${label}: stale apply changed the replacement chart`);
            check(equal(capture(successor), acceptedFrame), `${label}: stale write to the replacement Canvas`);
            check(renderer.setSize(256, 160) === false, `${label}: replacement geometry was marked incomplete`);
            startChart();
            check(equal(readChart(), acceptedChart) && equal(capture(successor), acceptedFrame),
              `${label}: later create lost the replacement config or Canvas`);
            if (successor !== canvas) {
              check(equal(capture(canvas), baselineFrame), `${label}: stale write to the abandoned Canvas`);
            }
          }
          renderer.destroy();
        }
      }
    }, { xAxis, yAxis });
    console.log('PASS scripted resize: boxed dimensions on JS/WasmGC with real canvases');
  } finally {
    await page.close();
  }
}

export async function checkLiveDprOracle(browser, url) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    await page.goto(url + '/scripts/oracle.html');
    const { config, stages } = await page.evaluate(async () => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
      await document.fonts.load('12px Cousine');
      const font = await loadFont();
      const axis = { title: '', size: 28, titleSize: 0, spacing: 50, fontSize: 12 };
      const data = { kind: 'data', x: [0, 1, 2, 3, 4], series: [[0, 5, 10, 5, 0], [2, 4, 6, 8, 10]] };
      const view = { kind: 'view', x: [1, 3], y: [0, 10] };
      const config = {
        width: 480, height: 240, dpr: 1, xAxis: axis, yAxis: { ...axis, size: 56 },
        series: [{ color: '#005adc', width: 2 }, { color: '#a44900', width: 2 }],
        operations: [data, view],
      };
      const recorder = recordCanvas();
      const upstream = prepareUpstream(config);
      const renderers = [];
      try {
        upstream.create();
        await Promise.resolve();
        upstream.apply(1);
        upstream.hideSeries(1, view.y);
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          renderer.prepare(config, canvas);
          renderer.create();
          renderer.apply(0);
          renderer.apply(1);
          renderer.setSeriesVisible(1, false);
          renderers.push({ target, renderer, canvas });
        }
        const stages = [];
        for (const [width, height, dpr] of [[480, 240, 1.25], [484, 244, 2], [480, 240, 1]]) {
          recorder.clear();
          upstream.resize(width, height, dpr);
          await Promise.resolve();
          const expected = { layout: upstream.snapshot(), strokes: recorder.strokes.slice() };
          const actual = renderers.map(({ target, renderer, canvas }) => {
            if (!renderer.setSize(width, height, dpr)) throw new Error(`${target}: live DPR rejected`);
            return { target, layout: renderer.layout(), size: [canvas.width, canvas.height] };
          });
          stages.push({ dpr, expected, actual, size: [upstream.canvas.width, upstream.canvas.height] });
        }
        return { config, stages };
      } finally {
        for (const { renderer } of renderers) renderer.destroy();
        upstream.destroy();
        recorder.dispose();
      }
    });
    for (const { dpr, expected, actual, size } of stages) {
      const normalizeLayout = layout => ({
        ...layout,
        plot: Object.fromEntries(Object.entries(layout.plot).map(([key, value]) => [key, value / dpr])),
        x_ticks: layout.x_ticks.map(tick => ({ ...tick, position: tick.position / dpr })),
        y_ticks: layout.y_ticks.map(tick => ({ ...tick, position: tick.position / dpr })),
      });
      const segments = visibleSegments(expected, config);
      assert.deepEqual(segments.map(series => series.length), [2, 0], `DPR ${dpr}: pinned visible segments`);
      for (const { target, layout, size: actualSize } of actual) {
        const name = `${target} DPR ${dpr} pinned uPlot`;
        assert.deepEqual(actualSize, size, name);
        compareLayout(normalizeLayout(layout), normalizeLayout(expected.layout), name);
        compareSegments(layout.paths.map(segmentPairs), segments, name);
      }
    }
    console.log('PASS JS and WasmGC: live DPR geometry matches pinned uPlot setPxRatio and setSize');
  } finally {
    await page.close();
  }
}

export async function checkRuntimeView(browser, url, mixed) {
  const data = mixed.operations[0]; // The shipped six rows with the explicit blue gap.
  const view = { kind: 'view', x: [2.25, 2.75], y: [-2.9, 4.3] };
  await checkRuntimeViewAfterThrowingCreate(browser, url, { ...mixed, dpr: 1, operations: [data] });
  for (const dpr of [1, 2, 1.25]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const config = { ...mixed, dpr, operations: [data, view] };
      const { expected, actual } = await page.evaluate(async config => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const check = (condition, message) => { if (!condition) throw new Error(message); };
        check(devicePixelRatio === config.dpr, 'Unexpected browser DPR');
        const upstream = prepareUpstream(config);
        const recorder = recordCanvas();
        let expected;
        try {
          upstream.create();
          await Promise.resolve();
          recorder.clear();
          upstream.apply(1);
          expected = { layout: upstream.snapshot(), strokes: recorder.strokes.slice() };
        } finally {
          upstream.destroy();
          recorder.dispose();
        }

        const [, { x, y }] = config.operations;
        const actual = [];
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          renderer.prepare(config, canvas);
          renderer.create();
          renderer.apply(0);
          const ctx = canvas.getContext('2d');
          const dimensions = () => [canvas.width, canvas.height, canvas.style.width, canvas.style.height].join(',');
          const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const equalPixels = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
          const isRed = (bytes, i) => bytes[i] > bytes[i + 1] && bytes[i] > bytes[i + 2];
          const isBlue = (bytes, i) => bytes[i + 2] > bytes[i] && bytes[i + 2] > bytes[i + 1];
          const hasColor = (bytes, color) => bytes.some((_, i) => i % 4 === 0 && color(bytes, i));

          check(renderer.setXRange(...x), `${target}: legacy X range rejected`);
          const legacyY = renderer.layout().y_range;
          renderer.draw();
          const legacy = pixels();
          const size = dimensions();
          check(!hasColor(legacy, isRed) && !hasColor(legacy, isBlue), `${target}: legacy Auto Y showed series ink`);
          check(renderer.setView(x, y), `${target}: runtime XY view rejected`);
          const layout = renderer.layout();
          check(dimensions() === size && equalPixels(pixels(), legacy), `${target}: setView changed the canvas`);
          const positions = x.map(value => renderer.xValToPos(value));
          for (const position of [positions[0], (positions[0] + positions[1]) / 2, positions[1]]) {
            check(renderer.nearestXSample(position) === null, `${target}: picked a row between samples`);
          }
          renderer.draw();
          const zoomed = pixels();
          check(!hasColor(zoomed, isBlue), `${target}: bridged the explicit blue gap`);
          const [[a, b]] = layout.paths[1];
          // At every interior backing-store column, sample the expected red
          // centerline at the pixel center and allow for rasterization.
          for (let column = Math.ceil(a.x) + 1; column < Math.floor(b.x) - 1; column++) {
            const row = Math.floor(a.y + (b.y - a.y) * (column + 0.5 - a.x) / (b.x - a.x));
            check([row - 1, row, row + 1].some(r => isRed(zoomed, (r * canvas.width + column) * 4)),
              `${target}: missing red line at backing column ${column}`);
          }
          renderer.apply(1);
          check(JSON.stringify(renderer.layout()) === JSON.stringify(layout), `${target}: scripted XY layout differs`);
          renderer.draw();
          check(equalPixels(pixels(), zoomed), `${target}: scripted XY RGBA bytes differ`);
          renderer.destroy();
          actual.push({ target, legacyY, layout, positions });
        }
        return { expected, actual };
      }, config);
      const segments = visibleSegments(expected, config);
      assert.deepEqual(segments.map(series => series.length), [0, 1], `DPR ${dpr} pinned gap and line`);
      for (const { target, legacyY, layout, positions } of actual) {
        const name = `${target} DPR ${dpr} runtime XY`;
        assert.deepEqual(legacyY, { min: 0, max: 100 }, name);
        compareLayout(layout, expected.layout, name);
        compareSegments(layout.paths.map(segmentPairs), segments, name);
        assert.deepEqual(positions, [0, expected.layout.plot.width / dpr], name);
      }
      console.log(`PASS JS and WasmGC DPR ${dpr}: runtime XY, exact scripted RGBA, and pinned uPlot geometry`);
    } finally {
      await page.close();
    }
  }
}

async function checkRuntimeViewAfterThrowingCreate(browser, url, config) {
  const page = await browser.newPage();
  try {
    await page.goto(url + '/scripts/oracle.html');
    const results = await page.evaluate(async config => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const font = await loadFont();
      const canvas = document.querySelector('#moon');
      const { get: widthGetter } = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const results = [];
      for (const target of ['js', 'wasm-gc']) {
        const renderer = await loadRenderer(target, font);
        renderer.prepare(config, canvas);
        renderer.create();
        renderer.apply(0);
        const hadData = renderer.sampleAt(0) !== null;
        const resized = renderer.setSize(config.width + 16, config.height + 16);
        const dimensions = () => [canvas.width, canvas.height, canvas.style.width, canvas.style.height].join(',');
        const size = dimensions();
        const setterError = new Error('Canvas width setter failed');
        let createError;
        let widthWrites = 0;
        let draws = 0;
        Object.defineProperty(canvas, 'width', {
          configurable: true,
          get: widthGetter,
          set() { widthWrites++; throw setterError; },
        });
        context.putImageData = () => { draws++; };
        try {
          const accepted = renderer.setView(new Proxy([1, 2], {
            getOwnPropertyDescriptor(array, key) {
              if (key === 'length') {
                try { renderer.create(); } catch (error) { createError = error; }
              }
              return Reflect.getOwnPropertyDescriptor(array, key);
            },
          }), [-1, 1]);
          const { x_range, y_range } = renderer.layout();
          results.push({ target, hadData, resized, accepted, x_range, y_range, sample: renderer.sampleAt(0),
            createThrew: createError === setterError, widthWrites, draws, sameSize: dimensions() === size });
        } finally {
          delete canvas.width;
          delete context.putImageData;
          renderer.destroy();
        }
      }
      return results;
    }, config);
    assert.deepEqual(results, ['js', 'wasm-gc'].map(target => ({
      target, hadData: true, resized: true, accepted: false,
      x_range: { min: 0, max: 100 }, y_range: { min: 0, max: 100 }, sample: null,
      createThrew: true, widthWrites: 1, draws: 0, sameSize: true,
    })));
    console.log('PASS JS and WasmGC: stale XY view rejected after reentrant create throws');
  } finally {
    await page.close();
  }
}

export async function checkPreservedView(browser, url, { width, height, xAxis, yAxis }) {
  for (const dpr of [1, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const scenarios = await page.evaluate(async config => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const canvas = document.querySelector('#moon');
        const xDomain = [1, 4];
        const data = (x, values) => ({ kind: 'data', x, series: [values] });
        const initial = data([0, 1, 2, 3, 4, 5], [100, 1, 2, 3, 4, 100]);
        const result = [];
        for (const autoY of [false, true]) {
          const view = { kind: 'view', x: xDomain, y: autoY ? null : [-10, 50] };
          const replacement = autoY
            ? data([0, 0.5, 1, 2.25, 3.25, 4, 5], [900, 800, 10, 20, 15, 30, 900])
            : data([0, 1, 2.25, 3.25, 4, 5], [100, 10, 20, 15, 30, 100]);
          const input = { ...config, operations: [initial, view, replacement] };
          const upstream = prepareUpstream(input);
          const recorder = recordCanvas();
          let expected;
          let picks;
          let previous;
          try {
            upstream.create();
            await Promise.resolve();
            upstream.apply(1);
            previous = upstream.snapshot();
            recorder.clear();
            picks = upstream.replaceDataRetainingX(2, autoY ? xDomain : undefined);
            expected = { layout: upstream.snapshot(), strokes: recorder.strokes.slice() };
          } finally {
            upstream.destroy();
            recorder.dispose();
          }
          const actual = [];
          for (const target of ['js', 'wasm-gc']) {
            const renderer = await loadRenderer(target, font);
            renderer.prepare(input, canvas);
            renderer.create();
            renderer.apply(0);
            renderer.apply(1);
            if (!renderer.setData(replacement.x, replacement.series, { preserveView: true })) {
              throw new Error(`${target}: replacement rejected`);
            }
            const visible = replacement.x
              .filter(x => x >= xDomain[0] && x <= xDomain[1])
              .map(x => renderer.nearestXSample(renderer.xValToPos(x))?.[1]);
            actual.push({ target, layout: renderer.layout(), visible });
          }
          result.push({ autoY, previous, expected, picks, actual });
        }
        return result;
      }, { width, height, dpr, xAxis, yAxis, series: [{ color: '#005adc', width: 2 }] });
      for (const { autoY, previous, expected, picks, actual } of scenarios) {
        const name = `DPR ${dpr} explicit X / ${autoY ? 'Auto' : 'explicit'} Y`;
        compareRange(expected.layout.x_range, previous.x_range, name);
        if (autoY) {
          assert.notDeepEqual(expected.layout.y_range, previous.y_range, name);
        } else {
          compareRange(expected.layout.y_range, previous.y_range, name);
        }
        assert.deepEqual(picks, [1, 2.25, 3.25, 4], name);
        const segments = visibleSegments(expected, { series: [{ color: '#005adc' }] });
        assert.equal(segments[0].length, 3, name);
        for (const { target, layout, visible } of actual) {
          assert.deepEqual(visible, picks, `${target} ${name}`);
          compareLayout(layout, expected.layout, `${target} ${name}`);
          compareSegments(layout.paths.map(segmentPairs), segments, `${target} ${name}`);
        }
      }
    } finally {
      await page.close();
    }
  }
  console.log('PASS preserveView vs pinned uPlot: explicit X/Y and explicit X with refreshed Auto Y');
}

export async function checkRendererIsolation(browser, url, { xAxis, yAxis }) {
  for (const target of ['js', 'wasm-gc']) {
    const page = await browser.newPage();
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ target, xAxis, yAxis }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const data = (offset, values) => ({
          kind: 'data', x: [0, 1, 2, 3].map(x => x + offset), series: [values],
        });
        function options(width, height, offset, color, initial, updated) {
          return {
            width, height, dpr: 1, xAxis, yAxis, series: [{ color, width: 2 }],
            operations: [
              data(offset, initial),
              data(offset, updated),
              { kind: 'view', x: [offset + 0.5, offset + 2.5], y: null },
              { kind: 'resize', width: width - 48, height: height + 16 },
              { kind: 'resize', width: 100, height },
            ],
          };
        }
        async function make(name, options) {
          const canvas = document.createElement('canvas');
          document.body.append(canvas);
          const renderer = await loadRenderer(target, font);
          renderer.prepare(options, canvas);
          renderer.create();
          renderer.apply(0);
          renderer.draw();
          return { name, canvas, renderer };
        }
        function capture({ canvas, renderer }) {
          const { width, height, style } = canvas;
          return {
            layout: renderer.layout(),
            size: [width, height, style.width, style.height],
            pixels: canvas.getContext('2d').getImageData(0, 0, width, height).data,
          };
        }
        const samePixels = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
        function unchanged(chart, before, step) {
          const after = capture(chart);
          const label = `${target} ${step}: ${chart.name}`;
          if (JSON.stringify(after.layout) !== JSON.stringify(before.layout)) {
            throw new Error(`${label} layout changed (plot width ${before.layout.plot.width} -> ${after.layout.plot.width})`);
          }
          if (String(after.size) !== String(before.size) || !samePixels(after.pixels, before.pixels)) {
            throw new Error(`${label} canvas dimensions or pixels changed`);
          }
        }
        function canRedraw(chart, before, step) {
          unchanged(chart, before, step);
          chart.renderer.draw();
          unchanged(chart, before, step + ' after redraw');
        }
        function update(chart, other, index, step) {
          const before = capture(chart);
          const untouched = capture(other);
          chart.renderer.apply(index);
          chart.renderer.draw();
          const after = capture(chart);
          if (JSON.stringify(before.layout) === JSON.stringify(after.layout) ||
              samePixels(before.pixels, after.pixels)) {
            throw new Error(`${target} ${step}: ${chart.name} did not update layout and pixels`);
          }
          if (index === 3 && (after.size[0] !== before.size[0] - 48 ||
              after.size[1] !== before.size[1] + 16)) {
            throw new Error(`${target} ${step}: ${chart.name} has unexpected backing size`);
          }
          canRedraw(other, untouched, step);
          unchanged(chart, after, step + ' after peer redraw');
        }

        const a = await make('A', options(640, 360, 0, '#005adc', [1, 3, 2, 5], [6, 2, 4, 3]));
        const original = capture(a);
        const b = await make('B', options(416, 256, 10, '#a52043', [30, 20, 50, 40], [60, 80, 45, 25]));
        const initialB = capture(b);
        const sample = (chart, position, expected) => {
          const actual = chart.renderer.nearestXSample(position);
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            throw new Error(`${target} ${chart.name} at ${position}: got ${actual}, expected ${expected}`);
          }
        };
        sample(a, 0, [0, 0]);
        sample(b, 0, [0, 10]);
        unchanged(a, original, 'query A and B');
        unchanged(b, initialB, 'query A and B');
        canRedraw(a, original, 'create B');
        unchanged(b, initialB, 'redraw A');
        update(a, b, 1, 'update A');
        update(b, a, 2, 'zoom B');
        update(a, b, 3, 'resize A');
        update(b, a, 1, 'update B');
        update(a, b, 2, 'zoom A');
        update(b, a, 3, 'resize B');

        const beforeA = capture(a);
        const beforeB = capture(b);
        const contextA = a.canvas.getContext('2d');
        const putImageData = contextA.putImageData.bind(contextA);
        let draws = 0;
        contextA.putImageData = (...args) => {
          draws++;
          putImageData(...args);
        };
        const runtimeMin = 1.125;
        const runtimeMax = 2.875;
        if (!a.renderer.setXRange(runtimeMin, runtimeMax)) throw new Error('Runtime X rejected');
        const explicitA = capture(a);
        if (explicitA.layout.x_range.min !== runtimeMin || explicitA.layout.x_range.max !== runtimeMax ||
            !samePixels(explicitA.pixels, beforeA.pixels) || String(explicitA.size) !== String(beforeA.size)) {
          throw new Error(`${target}: runtime X should update layout before drawing`);
        }
        sample(a, 0, [2, 2]);
        sample(b, 0, [0, 10]);
        for (const [min, max] of [
          ['', 2], [NaN, 2], [-Infinity, 2], [0, Infinity], [1, 1], [2, 1], [-1e308, 1e308],
        ]) {
          if (a.renderer.setXRange(min, max) !== false) throw new Error('Invalid runtime X accepted');
          unchanged(a, explicitA, 'reject runtime X');
          sample(a, 0, [2, 2]);
        }
        unchanged(b, beforeB, 'runtime X on peer');
        if (draws !== 0) throw new Error('Runtime X painted without draw()');
        a.renderer.draw();
        const renderedA = capture(a);
        if (samePixels(explicitA.pixels, renderedA.pixels)) throw new Error('Runtime X draw is unchanged');
        canRedraw(b, beforeB, 'redraw B after runtime X');
        unchanged(a, renderedA, 'redraw B after runtime X');
        if (!a.renderer.resetXRange() || draws !== 1 ||
            !samePixels(capture(a).pixels, renderedA.pixels)) {
          throw new Error('Reset should accept auto X and leave pixels until draw()');
        }
        sample(a, 0, [0, 0]);
        // Restore the prepared view for the existing resize and update checks.
        a.renderer.apply(2);
        a.renderer.draw();
        unchanged(a, beforeA, 'restore prepared X');

        let rejected = false;
        try {
          // ImageData can be allocated, but the chart's axes do not fit.
          a.renderer.apply(4);
        } catch {
          rejected = true;
        }
        if (!rejected) throw new Error(`${target}: invalid resize was accepted`);
        unchanged(b, beforeB, 'reject resize A');
        canRedraw(a, beforeA, 'reject resize A');
        canRedraw(b, beforeB, 'reject resize A');
        update(a, b, 1, 'update A after rejection');
        update(b, a, 2, 'zoom B after rejection');
      }, { target, xAxis, yAxis });
      console.log(`PASS ${target}: independent canvases, layouts and exact pixels`);
    } finally {
      await page.close();
    }
  }
}

export async function checkYCoordinates(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async dpr => {
        const check = (ok, message) => { if (!ok) throw new Error(message); };
        check(devicePixelRatio === dpr, `Expected DPR ${dpr}, got ${devicePixelRatio}`);
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const axis = { title: '', size: 35, titleSize: 0, spacing: 40, fontSize: 12, show: false };
        const width = 424, height = 240;
        const x = [0, 1, 2, 3], y = [-5, 14, 2, 26];
        const initial = [-10, 30], zoom = [-4, 20];
        const near = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) < 1e-10;
        for (const reverseY of [false, true]) {
          const upstream = new window.uPlot({
            width, height, padding: [12, 12, 12, 12],
            axes: [axis, axis], cursor: { show: false }, legend: { show: false },
            scales: { x: { time: false }, y: { range: initial, dir: reverseY ? -1 : 1 } },
            series: [{}, {}],
          }, [x, y], document.querySelector('#upstream'));
          try {
            await Promise.resolve();
            const backends = await Promise.all(['js', 'wasm-gc'].map(async target => {
              const renderer = await loadRenderer(target, font);
              renderer.prepare({
                width, height, dpr, reverseY, xAxis: axis, yAxis: axis,
                series: [{ color: '#005adc', width: 2 }],
                operations: [],
              }, document.createElement('canvas'));
              renderer.create();
              check(renderer.setData(x, [y]) && renderer.setView(null, initial), `${target}: setup rejected`);
              return { target, renderer };
            }));

            function compare(stage, [min, max], expectedHeight) {
              const plotHeight = upstream.over.getBoundingClientRect().height;
              const label = `DPR ${dpr}, reverseY ${reverseY}, ${stage}`;
              check(plotHeight === expectedHeight, `${label}: unexpected uPlot height ${plotHeight}`);
              check(upstream.scales.y.min === min && upstream.scales.y.max === max,
                `${label}: unexpected uPlot Y range`);
              for (const { target, renderer } of backends) {
                check(near(renderer.plotBox().height / dpr, plotHeight), `${target} ${label}: plot heights differ`);
                for (const fraction of [-0.25, 0, 0.375, 1, 1.25]) {
                  const value = min + (max - min) * fraction;
                  const css = plotHeight * fraction;
                  const expectedCss = upstream.valToPos(value, 'y');
                  const actualCss = renderer.yValToPos(value);
                  const expectedValue = upstream.posToVal(css, 'y');
                  const actualValue = renderer.yPosToVal(css);
                  check(near(actualCss, expectedCss),
                    `${target} ${label}: yValToPos(${value}) = ${actualCss}, expected ${expectedCss}`);
                  check(near(actualValue, expectedValue),
                    `${target} ${label}: yPosToVal(${css}) = ${actualValue}, expected ${expectedValue}`);
                }
              }
            }

            compare('initial', initial, height - 24);
            upstream.batch(() => upstream.setScale('y', { min: zoom[0], max: zoom[1] }));
            for (const { target, renderer } of backends) {
              check(renderer.setView(null, zoom), `${target}: Y zoom rejected`);
            }
            compare('Y zoom', zoom, height - 24);
            const resizedHeight = 288;
            upstream.batch(() => upstream.setSize({ width: 480, height: resizedHeight }));
            for (const { target, renderer } of backends) {
              check(renderer.setSize(480, resizedHeight), `${target}: resize rejected`);
            }
            compare('resize after Y zoom', zoom, resizedHeight - 24);
            for (const { renderer } of backends) renderer.destroy();
          } finally {
            upstream.destroy();
          }
        }
      }, dpr);
      console.log(`PASS JS and WasmGC DPR ${dpr}: both Y CSS conversions vs pinned uPlot`);
    } finally {
      await page.close();
    }
  }
}

export async function checkXPosToVal(browser, url, { xAxis, yAxis }) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ dpr, xAxis, yAxis }) => {
        const check = (ok, message) => { if (!ok) throw new Error(message); };
        check(devicePixelRatio === dpr, `Expected DPR ${dpr}, got ${devicePixelRatio}`);
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const x = [10, 15, 24, 30];
        const series = [[1, 4, 2, 5]];
        const upstream = new uPlot({
          width: 640, height: 360,
          scales: { x: { time: false } },
          series: [{}, {}],
        }, [x, series[0]], document.querySelector('#upstream'));
        try {
          await Promise.resolve();
          const backends = await Promise.all(['js', 'wasm-gc'].map(async target => {
            const renderer = await loadRenderer(target, font);
            renderer.prepare({
              width: 501.25, height: 320.75, dpr, xAxis, yAxis,
              series: [{ color: '#005adc', width: 2 }],
              operations: [{ kind: 'data', x, series }],
            }, document.createElement('canvas'));
            renderer.create();
            renderer.apply(0);
            return { target, renderer };
          }));

          function compare(stage, min, max) {
            const upstreamWidth = upstream.over.getBoundingClientRect().width;
            check(upstreamWidth > 0, `uPlot DPR ${dpr} ${stage}: empty plot`);
            for (const { target, renderer } of backends) {
              const plotWidth = renderer.plotBox().width / dpr;
              check(plotWidth > 0, `${target} DPR ${dpr} ${stage}: empty plot`);
              for (const fraction of [-0.25, 0, 0.375, 0.5, 1, 1.25]) {
                const expected = upstream.posToVal(fraction * upstreamWidth, 'x');
                const actual = renderer.xPosToVal(fraction * plotWidth);
                const label = `${target} DPR ${dpr} ${stage} at ${fraction}`;
                check(Math.abs(expected - (min + (max - min) * fraction)) < 1e-10,
                  `${label}: unexpected uPlot value ${expected}`);
                check(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-10,
                  `${label}: got ${actual}, expected ${expected}`);
              }
            }
          }

          compare('initial', 10, 30);
          upstream.batch(() => upstream.setScale('x', { min: 12.5, max: 26 }));
          for (const { target, renderer } of backends) {
            check(renderer.setXRange(12.5, 26), `${target}: zoom rejected`);
          }
          compare('zoom', 12.5, 26);
          upstream.batch(() => upstream.setSize({ width: 480, height: 280 }));
          for (const { target, renderer } of backends) {
            check(renderer.setSize(431.5, 280.25), `${target}: resize rejected`);
          }
          compare('resize after zoom', 12.5, 26);
        } finally {
          upstream.destroy();
        }
      }, { dpr, xAxis, yAxis });
      console.log(`PASS JS and WasmGC DPR ${dpr}: plot-relative X values vs pinned uPlot posToVal`);
    } finally {
      await page.close();
    }
  }
}

export async function checkNearestX(browser, url, { xAxis, yAxis }) {
  for (const dpr of [1, 2, 1.25]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const runtime = await page.evaluate(async ({ dpr, xAxis, yAxis }) => {
        if (devicePixelRatio !== dpr) throw new Error(`Expected DPR ${dpr}, got ${devicePixelRatio}`);
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const x = [0, 2, 4, 6, 8];
        const series = [[1, null, { kind: 'undefined' }, 4, 5]];
        const upstream = new uPlot({
          width: 640, height: 360, scales: {
            x: { time: false },
            y: { range: (_chart, min, max) => min == null ? [0, 100] : uPlot.rangeNum(min, max, 0.1, true) },
          },
          series: [{}, {}],
        }, [x, [1, null, undefined, 4, 5]], document.querySelector('#upstream'));
        await Promise.resolve();
        const oraclePosition = value => upstream.valToPos(value, 'x');
        const oracleIndex = value => upstream.posToIdx(oraclePosition(value));
        const backends = await Promise.all(['js', 'wasm-gc'].map(async target => {
          const renderer = await loadRenderer(target, font);
          renderer.prepare({
            width: 501.25, height: 320.75, dpr, xAxis, yAxis,
            series: [{ color: '#005adc', width: 2 }],
            operations: [
              { kind: 'data', x, series },
              { kind: 'view', x: [2, 6], y: null },
              { kind: 'resize', width: 431.5, height: 280.25 },
              { kind: 'view', x: [0.25, 7.75], y: null },
              { kind: 'view', x: [4.25, 5.75], y: null },
              { kind: 'data', x: [10, 12, 12, 16, 16], series },
            ],
          }, document.createElement('canvas'));
          renderer.create();
          return { target, renderer };
        }));
        function check(position, expected) {
          for (const { target, renderer } of backends) {
            const actual = renderer.nearestXSample(position);
            if (JSON.stringify(actual) !== JSON.stringify(expected)) {
              throw new Error(`${target} DPR ${dpr} at ${position}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
            }
          }
        }
        const apply = index => backends.forEach(({ renderer }) => renderer.apply(index));
        function compare(values, min, max, width) {
          for (const value of values) {
            const index = oracleIndex(value);
            check((value - min) / (max - min) * width, [index, x[index]]);
          }
        }
        check(0, null);
        apply(0);
        compare([0, 0.8, 2, 3.2, 4, 5.8, 8], 0, 8, 397.25);
        check(-1, null);
        check(398, null);
        check(NaN, null);
        check(Infinity, null);
        if (upstream.posToIdx(-1) !== 0 || upstream.posToIdx(oraclePosition(8) + 1) !== 4) {
          throw new Error('Expected pinned upstream to select endpoints outside the plot');
        }
        const comparisons = [];
        if (dpr !== 1.25) {
          function compareRuntime(stage, axes) {
            for (const { renderer, target } of backends) {
              const layout = renderer.layout();
              for (const axis of axes) {
                const { min, max } = upstream.scales[axis];
                comparisons.push({
                  actual: layout[axis + '_range'], expected: { min, max }, label: `${target} DPR ${dpr} ${stage} ${axis}`,
                });
              }
            }
          }
          for (const [min, max, axes] of [
            [-0.375, 8.625, ['x', 'y']], // Both charts autoscale Y over all data.
            [0.625, 7.125, ['x']], // Upstream may include points beyond the inclusive X interval.
          ]) {
            upstream.batch(() => upstream.setScale('x', { min, max }));
            for (const { renderer } of backends) {
              if (!renderer.setXRange(min, max)) throw new Error('Runtime X rejected');
            }
            compareRuntime(`explicit [${min}, ${max}]`, axes);
            compare([2, 3.2, 4, 5.8, 6], min, max, 397.25);
          }
          check(0, [1, 2]);
          check(397.25, [3, 6]);
          upstream.batch(() => upstream.setScale('x', { min: null, max: null }));
          for (const { renderer } of backends) {
            if (!renderer.resetXRange()) throw new Error('Reset X rejected');
          }
          compareRuntime('reset', ['x', 'y']);
          compare([0, 2, 4, 6, 8], 0, 8, 397.25);
        }
        apply(1);
        upstream.batch(() => upstream.setScale('x', { min: 2, max: 6 }));
        compare([2, 2.8, 4, 5.2, 6], 2, 6, 397.25);
        apply(2);
        check(397.25, null);
        compare([2, 2.8, 4, 5.2, 6], 2, 6, 327.5);
        apply(3);
        upstream.batch(() => upstream.setScale('x', { min: 0.25, max: 7.75 }));
        if (oracleIndex(0.25) !== 1 || oracleIndex(7.75) !== 3) {
          throw new Error('Expected pinned upstream to select visible samples at both zoom edges');
        }
        compare([0.25, 2, 3.2, 4, 5.8, 6, 7.75], 0.25, 7.75, 327.5);
        apply(4);
        upstream.batch(() => upstream.setScale('x', { min: 4.25, max: 5.75 }));
        if (oracleIndex(4.25) !== 2 || oracleIndex(5.75) !== 3) {
          throw new Error('Expected pinned upstream to select samples on either side of the empty range');
        }
        check(0, null);
        check(163.75, null);
        check(327.5, null);
        apply(5);
        const threshold = 327.5 * (4 / 6);
        check(threshold - 1.0e-8, [1, 12]);
        check(threshold, [1, 12]);
        check(threshold + 1.0e-8, [3, 16]);
        check(327.5, [3, 16]);
        upstream.destroy();
        return comparisons;
      }, { dpr, xAxis, yAxis });
      for (const { actual, expected, label } of runtime) compareRange(actual, expected, label);
      if (runtime.length) console.log(`PASS JS and WasmGC DPR ${dpr}: runtime X and reset vs pinned setScale, Y over common data`);
      console.log(`PASS JS and WasmGC DPR ${dpr}: nearest X, pinned posToIdx overlap and deviations`);
    } finally {
      await page.close();
    }
  }
}

export async function checkRawRows(browser, url, { xAxis, yAxis }) {
  const page = await browser.newPage();
  try {
    await page.goto(url + '/scripts/oracle.html');
    await page.evaluate(async ({ xAxis, yAxis }) => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const font = await loadFont();
      const data = [[0, 2, 4, 6, 8], [1, null, 3.125, undefined, 5], [6, undefined, null, 3, 2]];
      const oracle = new uPlot({
        width: 640, height: 360,
        scales: { x: { time: false } },
        series: [{}, {}, {}],
      }, data, document.querySelector('#upstream'));
      await Promise.resolve();
      const [x, ...samples] = data;
      for (const backend of ['js', 'wasm-gc']) {
        const renderer = await loadRenderer(backend, font);
        const other = await loadRenderer(backend, font);
        const config = {
          width: 640, height: 360, dpr: 1, xAxis, yAxis,
          series: [{ color: '#005adc', width: 2 }, { color: '#a44900', width: 2 }],
          operations: [{
            kind: 'data', x,
            series: samples.map(values => values.map(value =>
              value === undefined ? { kind: 'undefined' } : value)),
          }],
        };
        renderer.prepare(config, document.createElement('canvas'));
        renderer.create();
        renderer.apply(0);
        other.prepare({
          ...config, operations: [{ kind: 'data', x: [0, 1], series: [[9, 10], [11, 12]] }],
        }, document.createElement('canvas'));
        other.create();
        other.apply(0);
        for (const [min, max, positions] of [[0, 8, [0, 2, 4.25, 6, 8]], [2, 6, [2, 3.75, 6]]]) {
          oracle.batch(() => oracle.setScale('x', { min, max }));
          if (!renderer.setXRange(min, max)) throw new Error(`${backend}: rejected X range`);
          for (const value of positions) {
            const index = oracle.posToIdx(oracle.valToPos(value, 'x'));
            const nearest = renderer.nearestXSample(renderer.xValToPos(value));
            // posToIdx covers selection. Read the pinned chart's raw data at that index.
            const [expectedX, ...expected] = oracle.data.map(column => column[index]);
            if (!nearest || nearest[0] !== index || nearest[1] !== expectedX) {
              throw new Error(`${backend}: selected a different X row at ${value}`);
            }
            const row = renderer.sampleAt(nearest[0]);
            if (!row || row[0] !== expectedX || row[1].length !== expected.length ||
                !expected.every((sample, i) => Object.is(sample, row[1][i]))) {
              throw new Error(`${backend}: raw samples differ at upstream index ${index}`);
            }
          }
        }
        if (JSON.stringify(other.sampleAt(0)) !== '[0,[9,11]]') {
          throw new Error(`${backend}: reads or zoom affected a different renderer`);
        }
      }
      oracle.destroy();
    }, { xAxis, yAxis });
    console.log('PASS JS and WasmGC: raw rows at pinned upstream indices and independent renderer instances');
  } finally {
    await page.close();
  }
}

export async function checkSeriesVisibility(browser, url, { width, height, xAxis, yAxis }) {
  for (const dpr of [1, 2, 1.25]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const results = await page.evaluate(async ({ width, height, dpr, xAxis, yAxis }) => {
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        await document.fonts.load('12px Cousine');
        const check = (ok, message) => { if (!ok) throw new Error(`DPR ${dpr}: ${message}`); };
        const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
        check(devicePixelRatio === dpr, 'unexpected browser DPR');

        const series = [{ color: '#005adc', width: 2 }, { color: '#a44900', width: 2 }];
        const x = [0, 1, 2, 3, 4];
        const data = { kind: 'data', x, series: [[500, 0, 10, 20, 600], [50, 200, 300, 400, 60]] };
        const view = { kind: 'view', x: [1, 3], y: null };
        const config = { width, height, dpr, xAxis, yAxis, series,
          operations: [data, view, { ...view, y: [-10, 450] }] };
        const charts = [];
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          renderer.prepare(config, canvas);
          renderer.create();
          renderer.apply(0);
          const context = canvas.getContext('2d');
          let allocations = 0;
          let draws = 0;
          const allocate = context.createImageData.bind(context);
          const put = context.putImageData.bind(context);
          context.createImageData = (...args) => { allocations++; return allocate(...args); };
          context.putImageData = (...args) => { draws++; return put(...args); };
          charts.push({
            target, renderer, canvas,
            capture: () => ({
              layout: renderer.layout(), pixels: canvas.toDataURL(), draws, allocations,
              size: [canvas.width, canvas.height, canvas.style.width, canvas.style.height],
            }),
          });
        }
        const results = [];
        for (const [op, hidden] of [[1, 1], [2, 0]]) {
          const recorder = recordCanvas();
          const upstream = prepareUpstream(config);
          let expected;
          try {
            upstream.create();
            await Promise.resolve();
            upstream.apply(op);
            recorder.clear();
            const picks = upstream.hideSeries(hidden, config.operations[op].y);
            expected = { picks, layout: upstream.snapshot(), strokes: recorder.strokes.slice() };
          } finally {
            upstream.destroy();
            recorder.dispose();
          }
          for (const { renderer } of charts) {
            renderer.apply(op);
            renderer.draw();
          }
          const actual = [];
          for (const [i, chart] of charts.entries()) {
            const { target, renderer, capture } = chart;
            const peer = charts[1 - i];
            const before = capture();
            const peerBefore = peer.capture();
            const { layout, ...canvasBefore } = before;
            const nearest = x.slice(1, 4).map(value => renderer.nearestXSample(renderer.xValToPos(value)));
            check(renderer.setSeriesVisible(hidden, false) === true, `${target}: hide rejected`);
            check(renderer.setSeriesVisible(hidden, false) === false &&
              renderer.setSeriesVisible(hidden + 2 ** 32, true) === false &&
              renderer.setSeriesVisible(hidden, 'true') === false,
            `${target}: no-op or invalid toggle accepted`);
            const { layout: hiddenLayout, ...canvasHidden } = capture();
            check(equal(canvasHidden, canvasBefore), `${target}: hide changed canvas before drawing`);
            check(hiddenLayout.paths.length === 2 && hiddenLayout.paths[hidden].length === 0,
              `${target}: hidden path slot`);
            const selected = x.slice(1, 4).map(value => renderer.nearestXSample(renderer.xValToPos(value)));
            check(equal(selected, nearest), `${target}: X selection changed`);
            const picks = selected.map(([index]) => {
              const [value, raw] = renderer.sampleAt(index);
              return [value, raw[1 - hidden]];
            });
            renderer.draw();
            check(capture().pixels !== before.pixels, `${target}: pixels did not change after draw`);
            check(renderer.setSeriesVisible(hidden, true) === true, `${target}: show rejected`);
            renderer.draw();
            const restored = capture();
            check(equal(restored.layout, layout) && restored.pixels === before.pixels &&
              equal(restored.size, before.size), `${target}: hide/show round trip`);
            check(equal(peer.capture(), peerBefore), `${target}: changed peer`);
            actual.push({ target, layout: hiddenLayout, picks });
          }
          results.push({ op, hidden, expected, actual });
        }

        for (const [i, { target, renderer, capture }] of charts.entries()) {
          const peer = charts[1 - i];
          const peerBefore = peer.capture();
          renderer.apply(1);
          check(renderer.setSeriesVisible(1, false), `${target}: hide before replacement`);
          check(renderer.setData(x, [[900, 0, null, undefined, 20], [0, -1.7e308, 0, 1.7e308, 0]],
            { preserveView: true }), `${target}: hidden finite extremes affected Auto Y`);
          renderer.draw();
          const before = capture();
          check(renderer.sampleAt(1)[1][0] === 0 && renderer.sampleAt(2)[1][0] === null &&
            renderer.sampleAt(3)[1][0] === undefined, `${target}: raw sample markers changed`);
          check(renderer.setSeriesVisible(1, true) === false &&
            renderer.setSeriesVisible(1, false) === false && equal(capture(), before),
          `${target}: rejected show changed layout or canvas`);
          renderer.draw();
          const after = capture();
          check(after.pixels === before.pixels && equal(after.size, before.size),
            `${target}: rejected show changed exact pixels on redraw`);
          check(renderer.setSeriesVisible(0, false), `${target}: hide remaining series`);
          const allHidden = renderer.layout();
          check(equal(allHidden.y_range, { min: 0, max: 100 }) &&
            equal(allHidden.x_range, before.layout.x_range) && equal(allHidden.paths, [[], []]) &&
            equal(renderer.nearestXSample(0), [1, 1]), `${target}: all-hidden fallback or selection`);
          check(equal(peer.capture(), peerBefore), `${target}: rejection affected peer`);
        }
        return results;
      }, { width, height, dpr, xAxis, yAxis });

      for (const { op, hidden, expected, actual } of results) {
        const name = `DPR ${dpr}, hidden series ${hidden}, ${op === 1 ? 'Auto' : 'explicit'} Y`;
        assert.deepEqual(expected.picks, op === 1 ? [[1, 0], [2, 10], [3, 20]] : [[1, 200], [2, 300], [3, 400]], name);
        const segments = visibleSegments(expected, { series: [{ color: '#005adc' }, { color: '#a44900' }] });
        assert.equal(segments[hidden].length, 0, name);
        assert.equal(segments[1 - hidden].length, 2, name);
        for (const { target, layout, picks } of actual) {
          assert.deepEqual(picks, expected.picks, `${target} ${name}`);
          compareLayout(layout, expected.layout, `${target} ${name}`);
          compareSegments(layout.paths.map(segmentPairs), segments, `${target} ${name}`);
        }
      }
      console.log(`PASS JS and WasmGC DPR ${dpr}: pinned uPlot series visibility, atomic canvas updates and independent peers`);
    } finally {
      await page.close();
    }
  }
}
