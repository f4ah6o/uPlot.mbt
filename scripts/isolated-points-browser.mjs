export async function checkIsolatedPoints(browser, url, { width, height, xAxis, yAxis }) {
  for (const dpr of [1, 1.25, 0.25, 0.125]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ width, height, xAxis, yAxis, dpr }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const color = '#ff0000';
        const check = (ok, label) => {
          if (!ok) throw new Error(`Isolated points DPR ${dpr}: ${label}`);
        };
        const rgba = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        const red = (bytes, i) => bytes[i] > bytes[i + 2] && bytes[i + 3] > 0;
        const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
        const ink = (bytes, width, selected = i => red(bytes, i)) => {
          const points = [];
          for (let i = 0; i < bytes.length; i += 4) {
            if (selected(i)) points.push([i / 4 % width + 0.5, Math.floor(i / 4 / width) + 0.5]);
          }
          return points;
        };
        const near = (points, [x, y]) =>
          points.some(([px, py]) => Math.abs(px - x) <= 1 && Math.abs(py - y) <= 1);
        check(devicePixelRatio === dpr, 'browser DPR');

        if (dpr === 1) {
          // The coincident gap boundaries from pinned demos/points.js match this
          // interior sparse point. Check selection and center using the vendored build.
          let selected;
          const oracle = new uPlot({
            width, height,
            scales: { x: { time: false, range: [-1, 7] }, y: { range: [-1, 5] } },
            series: [{}, { stroke: color, points: {
              show: false,
              fill: color,
              filter: (u, _series, show, gaps) => {
                selected = [];
                if (!show && gaps) {
                  for (let j = 1; j < gaps.length; j++) {
                    if (gaps[j - 1][1] === gaps[j][0]) selected.push(u.posToIdx(gaps[j][0], true));
                  }
                }
                return selected.length ? selected : null;
              },
            } }],
            cursor: { show: false }, legend: { show: false },
          }, [[0, 1, 2, 3, 4, 5, 6], [1, 2, null, 0, null, 2, 1]], document.querySelector('#upstream'));
          await Promise.resolve();
          const upstream = oracle.ctx.canvas;
          check(selected?.length === 1 && selected[0] === 3 &&
            near(ink(rgba(upstream), upstream.width), [oracle.valToPos(3, 'x', true), oracle.valToPos(0, 'y', true)]),
          'pinned upstream sparse filter selected and painted the interior point');
          oracle.destroy();
        }

        const wholeX = [-1, 9];
        const wholeY = [-1, 5];
        const views = [
          [wholeX, wholeY], [[0, 7], [-1, 0]], [[-1, 0], [0, 5]],
          [[0.001, 7], wholeY], [wholeX, [0.001, 5]],
          [[-0.001, 0.001], wholeY], [wholeX, [-0.001, 0.001]],
        ];
        for (const target of ['js', 'wasm-gc']) {
          const expect = (ok, label) => check(ok, `${target}: ${label}`);
          const make = async flags => {
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            const config = {
              width, height, dpr, xAxis, yAxis, series: [{ color, width: 2, ...flags }],
              operations: views.map(([x, y]) => ({ kind: 'view', x, y })),
            };
            renderer.prepare(config, canvas);
            renderer.create();
            renderer.apply(0);
            return {
              renderer, canvas, config,
              set: (x, y) => expect(renderer.setData(x, [y], { preserveView: true }), 'setData'),
              frame: () => { renderer.draw(); return rgba(canvas); },
            };
          };
          const enabled = await make({ showIsolatedPoints: true });
          const legacy = await make({});
          const disabled = await make({ showIsolatedPoints: false });
          const spanning = await make({ showIsolatedPoints: true, spanGaps: true });
          const noInk = chart => !ink(chart.frame(), chart.canvas.width).length;
          const projection = (x, y) => {
            const { plot, y_range: range } = enabled.renderer.layout();
            return [plot.left + enabled.renderer.xValToPos(x) * dpr,
              plot.top + plot.height * (range.max - y) / (range.max - range.min)];
          };

          legacy.set([0], [3]);
          enabled.set([0], [3]);
          const singleton = legacy.frame();
          expect(!noInk(legacy) && same(enabled.frame(), singleton), 'true singleton raster');
          enabled.set([0, 1], [3, null]);
          expect(same(enabled.frame(), singleton), '[3] to [3, null] preserves the raster');
          legacy.set([0, 1], [3, null]);
          disabled.set([0, 1], [3, null]);
          spanning.set([0, 1], [3, null]);
          expect(noInk(legacy) && same(legacy.frame(), disabled.frame()) && noInk(spanning), 'opt-in and span gating');

          for (const [values, isolated] of [
            [[0, null], [0]], [[null, 0, null], [1]], [[0, null, 1], [0, 2]],
            [[undefined, 0], []], [[undefined, null, undefined], []], [[0, undefined, 1], []],
            [[1, 2, null, 0, null, 2, 1], [3]],
            [[null, 0, undefined, null, 1, undefined, 2, null, 0], [1, 8]],
          ]) {
            const x = values.map((_, i) => i);
            enabled.set(x, values);
            legacy.set(x, values);
            const layout = enabled.renderer.layout();
            expect(JSON.stringify(layout) === JSON.stringify(legacy.renderer.layout()), 'marker affects layout');
            expect(values.every((value, i) => Object.is(enabled.renderer.sampleAt(i)[1][0], value)), 'marker affects sampleAt');
            const withDots = enabled.frame();
            const withoutDots = legacy.frame();
            if (isolated.length === 0) expect(same(withDots, withoutDots), 'unexpected marker');
            const added = ink(withDots, enabled.canvas.width, i => red(withDots, i) && !red(withoutDots, i));
            const centers = isolated.map(i => projection(x[i], values[i]));
            const radius = Math.max(1.5, 3 * dpr) + 0.5;
            expect(centers.every(center => near(added, center)) && added.every(([x, y]) =>
              centers.some(([cx, cy]) => Math.abs(x - cx) <= radius && Math.abs(y - cy) <= radius)),
            `marker positions for ${values.map(String)}`);
          }

          enabled.set([0, 1], [0, null]);
          expect(enabled.renderer.setSeriesVisible(0, false) && noInk(enabled), 'hidden series');
          expect(enabled.renderer.setSeriesVisible(0, true), 'restore visibility');
          const resized = [637.5, 361.25];
          for (const chart of [enabled, legacy]) expect(chart.renderer.setSize(...resized), 'resize');
          legacy.set([0], [0]);
          for (let i = 1; i <= 4; i++) {
            for (const chart of [enabled, legacy]) chart.renderer.apply(i);
            const frame = enabled.frame();
            const points = ink(frame, enabled.canvas.width);
            if (i <= 2) {
              const { left, top, width, height } = enabled.renderer.plotBox();
              expect(near(points, projection(0, 0)) && points.every(([x, y]) =>
                x + 0.5 > left && x - 0.5 < left + width && y + 0.5 > top && y - 0.5 < top + height),
              'inclusive marker and plot clip after resize');
            } else expect(points.length === 0, 'center outside range');
            expect(same(frame, legacy.frame()), 'resize and range retain singleton raster');
          }

          for (const chart of [enabled, legacy]) {
            chart.set([0, 1, 2, 3], [0, undefined, 1, null]);
          }
          for (const i of [5, 6]) {
            for (const chart of [enabled, legacy]) chart.renderer.apply(i);
            expect(same(enabled.frame(), legacy.frame()), 'clipped line cannot become a marker');
          }
          const untouched = document.createElement('canvas');
          for (const value of [null, undefined, 'true', 1, [], {}, new Boolean(false)]) {
            const series = [{ color, width: 2, showIsolatedPoints: value }];
            let rejected = false;
            try { enabled.renderer.prepare({ ...enabled.config, series }, untouched); }
            catch (error) { rejected = error instanceof TypeError; }
            expect(rejected && untouched.width === 300 && untouched.height === 150, 'malformed flag rejected in prepare');
          }
          for (const chart of [enabled, legacy, disabled, spanning]) chart.renderer.destroy();
        }
      }, { width, height, xAxis, yAxis, dpr });
      console.log(`PASS JS and WasmGC DPR ${dpr}: null-isolated raster, legacy pixels, ranges, resize and strict config`);
    } finally {
      await page.close();
    }
  }
}
