import assert from 'node:assert/strict';

export async function checkNearestSeriesSample(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const result = await page.evaluate(async dpr => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const check = (condition, detail) => { if (!condition) throw new Error(detail); };
        const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const axis = { title: '', size: 35, titleSize: 0, spacing: 40, fontSize: 12, show: false };
        const width = 424, height = 160, xView = [0, 100], yView = [0, 90], radius = 18;
        const palette = ['#005adc', '#e01419'];
        const data = window.uPlot.join([
          [[0, 10, 20, 30, 80], [10, 11, 12, 13, 14]],
          [[0, 14, 20, 24, 84], [70, 71, null, 0, 74]],
        ]);
        const [xs, ...rows] = data;
        const upstream = new window.uPlot({
          width, height, padding: [12, 12, 12, 12], pxAlign: 0, axes: [axis, axis],
          cursor: { hover: { skip: [null], bias: 0, prox: radius } },
          scales: { x: { time: false, range: xView }, y: { range: yView } },
          series: [{}, { stroke: palette[0] }, { stroke: palette[1] }],
        }, data, document.querySelector('#upstream'));
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await frame();
        const candidates = [10, 20, 30, 50, 84];
        const upstreamRows = candidates.map(x => {
          upstream.setCursor({ left: upstream.valToPos(x, 'x'), top: 20 }, true);
          const index = upstream.cursor.idxs[2];
          return index == null ? null : [index, xs[index], rows[1][index]];
        });
        upstream.destroy();

        const benchmark = [];
        for (const target of ['js', 'wasm-gc']) {
          const config = {
            width, height, dpr, xAxis: axis, yAxis: axis,
            series: palette.map(color => ({ color, width: 1 })),
            operations: [{ kind: 'data', x: [0, 2, 4], series: [[2, null, 9], [9, null, 3]] }],
          };
          const make = async () => {
            const r = await loadRenderer(target, font), c = document.createElement('canvas');
            check(r.nearestSeriesSample(0, 0, 1) === null, 'unprepared query returned a reading');
            r.prepare(config, c);
            check(r.nearestSeriesSample(0, 0, 1) === null, 'prepared-only query returned a reading');
            r.create();
            return { r, c };
          };
          const [{ r, c }, { r: peer }] = await Promise.all([make(), make()]);
          const query = (x, px = radius) => r.nearestSeriesSample(1, r.xValToPos(x), px);
          check(r.setData(new Float64Array(xs), rows) && r.setView(xView, yView), 'typed input rejected');
          r.draw();
          const pixels = c.toDataURL();
          const results = candidates.map(x => query(x));
          check(eq(results, upstreamRows), `${target}: upstream nearest non-null selection differs`);
          check(eq(r.nearestXSample(r.xValToPos(10)), [1, 10]) && r.sampleAt(1)[1][1] === undefined &&
            r.sampleAt(3)[1][1] === null && r.sampleAt(4)[1][1] === 0,
          `${target}: raw readouts or null/undefined/zero changed`);
          const oldResult = query(20);
          oldResult[2] = 999;
          check(query(20)[2] === 0, 'caller changed query state');
          let coercions = 0;
          const notNumber = { valueOf() { coercions++; return 0; } };
          for (const args of [
            [-1, 0, 3], [1.25, 0, 3], [2, 0, 3], [2 ** 32, 0, 3], ['1', 0, 3],
            [1, -1, 3], [1, 400.01, 3], [1, NaN, 3], [1, Infinity, 3],
            [1, 0, -1], [1, 0, NaN], [1, 0, Infinity], [1, 0],
            [notNumber, 0, 3], [1, notNumber, 3], [1, 0, notNumber],
          ]) {
            check(r.nearestSeriesSample(...args) === null, 'invalid query accepted');
          }
          check(coercions === 0 && c.toDataURL() === pixels, 'query coerced caller data or painted');
          check(r.setSeriesVisible(1, false) && query(20)[2] === 0, 'hidden series lookup lost actual data');
          check(r.setSeriesVisible(1, true), 'could not restore series');
          const encode = TextEncoder.prototype.encode;
          try {
            TextEncoder.prototype.encode = () => { throw new Error('synthetic encoder failure'); };
            await Promise.resolve().then(() => {
              check(!r.setData(new Float64Array(xs), rows), 'failed asynchronous caller replaced data');
            });
          } finally {
            TextEncoder.prototype.encode = encode;
          }
          check(query(20)[2] === 0 && peer.nearestSeriesSample(1, 0, 100) === null &&
            c.toDataURL() === pixels, 'failed update affected existing index, canvas, or a peer');
          check(!r.setData(new Float64Array([10, 5]), [[1, 2], [3, 4]]), 'invalid order accepted');
          check(query(20)[2] === 0, 'rejected bridge update affected old index');
          check(r.setSize(624, height) && query(20) === null, 'CSS distance threshold ignored resize');
          check(r.setSize(width, height) && r.setView([14, 24], [1, 2]) &&
            eq(query(24, 0), [4, 24, 0]) && eq(query(14, 0), [2, 14, 71]),
          'X boundaries or Y-independent lookup failed');
          check(r.setView([15, 23], null) && query(20, 400) === null,
            'zoomed search crossed the actual visible X range');

          const dupX = [0, 2, 2, 5, 8, 8, 10];
          check(r.setData(new Float64Array(dupX), [new Float32Array([2, 3, 4, 5, 6, 7, 8]),
            [-12, undefined, 0, null, 90, 91, null]]) && r.setView([0, 10], [0, 1]),
          'duplicate data rejected');
          check(eq(query(5, 120), [2, 2, 0]) && query(5, 119.99) === null &&
            eq(query(8, 0), [4, 8, 90]),
          'CSS ties, earliest actual duplicate or inclusive threshold failed');
          check(eq(r.nearestSeriesSample(0, r.xValToPos(2), 0), [1, 2, 3]),
            'dense numeric typed series did not use earliest row');
          r.apply(0);
          check(eq(query(0, 0), [0, 0, 9]), 'scripted update did not invalidate cached selection');
          r.create();
          check(r.nearestSeriesSample(1, 0, 400) === null, 'recreate retained old data');
          check(r.setData([], [[], []]) && r.nearestSeriesSample(1, 0, 400) === null, 'empty lookup failed');

          if (dpr === 1.25) {
            // Capture warm lookup cost and hit identity on sparse telemetry.
            // Avoid hard elapsed-time thresholds on shared CI runners.
            const size = 65_537;
            const x = Float64Array.from({ length: size }, (_, i) => i);
            const y = Array.from(x, i => i % 2048 === 0 ? i / 2048 : (i % 2 ? null : undefined));
            check(r.setData(x, [new Float32Array(size), y]) && r.setView([0, size - 1], [0, 33]),
              `${target}: sparse budget fixture rejected`);
            const coldStart = performance.now();
            check(eq(query(0, 0), [0, 0, 0]), `${target}: sparse cold lookup mismatch`);
            const coldMs = performance.now() - coldStart;
            const probes = 4096;
            const warmStart = performance.now();
            for (let i = 0; i < probes; i++) {
              const k = i % 33, x = k * 2048, hit = query(x, 0);
              check(hit?.[0] === x && hit[1] === x && hit[2] === k, `${target}: sparse warm lookup mismatch`);
            }
            benchmark.push({ target, size, probes, coldMs, warmMs: performance.now() - warmStart });
          }
          r.apply(0);
          check(eq(query(0, 0), [0, 0, 9]), 'decode reentry control had no sample');
          const decode = TextDecoder.prototype.decode;
          let recreated = false;
          try {
            TextDecoder.prototype.decode = function (...args) {
              TextDecoder.prototype.decode = decode;
              recreated = true;
              r.create();
              return Reflect.apply(decode, this, args);
            };
            check(query(0, 0) === null && recreated, 'stale query returned data from a replaced chart');
          } finally {
            TextDecoder.prototype.decode = decode;
          }
          r.destroy();
          peer.destroy();
          check(r.nearestSeriesSample(1, 0, 400) === null, 'destroyed renderer returned data');
        }
        return { upstreamRows, benchmark };
      }, dpr);
      assert.deepEqual(result.upstreamRows, [[2, 14, 71], [4, 24, 0], null, null, [7, 84, 74]]);
      console.log(`PASS JS and WasmGC DPR ${dpr}: upstream sparse cursor, CSS threshold, duplicate rows and index lifecycle`);
      if (result.benchmark.length) console.log('Nearest series search timings:', JSON.stringify(result.benchmark));
    } finally {
      await page.close();
    }
  }
}
