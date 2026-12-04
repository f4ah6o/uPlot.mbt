import assert from 'node:assert/strict';

export async function checkReverseY(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const depths = await page.evaluate(async dpr => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const check = (condition, text) => { if (!condition) throw new Error(text); };
        const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const normalized = (y, plot) => (y - plot.top) / plot.height;
        const axis = { title: '', size: 46, titleSize: 0, spacing: 40, fontSize: 12 };
        const width = 360, height = 240;
        const x = new Float64Array([0, 1, 2, 3]);
        const depth = new Float32Array([4, 10, 24, 36]);
        const xView = [-0.25, 3.25], yView = [0, 40];
        const ready = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const upstream = new window.uPlot({
          width, height, pxAlign: 0, cursor: { show: false }, legend: { show: false },
          axes: [axis, axis], scales: { x: { time: false, range: xView }, y: { range: yView, dir: -1 } },
          series: [{}, { stroke: '#005adc', width: 1, points: { show: true, size: 6, width: 0, fill: '#005adc' } }],
        }, [x, depth], document.querySelector('#upstream'));
        await ready();
        const upstreamProportion = normalized(upstream.valToPos(10, 'y', true), upstream.bbox);
        const [, , blue, alpha] = upstream.ctx.getImageData(Math.round(upstream.valToPos(1, 'x', true)),
          Math.round(upstream.valToPos(10, 'y', true)), 1, 1).data;
        check(blue === 220 && alpha === 255 && upstream.data[1][1] === 10, 'no positive upstream depth ink');
        upstream.destroy();

        for (const target of ['js', 'wasm-gc']) {
          const render = async (opts, xs, rows, yr, xr = xView) => {
            const r = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            const config = { width, height, dpr, xAxis: axis, yAxis: axis, operations: [], ...opts };
            r.prepare(config, canvas);
            r.create();
            check(r.setData(xs, rows) && r.setView(xr, yr), 'could not initialize ' + target);
            r.draw();
            return { r, ctx, canvas, config };
          };
          const primary = await render({
            reverseY: true, series: [{ color: '#005adc', width: 1, points: { show: true } }],
          }, x, [depth], yView);
          const { r, ctx, canvas, config } = primary;
          for (let i = 0; i < 2; i++) {
            const { plot, paths, y_ticks } = r.layout();
            check(equal(r.viewRanges().y_range, { min: 0, max: 40 }), 'mutated range');
            check(equal(r.sampleAt(1), [1, [10]]), 'mutated raw depth');
            check(equal(r.nearestXSample(r.xValToPos(1)), [1, 1]), 'mutated nearest-X interaction');
            check(normalized(paths[0][0][1].y, plot) === 0.25, 'depth drawn on the wrong side');
            check(y_ticks[0].value === 0 && y_ticks[0].position === plot.top &&
              y_ticks.at(-1).value === 40 && y_ticks.at(-1).position === plot.top + plot.height,
            'ticks or bounds reversed in data space');
            const pointX = Math.round(paths[0][0][1].x);
            const paint = y => Array.from(ctx.getImageData(pointX, Math.round(y), 1, 1).data);
            check(equal(paint(paths[0][0][1].y), [0, 90, 220, 255]), 'depth point ink missing');
            check(!equal(paint(plot.top + plot.height * 0.75), [0, 90, 220, 255]), 'old reflected point remains');
            if (i === 0) {
              const before = canvas.toDataURL();
              check(!r.setView(xView, [40, 0]), 'descending bounds accepted');
              for (const bad of ['true', -1, undefined, null, new Boolean(true)]) {
                let rejected = false;
                try { r.prepare({ ...config, reverseY: bad }, canvas); }
                catch (error) { rejected = error instanceof TypeError; }
                check(rejected && canvas.toDataURL() === before, 'invalid option changed live chart');
              }
              check(r.setData(x, [depth], { preserveView: true }), 'view-preserving replacement failed');
              check(r.setSize(437, 269), 'resize failed');
              r.draw();
            }
          }
          r.destroy();

          const crop = ({ r, ctx }) => {
            const p = r.plotBox(), left = Math.ceil(p.left) + 1, top = Math.ceil(p.top) + 1;
            const right = Math.floor(p.left + p.width) - 1, bottom = Math.floor(p.top + p.height) - 1;
            return ctx.getImageData(left, top, right - left, bottom - top).data;
          };
          const signed = [-16, 16], zoom = [0.25, 2.75];
          const rows = [[-24, 8, null, 16], [-12, undefined, 24, -8], [12, -8, 8, -12]];
          const style = [
            { color: '#005adc', width: 2, fill: '#005adc60', fillTo: 4, points: { show: true } },
            { color: '#e01419', width: 2, pathStyle: 'stepAfter', fill: '#e0141960', fillTo: -8 },
            { color: '#0ea663', width: 2, pathStyle: 'stepBefore', showIsolatedPoints: true },
          ];
          const barStyle = [{ color: '#0ea663', width: 2, pathStyle: 'bars', barWidthX: 0.55, fill: '#0ea663' }];
          for (const [series, values] of [[style, rows], [barStyle, [[8, -12, 0, 12]]]]) {
            const depth = await render({ reverseY: true, series }, x, values, signed, zoom);
            const reflected = await render({
              series: series.map(s => s.fillTo === undefined ? s : { ...s, fillTo: -s.fillTo }),
            }, x, values.map(row => row.map(v => v == null ? v : -v)), signed, zoom);
            const a = crop(depth), b = crop(reflected);
            check(a.length === b.length && a.every((v, i) => v === b[i]),
              `${target}: reflected line/step/bar/grid/fill pixels differ at DPR ${dpr}`);
            if (series === barStyle) {
              const { r, ctx } = depth, plot = r.plotBox();
              const colored = (x, y) => ctx.getImageData(Math.round(plot.left + plot.width * (x - 0.25) / 2.5),
                Math.round(plot.top + plot.height * (y + 16) / 32), 1, 1).data[1] === 166;
              check(colored(1, -6) && !colored(1, 6), 'negative bar must extend upward from zero');
              check(colored(3 - 0.26, 6) && !colored(3 - 0.26, -6), 'positive bar must extend downward from zero');
              check(!colored(2, -6) && !colored(2, 6), 'zero should not draw a bar');
            }
            depth.r.destroy();
            reflected.r.destroy();
          }
        }
        return upstreamProportion;
      }, dpr);
      assert.ok(Math.abs(depths - 0.25) < 0.005, 'upstream direction disagrees with port');
      console.log(`PASS JS and WasmGC DPR ${dpr}: upstream positive depth, reverse Y ticks, clipping, points, fill and signed bars`);
    } finally {
      await page.close();
    }
  }
}
