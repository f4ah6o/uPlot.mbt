import assert from 'node:assert/strict';
import { compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkLinearDuplicates(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const result = await page.evaluate(async dpr => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const axis = { size: 44, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
        const color = '#c1121f';
        const config = (x, y, yRange, style = {}) => ({
          width: 320, height: 200, dpr, xAxis: axis, yAxis: axis,
          series: [{ color, width: 6, ...style }],
          operations: [{ kind: 'data', x, series: [y] }, { kind: 'view', x: [0, 2], y: yRange }],
        });
        const check = (ok, label) => {
          if (!ok) throw new Error(`Linear duplicate DPR ${dpr}: ${label}`);
        };
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const sizes = paths => paths.map(path => path.length);
        check(devicePixelRatio === dpr, 'browser DPR');

        const join = [-0.25, 1.25];
        const clip = [-0.2, 1.5];
        const turn = config([0, 1, 2], [0, 1, 0], join);
        const repeatedTurn = config([0, 1, 1, 2], [0, 1, 1, 0], join);
        const clipped = config([1, 1, 1], [0, 2, 1], clip);
        const repeatedClip = config([1, 1, 1, 1], [0, 2, 2, 1], clip);
        const cases = [[turn, repeatedTurn, 1], [clipped, repeatedClip, 0]];

        const upstream = [];
        for (const [base, repeated] of cases) {
          const records = [];
          for (const input of [base, repeated]) {
            const recorder = recordCanvas();
            const chart = prepareUpstream(input);
            try {
              chart.create();
              await Promise.resolve();
              recorder.clear();
              chart.apply(1);
              const strokes = recorder.strokes.filter(stroke => stroke.color === color);
              check(strokes.length === 1 && strokes[0].path.length > 0, 'pinned upstream series stroke');
              const path = strokes[0].path;
              // An initial lineTo implicitly starts a Canvas subpath.
              const starts = path.filter(([op]) => op === 'moveTo').length + Number(path[0][0] === 'lineTo');
              check(starts === 1, 'pinned upstream joined subpath');
              records.push({ layout: chart.snapshot(), strokes });
            } finally {
              chart.destroy();
              recorder.dispose();
            }
          }
          upstream.push(records);
        }

        const renderers = {};
        for (const target of ['js', 'wasm-gc']) {
          const expect = (ok, label) => check(ok, `${target}: ${label}`);
          async function render(input, readFrame = false) {
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            try {
              renderer.prepare(input, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              const paths = renderer.layout().paths[0];
              if (!readFrame) return { paths };
              renderer.draw();
              const { width, height } = canvas;
              const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
              const { x, series: [y] } = input.operations[0];
              x.forEach((rawX, i) => {
                expect(same(renderer.sampleAt(i), [rawX, [y[i]]]), `raw sampleAt row ${i}`);
              });
              expect(renderer.sampleAt(x.length) === null, 'raw row count');
              const nearest = renderer.nearestXSample(renderer.xValToPos(1));
              return { paths, pixels, width, height, nearest };
            } finally {
              renderer.destroy();
            }
          }
          renderers[target] = [];
          for (const [base, repeated, first] of cases) {
            const a = await render(base, true);
            const b = await render(repeated, true);
            expect(same(sizes(a.paths), [3]) && same(b.paths, a.paths), `joined path (tie index ${first})`);
            expect(a.width === b.width && a.height === b.height && a.pixels.length === b.pixels.length &&
              a.pixels.every((byte, i) => byte === b.pixels[i]), `full RGBA frame (tie index ${first})`);
            expect(same(b.nearest, [first, 1]), 'nearest X keeps the first tie');
            renderers[target].push(b.paths);
          }

          const { paths: outside } = await render(config([1, 1, 1, 1], [0, 2, 2.5, 1], clip));
          expect(same(sizes(outside), [2, 2]), 'distinct fully clipped leg still splits');
          const { paths: coincident } = await render(config([0, 1, 1, 2], [1, 0, 1e-20, 1], join));
          expect(same(sizes(coincident), [2, 2]) &&
            same(coincident[0][1], coincident[1][0]), 'distinct raw pair at one projected point still splits');
          const { paths: vertical } = await render(config([0, 1, 1, 2], [0, 1, 0.25, 0], join));
          expect(same(sizes(vertical), [4]) && vertical[0][1].x === vertical[0][2].x &&
            vertical[0][1].y !== vertical[0][2].y, 'true same-X vertical leg');
          for (const spanGaps of [false, true]) {
            const { paths: gap } = await render(
              config([0, 1, 1, 1, 1, 2], [0, 1, 1, null, 0.25, 0], join, { spanGaps }));
            expect(same(sizes(gap), spanGaps ? [4] : [2, 2]), `explicit null with spanGaps=${spanGaps}`);
          }
          for (const pathStyle of ['stepAfter', 'stepBefore']) {
            const step = input => render({ ...input, series: [{ ...input.series[0], pathStyle }] });
            const { paths: base } = await step(turn);
            const { paths: repeated } = await step(repeatedTurn);
            expect(same(sizes(base), [5]) && same(base, repeated), pathStyle);
          }
        }
        return { color, upstream, renderers };
      }, dpr);

      const config = { series: [{ color: result.color }] };
      for (const [i, [base, repeated]] of result.upstream.entries()) {
        const normalized = visibleSegments(base, config);
        assert.equal(normalized[0].length, 2, `pinned upstream DPR ${dpr}, case ${i}`);
        compareSegments(visibleSegments(repeated, config), normalized, `pinned upstream DPR ${dpr}, case ${i}`);
        for (const [target, paths] of Object.entries(result.renderers)) {
          compareSegments([segmentPairs(paths[i])], normalized, `${target} DPR ${dpr}, case ${i}`);
        }
      }
      console.log(`PASS JS and WasmGC DPR ${dpr}: linear duplicate joins, full RGBA and pinned upstream paths`);
    } finally {
      await page.close();
    }
  }
}
