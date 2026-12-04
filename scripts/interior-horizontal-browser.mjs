import assert from 'node:assert/strict';
import { visibleSegments } from './compare.mjs';

// Opaque RGBA control frames at 75ccd5f36cf208253429417955f4df1a6c6e96ca.
const autoCases = [
  { width: 480, height: 240, dpr: 1, size: 36, line: .5, value: 50,
    rows: [102, 102.5, 102], span: [48, 468], columns: 420,
    control: '54ef9a6b47c60ea976140d2a2e32e62833a23c1b7f4b578cadffaec60e245508' },
  { width: 320, height: 200, dpr: .8, size: 40, line: 1, value: 50,
    rows: [64, 64.4, 64], span: [41.6, 246.4], columns: 206,
    control: '1ce332c514d088930a78407d7c13083d97e5ac6c80cd461c9ba934a4aa2d3e06' },
];
const explicitCases = [
  { dpr: 1, rows: [39.199999999999996], span: [52, 308], columns: 256 },
  { dpr: 1.25, rows: [48.99999999999999], span: [65, 385], columns: 320 },
  { dpr: 2, rows: [78.39999999999999], span: [104, 616], columns: 512,
    control: '08d847a524d403789c8c3c216dde79043b52dab1e892a2f13b39cda09ab5c6a5' },
].map(fixture => ({ width: 320, height: 200, size: 40, line: .5, value: 80, ...fixture }));

export async function checkInteriorHorizontal(browser, url) {
  for (const fixture of [...autoCases, ...explicitCases]) {
    const page = await browser.newPage({ deviceScaleFactor: fixture.dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const hashes = await page.evaluate(async ({ width, height, dpr, size, line, value, rows, span, columns }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream } = await import('/scripts/oracle-browser.js');
        const font = await loadFont();
        const check = (ok, detail) => { if (!ok) throw new Error(detail); };
        const axis = { size, title: '', titleSize: 0, spacing: 50, fontSize: 12 };
        const explicit = rows.length === 1;
        const config = { width, height, dpr, xAxis: axis, yAxis: axis,
          series: [{ color: '#ff0000', width: line }], operations: [
            { kind: 'data', x: [0, 1], series: [[value, value]] },
            ...(explicit ? [{ kind: 'view', x: [0, 1], y: [0, 100] }] : []),
          ] };
        const red = (pixels, i) => pixels[i] > pixels[i + 1] && pixels[i] > pixels[i + 2];
        const ctx = canvas => canvas.getContext('2d');
        const frame = canvas => ctx(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
        if (explicit) {
          const upstream = prepareUpstream(config);
          try {
            upstream.create();
            upstream.apply(1);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const { left, top, width, height } = upstream.snapshot().plot;
            const x = Math.floor(left + width / 2);
            const y = Math.floor(top + height * (1 - value / 100));
            const strip = ctx(upstream.canvas).getImageData(x, y - 1, 1, 3).data;
            // Visibility only. Chromium uses different AA for its own strokes.
            check([0, 4, 8].some(i => red(strip, i)), `pinned upstream DPR ${dpr}: missing ink`);
          } finally {
            upstream.destroy();
          }
        }
        async function hash(pixels) {
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
          return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        }
        const result = {};
        const heights = explicit ? [height] : [height, height + 1, height];
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          result[target] = [];
          try {
            renderer.prepare(config, canvas);
            renderer.create();
            check(renderer.setData([0, 1], [[value, value]]), `${target}: data rejected`);
            if (explicit) check(renderer.setView([0, 1], [0, 100]), `${target}: view rejected`);
            check(renderer.setSize(width, height) === false,
              `${target} DPR ${dpr} CSS ${width}×${height} Y ${value}: same-size resize must be a no-op`);
            for (const [index, nextHeight] of heights.entries()) {
              const label = `${target} DPR ${dpr} CSS ${width}×${nextHeight} Y ${value}`;
              if (index > 0) check(renderer.setSize(width, nextHeight) === true, `${label}: resize rejected`);
              renderer.draw();
              const { paths, plot, x_range, y_range } = renderer.layout();
              check(x_range.min === 0 && x_range.max === 1 && y_range.min === 0 && y_range.max === 100,
                `${label}: ranges changed`);
              check(plot.left === span[0] && plot.left + plot.width === span[1] &&
                plot.top === 12 * dpr && plot.height === (nextHeight - 24 - size) * dpr,
                `${label}: plot changed`);
              const path = [span.map(x => ({ x, y: rows[index] }))];
              check(JSON.stringify(paths[0]) === JSON.stringify(path), `${label}: path changed`);
              const pixels = frame(canvas);
              const redColumns = new Set();
              for (let i = 0; i < pixels.length; i += 4) {
                if (red(pixels, i)) redColumns.add(i / 4 % canvas.width);
              }
              check(redColumns.size === columns, `${label}: ${redColumns.size}/${columns} red columns`);
              result[target].push(await hash(pixels));
            }
          } finally {
            renderer.destroy();
          }
        }
        return result;
      }, fixture);
      assert.deepEqual(hashes.js, hashes['wasm-gc'], `DPR ${fixture.dpr}: JS/WasmGC pixels differ`);
      if (fixture.control) {
        const index = fixture.rows.length === 1 ? 0 : 1;
        assert.equal(hashes.js[index], fixture.control, `DPR ${fixture.dpr}: visible control changed`);
      }
      assert.equal(hashes.js[0], hashes.js.at(-1), `DPR ${fixture.dpr}: return frame changed`);
    } finally {
      await page.close();
    }
  }
  console.log('PASS JS and WasmGC: thin interior strokes, resize return, and exact visible controls');
  await checkGappedInteriorHorizontal(browser, url);
}

