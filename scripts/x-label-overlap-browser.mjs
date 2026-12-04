import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function checkXLabelOverlap(page, dpr, rendererUrl = '../renderer.js') {
  const seconds = JSON.parse(await readFile(new URL('../fixtures/x-label-overlap.json', import.meta.url)));
  const results = await page.evaluate(async ({ dpr, rendererUrl, seconds }) => {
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
      const renderer = await loadRenderer(target, font);
      const render = config => {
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
      try {
        for (const { name, config, sparseSpacing } of cases) {
          const omitted = render(config);
          const off = render({ ...config, hideOverlappingXLabels: false });
          const on = render({ ...config, hideOverlappingXLabels: true });
          const { plot, x_ticks: ticks } = omitted.layout;
          const labelTop = Math.ceil(plot.top + plot.height + Math.round(5 * dpr) + Math.round(4 * dpr));
          const split = labelTop * omitted.width * 4;
          const sparse = sparseSpacing === undefined ? omitted
            : render({ ...config, xAxis: { ...config.xAxis, spacing: sparseSpacing } });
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
    }
    return results;
  }, { dpr, rendererUrl, seconds });

  for (const row of results) {
    const where = `${row.target}, ${row.name}, DPR ${dpr}`;
    assert.equal(row.ticks.length, 5, where);
    assert.ok(row.sameLayout, where + ': original layout, ticks and labels');
    assert.ok(row.sameOffPixels, where + ': false and omitted RGBA');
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
