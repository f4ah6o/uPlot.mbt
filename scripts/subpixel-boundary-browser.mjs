import assert from 'node:assert/strict';

// Exact opaque bridge RGBA from 932d56675975666d287f9b422a12ec041eeed91f.
const controls = [
  { name: 'fractional bottom with ink', height: 201, y: [0, 0], lengths: [2], visible: true,
    hash: 'b7f5bf6fd81bc3818c014ce41c6567180542fed7b8eac6cf7cfe15758346d6ea' },
  { name: 'fractional top', dpr: .8, y: [100, 100], lengths: [2],
    hash: 'da96977ac9db72aefd7494bd623320565467c32acdbd971224942366c0163070' },
  { name: 'fractional bottom', dpr: .8, y: [0, 0], lengths: [2],
    hash: 'da96977ac9db72aefd7494bd623320565467c32acdbd971224942366c0163070' },
  { name: 'one physical pixel', width: 4 / 3, y: [0, 0], lengths: [2], visible: true,
    hash: 'a462a4f4b452ea8da5340458183606fb264415b49361d2d02fd1789cf80aec53' },
  { name: '#30 priority', dpr: 1, width: .5, y: [100, 100], lengths: [2], visible: true,
    hash: '447fc50e357e2f90bbcf40423c23fbe2f2941076eb22df5ec12d5843b11a8ea9' },
  { name: 'mixed subpaths', x: [0, .25, .5, .75, 1], y: [100, 100, null, 75, 50],
    lengths: [2, 2], visible: true, hash: '40189e246c7e0984dd84498fdae40bee751e5fb4a3be4262bec4d40844ab483e' },
  { name: 'multiple level subpaths', x: [0, .25, .5, .75, 1], y: [100, 100, null, 100, 100],
    lengths: [2, 2], hash: 'f125fe8fec22c58669efd6ff83c14d4de06eeb6e0f05a762fbab73c9226bb9f5' },
  { name: 'long level path', x: [0, .5, 1], y: [0, 0, 0], lengths: [3],
    hash: 'f125fe8fec22c58669efd6ff83c14d4de06eeb6e0f05a762fbab73c9226bb9f5' },
  { name: 'connected step legs', x: [0, 1], y: [100, 50], pathStyle: 'stepAfter',
    lengths: [3], visible: true, hash: 'a4286b32284036966f24c6ddc19176aa3543a68fdb83002a1e128e67bd8f2a9b' },
];

const recovery = [
  ...[100, 0].flatMap(y => [1, .5].map(width => ({
    name: `Y ${y}, width ${width}`, width, y: [y, y], oracle: true,
  }))),
  { name: 'single run with null gaps', x: [-1, 0, 1, 2], y: [null, 100, 100, null] },
  { name: 'linear segment clipped at both X bounds', x: [-1, 2], y: [0, 0],
    end: 230.99999999999997 },
  { name: 'single level step across a spanned gap', x: [0, .5, 1], y: [0, null, 0],
    pathStyle: 'stepAfter', spanGaps: true },
];

// The middle plot height is below one pixel, but its bottom rounds to 13.
const rounding = [
  [29.199999999999996, .9999999999999956],
  [29.2, .9999999999999991],
  [29.200000000000003, 1.0000000000000027],
].flatMap(([height, plotHeight]) => [100, 0].map(y => ({
  name: `height ${height}, Y ${y}`, height, plotHeight, y: [y, y], width: .5,
  paints: height === 29.200000000000003 && y === 100, // Existing #30 top paint.
})));

