import assert from 'node:assert/strict';

export async function checkBrowserMixedBars(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const snapshots = await page.evaluate(async dpr => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const x = [1, 2, 3, 4];
        const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
        const targetLine = { color: '#dc3000', width: 3 };
        const values = [[4, 9, 12, 6], [8, 8, 8, 8]];
        const axis = { show: false, title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
        const width = 400, height = 200;
        const xView = [.5, 4.5], yView = [0, 14];
        const blue = '20,113,218,255', red = '220,48,0,255';
        const probes = [[2, 6], [3, 8], [2.5, 8], [2.5, 6]];
        function expectProbes(read, expected, label) {
          for (const [index, [x, y]] of probes.entries()) {
            const actual = read(x, y).join();
            if (actual !== expected[index]) throw Error(`${label} (${x}, ${y}): ${actual}, expected ${expected[index]}`);
          }
        }
        const upstreamStyles = [
          { stroke: null, width: 0, fill: bar.color, points: { show: false }, paths: uPlot.paths.bars({
            size: [1, Infinity, 0],
            disp: { x0: { unit: 1, values: () => x.map(v => v - .3) },
              size: { unit: 1, values: () => .6 } },
          }) },
          { stroke: targetLine.color, width: targetLine.width, points: { show: false } },
        ];
        const frames = { js: [], 'wasm-gc': [] };
        for (const order of [[0, 1], [1, 0]]) {
          const barIndex = order.indexOf(0), lineIndex = order.indexOf(1);
          const expected = [blue, barIndex === 0 ? red : blue, red];
          const series = order.map(i => [bar, targetLine][i]);
          const ordered = samples => order.map(i => samples[i]);
          const upstream = new uPlot({
            width, height, pxAlign: 0, padding: [12, 12, 12, 12],
            axes: [{ show: false }, { show: false }], scales: { x: { time: false } },
            cursor: { show: false }, legend: { show: false },
            series: [{}, ...ordered(upstreamStyles)],
          }, [x, ...ordered(values)], document.querySelector('#upstream'));
          try {
            upstream.batch(() => {
              upstream.setScale('x', { min: xView[0], max: xView[1] });
              upstream.setScale('y', { min: yView[0], max: yView[1] });
            });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            expectProbes((x, y) => upstream.ctx.getImageData(
              Math.floor(upstream.valToPos(x, 'x', true)),
              Math.floor(upstream.valToPos(y, 'y', true)), 1, 1,
            ).data, [...expected, '0,0,0,0'], 'upstream');
          } finally {
            upstream.destroy();
          }
          for (const backend of ['js', 'wasm-gc']) {
            const renderer = await loadRenderer(backend, font);
            const base = { width, height, dpr, xAxis: axis, yAxis: axis, series };
            const data = { kind: 'data', x, series: ordered(values) };
            const view = { kind: 'view', x: xView, y: yView };
            const config = { ...base, operations: [data, view] };
            const canvas = document.createElement('canvas');
            function activate(config) {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              renderer.draw();
            }
            function probe(x, y) {
              const { plot, x_range: xr, y_range: yr } = renderer.layout();
              return canvas.getContext('2d').getImageData(
                Math.floor(plot.left + (x - xr.min) / (xr.max - xr.min) * plot.width),
                Math.floor(plot.top + (yr.max - y) / (yr.max - yr.min) * plot.height), 1, 1,
              ).data;
            }
            try {
              activate(config);
              expectProbes(probe, [...expected, '255,255,255,255'], backend);
              const before = canvas.toDataURL();
              const { paths } = renderer.layout();
              if (paths[barIndex].length || paths[lineIndex].length !== 1) throw Error('path indices');
              frames[backend].push(before);
              for (const keep of [barIndex, lineIndex]) {
                const hide = 1 - keep;
                if (!renderer.setSeriesVisible(hide, false)) throw Error('hide rejected');
                renderer.draw();
                const hidden = canvas.toDataURL();
                activate({ ...config, series: [series[keep]], operations: [
                  { ...data, series: [data.series[keep]] }, view,
                ] });
                if (hidden !== canvas.toDataURL()) throw Error('visibility differs from standalone');
                activate(config);
              }
              const signed = ordered([[-4, null, 12, 6], [18, 18, null, 18]]);
              if (!renderer.setView([.75, 3.2], null) ||
                  !renderer.setData(x, signed, { preserveView: true })) throw Error('replacement rejected');
              const layout = renderer.layout();
              if (layout.x_range.min !== .75 || layout.x_range.max !== 3.2 ||
                  layout.y_range.min > -4 || layout.y_range.max < 18) throw Error('mixed auto range');
              renderer.draw();
              if (probe(.8, -2).join() !== blue || probe(2, 2).join() !== '255,255,255,255') {
                throw Error('clipped signed bar or null bar');
              }
              if (probe(1.5, 18).join() !== red || probe(2.5, 18).join() !== '255,255,255,255') {
                throw Error('signed chart line segment or null line gap');
              }
            } finally {
              renderer.destroy();
            }
          }
        }
        return frames;
      }, dpr);
      assert.deepEqual(snapshots.js, snapshots['wasm-gc']);
      console.log(`PASS pinned Chromium mixed bars and lines at DPR ${dpr}: upstream, JS and WasmGC`);
    } finally {
      await page.close();
    }
  }
}
