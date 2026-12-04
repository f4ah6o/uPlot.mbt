import assert from 'node:assert/strict';

// Full opaque RGBA frames from 63de716368221159a1309fdea95570affc4aa679,
// concatenated in Y-value then width order, skipping the disappearing case.
const controlHashes = new Map([
  [1, '6080c856d8f93c43977f9e33960e2be7e6a921c4a6d4527f9d1e82d6c03a6903'],
  [1.25, 'cdb840e9f65d600804bcf64d0abeb25d63a8505233d05b3f53b7efcfe934f08d'],
  [2, '49e2d4ae1d55fd1efeae04d491dd6bac4541078c576ef98cfdaf763bb5704373'],
]);

// Opaque e64d5f5 bridge frames. For the three missing spans, mask only
// their exact columns on the first plot row before hashing the whole frame.
const mixedCases = [
  { name: 'duplicate-x', width: 1, x: [0, .25, .5, .75, .75], y: [100, 100, null, 100, 99.75],
    recover: [52, 116], hash: '61d7cd5d8bcca5b5f2c04456ac130b285341e306dabc5e9434c702615d5524c5' },
  { name: 'narrow', width: .5, y: [100, 100, null, 75, 50], ordinary: [276, 63],
    recover: [52, 116], hash: 'd187f8c06018a90dc981a9186e12eab613ffc9d978838c82ab4657adf2e9a191' },
  { name: 'previous', width: .5, y: [75, 50, null, 100, 100], ordinary: [84, 63],
    recover: [244, 308], hash: '81c91e7c35c3667b9cb74e4dc9c5ffc16b9cb13bf2600a8eff1aab249855ed64' },
  { name: 'lower-flat', width: 1, y: [100, 100, null, 50, 50], ordinary: [280, 79],
    hash: 'b545deba2c4abeb58ebdae6a58c7ef50c4494d06b108c2ab91f85465fe471639' },
  { name: 'lower-diagonal', width: 1, y: [100, 100, null, 75, 50], ordinary: [276, 63],
    hash: 'ebe634a0fd246ea4fd8059fc5f001afd128dcd82da9bd60b2969b13263c31804' },
  { name: 'shallow', width: 1, y: [100, 100, null, 100, 99.75], ordinary: [280, 12],
    hash: '7aa2d412f479d3c74c1942a9b694951299768a96960a5479a08ae6c005d88812' },
];

