import assert from 'node:assert/strict';
import { compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkConstantClip(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const cases = await page.evaluate(async dpr => {
        if (devicePixelRatio !== dpr) throw new Error(`Expected browser DPR ${dpr}`);
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const axis = { size: 44, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
        const color = '#c1121f';
        const stamp = 1_700_000_000_000_001;
        const time = [stamp - 1, stamp + 1];
        const zoom = [1, 2];
        const cases = [];
        for (const orientation of ['vertical', 'horizontal']) {
          const vertical = orientation === 'vertical';
          const x = vertical ? [stamp, stamp] : [0, 3];
          const y = vertical ? [0, 3] : [stamp, stamp];
          const view = { kind: 'view', x: vertical ? time : zoom, y: vertical ? zoom : time };
          const config = {
            width: 320, height: 200, dpr, xAxis: axis, yAxis: axis,
            series: [{ color, width: 2 }],
            operations: [{ kind: 'data', x, series: [y] }, view],
          };
          const recorder = recordCanvas();
          const upstream = prepareUpstream(config);
          let record;
          try {
            upstream.create();
            await Promise.resolve();
            recorder.clear();
            upstream.apply(1);
            record = {
              layout: upstream.snapshot(),
              strokes: recorder.strokes.filter(stroke => stroke.color === color),
            };
          } finally {
            upstream.destroy();
            recorder.dispose();
          }

          const paths = {};
          for (const target of ['js', 'wasm-gc']) {
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            const check = (ok, detail) => {
              if (!ok) throw new Error(`${target} ${orientation} DPR ${dpr}: ${detail}`);
            };
            try {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              check(renderer.setView(view.x, view.y), 'zoom rejected');
              paths[target] = renderer.layout().paths[0];
              const { width, height } = canvas;
              const ctx = canvas.getContext('2d');
              const frame = () => {
                renderer.draw();
                return ctx.getImageData(0, 0, width, height).data;
              };
              const actual = frame();
              check(renderer.setData(vertical ? x : zoom, [vertical ? zoom : y], { preserveView: true }),
                'preclipped data rejected');
              const control = frame();
              check(control.some((byte, i) => i % 4 === 0 && byte > control[i + 2]),
                'preclipped control has no series ink');
              check(canvas.width === width && canvas.height === height &&
                actual.every((byte, i) => byte === control[i]), 'full RGBA differs from preclipped control');
              const controlPaths = renderer.layout().paths[0];
              check(JSON.stringify(paths[target]) === JSON.stringify(controlPaths),
                'projected path differs from preclipped control');
            } finally {
              renderer.destroy();
            }
          }
          cases.push({ orientation, record, paths, series: config.series });
        }
        return cases;
      }, dpr);

      for (const { orientation, record, paths, series } of cases) {
        const expected = visibleSegments(record, { series });
        assert.equal(expected[0].length, 1, `pinned upstream ${orientation} DPR ${dpr}`);
        for (const [target, path] of Object.entries(paths)) {
          compareSegments([segmentPairs(path)], expected, `${target} ${orientation} DPR ${dpr}`);
        }
      }
      console.log(`PASS JS and WasmGC DPR ${dpr}: constant clip on both axes, pinned upstream paths and exact full RGBA`);
    } finally {
      await page.close();
    }
  }
}
