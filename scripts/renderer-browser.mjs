export async function checkRendererIsolation(browser, url, { xAxis, yAxis }) {
  for (const target of ['js', 'wasm-gc']) {
    const page = await browser.newPage();
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ target, xAxis, yAxis }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const data = (offset, values) => ({
          kind: 'data', x: [0, 1, 2, 3].map(x => x + offset), series: [values],
        });
        function options(width, height, offset, color, initial, updated) {
          return {
            width, height, dpr: 1, xAxis, yAxis, series: [{ color, width: 2 }],
            operations: [
              data(offset, initial),
              data(offset, updated),
              { kind: 'view', x: [offset + 0.5, offset + 2.5], y: null },
              { kind: 'resize', width: width - 48, height: height + 16 },
              { kind: 'resize', width: 100, height },
            ],
          };
        }
        async function make(name, options) {
          const canvas = document.createElement('canvas');
          document.body.append(canvas);
          const renderer = await loadRenderer(target, font);
          renderer.prepare(options, canvas);
          renderer.create();
          renderer.apply(0);
          renderer.draw();
          return { name, canvas, renderer };
        }
        function capture({ canvas, renderer }) {
          const { width, height, style } = canvas;
          return {
            layout: renderer.layout(),
            size: [width, height, style.width, style.height],
            pixels: canvas.getContext('2d').getImageData(0, 0, width, height).data,
          };
        }
        const samePixels = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
        function unchanged(chart, before, step) {
          const after = capture(chart);
          const label = `${target} ${step}: ${chart.name}`;
          if (JSON.stringify(after.layout) !== JSON.stringify(before.layout)) {
            throw new Error(`${label} layout changed (plot width ${before.layout.plot.width} -> ${after.layout.plot.width})`);
          }
          if (String(after.size) !== String(before.size) || !samePixels(after.pixels, before.pixels)) {
            throw new Error(`${label} canvas dimensions or pixels changed`);
          }
        }
        function canRedraw(chart, before, step) {
          unchanged(chart, before, step);
          chart.renderer.draw();
          unchanged(chart, before, step + ' after redraw');
        }
        function update(chart, other, index, step) {
          const before = capture(chart);
          const untouched = capture(other);
          chart.renderer.apply(index);
          chart.renderer.draw();
          const after = capture(chart);
          if (JSON.stringify(before.layout) === JSON.stringify(after.layout) ||
              samePixels(before.pixels, after.pixels)) {
            throw new Error(`${target} ${step}: ${chart.name} did not update layout and pixels`);
          }
          if (index === 3 && (after.size[0] !== before.size[0] - 48 ||
              after.size[1] !== before.size[1] + 16)) {
            throw new Error(`${target} ${step}: ${chart.name} has unexpected backing size`);
          }
          canRedraw(other, untouched, step);
          unchanged(chart, after, step + ' after peer redraw');
        }

        const a = await make('A', options(640, 360, 0, '#005adc', [1, 3, 2, 5], [6, 2, 4, 3]));
        const original = capture(a);
        const b = await make('B', options(416, 256, 10, '#a52043', [30, 20, 50, 40], [60, 80, 45, 25]));
        const initialB = capture(b);
        canRedraw(a, original, 'create B');
        unchanged(b, initialB, 'redraw A');
        update(a, b, 1, 'update A');
        update(b, a, 2, 'zoom B');
        update(a, b, 3, 'resize A');
        update(b, a, 1, 'update B');
        update(a, b, 2, 'zoom A');
        update(b, a, 3, 'resize B');

        const beforeA = capture(a);
        const beforeB = capture(b);
        let rejected = false;
        try {
          // ImageData can be allocated, but the chart's axes do not fit.
          a.renderer.apply(4);
        } catch {
          rejected = true;
        }
        if (!rejected) throw new Error(`${target}: invalid resize was accepted`);
        unchanged(b, beforeB, 'reject resize A');
        canRedraw(a, beforeA, 'reject resize A');
        canRedraw(b, beforeB, 'reject resize A');
        update(a, b, 1, 'update A after rejection');
        update(b, a, 2, 'zoom B after rejection');
      }, { target, xAxis, yAxis });
      console.log(`PASS ${target}: independent canvases, layouts and exact pixels`);
    } finally {
      await page.close();
    }
  }
}
