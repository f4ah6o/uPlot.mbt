import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compareLayout, compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkXEdgeLabels(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const { config, upstream, js, wasm } = await page.evaluate(async dpr => {
        if (devicePixelRatio !== dpr) throw new Error(`Expected browser DPR ${dpr}`);
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const stamp = 1_700_000_100;
        const xAxis = { title: '', size: 36, titleSize: 0, spacing: 140, fontSize: 12 };
        const config = {
          width: 486, height: 240, dpr, xAxis, yAxis: { ...xAxis, size: 14 },
          series: [{ color: '#005adc', width: 2 }],
          operations: [
            { kind: 'data', x: [stamp - 100, stamp - 50, stamp, stamp + 50, stamp + 100], series: [[1, 3, 2, 1, 2]] },
            ...[[stamp, stamp + 100], [stamp - 50, stamp + 50], [stamp - 100, stamp]]
              .map(x => ({ kind: 'view', x, y: [0, 4] })),
          ],
        };

        function capture(canvas, layout) {
          const ticks = layout.x_ticks;
          const index = ticks.findIndex(tick => tick.value === stamp);
          const tick = ticks[index];
          if (tick?.label !== '1,700,000,100') throw new Error('Missing target label');
          const { width, height } = canvas;
          const ctx = canvas.getContext('2d');
          const rgba = ctx.getImageData(0, 0, width, height).data;
          const x0 = Math.round(tick.position);
          const plotBottom = layout.plot.top + layout.plot.height;
          const y0 = Math.ceil(plotBottom + 9 * dpr);
          const left = index === 0 ? 0 : Math.ceil((ticks[index - 1].position + tick.position) / 2);
          const right = index === ticks.length - 1 ? width :
            Math.ceil((ticks[index + 1].position + tick.position) / 2);
          const grayInk = (x, y) => {
            const p = (y * width + x) * 4;
            return rgba[p] === rgba[p + 1] && rgba[p] === rgba[p + 2] && rgba[p + 3] > 0 ? 255 - rgba[p] : 0;
          };
          const mask = [];
          for (let y = y0; y < height; y++) {
            for (let x = left; x < right; x++) {
              const coverage = grayInk(x, y);
              if (coverage) mask.push([x - x0, y - y0, coverage]);
            }
          }
          const onTick = y => [-1, 0, 1].some(dx => grayInk(x0 + dx, y) > 0);
          return { layout, width, height, index, x: tick.position, mask,
            grid: onTick(Math.round(layout.plot.top + 3 * dpr)),
            mark: onTick(Math.round(plotBottom + 2 * dpr)) };
        }

        const upstream = [];
        const recorder = recordCanvas();
        const oracle = prepareUpstream(config);
        try {
          oracle.create();
          await Promise.resolve();
          for (const i of [1, 2, 3]) {
            recorder.clear();
            oracle.apply(i);
            upstream.push({ ...capture(oracle.canvas, oracle.snapshot()), strokes: structuredClone(recorder.strokes) });
          }
        } finally {
          oracle.destroy();
          recorder.dispose();
        }

        async function moonFrames(target) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          try {
            renderer.prepare(config, canvas);
            renderer.create();
            renderer.apply(0);
            return config.operations.slice(1).map(({ x, y }) => {
              if (!renderer.setView(x, y)) throw new Error('Expected valid X/Y bounds');
              renderer.draw();
              return capture(canvas, renderer.layout());
            });
          } finally {
            renderer.destroy();
          }
        }
        return { config, upstream, js: await moonFrames('js'), wasm: await moonFrames('wasm-gc') };
      }, dpr);

      const checkFrames = (frames, target) => {
        const [left, center, right] = frames;
        for (const [index, frame] of frames.entries()) {
          const name = `${target} DPR ${dpr} frame ${index}`;
          assert.equal(frame.width, Math.round(config.width * dpr), `${name} width`);
          assert.equal(frame.height, Math.round(config.height * dpr), `${name} height`);
          assert.ok(frame.grid && frame.mark && frame.mask.length > 0, `${name} ink`);
          assert.ok(Number.isInteger(frame.x - center.x), `${name} backing-pixel phase`);
          if (target !== 'upstream') {
            compareLayout(frame.layout, upstream[index].layout, name);
            compareSegments(frame.layout.paths.map(segmentPairs), visibleSegments(upstream[index], config), name);
          }
        }
        assert.equal(left.index, 0);
        assert.ok(center.index > 0 && center.index < center.layout.x_ticks.length - 1);
        assert.equal(right.index, right.layout.x_ticks.length - 1);
      };

      checkFrames(upstream, 'upstream');
      const upstreamCenter = new Set(upstream[1].mask.map(([x, y]) => `${x},${y}`));
      for (const edge of [upstream[0], upstream[2]]) {
        assert.ok(edge.mask.length < upstreamCenter.size, `pinned upstream clips at DPR ${dpr}`);
        assert.ok(edge.mask.every(([x, y]) => upstreamCenter.has(`${x},${y}`)));
      }

      for (const [target, frames] of [['js', js], ['wasm-gc', wasm]]) {
        checkFrames(frames, target);
        const [left, center, right] = frames;
        const cols = center.mask.map(([x]) => x);
        for (const [side, edge, bound] of [['left', left, Math.min(...cols)], ['right', right, Math.max(...cols)]]) {
          // The first/last covered column of this fixture meets the canvas edge.
          const shift = (side === 'left' ? 0 : edge.width - 1) - Math.round(edge.x) - bound;
          const name = `${target} ${side} edge DPR ${dpr}`;
          assert.ok(side === 'left' ? shift > 0 : shift < 0, `${name} translates inwards`);
          assert.deepEqual(edge.mask, center.mask.map(([x, y, coverage]) => [x + shift, y, coverage]), name);
        }
      }
      assert.deepEqual(js.map(frame => frame.mask), wasm.map(frame => frame.mask));
      console.log(`PASS JS and WasmGC DPR ${dpr}: both full X edge label masks and pinned upstream geometry`);
      checkCollisionMasks(await page.evaluate(captureXEdgeCollisions, dpr), dpr);
      console.log(`PASS JS and WasmGC DPR ${dpr}: both tight X edges preserve clipped masks and adjacent ink`);
      if (dpr === 1) {
        await checkDistantCollision(page);
        await checkClippedCenter(page);
      }
    } finally {
      await page.close();
    }
  }
}

