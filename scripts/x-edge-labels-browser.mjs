import assert from 'node:assert/strict';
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
    } finally {
      await page.close();
    }
  }
}
