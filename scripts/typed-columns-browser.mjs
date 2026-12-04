import assert from 'node:assert/strict';

export async function checkTypedColumns(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const observed = await page.evaluate(async dpr => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const check = (condition, message) => {
          if (!condition) throw new Error(message);
        };
        check(devicePixelRatio === dpr, 'wrong device pixel ratio');
        const width = 320, height = 192;
        const x = [-0, 1, 2, 3], y = [-0, 2, 3, 1.5];
        const missing = [null, 0, undefined, 3];
        const flat = [-0.5, -0.5, -0.5, -0.5];
        const xView = [-0.5, 3.5], yView = [-1, 4];
        const axis = {
          title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12,
          grid: { show: false }, ticks: { show: false },
        };
        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        const foreign = frame.contentWindow;
        const columns = realm => [
          new realm.Float64Array([999, ...x, 999]).subarray(1, 5),
          new realm.Float32Array([999, ...y, 999]).subarray(1, 5),
        ];
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const upstream = new uPlot({
          width, height, pxAlign: 0, cursor: { show: false }, legend: { show: false },
          axes: [axis, axis], scales: { x: { time: false, range: xView }, y: { range: yView } },
          series: [{}, { stroke: '#005adc', width: 2,
            points: { show: true, size: 6, width: 0, fill: '#005adc' } },
          { stroke: '#e01419', width: 2, points: { show: false } }],
        }, [x, flat, missing], document.querySelector('#upstream'));
        await nextFrame();
        const pixel = () => Array.from(upstream.ctx.getImageData(
          Math.round(upstream.valToPos(2, 'x', true)), Math.round(upstream.valToPos(3, 'y', true)), 1, 1,
        ).data);
        const priorPixel = pixel();
        for (const realm of [window, foreign]) {
          upstream.setData([...columns(realm), missing], false);
          upstream.redraw(true, false);
          await nextFrame();
          check(pixel().join() === '0,90,220,255', 'upstream typed column missed its point');
          check(Object.is(upstream.data[1][0], -0) && upstream.data[2][2] === undefined,
            'upstream changed sample markers');
        }
        upstream.destroy();

        const font = await loadFont();
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          renderer.prepare({
            width, height, dpr, xAxis: axis, yAxis: axis, operations: [],
            series: [{ color: '#005adc', width: 2, points: { show: true } }, { color: '#e01419', width: 2 }],
          }, canvas);
          renderer.create();
          check(renderer.setView(xView, yView), `${target}: rejected fixed view`);
          const opts = { preserveView: true };
          const rows = () => x.map((_, i) => renderer.sampleAt(i));
          const state = () => JSON.stringify([
            renderer.layout(), renderer.viewRanges(), canvas.width, canvas.height, canvas.style.cssText,
          ]);
          check(renderer.setData(x, [y, missing], opts), `${target}: rejected normal column`);
          renderer.draw();
          const expected = { pixels: canvas.toDataURL(), state: state(), rows: rows() };
          const checkRows = () => check(rows().every(([x, series], i) =>
            Object.is(x, expected.rows[i][0]) &&
              series.every((value, j) => Object.is(value, expected.rows[i][1][j]))),
          `${target}: changed samples (including signed zero or missing values)`);
          for (const [realm, typedX, typedY] of [
            [window, true, true], [window, true, false], [window, false, true], [foreign, true, true],
          ]) {
            check(renderer.setData(x, [flat, missing], opts), `${target}: rejected reset`);
            renderer.draw();
            const previous = canvas.toDataURL();
            const [cx, cy] = columns(realm);
            check(renderer.setData(typedX ? cx : x, [typedY ? cy : y, missing], opts),
              `${target}: rejected typed column (${realm === foreign ? 'foreign' : 'local'}, ${typedX}, ${typedY})`);
            check(canvas.toDataURL() === previous && previous !== expected.pixels,
              `${target}: pixels did not wait for explicit draw`);
            // Test ownership after setData, before the pixels for the new chart are drawn.
            cx.fill(777);
            cy.fill(777);
            checkRows();
            check(state() === expected.state, `${target}: changed layout, zoom or canvas geometry`);
            renderer.draw();
            check(canvas.toDataURL() === expected.pixels, `${target}: typed pixels differ from normal arrays`);
          }
          for (const [badX, badY] of [
            [new DataView(new ArrayBuffer(0)), [[], []]],
            [[], [new foreign.BigInt64Array(), []]],
            [x, [new Float64Array([0, 2, Infinity, 3]), missing]],
            [x, [new Float64Array([0, 2, 3]), missing]],
          ]) {
            check(!renderer.setData(badX, badY, opts), `${target}: accepted an invalid typed column`);
            checkRows();
            check(state() === expected.state && canvas.toDataURL() === expected.pixels,
              `${target}: invalid input changed chart state`);
          }
          renderer.draw();
          check(canvas.toDataURL() === expected.pixels, `${target}: invalid input changed pixels on redraw`);
          renderer.destroy();
        }
        frame.remove();
        return priorPixel;
      }, dpr);
      assert.deepEqual(observed, [0, 0, 0, 0], 'upstream already had ink at the typed point before replacement');
      console.log(`PASS JS and WasmGC DPR ${dpr}: pinned uPlot typed columns, exact ordinary-array pixels/state and owned copy`);
    } finally {
      await page.close();
    }
  }
}