async function checkClippedCenter(page) {
  const masks = await page.evaluate(async () => {
    const { loadFont, loadRenderer } = await import('/demo/renderer.js');
    const font = await loadFont();
    const xAxis = { title: '', titleSize: 0, size: 19, spacing: 20, fontSize: 128 };
    const config = { xAxis, yAxis: { ...xAxis, size: 0 }, width: 64, height: 100, dpr: 1,
      series: [{ color: '#264ead', width: 2 }], operations: [] };
    const rows = [];
    for (const target of ['js', 'wasm-gc']) {
      const renderer = await loadRenderer(target, font);
      const canvas = document.createElement('canvas');
      try {
        renderer.prepare(config, canvas);
        renderer.create();
        if (!renderer.setData([0, 1, 2], [[1, 2, 3]]) || !renderer.setView([0, 2], [0, 4])) {
          throw new Error('Expected clipped-center fixture view');
        }
        renderer.draw();
        const { plot, x_ticks: ticks } = renderer.layout();
        const data = canvas.getContext('2d').getImageData(0, plot.top + plot.height + 9,
          canvas.width, canvas.height - plot.top - plot.height - 9).data;
        const ink = [];
        for (let i = 0; i < data.length; i += 4) if (data[i] < 240) ink.push(i / 4);
        rows.push({ target, ticks: ticks.map(t => t.position), ink });
      } finally {
        renderer.destroy();
      }
    }
    return rows;
  });
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  // Only the final raster row (99) has text ink. The middle digit is fully
  // clipped vertically, so it must not hide a potential meeting of the edges.
  const last = (99 - 78) * 64;
  for (const { target, ticks, ink } of masks) {
    assert.deepEqual(ticks, [12, 32, 52], target);
    assert.deepEqual(ink, [...range(3, 20), ...range(43, 61)].map(i => last + i), target);
  }
  console.log('PASS JS and WasmGC: both X edges stay separate when the center label has no visible ink');
}

