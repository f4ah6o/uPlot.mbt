import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function checkXLabelOverlap(page, dpr, rendererUrl = '../renderer.js') {
  const seconds = JSON.parse(await readFile(new URL('../fixtures/x-label-overlap.json', import.meta.url)));
  const edgeFont = dpr === 1
    ? (await readFile(new URL('../fixtures/x-edge-labels.ttf', import.meta.url))).toString('base64')
    : null;
  const results = await page.evaluate(async ({ dpr, rendererUrl, seconds, edgeFont }) => {
    const { loadFont, loadRenderer } = await import(new URL(rendererUrl, location.href).href);
    const font = await loadFont();
    const cases = [
      { name: 'seconds', config: seconds, sparseSpacing: 100 },
      {
        name: 'microseconds',
        config: {
          ...seconds, width: 567, xAxis: { ...seconds.xAxis, spacing: 60 },
          yAxis: { ...seconds.yAxis, size: 68 },
          operations: [
            { ...seconds.operations[0], x: Array.from({ length: 5 }, (_, i) => 1700000000000000 + i) },
            { ...seconds.operations[1], x: [1700000000000000, 1700000000000004.75] },
          ],
        },
        sparseSpacing: 180,
      },
      {
        name: 'rebased',
        config: {
          ...seconds,
          operations: [
            { ...seconds.operations[0], x: [0, 1, 2, 3, 4] },
            { ...seconds.operations[1], x: [-0.25, 4.75] },
          ],
        },
      },
    ];
    const results = [];
    for (const target of ['js', 'wasm-gc']) {
      const canvas = document.createElement('canvas');
      const render = (renderer, config) => {
        renderer.prepare({ ...config, dpr }, canvas);
        renderer.create();
        config.operations.forEach((_, i) => renderer.apply(i));
        renderer.draw();
        const { width, height } = canvas;
        return {
          width, layout: renderer.layout(),
          pixels: canvas.getContext('2d').getImageData(0, 0, width, height).data,
        };
      };
      const renderer = await loadRenderer(target, font);
      try {
        for (const { name, config, sparseSpacing } of cases) {
          const omitted = render(renderer, config);
          const off = render(renderer, { ...config, hideOverlappingXLabels: false });
          const on = render(renderer, { ...config, hideOverlappingXLabels: true });
          const { plot, x_ticks: ticks } = omitted.layout;
          const labelTop = Math.ceil(plot.top + plot.height + Math.round(5 * dpr) + Math.round(4 * dpr));
          const split = labelTop * omitted.width * 4;
          const sparse = sparseSpacing === undefined ? omitted
            : render(renderer, { ...config, xAxis: { ...config.xAxis, spacing: sparseSpacing } });
          let baselineChangedPixels = 0;
          for (let i = split; i < omitted.pixels.length; i += 4) {
            if (omitted.pixels[i] !== sparse.pixels[i] ||
                omitted.pixels[i + 1] !== sparse.pixels[i + 1] ||
                omitted.pixels[i + 2] !== sparse.pixels[i + 2] ||
                omitted.pixels[i + 3] !== sparse.pixels[i + 3]) {
              baselineChangedPixels++;
            }
          }
          results.push({
            target, name, labelTop, ticks, sparseTicks: sparse.layout.x_ticks,
            sameLayout: [off, on].every(frame => JSON.stringify(frame.layout) === JSON.stringify(omitted.layout)),
            sameOffPixels: off.pixels.every((byte, i) => byte === omitted.pixels[i]),
            samePlotPixels: on.pixels.subarray(0, split).every((byte, i) => byte === omitted.pixels[i]),
            sameLabelPixels: on.pixels.subarray(split).every((byte, i) => byte === sparse.pixels[i + split]),
            baselineChangedPixels,
          });
        }
      } finally {
        renderer.destroy();
      }
      if (edgeFont !== null) {
        for (const test of [
          {
            name: 'clipped custom font', width: 160, size: 18, spacing: 55, fontSize: 40,
            ySize: 12, x: [88.5, 90.5], font: Uint8Array.from(atob(edgeFont), c => c.charCodeAt(0)),
            expectedLabels: ['89', '90'], expectedColumns: [[23, 83], [86, 152]],
          },
          {
            name: 'inkless Cousine middle tick', width: 64, size: 19, spacing: 20, fontSize: 128,
            ySize: 0, x: [0, 2], font,
            expectedLabels: ['0', '1', '2'], expectedColumns: [[3, 21], [43, 62]],
          },
          {
            name: 'inkless Cousine first tick', width: 64, size: 19, spacing: 40, fontSize: 128,
            ySize: 0, x: [210, 220], font,
            expectedLabels: ['210', '220'], expectedColumns: [[43, 62]],
          },
        ]) {
          const { name, width, size, spacing, fontSize, ySize, x } = test;
          const xAxis = { title: '', titleSize: 0, size, spacing, fontSize };
          const config = {
            width, height: 100, xAxis, yAxis: { ...xAxis, size: ySize, fontSize: 12 },
            series: [], operations: [{ kind: 'view', x, y: [0, 4] }],
          };
          const clipped = await loadRenderer(target, test.font);
          try {
            const omitted = render(clipped, config);
            const off = render(clipped, { ...config, hideOverlappingXLabels: false });
            const on = render(clipped, { ...config, hideOverlappingXLabels: true });
            const { plot, x_ticks: ticks } = omitted.layout;
            const top = Math.ceil(plot.top + plot.height + 9);
            const columns = [];
            for (let x = 0; x < width; x++) {
              for (let y = top; y < 100; y++) {
                if (omitted.pixels[(y * width + x) * 4] === 255) continue;
                if (columns.at(-1)?.[1] === x) columns.at(-1)[1]++;
                else columns.push([x, x + 1]);
                break;
              }
            }
            results.push({
              target, name, ticks, columns,
              expectedLabels: test.expectedLabels, expectedColumns: test.expectedColumns,
              sameLayout: [off, on].every(frame => JSON.stringify(frame.layout) === JSON.stringify(omitted.layout)),
              sameOffPixels: off.pixels.every((byte, i) => byte === omitted.pixels[i]),
              sameOnPixels: on.pixels.every((byte, i) => byte === omitted.pixels[i]),
            });
          } finally {
            clipped.destroy();
          }
        }
      }
    }
    return results;
  }, { dpr, rendererUrl, seconds, edgeFont });

  for (const row of results) {
    const where = `${row.target}, ${row.name}, DPR ${dpr}`;
    assert.ok(row.sameLayout, where + ': original layout, ticks and labels');
    assert.ok(row.sameOffPixels, where + ': false and omitted RGBA');
    if (row.columns) {
      assert.deepEqual(row.ticks.map(t => t.label), row.expectedLabels, where);
      assert.deepEqual(row.columns, row.expectedColumns, where);
      assert.ok(row.sameOnPixels, where + ': opt-in preserves the whole clipped frame RGBA');
      continue;
    }
    assert.equal(row.ticks.length, 5, where);
    assert.ok(row.samePlotPixels, where + ': dense grid, ticks and plot RGBA');
    if (row.name === 'rebased') {
      assert.deepEqual(row.ticks.map(t => t.label), ['0', '1', '2', '3', '4'], where);
    } else {
      assert.deepEqual(row.sparseTicks, row.ticks.filter((_, i) => i % 2 === 0), where);
      assert.ok(row.baselineChangedPixels > 0, where + ': dense and sparse label rows differ');
    }
    if (row.name === 'seconds' && dpr === 1) {
      assert.equal(row.labelTop, 161, where);
      assert.deepEqual(row.ticks.map(t => t.position), [63, 123, 183, 243, 303], where);
      assert.equal(row.baselineChangedPixels, 731, where);
    }
    assert.ok(row.sameLabelPixels, where + ': expected X label RGBA');
  }
}

