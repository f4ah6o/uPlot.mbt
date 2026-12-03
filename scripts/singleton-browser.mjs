export async function checkSingletons(browser, url, { width, height, xAxis, yAxis }) {
  for (const dpr of [1, 2, 1.25]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ width, height, xAxis, yAxis, dpr }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const check = (ok, label) => {
          if (!ok) throw new Error(`Singleton DPR ${dpr}: ${label}`);
        };
        check(devicePixelRatio === dpr, 'browser DPR');
        const colors = ['#ff0000', '#0000ff'];
        const series = colors.map(color => ({ color, width: 2 }));
        const ink = (canvas, channel) => {
          const { width, height } = canvas;
          const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
          const points = [];
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] && data[i + channel] > data[i + (2 - channel)]) {
              const pixel = i / 4;
              points.push([pixel % width + 0.5, Math.floor(pixel / width) + 0.5]);
            }
          }
          return points;
        };
        const position = ({ left, top, width, height }, x, y) =>
          [left + width * x, top + height * y];
        const near = (points, [x, y]) =>
          points.some(([px, py]) => Math.abs(px - x) <= 1 && Math.abs(py - y) <= 1);
        const center = points => points.reduce(([x, y], [px, py]) =>
          [x + px / points.length, y + py / points.length], [0, 0]);

        // Pinned demos/no-data.js, lines 93–100, renders [[1], [1]] with default points.
        // Use a saturated stroke to isolate the point from the neutral axes and grid.
        const oracle = new uPlot({
          width, height,
          scales: { x: { time: false } },
          series: [{}, { stroke: colors[0] }],
          cursor: { show: false }, legend: { show: false },
        }, [[1], [1]], document.querySelector('#upstream'));
        await Promise.resolve();
        const oracleInk = ink(oracle.ctx.canvas, 0);
        const bbox = oracle.bbox;
        const oracleCenter = [oracle.valToPos(1, 'x', true), oracle.valToPos(1, 'y', true)];
        const normalized = [
          (oracleCenter[0] - bbox.left) / bbox.width,
          (oracleCenter[1] - bbox.top) / bbox.height,
        ];
        check(oracleInk.length > 0 &&
          center(oracleInk).every((value, i) => Math.abs(value - oracleCenter[i]) <= 1.25),
        'pinned upstream singleton point');
        oracle.destroy();

        const view = (x, y) => ({ kind: 'view', x, y });
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          renderer.prepare({
            width, height, dpr, xAxis, yAxis, series,
            operations: [
              view([-1, 3], [-2, 2]),
              view([1, 3], [-2, 2]),
              view([-1, 3], [0.001, 1.999]),
            ],
          }, canvas);
          renderer.create();
          const frames = () => {
            renderer.draw();
            return [ink(canvas, 0), ink(canvas, 2)];
          };
          const replace = (x, values, preserveView = false) =>
            check(renderer.setData(x, values, { preserveView }), `${target}: setData`);
          const point = (points, x, y, channel = 0) => {
            const expected = position(renderer.layout().plot, x, y);
            const [px, py] = expected.map(Math.floor);
            const rgba = canvas.getContext('2d').getImageData(px, py, 1, 1).data;
            check(points.length >= 12 * dpr ** 2 && rgba[channel] === 255 &&
              rgba[1] === 0 && rgba[2 - channel] === 0 && rgba[3] === 255 &&
              center(points).every((value, i) => Math.abs(value - expected[i]) <= 1),
            `${target}: singleton color and center at ${x}, ${y}`);
          };
          const empty = (points, label) => check(points.length === 0, `${target}: ${label}`);
          for (const points of frames()) empty(points, 'empty chart has series ink');

          replace([1], [[1], [null]]);
          let [red, blue] = frames();
          point(red, ...normalized);
          empty(blue, 'null sample has ink');

          replace([0, 2], [[0, 1], [undefined, 2]]);
          [red, blue] = frames();
          const { plot, y_range: yRange } = renderer.layout();
          check(red.length > plot.width &&
            near(red, position(plot, 0.5, (yRange.max - 0.5) / (yRange.max - yRange.min))),
          `${target}: two-row line at projected midpoint`);
          empty(blue, 'isolated value in two rows has ink');

          replace([1], [[0], [1]]);
          renderer.apply(0);
          [red, blue] = frames();
          point(red, 0.5, 0.5);
          point(blue, 0.5, 0.25, 2);
          const beforeResize = renderer.layout().plot;
          check(renderer.setSize(417.5, 253.25) &&
            canvas.width === Math.round(417.5 * dpr) && canvas.height === Math.round(253.25 * dpr) &&
            renderer.layout().plot.width < beforeResize.width &&
            renderer.layout().plot.height < beforeResize.height, `${target}: resize geometry`);
          [red, blue] = frames();
          point(red, 0.5, 0.5);
          point(blue, 0.5, 0.25, 2);
          check(renderer.setSeriesVisible(0, false), `${target}: hide rejected`);
          [red, blue] = frames();
          empty(red, 'hidden zero has ink');
          point(blue, 0.5, 0.25, 2);
          check(renderer.setSeriesVisible(0, true), `${target}: show rejected`);
          point(frames()[0], 0.5, 0.5);

          replace([1], [[0], [2]], true);
          renderer.apply(1);
          [red, blue] = frames();
          const edge = renderer.layout().plot;
          check(near(red, position(edge, 0, 0.5)) && near(blue, position(edge, 0, 0)),
            `${target}: inclusive X minimum and Y maximum`);
          check([...red, ...blue].every(([x, y]) => x > edge.left - 0.5 && y > edge.top - 0.5),
            `${target}: marker leaked outside the clip`);
          check(renderer.setXRange(1.001, 3), `${target}: X range rejected`);
          for (const points of frames()) empty(points, 'marker center outside X has ink');
          renderer.apply(2);
          [red, blue] = frames();
          empty(red, 'marker center below Y has ink');
          empty(blue, 'marker center above Y has ink');
          renderer.apply(0);
          replace([1], [[null], [undefined]], true);
          for (const points of frames()) empty(points, 'missing singleton sample has ink');
          renderer.destroy();
        }
      }, { width, height, xAxis, yAxis, dpr });
      console.log(`PASS JS and WasmGC DPR ${dpr}: singleton raster, pinned upstream center, transition, visibility, resize and clip`);
    } finally {
      await page.close();
    }
  }
  await checkLowDprSingletons(browser, url, { width, height, xAxis, yAxis });
}