async function checkDistantCollision(page) {
  const font = await readFile(new URL('../fixtures/x-edge-labels.ttf', import.meta.url));
  const frames = await page.evaluate(async fontBytes => {
    const { loadRenderer } = await import('/demo/renderer.js');
    const xAxis = { title: '', size: 70, titleSize: 0, spacing: 50, fontSize: 40 };
    const config = {
      width: 134, height: 180, dpr: 1, xAxis, yAxis: { ...xAxis, size: 0 },
      series: [{ color: '#264ead', width: 2 }], operations: [],
    };
    const frames = [];
    for (const target of ['js', 'wasm-gc']) {
      const renderer = await loadRenderer(target, new Uint8Array(fontBytes));
      const canvas = document.createElement('canvas');
      try {
        renderer.prepare(config, canvas);
        renderer.create();
        if (!renderer.setData([8, 9, 10], [[1, 2, 3]]) || !renderer.setView([8, 10], [0, 4])) {
          throw new Error('Expected the variable-width collision view');
        }
        renderer.draw();
        const { plot, x_ticks: ticks } = renderer.layout();
        const ctx = canvas.getContext('2d');
        const y = plot.top + plot.height + 9;
        const row = offset => {
          const { data } = ctx.getImageData(0, y + offset, canvas.width, 1);
          return Array.from({ length: canvas.width }, (_, x) => data[x * 4]);
        };
        frames.push({ target, ticks, wideRow: row(8), narrowRow: row(26) });
      } finally {
        renderer.destroy();
      }
    }
    return frames;
  }, [...font]);
  for (const { target, ticks, wideRow, narrowRow } of frames) {
    assert.deepEqual(ticks.map(({ label, position }) => [label, position]),
      [['8', 12], ['9', 67], ['10', 122]], target);
    // Original wide marks leave columns 42–55 white. The proposed 8
    // reaches column 59 and joins the 10 even though it clears the 9.
    assert.deepEqual(wideRow, wideRow.map((_, x) => x < 42 || x >= 56 ? 0 : 255),
      `${target} preserves both clipped wide labels and their gap`);
    assert.deepEqual(narrowRow, narrowRow.map((_, x) => x >= 65 && x < 69 ? 0 : 255),
      `${target} preserves the narrow interior label`);
  }
  console.log('PASS JS and WasmGC: variable-width X labels preserve the gap between opposite edges');
}

