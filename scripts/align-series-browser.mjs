import assert from 'node:assert/strict';

export async function checkAlignedSeries(browser, url) {
  const page = await browser.newPage();
  try {
    await page.goto(url + '/scripts/oracle.html');
    const comparisons = await page.evaluate(async () => {
      const { alignSeries, loadFont, loadRenderer } = await import('/demo/renderer.js');
      const assert = (condition, message) => {
        if (!condition) throw new Error(message);
      };
      const same = (a, b) => a.length === b.length &&
        Array.from(a).every((value, i) => Object.is(value, b[i]));
      const font = await loadFont();
      const axis = { show: false, title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
      const fixture = [
        { x: [0, 2, 4, 6], y: [0, null, 4, 6] },
        { x: [1, 4, 5], y: [10, 40, 50] },
      ];
      const fixtures = [
        fixture,
        [{ x: [0, 3], y: [undefined, 0] }, { x: [1, 2], y: [1, null] }],
        [{ x: [1, 2], y: [undefined, 0] }, { x: [1, 2], y: [1, null] }],
        [{ x: [], y: [] }, { x: [1, 2], y: [1, null] }],
        [
          { x: new Float64Array([0, 2]), y: new Float32Array([0, 3]) },
          { x: new Uint16Array([1, 2]), y: [null, undefined] },
        ],
      ];
      const labels = [];
      for (const input of fixtures) {
        const expected = uPlot.join(input.map(({ x, y }) => [x, y]));
        const { x, series } = alignSeries(input);
        assert(same(x, expected[0]), 'upstream X differs');
        assert(series.every((y, i) => same(y, expected[i + 1])), 'upstream Y differs');
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          try {
            renderer.prepare({
              width: 320, height: 192, dpr: 1, xAxis: axis, yAxis: axis,
              series: [{ color: '#005adc', width: 2 }, { color: '#e01419', width: 2 }],
              operations: [],
            }, document.createElement('canvas'));
            renderer.create();
            assert(renderer.setData(x, series), 'aligned data refused');
            for (let i = 0; i < x.length; i++) {
              const [xx, samples] = renderer.sampleAt(i);
              assert(xx === x[i] && same(samples, series.map(y => y[i])), 'sample differs');
            }
            if (input === fixture) {
              const paths = renderer.layout().paths[0];
              assert(paths.length === 1 && paths[0].length === 2, 'missing X broke the connected path');
            }
            labels.push(target);
          } finally {
            renderer.destroy();
          }
        }
      }
      return labels;
    });
    assert.deepEqual(comparisons, Array.from({ length: 5 }, () => ['js', 'wasm-gc']).flat());
    console.log('PASS align independent series: pinned upstream union, both renderers and raw samples');
  } finally {
    await page.close();
  }
}