export async function checkUtcXLabels(page, dpr, timezoneId) {
  const config = JSON.parse(await readFile(new URL('../fixtures/x-label-overlap.json', import.meta.url)));
  const results = await page.evaluate(async ({ config, dpr }) => {
    const { loadFont, loadRenderer } = await import(new URL('../renderer.js', location.href).href);
    const font = await loadFont();
    const results = [];
    for (const target of ['js', 'wasm-gc']) {
      const renderer = await loadRenderer(target, font);
      const canvas = document.createElement('canvas');
      const render = (format, thin = true, view) => {
        const mode = format === undefined ? {} : { xLabelFormat: format };
        renderer.prepare({ ...config, ...mode, dpr, hideOverlappingXLabels: thin }, canvas);
        renderer.create();
        config.operations.forEach((_, i) => renderer.apply(i));
        if (view && !renderer.setView(view, [0, 4])) throw new Error('UTC day threshold view rejected');
        renderer.draw();
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        return { layout: renderer.layout(), pixels };
      };
      try {
        const numeric = render(undefined);
        const explicit = render('numeric');
        const utc = render('utcUnixSeconds');
        const full = render('utcUnixSeconds', false);
        const { plot, x_ticks: ticks } = utc.layout;
        const split = Math.ceil(plot.top + plot.height + Math.round(5 * dpr) + Math.round(4 * dpr))
          * canvas.width * 4;
        const restored = {
          ...utc.layout,
          x_ticks: ticks.map((tick, i) => ({ ...tick, label: numeric.layout.x_ticks[i]?.label })),
        };
        const digest = await crypto.subtle.digest('SHA-256', utc.pixels);
        const dayCases = [-43199.999999999985, -43199.99999999999, -43200, -43200.00000000001].map(min => {
          const view = [min, 43200];
          const base = render('numeric', true, view);
          const frame = render('utcUnixSeconds', true, view);
          return {
            min,
            ticks: frame.layout.x_ticks,
            samePlot: frame.pixels.subarray(0, split).every((byte, i) => byte === base.pixels[i]),
            sameLabels: frame.pixels.subarray(split).every((byte, i) => byte === base.pixels[split + i]),
          };
        });
        results.push({
          target, ticks, dayCases,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          digest: Array.from(new Uint8Array(digest)),
          sameGeometry: JSON.stringify(restored) === JSON.stringify(numeric.layout),
          sameDefaults: JSON.stringify(explicit.layout) === JSON.stringify(numeric.layout)
            && explicit.pixels.every((byte, i) => byte === numeric.pixels[i]),
          samePlot: utc.pixels.subarray(0, split).every((byte, i) => byte === numeric.pixels[i]),
          labelsChanged: utc.pixels.subarray(split).some((byte, i) => byte !== numeric.pixels[split + i]),
          noLabelsHidden: utc.pixels.every((byte, i) => byte === full.pixels[i]),
        });
      } finally {
        renderer.destroy();
      }
    }
    return results;
  }, { config, dpr });
  for (const result of results) {
    const where = `${result.target}, ${timezoneId}, DPR ${dpr}`;
    assert.equal(result.timezone, timezoneId, where);
    assert.deepEqual(result.ticks.map(tick => tick.label),
      ['22:13:20', '22:13:21', '22:13:22', '22:13:23', '22:13:24'], where);
    if (dpr === 1) {
      assert.deepEqual(result.ticks.map(tick => tick.position), [63, 123, 183, 243, 303], where);
      assert.ok(result.noLabelsHidden, where + ': all five labels painted');
    }
    assert.ok(result.sameGeometry && result.samePlot && result.sameDefaults && result.labelsChanged, where);
    for (const { min, ticks, samePlot, sameLabels } of result.dayCases) {
      const boundary = `${where}, X min ${min}`;
      const useUtc = min > -43200;
      assert.deepEqual(ticks.map(tick => tick.value), [-40000, -20000, 0, 20000, 40000], boundary);
      assert.deepEqual(ticks.map(tick => tick.label), useUtc
        ? ['12:53:20', '18:26:40', '00:00:00', '05:33:20', '11:06:40']
        : ['-40,000', '-20,000', '0', '20,000', '40,000'], boundary);
      assert.ok(samePlot, boundary + ': unchanged plot RGBA');
      assert.equal(sameLabels, !useUtc, boundary + ': X label RGBA');
    }
  }
  assert.deepEqual(results[0].digest, results[1].digest, 'JS and WasmGC UTC RGBA');
  assert.deepEqual(results[0].ticks, results[1].ticks, 'JS and WasmGC UTC positioned ticks');
  return results[0].digest;
}

