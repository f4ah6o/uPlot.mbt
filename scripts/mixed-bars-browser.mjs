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
        const steppedTarget = { ...targetLine, pathStyle: 'stepAfter' };
        const forecast = { color: '#008000', width: 3, pathStyle: 'linear' };
        const bars = [4, 9, 12, 6];
        const axis = { show: false, title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
        const width = 400, height = 200;
        const xView = [.5, 4.5], yView = [0, 14];
        const blue = '20,113,218,255', red = '220,48,0,255';
        const green = '0,128,0,255', white = '255,255,255,255';
        const clear = '0,0,0,0';
        function expectProbes(read, probes, label) {
          for (const [x, y, expected] of probes) {
            const actual = read(x, y).join();
            if (actual !== expected) throw Error(`${label} (${x}, ${y}): ${actual}, expected ${expected}`);
          }
        }
        function upstreamStyle(style) {
          if (style.pathStyle === 'bars') return {
            stroke: null, width: 0, fill: style.color, points: { show: false }, paths: uPlot.paths.bars({
              size: [1, Infinity, 0],
              disp: { x0: { unit: 1, values: () => x.map(v => v - style.barWidthX / 2) },
                size: { unit: 1, values: () => style.barWidthX } },
            }),
          };
          return {
            stroke: style.color, width: style.width, points: { show: false },
            ...(style.pathStyle === 'stepAfter' && { paths: uPlot.paths.stepped({ align: 1 }) }),
          };
        }
        const fixtures = [
          ...[false, true].map(lineFirst => ({
            series: lineFirst ? [targetLine, bar] : [bar, targetLine],
            values: lineFirst ? [[8, 8, 8, 8], bars] : [bars, [8, 8, 8, 8]],
            probes: [[2, 6, blue], [3, 8, lineFirst ? blue : red], [2.5, 8, red], [2.5, 6, white]],
          })),
          {
            series: [steppedTarget, bar, forecast],
            values: [[8, 8, 10, 10], bars, [3, 4, 5, 6]],
            probes: [[3.2, 10, blue], [2, 4, green], [2.5, 8, red]],
          },
        ];
        const frames = { js: [], 'wasm-gc': [] };
        for (const { series, values, probes } of fixtures) {
          const barIndex = series.indexOf(bar);
          const upstream = new uPlot({
            width, height, pxAlign: 0, padding: [12, 12, 12, 12],
            axes: [{ show: false }, { show: false }], scales: { x: { time: false } },
            cursor: { show: false }, legend: { show: false },
            series: [{}, ...series.map(upstreamStyle)],
          }, [x, ...values], document.querySelector('#upstream'));
          try {
            upstream.batch(() => {
              upstream.setScale('x', { min: xView[0], max: xView[1] });
              upstream.setScale('y', { min: yView[0], max: yView[1] });
            });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            expectProbes((x, y) => upstream.ctx.getImageData(
              Math.floor(upstream.valToPos(x, 'x', true)),
              Math.floor(upstream.valToPos(y, 'y', true)), 1, 1,
            ).data, probes.map(([x, y, color]) => [x, y, color === white ? clear : color]), 'upstream');
          } finally {
            upstream.destroy();
          }
          for (const backend of ['js', 'wasm-gc']) {
            const renderer = await loadRenderer(backend, font);
            const base = { width, height, dpr, xAxis: axis, yAxis: axis, series };
            const data = { kind: 'data', x, series: values };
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
              expectProbes(probe, probes, backend);
              const before = canvas.toDataURL();
              const { paths } = renderer.layout();
              if (paths.length !== series.length ||
                  paths.some((path, index) => path.length !== (index === barIndex ? 0 : 1))) {
                throw Error('path indices');
              }
              frames[backend].push(before);
              if (series.length !== 2) continue;
              const lineIndex = 1 - barIndex;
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
              const signed = series.map(style => style === bar ? [-4, null, 12, 6] : [18, 18, null, 18]);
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
      console.log(`PASS pinned Chromium mixed bar with one or two lines at DPR ${dpr}: upstream, JS and WasmGC`);
    } finally {
      await page.close();
    }
  }
  await checkBrowserSparseMixedBars(browser, url);
  await checkBrowserMixedZeroBarRanges(browser, url);
}