export async function checkTopBoundary(browser, url) {
  for (const [dpr, controlHash] of controlHashes) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const hashes = await page.evaluate(async ({ dpr, mixedCases }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream } = await import('/scripts/oracle-browser.js');
        const check = (ok, detail) => { if (!ok) throw new Error(detail); };
        check(devicePixelRatio === dpr, 'unexpected Chromium DPR');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const axis = { size: 40, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
        const plot = { left: 52 * dpr, top: 12 * dpr, width: 256 * dpr, height: 136 * dpr };
        const fullSpan = [[plot.left, plot.left + plot.width]];
        const makeConfig = (width, x, samples) => ({
          width: 320, height: 200, dpr, xAxis: axis, yAxis: axis,
          series: [{ color: '#ff0000', width }],
          operations: [
            { kind: 'data', x, series: [samples] },
            { kind: 'view', x: [0, 1], y: [0, 100] },
          ],
        });
        const frame = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        const isRed = (pixels, i) => pixels[i] > pixels[i + 1] && pixels[i] > pixels[i + 2];
        const samePlot = candidate => Object.keys(plot).every(key => candidate[key] === plot[key]);

        if (dpr === 1) {
          const upstream = prepareUpstream(makeConfig(1, [0, 1], [100, 100]));
          try {
            upstream.create();
            upstream.apply(1);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            check(samePlot(upstream.snapshot().plot), 'pinned upstream clip differs');
            const pixels = frame(upstream.canvas);
            const offset = plot.top * upstream.canvas.width * 4;
            for (let x = 53; x < 307; x++) {
              check(isRed(pixels, offset + x * 4), `pinned upstream has no top-line ink at x=${x}`);
            }
          } finally {
            upstream.destroy();
          }
        }

        async function sha256(bytes) {
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
          return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        }

        async function checkMixed(target, fixture) {
          const { name, width, x = [0, .25, .5, .75, 1], y, ordinary, recover, hash } = fixture;
          const label = `${target} DPR 1 ${name}`;
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          try {
            renderer.prepare(makeConfig(width, x, y), canvas);
            renderer.create();
            renderer.apply(0);
            renderer.apply(1);
            renderer.draw();
            const layout = renderer.layout();
            check(samePlot(layout.plot), `${label}: clip differs`);
            const [start, end] = recover ?? [52, 116];
            const topIndex = name === 'previous' ? 1 : 0;
            const path = [{ x: start, y: 12 }, { x: end, y: 12 }];
            check(layout.paths[0].length === 2 &&
              JSON.stringify(layout.paths[0][topIndex]) === JSON.stringify(path),
              `${label}: top subpath differs`);

            const pixels = frame(canvas);
            const offset = (x, y) => (y * canvas.width + x) * 4;
            check(!isRed(pixels, offset(160, 12)), `${label}: red in null gap`);
            if (ordinary) check(isRed(pixels, offset(...ordinary)), `${label}: missing ordinary ink`);
            for (let col = start; col < end; col++) {
              check(isRed(pixels, offset(col, 12)), `${label}: missing top ink at x=${col}`);
            }
            if (recover) {
              // With the ordinary subpath absent, the established all-top
              // fallback must have the same color across the recovered span.
              check(renderer.setData(x, [y.map((value, i) => {
                return (topIndex === 0 ? i < 2 : i > 2) ? value : null;
              })], { preserveView: true }), `${label}: top-only data rejected`);
              renderer.draw();
              const topOnly = frame(canvas);
              for (let i = offset(start, 12); i < offset(end, 12); i++) {
                check(pixels[i] === topOnly[i], `${label}: recovered color differs at byte ${i}`);
              }
              pixels.fill(0, offset(start, 12), offset(end, 12));
            }
            check(await sha256(pixels) === hash, `${label}: legacy pixels changed`);
          } finally {
            renderer.destroy();
          }
        }

        const hashes = {};
        for (const target of ['js', 'wasm-gc']) {
          const controls = new Uint8Array((dpr === 1 ? 5 : 6) * 320 * 200 * dpr * dpr * 4);
          let offset = 0;
          async function run(width, x, samples, row, spans, expectTopInk) {
            const label = `${target} DPR ${dpr} width ${width} row ${row} x=${x}`;
            const config = makeConfig(width, x, samples);
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            try {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              renderer.draw();
              const layout = renderer.layout();
              check(samePlot(layout.plot), `${label}: clip differs`);
              const paths = spans.map(([start, end]) => [{ x: start, y: row }, { x: end, y: row }]);
              check(JSON.stringify(layout.paths[0]) === JSON.stringify(paths), `${label}: path differs`);
              const actual = frame(canvas);
              if (!expectTopInk) {
                controls.set(actual, offset);
                offset += actual.length;
                return;
              }

              check(renderer.setData(x, [x.map(() => null)], { preserveView: true }), `${label}: blank rejected`);
              renderer.draw();
              const blank = frame(canvas);
              for (let y = 0; y < canvas.height; y++) {
                for (let x = 0; x < canvas.width; x++) {
                  const i = (y * canvas.width + x) * 4;
                  if (y === row && spans.some(([start, end]) => start <= x && x < end)) {
                    check(isRed(actual, i), `${label}: missing ink at x=${x}`);
                  } else {
                    for (let c = 0; c < 4; c++) {
                      check(actual[i + c] === blank[i + c], `${label}: pixels changed outside spans at ${x},${y}`);
                    }
                  }
                }
              }
            } finally {
              renderer.destroy();
            }
          }
          for (const y of [0, 50, 100]) {
            for (const width of [1, 2]) {
              await run(width, [0, 1], [y, y], plot.top + plot.height * (1 - y / 100), fullSpan,
                dpr === 1 && y === 100 && width === 1);
            }
          }
          if (dpr === 1) {
            await run(0.25, [0.25, 0.75], [100, 100], 12, [[116, 244]], true);
            await run(1, [-0.25, 0.25, 0.5, 0.75, 1.25], [100, 100, null, 100, 100],
              12, [[52, 116], [244, 308]], true);
            for (const fixture of mixedCases) await checkMixed(target, fixture);
          }
          check(offset === controls.length, `${target}: wrong control frame size`);
          hashes[target] = await sha256(controls);
        }
        return hashes;
      }, { dpr, mixedCases });
      for (const [target, hash] of Object.entries(hashes)) {
        assert.equal(hash, controlHash, `${target} DPR ${dpr}: control frames changed`);
      }
      console.log(`PASS JS and WasmGC DPR ${dpr}: top-boundary coverage and exact control pixels`);
    } finally {
      await page.close();
    }
  }
}