export async function checkSubpixelBoundary(browser, url) {
  for (const dpr of [.75, .8, 1]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const cases = [
        ...(dpr === .75 ? recovery : []),
        ...controls.filter(fixture => (fixture.dpr ?? .75) === dpr),
        ...(dpr === 1 ? rounding : []),
      ];
      const hashes = await page.evaluate(async ({ dpr, cases }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream } = await import('/scripts/oracle-browser.js');
        const check = (ok, detail) => { if (!ok) throw new Error(detail); };
        check(Math.abs(devicePixelRatio - dpr) < 1e-7, 'unexpected Chromium DPR');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const axis = { size: 40, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
        const frame = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        const red = (pixels, i) => pixels[i] > pixels[i + 1] && pixels[i] > pixels[i + 2];
        const result = {};
        for (const fixture of cases) {
          const { name, width = 1, height = 200, x = [0, 1], y, pathStyle, spanGaps, lengths, visible } = fixture;
          const thinPlot = fixture.plotHeight !== undefined;
          const config = { width: 320, height, dpr, xAxis: thinPlot ? { ...axis, size: 4.2 } : axis, yAxis: axis,
            series: [{ color: '#ff0000', width, pathStyle, spanGaps }],
            operations: [
              { kind: 'data', x, series: [y] },
              { kind: 'view', x: [0, 1], y: [0, 100] },
            ] };
          const [left, top, plotWidth, plotHeight] = thinPlot ? [52, 12, 256, fixture.plotHeight] : [39, 9, 192, 102];
          const right = left + plotWidth;
          const atTop = y.includes(100);
          const edge = atTop ? top : top + plotHeight;
          const row = atTop ? top : edge - 1;
          const coverage = fixture.paints === false ? 0 : width * dpr / 2;
          if (fixture.oracle) {
            const upstream = prepareUpstream(config);
            try {
              upstream.create();
              upstream.apply(1);
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const pixels = frame(upstream.canvas);
              // Upstream uses Chromium's own AA. Compare visibility at
              // the intended inside row, then check our exact RGBA below.
              check(red(pixels, (row * upstream.canvas.width + 135) * 4),
                `${name}: pinned upstream has no ink on inside row ${row}`);
            } finally {
              upstream.destroy();
            }
          }

          result[name] = [];
          for (const target of ['js', 'wasm-gc']) {
            const label = `${target} DPR ${dpr} ${name}`;
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            try {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              renderer.draw();
              const { plot, paths } = renderer.layout();
              const actual = frame(canvas);
              if (lengths) {
                check(JSON.stringify(paths[0].map(path => path.length)) === JSON.stringify(lengths),
                  `${label}: unexpected path shape`);
                check(actual.some((_, i) => i % 4 === 0 && red(actual, i)) === Boolean(visible),
                  `${label}: unexpected line visibility`);
                const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', actual));
                result[name].push(Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''));
                continue;
              }

              check(!thinPlot || (canvas.width === 320 && canvas.height === 29), `${label}: backing size changed`);
              check(plot.left === left && plot.top === top && plot.width === plotWidth && plot.height === plotHeight,
                `${label}: plot changed`);
              const path = [[{ x: left, y: edge }, { x: fixture.end ?? right, y: edge }]];
              check(JSON.stringify(paths[0]) === JSON.stringify(path), `${label}: path changed`);
              check(renderer.setData(x, [x.map(() => null)], { preserveView: true }), `${label}: blank rejected`);
              renderer.draw();
              const blank = frame(canvas);
              // With fully covered X columns and an opaque chart background,
              // any ink is a single source-over blend on the inside row.
              for (let col = left; coverage > 0 && col < right; col++) {
                const i = (row * canvas.width + col) * 4;
                for (const [c, src] of [255, 0, 0].entries()) {
                  blank[i + c] = Math.round(src * coverage + blank[i + c] * (1 - coverage));
                }
              }
              const mismatch = actual.findIndex((byte, i) => byte !== blank[i]);
              check(mismatch < 0, `${label}: RGBA byte ${mismatch} got ${actual[mismatch]}, expected ${blank[mismatch]}`);
            } finally {
              renderer.destroy();
            }
          }
        }
        return result;
      }, { dpr, cases });
      for (const { name, hash } of cases.filter(fixture => fixture.lengths)) {
        assert.deepEqual(hashes[name], [hash, hash], `DPR ${dpr} ${name}: exact baseline RGBA`);
      }
    } finally {
      await page.close();
    }
  }
  console.log('PASS JS and WasmGC: subpixel boundary coverage and exact control pixels');
}
