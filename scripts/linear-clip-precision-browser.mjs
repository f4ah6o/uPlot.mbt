import { compareSegments, segmentPairs, visibleSegments } from './compare.mjs';

export async function checkLinearClipPrecision(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const cases = await page.evaluate(async dpr => {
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
        return cases;
      }, dpr);

      for (const { label, record, paths, series } of cases) {
        const expected = visibleSegments(record, { series });
        if (expected[0].length !== 1) throw new Error(`Expected one upstream segment: ${label}`);
        for (const [target, path] of Object.entries(paths)) {
          compareSegments([segmentPairs(path)], expected, `${target}, ${label}`);
        }
      }
      console.log(`PASS JS and WasmGC DPR ${dpr}: translated X/Y paths and relative series masks against pinned upstream`);
    } finally {
      await page.close();
    }
  }
}