export async function checkBrowserSparseMixedBars(browser, url) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    await page.goto(url + '/scripts/oracle.html');
    const frames = await page.evaluate(async () => {
      const { alignSeries, loadFont, loadRenderer } = await import('/demo/renderer.js');
      const font = await loadFont();
      const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .8 };
      const line = { color: '#dc3000', width: 3 };
      const axis = { show: false, title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
      const inputs = [
        { x: [0, 2, 4], y: [4, 11, 6] },
        { x: [0, .25, 2.25, 4.25], y: [8, 8, 8, 8] },
      ];
      const width = 400, height = 200;
      const xView = [-.5, 4.7], yView = [0, 14];
      const blue = '20,113,218,255', red = '220,48,0,255', white = '255,255,255,255';
      const frames = { js: [], 'wasm-gc': [] };
      function check(actual, expected, label) {
        if (actual !== expected) throw Error(`${label}: ${actual}, expected ${expected}`);
      }
      for (const order of [[0, 1], [1, 0]]) {
        const barIndex = order.indexOf(0), lineIndex = order.indexOf(1);
        const ordered = items => order.map(i => items[i]);
        const { x, series } = alignSeries(ordered(inputs));
        const crossing = barIndex === 0 ? red : blue;
        const probes = [[2.2, 4, blue], [1, 4, white], [1, 8, red], [2.2, 8, crossing]];
        const upstream = new uPlot({
          width, height, pxAlign: 0, padding: [12, 12, 12, 12],
          axes: [{ show: false }, { show: false }], scales: { x: { time: false } },
          cursor: { show: false }, legend: { show: false },
          series: [{}, ...ordered([
            { stroke: null, width: 0, fill: bar.color, points: { show: false }, paths: uPlot.paths.bars({
              size: [1, Infinity, 0],
              disp: { x0: { unit: 1, values: () => x.map(v => v - .4) },
                size: { unit: 1, values: () => .8 } },
            }) },
            { stroke: line.color, width: line.width, points: { show: false } },
          ])],
        }, [x, ...series], document.querySelector('#upstream'));
        try {
          upstream.batch(() => {
            upstream.setScale('x', { min: xView[0], max: xView[1] });
            upstream.setScale('y', { min: yView[0], max: yView[1] });
          });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          for (const [x, y, color] of probes) {
            const pixel = upstream.ctx.getImageData(
              Math.floor(upstream.valToPos(x, 'x', true)),
              Math.floor(upstream.valToPos(y, 'y', true)), 1, 1,
            ).data;
            check(pixel.join(), color === white ? '0,0,0,0' : color, 'upstream sparse pixel');
          }
        } finally {
          upstream.destroy();
        }
        for (const backend of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(backend, font);
          const canvas = document.createElement('canvas');
          try {
            renderer.prepare({
              width, height, dpr: 1, xAxis: axis, yAxis: axis,
              series: ordered([bar, line]), operations: [],
            }, canvas);
            renderer.create();
            check(renderer.setData([0, 2, 4], ordered([[4, 11, 6], [8, 8, 8]])), true, 'dense control');
            check(renderer.setData(x, series), true, 'aligned sparse update');
            const [rawX, samples] = renderer.sampleAt(1);
            check(rawX, .25, 'raw line-only X');
            check(samples[barIndex], undefined, 'raw absent bar');
            check(samples[lineIndex], 8, 'raw line sample');
            const position = renderer.xValToPos(.25);
            check(renderer.nearestXSample(position).join(), '1,0.25', 'nearest shared X');
            check(renderer.nearestSeriesSample(lineIndex, position, 0).join(), '1,0.25,8', 'nearest line sample');
            check(renderer.setView(xView, yView), true, 'explicit view');
            renderer.draw();
            function probe(x, y) {
              const { plot, x_range: xr, y_range: yr } = renderer.layout();
              return canvas.getContext('2d').getImageData(
                Math.floor(plot.left + (x - xr.min) / (xr.max - xr.min) * plot.width),
                Math.floor(plot.top + (yr.max - y) / (yr.max - yr.min) * plot.height), 1, 1,
              ).data.join();
            }
            for (const [x, y, color] of probes) check(probe(x, y), color, backend);
            frames[backend].push(canvas.toDataURL());
            check(renderer.setView([2.1, 2.6], null), true, 'side-crossing zoom');
            const { y_range: range } = renderer.viewRanges();
            check(range.min <= 0 && range.max >= 11, true, 'side-crossing auto Y');
            renderer.draw();
            check(probe(2.2, 4), blue, 'clipped bar');
            check(probe(2.5, 4), white, 'gap after bar edge');
            check(probe(2.5, 8), red, 'zoomed line');
            const before = canvas.toDataURL();
            const layout = JSON.stringify(renderer.layout());
            const invalid = series.map(samples => samples.slice());
            invalid[barIndex][3] = 9;
            check(renderer.setData(x, invalid), false, 'occupied overlap');
            renderer.draw();
            check(canvas.toDataURL() === before, true, 'rejected update pixels');
            check(JSON.stringify(renderer.layout()), layout, 'rejected update layout');
            check(renderer.sampleAt(3)[1][barIndex], undefined, 'rejected update raw rows');
            frames[backend].push(before);
          } finally {
            renderer.destroy();
          }
        }
      }
      return frames;
    });
    assert.deepEqual(frames.js, frames['wasm-gc']);
    console.log('PASS pinned Chromium aligned mixed bars: upstream, JS and WasmGC in both orders');
  } finally {
    await page.close();
  }
}