export async function checkUtcDateTimeXLabels(page, dpr, timezoneId, rendererPath = '../renderer.js') {
  const result = await page.evaluate(async ({ dpr, rendererPath }) => {
    const { loadFont, loadRenderer } = await import(new URL(rendererPath, location.href).href);
    const font = await loadFont();
    const start = Date.UTC(2026, 10, 28) / 1000;
    const x = Array.from({ length: 8 }, (_, i) => start + i * 86400);
    const axis = { size: 40, title: '', titleSize: 0, spacing: 70, fontSize: 12 };
    const config = {
      width: 640, height: 230, dpr, xAxis: axis, yAxis: axis,
      hideOverlappingXLabels: true,
      series: [{ color: '#005adc', width: 2 }],
      operations: [{ kind: 'data', x, series: [[20, 23, 25, 19, 18, 22, 25, 20]] }],
    };
    const results = [];
    for (const target of ['js', 'wasm-gc']) {
      const renderer = await loadRenderer(target, font);
      const canvas = document.createElement('canvas');
      const render = (xLabelFormat, thin, view) => {
        renderer.prepare({ ...config, xLabelFormat, hideOverlappingXLabels: thin }, canvas);
        renderer.create();
        renderer.apply(0);
        if (view && !renderer.setView(view, [0, 26])) throw new Error('UTC date-time view rejected');
        renderer.draw();
        return {
          layout: renderer.layout(),
          pixels: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data,
        };
      };
      try {
        const numeric = render('numeric', true);
        const legacy = render('utcUnixSeconds', true);
        const utc = render('utcUnixSecondsDateTime', true);
        const dense = render('utcUnixSecondsDateTime', false);
        const ticks = utc.layout.x_ticks;
        const { plot } = utc.layout;
        const labelTop = Math.ceil(plot.top + plot.height + Math.round(5 * dpr) + Math.round(4 * dpr));
        const split = labelTop * canvas.width * 4;
        const labels = utc.pixels.subarray(split);
        const runs = [];
        // Long empty spans separate whole date/time labels, rather than
        // the narrow spaces between their individual characters.
        for (let column = 0; column < canvas.width; column++) {
          let ink = false;
          for (let row = labelTop; row < canvas.height; row++) {
            const index = (row * canvas.width + column) * 4;
            if (utc.pixels[index] !== 255) {
              ink = true;
              break;
            }
          }
          if (ink) {
            const last = runs.at(-1);
            if (!last || column - last[1] > 10 * dpr) runs.push([column, column]);
            else last[1] = column;
          }
        }
        const views = [[-4, 4], [-0.95, -0.01], [-0.35, 0.35], [1798761596, 1798761604]];
        const ranges = views.map(view => {
          const base = render('numeric', true, view);
          const frame = render('utcUnixSecondsDateTime', true, view);
          return {
            ticks: frame.layout.x_ticks,
            expected: base.layout.x_ticks,
            samePixels: frame.pixels.every((byte, i) => byte === base.pixels[i]),
          };
        });
        results.push({
          target, ticks, ranges, runs,
          digest: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', utc.pixels))),
          samePositions: JSON.stringify(ticks.map(({ value, position }) => [value, position])) ===
            JSON.stringify(numeric.layout.x_ticks.map(({ value, position }) => [value, position])),
          sameLegacy: legacy.pixels.every((byte, i) => byte === numeric.pixels[i]),
          samePlot: utc.pixels.subarray(0, split).every((byte, i) => byte === numeric.pixels[i]),
          thinned: labels.some((byte, i) => byte !== dense.pixels[split + i]),
        });
      } finally {
        renderer.destroy();
      }
    }
    return { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, results };
  }, { dpr, rendererPath });
  assert.equal(result.timezone, timezoneId);
  const dateLabel = seconds => new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ');
  for (const { target, ticks, ranges, runs, samePositions, sameLegacy, samePlot, thinned } of result.results) {
    const where = `${target} ${timezoneId} DPR ${dpr}`;
    assert.deepEqual(ticks.map(({ value }) => value),
      [1795900000, 1796000000, 1796100000, 1796200000, 1796300000, 1796400000], where);
    assert.deepEqual(ticks.map(({ label }) => label), ticks.map(({ value }) => dateLabel(value)), where);
    assert.ok(samePositions && sameLegacy && samePlot && thinned, where);
    assert.ok(runs.length >= 3 && runs.every(([lo, hi]) => hi - lo >= 105 * dpr),
      `${where}: the practical-width chart should paint separately readable date labels: ${JSON.stringify(runs)}`);
    for (const [i, { ticks: viewTicks, expected, samePixels }] of ranges.entries()) {
      if (i === 1 || i === 2) {
        assert.ok(viewTicks.some(({ value }) => value < 0 && !Number.isInteger(value)), where);
        assert.deepEqual(viewTicks, expected, where + ': fractional ticks must stay numeric');
        assert.ok(samePixels, where + ': fractional viewport must stay pixel-identical');
      } else {
        assert.ok(viewTicks.some(({ label }) => i === 0 ? label.startsWith('1969-12-31') : label.startsWith('2027-01-01')), where);
        assert.deepEqual(viewTicks, expected.map(tick => ({ ...tick, label: dateLabel(tick.value) })), where);
      }
    }
  }
  const [{ target: _, ...js }, { target: __, ...gc }] = result.results;
  assert.deepEqual(js, gc, 'JS and WasmGC date-time labels, layout and RGBA');
  return { digest: js.digest, runs: js.runs };
}
