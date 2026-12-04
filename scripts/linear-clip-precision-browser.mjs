import { compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkLinearClipPrecision(browser, url) {
  const failures = [];
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const { cases, controls } = await page.evaluate(async dpr => {
        if (devicePixelRatio !== dpr) throw new Error(`Expected browser DPR ${dpr}`);
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
        await document.fonts.load('12px Cousine');
        const font = await loadFont();
        const axis = { title: '', size: 36, titleSize: 0, spacing: 50, fontSize: 12 };
        const color = '#005adc';
        const series = [{ color, width: 2 }];
        const cases = [];

        function mask(canvas) {
          const { width, height } = canvas;
          const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
          const ink = new Set();
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 2] > pixels[i] + 20 && pixels[i + 2] > pixels[i + 1] + 20) ink.add(i / 4);
          }
          if (!ink.size) throw new Error('Expected visible blue series ink');
          return ink;
        }

        for (const translatedAxis of ['x', 'y']) {
          for (const reverse of [false, true]) {
            const references = {};
            for (const origin of [0, 1_700_000_000_000_000, -1_700_000_000_000_000]) {
              const label = `${translatedAxis} translated by ${origin}, reverse=${reverse}, DPR ${dpr}`;
              const band = [origin, origin + 1];
              const zoom = [4, 6];
              const x = translatedAxis === 'x' ? band : [0, 10];
              const y = translatedAxis === 'y' ? band.slice() : [0, 10];
              if (reverse) y.reverse();
              const view = { kind: 'view', x: translatedAxis === 'x' ? band : zoom,
                y: translatedAxis === 'y' ? band : zoom };
              const config = {
                width: 640, height: 360, dpr, xAxis: axis, yAxis: axis, series,
                operations: [{ kind: 'data', x, series: [y] }, view],
              };
              function checkMask(target, canvas) {
                const ink = mask(canvas);
                if (origin === 0) {
                  references[target] = ink;
                  return;
                }
                const reference = references[target];
                const common = [...ink].filter(pixel => reference.has(pixel)).length;
                const union = ink.size + reference.size - common;
                // The upstream grid is drawn beneath the series and can change
                // a few antialiased pixels at the color threshold.
                const matches = target === 'upstream' ? common / union >= 0.98 : common === union;
                if (!matches) throw new Error(`${target}, ${label}: mask intersection ${common}/${union}`);
              }

              const recorder = recordCanvas();
              const upstream = prepareUpstream(config);
              let record;
              try {
                upstream.create();
                await new Promise(resolve => requestAnimationFrame(resolve));
                recorder.clear();
                upstream.apply(1);
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                record = {
                  layout: upstream.snapshot(),
                  strokes: recorder.strokes.filter(stroke => stroke.color === color),
                };
                checkMask('upstream', upstream.canvas);
              } finally {
                upstream.destroy();
                recorder.dispose();
              }

              const paths = {};
              for (const target of ['js', 'wasm-gc']) {
                const renderer = await loadRenderer(target, font);
                const canvas = document.createElement('canvas');
                try {
                  renderer.prepare(config, canvas);
                  renderer.create();
                  renderer.apply(0);
                  if (!renderer.setView(view.x, view.y)) throw new Error(`Rejected view: ${label}`);
                  renderer.draw();
                  paths[target] = renderer.layout().paths[0];
                  checkMask(target, canvas);
                } finally {
                  renderer.destroy();
                }
              }
              cases.push({ label, record, paths, series });
            }
          }
        }
        const u = Number.MIN_VALUE;
        const lower = 0.5000000000000001;
        const nearMinNormal = 2.2250738585072000e-308;
        const minNormal = 2 ** -1022;
        const far = -5999999999999999;
        const m = 1.7e15;
        const values = [m, m + 17.25];
        const wide = [m, m + 2];
        const narrow = [m + 0.75, m + 1.75];
        // Expected points are plot fractions, with browser Y increasing down.
        const checks = [
          ['subnormal span to .75', [u, 3 * u], [0, 1], [2 * u, 3 * u], [lower, 0.75],
            [[0, 1], [0.5, 0]]],
          ['subnormal span to .55', [u, 3 * u], [0, 1], [2 * u, 3 * u], [lower, 0.55],
            [[0, 1], [0.1, 0]]],
          ['subnormal Y span', [0, 1], [u, 3 * u], [lower, 0.55], [2 * u, 3 * u],
            [[0, 1], [1, 0.9]]],
          ...[nearMinNormal, minNormal].map(origin =>
            [`subnormal span at ${origin}`, [origin - u, origin + u], [0, 1],
              [origin, origin + u], [lower, 0.55], [[0, 1], [0.1, 0]]]),
          ['wide X from zero', [0, 1.7e15], [0, 50], [713999999999999, 714000000000001],
            [21, 50], [[0.5, 1], [1, 1]]],
          ['wide X from offset', [1.5e15, 1.7e15], [0, 100],
            [1613999999999999, 1614000000000001], [57, 100], [[0.5, 1], [1, 1]]],
          ['wide X near integer precision limit', [0, 8e15], [0, 10],
            [5599999999999999, 5600000000000001], [7, 10], [[0.5, 1], [1, 1]]],
          ['wide negative Y', [0, 100], [-1.7e15, -1.5e15], [57, 100],
            [-1586000000000001, -1585999999999999], [[0, 0.5], [0, 0]]],
          ['rounded entry tie', [0, 4], [far, 2e15], [3, 4], [0, 2],
            [[0, 0.875], [0, 0]]],
          ['rounded entry tie with axes swapped', [far, 2e15], [0, 4], [0, 2], [3, 4],
            [[0.125, 1], [1, 1]]],
          ['rounded exit tie', [0, 4], [2e15, far], [0, 1], [0, 2],
            [[1, 0], [1, 0.875]]],
          // Both axes need local projection, but the narrower span makes
          // its far endpoint unsafe. The legacy pair follows the true line.
          ['asymmetric offset limit', values, values, wide, narrow,
            [[0.5, 0.75], [0.875, 0]], [0.625, 0.5]],
          ['asymmetric offset limit with axes swapped', values, values, narrow, wide,
            [[0.25, 0.5], [1, 0.125]], [0.625, 0.3125]],
          ['bounded offsets with descending Y', values, values.map(value => -value),
            wide, [-narrow[1], -narrow[0]], [[0.375, 0], [0.875, 1]], [0.625, 0.5]],
          ...[0, m, -m].flatMap(origin => {
            const band = [origin, origin + 1];
            return [
              ['narrow Y zoom', band, [0, 100], band, [49, 51], [[0.49, 1], [0.51, 0]]],
              ['descending Y at narrow Y zoom', band, [100, 0], band, [49, 51], [[0.49, 0], [0.51, 1]]],
              ['narrow X zoom', [0, 100], band, [49, 51], band, [[0, 0.51], [1, 0.49]]],
              ['descending Y at narrow X zoom', [0, 100], [origin + 1, origin], [49, 51], band,
                [[0, 0.49], [1, 0.51]]],
              ...[64, 65].map(upper =>
                [`exit at 4/${upper}`, band, [0, upper], band, [0, 4], [[0, 1], [4 / upper, 0]]]),
            ].map(([name, ...input]) => [`${name}, origin ${origin}`, ...input]);
          }),
          ...[1e-290, 1e150, 1e308].flatMap(scale => [0.2, 0.02].map(halfVisible => {
            const limit = scale * halfVisible;
            return [`clipped span at scale ${scale}, half-visible ${halfVisible}`, [m, m + 1],
              [-scale, scale], [m, m + 1], [-limit, limit],
              [[(1 - halfVisible) / 2, 1], [(1 + halfVisible) / 2, 0]]];
          })),
          ['rounded right endpoint', [-1, 1 + Number.EPSILON], [m, m + 1], [0, 1], [m, m + 1],
            [[0, 0.5], [1, 0]], undefined, true],
          ['rounded top endpoint', [m, m + 1], [-14, 1 + Number.EPSILON], [m, m + 1], [0, 1],
            [[14 / 15, 1], [1, 0]], undefined, true],
          ['shared join with legacy second slice', [m - 1, m, m + 2], [-20, 0, 40],
            [m - 1, m + 1], [-1, 1], [[0.475, 1], [0.5, 0.5], [0.5, 0]], undefined, true],
          ['collinear slices with all X in view', [m - 1, m, m + 1], [-40, 0, 40],
            [m - 1, m + 1], [-1, 1], [[0.4875, 1], [0.5, 0.5], [0.5125, 0]], undefined, true],
        ];
        const controls = [];
        const config = { width: 640, height: 360, dpr, xAxis: axis, yAxis: axis, series, operations: [] };
        for (const target of ['js', 'wasm-gc']) {
          for (const [name, x, y, viewX, viewY, expected, atX, exact] of checks) {
            const label = `${target}, ${name}, DPR ${dpr}`;
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            try {
              renderer.prepare(config, canvas);
              renderer.create();
              if (!renderer.setView(viewX, viewY) ||
                  !renderer.setData(x, [y], { preserveView: true }) ||
                  !renderer.setView(viewX, viewY)) throw new Error(`Rejected input: ${label}`);
              renderer.draw();
              const { plot, paths: [path] } = renderer.layout();
              mask(canvas);
              if (exact && path.length === 1 && path[0].length === expected.length) {
                for (const [i, { x, y }] of path[0].entries()) {
                  const [fx, fy] = expected[i];
                  if (([0, 0.5, 1].includes(fx) && x !== plot.left + plot.width * fx) ||
                      ([0, 0.5, 1].includes(fy) && y !== plot.top + plot.height * fy)) {
                    throw new Error(`${label}: point ${i} missed the exact edge or join: (${x}, ${y})`);
                  }
                }
              }
              const fractions = path.length === 1 ? path[0].map(point => [
                (point.x - plot.left) / plot.width, (point.y - plot.top) / plot.height,
              ]) : [];
              controls.push({ label, expected, fractions, atX });
            } finally {
              renderer.destroy();
            }
          }
        }
        return { cases, controls };
      }, dpr);

      for (const { label, record, paths, series } of cases) {
        const expected = visibleSegments(record, { series });
        if (expected[0].length !== 1) throw new Error(`Expected one upstream segment: ${label}`);
        for (const [target, path] of Object.entries(paths)) {
          compareSegments([segmentPairs(path)], expected, `${target}, ${label}`);
        }
      }
      for (const { label, expected, fractions, atX } of controls) {
        if (atX && fractions.length === 2) {
          const [x, expectedY] = atX;
          const [[startX, startY], [stopX, stopY]] = fractions;
          const y = startY + (stopY - startY) * ((x - startX) / (stopX - startX));
          if (!(startX < x && x < stopX && Math.abs(y - expectedY) < 1e-12)) {
            failures.push(`${label}: at x=${x} got y=${y}, expected ${expectedY}`);
          }
        }
        if (fractions.length !== expected.length || fractions.some(([x, y], i) =>
          !(Math.abs(x - expected[i][0]) < 1e-12 && Math.abs(y - expected[i][1]) < 1e-12))) {
          failures.push(`${label}: got ${JSON.stringify(fractions)}, expected ${JSON.stringify(expected)}`);
        }
      }
      if (!failures.length) {
        console.log(`PASS JS and WasmGC DPR ${dpr}: ${cases.length} translation cases and ${controls.length} clipping controls`);
      }
    } finally {
      await page.close();
    }
  }
  if (failures.length) throw new Error(failures.join('\n'));
}
