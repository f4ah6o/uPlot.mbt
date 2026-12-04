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