export async function checkBrowserMixedZeroBarRanges(browser, url) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    await page.goto(url + '/scripts/oracle.html');
    const ranges = await page.evaluate(async () => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const font = await loadFont();
      const x = [1, 2, 3, 4];
      const zoom = [2, 4];
      const target = [75, 80, 85, 90];
      const cases = {
        zeros: [5, 0, 0, 0],
        sparseZero: [5, undefined, 0, null],
        missing: [5, null, null, null],
        nonzero: [5, 1, 0, 0],
      };
      const bar = { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: .6 };
      const line = { color: '#dc3000', width: 3 };
      const axis = { show: false, title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
      const width = 400, height = 200;
      const waitForFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const pair = ({ min, max }) => [min, max];
      const result = { upstream: {} };
      for (const [name, bars] of Object.entries(cases)) {
        const chart = new uPlot({
          width, height, padding: [12, 12, 12, 12],
          axes: [{ show: false }, { show: false }],
          cursor: { show: false }, legend: { show: false },
          scales: {
            x: { time: false },
            y: { range: (_chart, min, max) => uPlot.rangeNum(min, max, .1, true) },
          },
          series: [
            {},
            { stroke: null, fill: bar.color, width: 0, points: { show: false }, paths: uPlot.paths.bars({
              size: [1, Infinity, 0],
              disp: { x0: { unit: 1, values: () => x.map(v => v - .3) },
                size: { unit: 1, values: () => .6 } },
            }) },
            { stroke: line.color, width: line.width, points: { show: false } },
          ],
        }, [x, bars, target], document.querySelector('#upstream'));
        try {
          await waitForFrame();
          if (name === 'zeros') result.upstream.full = pair(chart.scales.y);
          chart.setScale('x', { min: zoom[0], max: zoom[1] });
          await waitForFrame();
          result.upstream[name] = pair(chart.scales.y);
          if (name === 'zeros') {
            chart.setSeries(1, { show: false });
            await waitForFrame();
            result.upstream.hidden = pair(chart.scales.y);
            chart.setSeries(1, { show: true });
            await waitForFrame();
            result.upstream.reshown = pair(chart.scales.y);
          }
        } finally {
          chart.destroy();
        }
      }
      for (const backend of ['js', 'wasm-gc']) {
        const renderer = await loadRenderer(backend, font);
        const readRange = () => pair(renderer.viewRanges().y_range);
        result[backend] = {};
        try {
          renderer.prepare({
            width, height, dpr: 1, xAxis: axis, yAxis: axis, series: [bar, line], operations: [],
          }, document.createElement('canvas'));
          renderer.create();
          for (const [name, bars] of Object.entries(cases)) {
            if (!renderer.setData(x, [bars, target])) throw Error(`${backend} rejected ${name}`);
            if (name === 'zeros') {
              if (!renderer.setView([x[0], x.at(-1)], null)) throw Error(`${backend} rejected full view`);
              result[backend].full = readRange();
            }
            if (!renderer.setView(zoom, null)) throw Error(`${backend} rejected zoom`);
            result[backend][name] = readRange();
            if (name === 'zeros') {
              if (!renderer.setSeriesVisible(0, false)) throw Error(`${backend} rejected hide`);
              result[backend].hidden = readRange();
              if (!renderer.setSeriesVisible(0, true)) throw Error(`${backend} rejected reshow`);
              result[backend].reshown = readRange();
            }
            if (name === 'sparseZero') {
              const raw = [1, 2, 3].map(i => renderer.sampleAt(i)[1][0]);
              if (raw[0] !== undefined || raw[1] !== 0 || raw[2] !== null) {
                throw Error(`${backend} lost undefined, zero, or null`);
              }
            }
          }
        } finally {
          renderer.destroy();
        }
      }
      return result;
    });
    const expected = {
      full: [0, 99], zeros: [0, 99], hidden: [79, 91], reshown: [0, 99],
      sparseZero: [0, 99], missing: [79, 91], nonzero: [0, 99],
    };
    console.log('Mixed zero bar Y scales:', JSON.stringify(ranges));
    assert.deepEqual(ranges, { upstream: expected, js: expected, 'wasm-gc': expected });
    console.log('PASS pinned Chromium mixed zero bar Auto Y: upstream, JS and WasmGC');
  } finally {
    await page.close();
  }
}