async function checkLowDprSingletons(browser, url, { width, height, xAxis, yAxis }) {
  for (const [dpr, regressionHeight, yMin] of [[0.25, 362, 0], [0.125, 356, -1]]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ width, height, xAxis, yAxis, dpr, regressionHeight, yMin }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        if (devicePixelRatio !== dpr) throw new Error(`Expected browser DPR ${dpr}, got ${devicePixelRatio}`);
        const centered = [-1, 1];
        const views = [
          [centered, [yMin, 1]],
          [[0, 1], [-1, 0]], // top left
          [[-1, 0], [0, 1]], // bottom right
          [[0.001, 1], centered],
          [[-1, -0.001], centered],
          [centered, [0.001, 1]],
          [centered, [-1, -0.001]],
        ];
        for (const target of ['js', 'wasm-gc']) {
          const check = (ok, label) => {
            if (!ok) throw new Error(`${target} singleton DPR ${dpr}: ${label}`);
          };
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          renderer.prepare({
            width, height, dpr, xAxis, yAxis,
            series: [{ color: '#ff0000', width: 2 }],
            operations: views.map(([x, y]) => ({ kind: 'view', x, y })),
          }, canvas);
          renderer.create();
          check(renderer.setData([0], [[0]]), 'setData');
          const ink = () => {
            renderer.draw();
            const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            const points = [];
            for (let i = 0; i < data.length; i += 4) {
              if (data[i + 3] && data[i] > data[i + 2]) {
                const pixel = i / 4;
                points.push([pixel % canvas.width + 0.5, Math.floor(pixel / canvas.width) + 0.5]);
              }
            }
            return points;
          };
          const point = (x, y, label) => {
            const { plot } = renderer.layout();
            const px = plot.left + x * plot.width;
            const py = plot.top + y * plot.height;
            const points = ink();
            check(points.some(([x, y]) => Math.abs(x - px) <= 1 && Math.abs(y - py) <= 1),
              `${label}: no series ink near projection`);
            // Allow pixels that straddle a fractional clip edge.
            check(points.every(([x, y]) => x + 0.5 > plot.left && x - 0.5 < plot.left + plot.width &&
              y + 0.5 > plot.top && y - 0.5 < plot.top + plot.height), `${label}: series ink outside plot`);
          };
          const resize = (w, h) => {
            check(renderer.setSize(w, h) && canvas.width === Math.round(w * dpr) &&
              canvas.height === Math.round(h * dpr), `resize to ${w} x ${h}`);
          };

          renderer.apply(0);
          const y = 1 / (1 - yMin);
          point(0.5, y, `${width} x ${height}`);
          const original = renderer.layout().plot;
          resize(width, regressionHeight);
          check(renderer.layout().plot.height === original.height + (regressionHeight - height) * dpr,
            'plot height after resize');
          point(0.5, y, `${width} x ${regressionHeight}`);
          check(renderer.setSeriesVisible(0, false) && ink().length === 0, 'hidden singleton has ink');
          check(renderer.setSeriesVisible(0, true), 'show rejected');
          resize(637.5, 361.25);
          renderer.apply(1);
          point(0, 0, 'top-left corner after fractional resize');
          renderer.apply(2);
          point(1, 1, 'bottom-right corner after fractional resize');
          for (let i = 3; i < views.length; i++) {
            renderer.apply(i);
            check(ink().length === 0, `center outside the plot in view ${i} has ink`);
          }
          renderer.destroy();
        }
      }, { width, height, xAxis, yAxis, dpr, regressionHeight, yMin });
      console.log(`PASS JS and WasmGC DPR ${dpr}: singleton raster after resize, projection and clip`);
    } finally {
      await page.close();
    }
  }
}