async function checkGappedInteriorHorizontal(browser, url) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    await page.goto(url + '/scripts/oracle.html');
    const paths = [
      [{ x: 48, y: 102 }, { x: 153, y: 102 }],
      [{ x: 363, y: 102 }, { x: 468, y: 102 }],
    ];
    const result = await page.evaluate(async paths => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
      const font = await loadFont();
      const check = (ok, detail) => { if (!ok) throw new Error(detail); };
      const axis = { size: 36, title: '', titleSize: 0, spacing: 50, fontSize: 12 };
      const x = [0, 1, 2, 3, 4];
      const full = [50, 50, 50, 50, 50];
      const joint = [50, 50, null, 50, 50];
      const left = [50, 50, null, null, null];
      const right = [null, null, null, 50, 50];
      const empty = [null, null, null, null, null];
      const config = { width: 480, height: 240, dpr: 1, xAxis: axis, yAxis: axis,
        series: [{ color: '#ff0000', width: .5 }],
        operations: [full, joint, left, right, empty].map(y => ({ kind: 'data', x, series: [y] })),
      };
      const frame = canvas => canvas.getContext('2d').getImageData(0, 0, 480, 240).data;
      const redColumns = pixels => {
        const cols = new Set();
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] > pixels[i + 1] && pixels[i] > pixels[i + 2]) cols.add(i / 4 % 480);
        }
        return [...cols].sort((a, b) => a - b);
      };
      const columns = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
      const checkColumns = (frames, label) => {
        const a = columns(48, 153);
        const b = columns(363, 468);
        const expected = [columns(48, 468), [...a, ...b], a, b, []];
        check(JSON.stringify(frames.map(redColumns)) === JSON.stringify(expected), `${label}: red columns`);
      };
      const equal = (a, b) => a.every((byte, i) => byte === b[i]);
      const checkComposition = (both, a, b, base, label) => {
        let changedLeft = false;
        let changedRight = false;
        for (let i = 0; i < base.length; i += 4) {
          const aChanged = [0, 1, 2, 3].some(c => a[i + c] !== base[i + c]);
          const bChanged = [0, 1, 2, 3].some(c => b[i + c] !== base[i + c]);
          if (aChanged || bChanged) {
            const col = i / 4 % 480;
            const row = Math.floor(i / 4 / 480);
            check((row === 101 || row === 102) &&
              (aChanged ? col >= 48 && col <= 153 : col >= 363 && col < 468), `${label}: ink at ${col},${row}`);
          }
          check(!(aChanged && bChanged), `${label}: standalone overlap at pixel ${i / 4}`);
          const expected = aChanged ? a : b;
          for (let c = 0; c < 4; c++) check(both[i + c] === expected[i + c], `${label}: RGBA byte ${i + c}`);
          changedLeft ||= aChanged;
          changedRight ||= bChanged;
        }
        check(changedLeft && changedRight, `${label}: missing standalone ink`);
      };

      const recorder = recordCanvas();
      const upstream = prepareUpstream(config);
      let record;
      try {
        upstream.create();
        const frames = [];
        for (const index of config.operations.keys()) {
          recorder.clear();
          upstream.apply(index);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          frames.push(frame(upstream.canvas));
          if (index === 1) record = { layout: upstream.snapshot(), strokes: [...recorder.strokes] };
        }
        checkColumns(frames, 'pinned upstream');
      } finally {
        upstream.destroy();
        recorder.dispose();
      }

      const hashes = {};
      for (const target of ['js', 'wasm-gc']) {
        const renderer = await loadRenderer(target, font);
        const canvas = document.createElement('canvas');
        hashes[target] = [];
        const capture = (xs, ys, preserveView = false) => {
          check(renderer.setData(xs, ys, { preserveView }), `${target}: data rejected`);
          renderer.draw();
          return frame(canvas);
        };
        const remember = async pixels => hashes[target].push(
          Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))));
        try {
          renderer.prepare(config, canvas);
          renderer.create();
          const frames = config.operations.map((op, index) => {
            const pixels = capture(op.x, op.series);
            if (index === 1) check(JSON.stringify(renderer.layout().paths[0]) === JSON.stringify(paths),
              `${target}: gapped paths changed`);
            return pixels;
          });
          checkColumns(frames, target);
          checkComposition(...frames.slice(1), `${target} automatic ranges`);
          await remember(frames[1]);

          for (const width of [.5, 1.5]) {
            renderer.prepare({ ...config, operations: [], series: [
              { color: '#275e94b3', width: 2 }, { color: '#c1121f99', width },
            ] }, canvas);
            renderer.create();
            check(renderer.setView([0, 4], [0, 100]), `${target}: view rejected`);
            const drawOnLayer = (xs, ys) => capture(xs, [full, ys], true);
            const fractional = [0, 1.002, 2, 3.006, 4];
            const both = drawOnLayer(fractional, joint);
            const a = drawOnLayer(fractional, left);
            const b = drawOnLayer(fractional, right);
            const base = drawOnLayer(fractional, empty);
            checkComposition(both, a, b, base, `${target} translucent width ${width}`);
            check(base[(102 * 480 + 80) * 4] !== 255, `${target}: missing earlier layer`);
            await remember(both);

            if (width === .5) {
              const unsafe = [0, 1.002, 1.004, 1.006, 4];
              const shared = drawOnLayer(unsafe, joint);
              const [p, q] = renderer.layout().paths[1];
              check(p[1].x < q[0].x && Math.floor(p[1].x) === Math.floor(q[0].x),
                `${target}: unsafe fractional fixture`);
              const unsafeBase = drawOnLayer(unsafe, empty);
              check(equal(shared, unsafeBase), `${target}: shared column recovered`);
              check(!equal(drawOnLayer(unsafe, left), unsafeBase) && !equal(drawOnLayer(unsafe, right), unsafeBase),
                `${target}: unsafe standalone control missing ink`);
              check(equal(drawOnLayer(fractional, [50, 50, null, 60, 60]), base),
                `${target}: mixed rows recovered`);
            }
          }
        } finally {
          renderer.destroy();
        }
      }
      return { hashes, record, series: config.series };
    }, paths);
    assert.deepEqual(visibleSegments(result.record, { series: result.series }), [paths]);
    assert.deepEqual(result.hashes.js, result.hashes['wasm-gc']);
  } finally {
    await page.close();
  }
  console.log('PASS JS and WasmGC: gapped thin strokes, pinned upstream segments, and disjoint RGBA composition');
}
