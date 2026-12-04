import assert from 'node:assert/strict';
import { compareRange, compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkAutoYFromCrossingSegments(browser, url) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const axis = { title: '', size: 36, titleSize: 0, spacing: 50, fontSize: 12 };
  const config = {
    width: 640, height: 360, dpr: 1, xAxis: axis, yAxis: axis,
    series: [{ color: '#005adc', width: 2 }],
    operations: [
      { kind: 'data', x: [0, 100], series: [[1000, 2000]] },
      { kind: 'view', x: [25, 75], y: null },
    ],
  };
  const domain = { min: 900, max: 2100 };
  try {
    await page.goto(url + '/scripts/oracle.html');
    const { upstream, renderers } = await page.evaluate(async ({ config, domain }) => {
      const { loadFont, loadRenderer } = await import('/demo/renderer.js');
      const { prepareUpstream, recordCanvas } = await import('/scripts/oracle-browser.js');
      await document.fonts.load('12px Cousine');
      const font = await loadFont();
      const frame = canvas => canvas.getContext('2d')
        .getImageData(0, 0, canvas.width, canvas.height).data;
      const blueInk = pixels => {
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 2] > Math.max(pixels[i], pixels[i + 1]) + 20) count++;
        }
        return count;
      };
      const recorder = recordCanvas();
      const chart = prepareUpstream(config);
      let upstream;
      try {
        const animationFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
        chart.create();
        await animationFrame();
        recorder.clear();
        chart.apply(1);
        await animationFrame();
        await animationFrame();
        upstream = { layout: chart.snapshot(), strokes: recorder.strokes };
      } finally {
        chart.destroy();
        recorder.dispose();
      }

      const renderers = {};
      for (const target of ['js', 'wasm-gc']) {
        const renderer = await loadRenderer(target, font);
        const canvas = document.createElement('canvas');
        const render = input => {
          renderer.prepare(input, canvas);
          renderer.create();
          renderer.apply(0);
          renderer.apply(1);
          renderer.draw();
          return { layout: renderer.layout(), pixels: frame(canvas) };
        };
        try {
          const baseline = render(config);
          const enabled = render({ ...config, autoYFromCrossingSegments: true });
          const nearest = renderer.nearestXSample(renderer.xValToPos(50));
          const samples = [0, 1, 2].map(i => renderer.sampleAt(i));
          const manual = render({ ...config, operations: [
            config.operations[0], { ...config.operations[1], y: [domain.min, domain.max] },
          ] });
          renderers[target] = {
            baseline: baseline.layout,
            baselineInk: blueInk(baseline.pixels),
            enabled: enabled.layout,
            enabledInk: blueInk(enabled.pixels),
            exactManualRgba: enabled.pixels.length === manual.pixels.length &&
              enabled.pixels.every((byte, i) => byte === manual.pixels[i]),
            nearest, samples,
          };
        } finally {
          renderer.destroy();
        }
      }
      return { upstream, renderers };
    }, { config, domain });

    assert.deepEqual(upstream.layout.x_range, { min: 25, max: 75 });
    compareRange(upstream.layout.y_range, domain, 'pinned upstream Y range');
    const upstreamSegments = visibleSegments(upstream, config);
    for (const [target, result] of Object.entries(renderers)) {
      const { baseline, enabled, baselineInk, enabledInk, exactManualRgba, nearest, samples } = result;
      assert.deepEqual(baseline.y_range, { min: 0, max: 100 }, target);
      assert.deepEqual(baseline.paths, [[]], target);
      assert.equal(baselineInk, 0, target);
      assert.deepEqual(enabled.y_range, domain, target);
      assert.deepEqual(enabled.paths.map(paths => paths.map(path => path.length)), [[2]], target);
      const { left, top, width, height } = enabled.plot;
      const projectY = y => top + height * (domain.max - y) / (domain.max - domain.min);
      const segments = enabled.paths.map(segmentPairs);
      compareSegments(segments, [[[
        { x: left, y: projectY(1250) }, { x: left + width, y: projectY(1750) },
      ]]], target + ' viewport interpolation');
      compareSegments(segments, upstreamSegments, target + ' pinned upstream');
      assert.ok(enabledInk > 0, target);
      assert.ok(exactManualRgba, target + ' full RGBA compared with explicit Y');
      assert.equal(nearest, null, target);
      assert.deepEqual(samples, [[0, [1000]], [100, [2000]], null], target);
    }
    console.log('PASS JS and WasmGC: crossing Auto Y, pinned upstream path and exact explicit-range RGBA');
  } finally {
    await page.close();
  }
}