async function captureXEdgeCollisions(dpr) {
  const { loadFont, loadRenderer } = await import('/demo/renderer.js');
  const font = await loadFont();
  const stamp = 1_700_000_100;
  const axis = { title: '', size: 36, titleSize: 0, spacing: 140, fontSize: 12 };
  const rows = [];
  for (const target of ['js', 'wasm-gc']) {
    const renderer = await loadRenderer(target, font);
    const canvas = document.createElement('canvas');
    try {
      function prepare(width, spacing) {
        renderer.prepare({
          width, height: 240, dpr,
          xAxis: { ...axis, spacing }, yAxis: { ...axis, size: 14 },
          series: [{ color: '#005adc', width: 2 }], operations: [],
        }, canvas);
        renderer.create();
        if (!renderer.setData(
          Array.from({ length: 9 }, (_, i) => stamp + (i - 4) * 25),
          [[1, 2, 3, 2, 1, 2, 3, 2, 1]],
        )) throw new Error('Expected collision fixture data');
      }

      function capture(domain) {
        if (!renderer.setView(domain, [0, 4])) throw new Error('Expected collision fixture view');
        renderer.draw();
        const { plot, x_ticks: ticks } = renderer.layout();
        const { width, height } = canvas;
        const y0 = Math.ceil(plot.top + plot.height + 9 * dpr);
        const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
        function mask(left, right) {
          const pixels = [];
          for (let y = y0; y < height; y++) {
            for (let x = left; x < right; x++) {
              const coverage = 255 - data[(y * width + x) * 4];
              if (coverage) pixels.push([x, y - y0, coverage]);
            }
          }
          return pixels;
        }
        return { ticks, width, mask };
      }

      for (const side of ['left', 'right']) {
        const left = side === 'left';
        // Use Astra's exact right-hand fixture. The slightly narrower left
        // fixture makes the proposed movement intersect painted columns too.
        const width = left ? 470 : 486;
        prepare(width, 95);
        const edge = capture(left ? [stamp, stamp + 100] : [stamp - 100, stamp]);
        const fromEdge = left ? edge.ticks : edge.ticks.toReversed();
        const [outer, neighbor, next] = fromEdge;
        if (outer?.value !== stamp || neighbor?.value !== stamp + (left ? 25 : -25) || !next) {
          throw new Error('Expected outer label and immediate X neighbor');
        }
        const split = Math.ceil((neighbor.position + next.position) / 2);
        const actual = left ? edge.mask(0, split) : edge.mask(split, edge.width);

        prepare(width, 190);
        function centered(tick) {
          const ref = capture([tick.value - 25, tick.value + 25]);
          const [first, center, last] = ref.ticks;
          if (ref.ticks.length !== 3 || center?.value !== tick.value || center.label !== tick.label) {
            throw new Error('Expected independent centered reference label');
          }
          const lo = Math.ceil((first.position + center.position) / 2);
          const hi = Math.ceil((center.position + last.position) / 2);
          const shift = tick.position - center.position;
          const mask = ref.mask(lo, hi);
          if (!Number.isInteger(shift) || !mask.length || mask.some(([x]) => x <= lo || x >= hi - 1)) {
            throw new Error('Expected uncut same-phase reference ink');
          }
          return mask.map(([x, y, coverage]) => [x + shift, y, coverage]);
        }

        rows.push({ target, side, width: edge.width, actual,
          outer: centered(outer), neighbor: centered(neighbor) });
      }
    } finally {
      renderer.destroy();
    }
  }
  return rows;
}

function checkCollisionMasks(rows, dpr) {
  const bounds = mask => [Math.min(...mask.map(([x]) => x)), Math.max(...mask.map(([x]) => x))];
  for (const { target, side, width, actual, outer, neighbor } of rows) {
    const name = `${target} ${side} collision DPR ${dpr}`;
    const left = side === 'left';
    const [lo, hi] = bounds(outer);
    const [nearLo, nearHi] = bounds(neighbor);
    const shift = left ? -lo : width - 1 - hi;
    const visible = outer.filter(([x]) => x >= 0 && x < width);
    assert.ok(visible.length > 0 && visible.length < outer.length, `${name} clips`);
    assert.ok(left ? hi < nearLo : lo > nearHi, `${name} starts separated`);
    const neighborPixels = new Set(neighbor.map(([x, y]) => `${x},${y}`));
    assert.ok(outer.some(([x, y]) => neighborPixels.has(`${x + shift},${y}`)),
      `${name} an inward fit would overlay painted pixels`);

    // Compare every pixel in the pair's region. The references are separated
    // at their original locations, so coverage needs no compositing.
    const expected = [...visible, ...neighbor].sort(([ax, ay], [bx, by]) => ay - by || ax - bx);
    assert.deepEqual(actual, expected, `${name} preserves clipped edge and unchanged neighbor`);
  }
}
