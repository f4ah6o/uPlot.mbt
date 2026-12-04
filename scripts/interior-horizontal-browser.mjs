import assert from 'node:assert/strict';

// Opaque RGBA control frames at 75ccd5f36cf208253429417955f4df1a6c6e96ca.
const autoCases = [
  { width: 480, height: 240, dpr: 1, size: 36, line: .5, value: 50,
    rows: [102, 102.5, 102], span: [48, 468], columns: 420,
    control: '54ef9a6b47c60ea976140d2a2e32e62833a23c1b7f4b578cadffaec60e245508' },
  { width: 320, height: 200, dpr: .8, size: 40, line: 1, value: 50,
    rows: [64, 64.4, 64], span: [41.6, 246.4], columns: 206,
    control: '1ce332c514d088930a78407d7c13083d97e5ac6c80cd461c9ba934a4aa2d3e06' },
];
const explicitCases = [
  { dpr: 1, rows: [39.199999999999996], span: [52, 308], columns: 256 },
  { dpr: 1.25, rows: [48.99999999999999], span: [65, 385], columns: 320 },
  { dpr: 2, rows: [78.39999999999999], span: [104, 616], columns: 512,
    control: '08d847a524d403789c8c3c216dde79043b52dab1e892a2f13b39cda09ab5c6a5' },
].map(fixture => ({ width: 320, height: 200, size: 40, line: .5, value: 80, ...fixture }));

export async function checkInteriorHorizontal(browser, url) {
  for (const fixture of [...autoCases, ...explicitCases]) {
    const page = await browser.newPage({ deviceScaleFactor: fixture.dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const hashes = await page.evaluate(async ({ width, height, dpr, size, line, value, rows, span, columns }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream } = await import('/scripts/oracle-browser.js');
        const font = await loadFont();
        const check = (ok, detail) => { if (!ok) throw new Error(detail); };
        const axis = { size, title: '', titleSize: 0, spacing: 50, fontSize: 12 };
        const explicit = rows.length === 1;
        const config = { width, height, dpr, xAxis: axis, yAxis: axis,
          series: [{ color: '#ff0000', width: line }], operations: [
            { kind: 'data', x: [0, 1], series: [[value, value]] },
            ...(explicit ? [{ kind: 'view', x: [0, 1], y: [0, 100] }] : []),
          ] };
        const red = (pixels, i) => pixels[i] > pixels[i + 1] && pixels[i] > pixels[i + 2];
        const ctx = canvas => canvas.getContext('2d');
        const frame = canvas => ctx(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
        if (explicit) {
          const upstream = prepareUpstream(config);
          try {
            upstream.create();
            upstream.apply(1);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const { left, top, width, height } = upstream.snapshot().plot;
            const x = Math.floor(left + width / 2);
            const y = Math.floor(top + height * (1 - value / 100));
            const strip = ctx(upstream.canvas).getImageData(x, y - 1, 1, 3).data;
            // Visibility only. Chromium uses different AA for its own strokes.
            check([0, 4, 8].some(i => red(strip, i)), `pinned upstream DPR ${dpr}: missing ink`);
          } finally {
            upstream.destroy();
          }
        }
        async function hash(pixels) {
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
          return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        }
        const result = {};
        const heights = explicit ? [height] : [height, height + 1, height];
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          result[target] = [];
          try {
            renderer.prepare(config, canvas);
            renderer.create();
            check(renderer.setData([0, 1], [[value, value]]), `${target}: data rejected`);
            if (explicit) check(renderer.setView([0, 1], [0, 100]), `${target}: view rejected`);
            check(renderer.setSize(width, height) === false,
              `${target} DPR ${dpr} CSS ${width}×${height} Y ${value}: same-size resize must be a no-op`);
            for (const [index, nextHeight] of heights.entries()) {
              const label = `${target} DPR ${dpr} CSS ${width}×${nextHeight} Y ${value}`;
              if (index > 0) check(renderer.setSize(width, nextHeight) === true, `${label}: resize rejected`);
              renderer.draw();
              const { paths, plot, x_range, y_range } = renderer.layout();
              check(x_range.min === 0 && x_range.max === 1 && y_range.min === 0 && y_range.max === 100,
                `${label}: ranges changed`);
              check(plot.left === span[0] && plot.left + plot.width === span[1] &&
                plot.top === 12 * dpr && plot.height === (nextHeight - 24 - size) * dpr,
                `${label}: plot changed`);
              const path = [span.map(x => ({ x, y: rows[index] }))];
              check(JSON.stringify(paths[0]) === JSON.stringify(path), `${label}: path changed`);
              const pixels = frame(canvas);
              const redColumns = new Set();
              for (let i = 0; i < pixels.length; i += 4) {
                if (red(pixels, i)) redColumns.add(i / 4 % canvas.width);
              }
              check(redColumns.size === columns, `${label}: ${redColumns.size}/${columns} red columns`);
              result[target].push(await hash(pixels));
            }
          } finally {
            renderer.destroy();
          }
        }
        return result;
      }, fixture);
      assert.deepEqual(hashes.js, hashes['wasm-gc'], `DPR ${fixture.dpr}: JS/WasmGC pixels differ`);
      if (fixture.control) {
        const index = fixture.rows.length === 1 ? 0 : 1;
        assert.equal(hashes.js[index], fixture.control, `DPR ${fixture.dpr}: visible control changed`);
      }
      assert.equal(hashes.js[0], hashes.js.at(-1), `DPR ${fixture.dpr}: return frame changed`);
    } finally {
      await page.close();
    }
  }
  console.log('PASS JS and WasmGC: thin interior strokes, resize return, and exact visible controls');
}
