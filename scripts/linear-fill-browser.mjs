const fixtures = [
  { name: 'signed with a joint', x: [0, 1.01, 4], y: [4, 2, -4], yView: [-6, 6],
    samples: [[0.5, 1, true], [1.01, 1, true], [0.5, -1, false], [3.5, -1, true], [3.5, 1, false]] },
  { name: 'null splits', x: [0, 1, 2, 3, 4], y: [4, 4, null, 4, 4], yView: [-6, 6],
    samples: [[0.5, 2, true], [2, 2, false], [3.5, 2, true]] },
  { name: 'undefined skips', x: [0, 1, 2, 3, 4], y: [4, 4, { kind: 'undefined' }, 4, 4], yView: [-6, 6],
    samples: [[2, 2, true]] },
  { name: 'subpixel edges do not leak across a gap', x: [0, 1, 2, 3, 4], y: [2.8, 2.82, null, 4, 4],
    yView: [-6, 6], localOnly: true, gap: [1.1, 2.9], samples: [[0.5, 1, true], [3.5, 1, true]] },
  { name: 'separate runs sharing a pixel column', x: [0, 2.01, 2.01, 2.01, 4], y: [4, 4, null, 4, 4],
    yView: [-6, 6], localOnly: true, samples: [[2.01, 2, true]] },
  { name: 'spanGaps connects', x: [0, 1, 2, 3, 4], y: [4, 4, null, 4, 4], yView: [-6, 6],
    spanGaps: true, samples: [[2, 2, true]] },
  { name: 'stroke entirely above', x: [0, 4], y: [8, 9], yView: [1, 5], emptyStroke: true,
    samples: [[2, 2, true], [2, 4, true]] },
  { name: 'stroke entirely below', x: [0, 4], y: [-8, -9], yView: [-5, -1], emptyStroke: true,
    samples: [[2, -2, true], [2, -4, true]] },
  { name: 'baseline below', x: [0, 4], y: [3, 4], yView: [2, 6],
    samples: [[2, 2.5, true], [2, 5, false]] },
  { name: 'baseline above', x: [0, 4], y: [-3, -4], yView: [-6, -2],
    samples: [[2, -2.5, true], [2, -5, false]] },
  { name: 'only outside X brackets', x: [-5, 5], y: [-6, 6], xView: [-2, 2], yView: [-1, 1],
    samples: [[-1.5, -0.7, true], [-1.5, 0.7, false], [1.5, -0.7, false], [1.5, 0.7, true]] },
  { name: 'wide finite brackets on both axes', x: [-1e308, 1e308], y: [-1e308, 1e308],
    xView: [-2, 2], yView: [-1, 1], localOnly: true, preserveView: true,
    samples: [[-1.5, -0.7, true], [-1.5, 0.7, false], [1.5, -0.7, false], [1.5, 0.7, true],
      [0.5, 0.25, true], [0.5, 0.75, false]] },
  { name: 'duplicate X is a vertical transition', x: [0, 2, 2, 4], y: [4, 4, -4, -4],
    yView: [-6, 6], localOnly: true,
    samples: [[1.9, 2, true], [1.9, -2, false], [2.1, 2, false], [2.1, -2, true]] },
  { name: 'equal X has no area', x: [2, 2, 2], y: [4, -4, 3], yView: [-6, 6], localOnly: true,
    noArea: true, samples: [] },
  { name: 'singleton run has no area', x: [0, 1, 2], y: [null, 4, null], yView: [-6, 6],
    localOnly: true, noArea: true, samples: [] },
];

// Interior samples independently checked against pinned uPlot's stepped path.
// Keep separate expectations for each alignment even where the views clip both ends.
const stepFixtures = [
  { name: 'signed step gap', x: [0, 1, 2, 3, 4], y: [5, 2, null, -4, -2], yView: [-6, 6],
    points: [[0.5, 1.5], [0.5, 4], [0.5, 5.5], [2.5, -1], [3.5, -3], [3.5, -1], [3.5, 1]],
    after: [1, 1, 0, 0, 1, 1, 0], before: [1, 0, 0, 0, 0, 1, 0] },
  { name: 'step above the view', x: [0, 1], y: [6, 5], xView: [0.2, 0.8], yView: [1, 4],
    emptyStroke: true, points: [[0.3, 2], [0.5, 3]], after: [1, 1], before: [1, 1] },
  { name: 'zoomed step held value', x: [0, 1], y: [1, 5], xView: [0.2, 0.8], yView: [-0.5, 6],
    runtime: true, points: [[0.3, 3], [0.5, 3], [0.7, 0.5]], after: [0, 0, 1], before: [1, 1, 1] },
  { name: 'step below the view', x: [0, 1], y: [-6, -5], xView: [0.2, 0.8], yView: [-4, -1],
    emptyStroke: true, points: [[0.3, -2], [0.5, -3]], after: [1, 1], before: [1, 1] },
  { name: 'offscreen step across zero', x: [0, 1], y: [8, -8], xView: [0.2, 0.8], yView: [1, 4],
    emptyStroke: true, points: [[0.3, 2], [0.5, 3]], after: [1, 1], before: [0, 0] },
  // Raw duplicate ordering and gap rules are checked against our documented contract.
  { name: 'steps across undefined and a spanned null', x: [0, 1, 2, 3, 3, 4],
    y: [4, { kind: 'undefined' }, null, 2, -4, -2], yView: [-6, 6], spanGaps: true, localOnly: true,
    points: [[1.5, 3], [1.5, 1], [1.5, -1], [3.5, -3], [3.5, -1], [3.5, 1]],
    after: [1, 1, 0, 1, 1, 0], before: [0, 1, 0, 0, 1, 0] },
  { name: 'separate step runs sharing one pixel column', x: [0, 2.01, 2.01, 2.01, 4],
    y: [4, 4, null, 4, 4], yView: [-6, 6], localOnly: true,
    points: [[2.01, 2]], after: [1], before: [1] },
  { name: 'step duplicate-only run and zero slab', x: [0, 0, 0, 1, 2],
    y: [4, -4, null, 0, 0], yView: [-6, 6], localOnly: true, noArea: true,
    points: [], after: [], before: [] },
].flatMap(({ points, after, before, ...fixture }) =>
  [[1, 'stepAfter', after], [-1, 'stepBefore', before]].map(([align, pathStyle, expected]) => ({
    ...fixture, align, pathStyle, samples: points.map(([x, y], i) => [x, y, Boolean(expected[i])]),
  })),
);

// SHA-256 of the unfilled control at ed8da2b7388e63cecdaebb078a68e1966ec67de2.
const unfilledHashes = {
  1: 'd4a1df4b1c7e0cd086db3d88ea6c0285a49712437f9612228be61fb3f9b1fd51',
  1.25: 'b6edbddbfa04168cb46e0d85eebc9ad02b9ae400e4fb733b3cc83d76a14ec69d',
  2: 'ac00f325946a5362c98a019de7a58e4fe5aa8a60a7a1dc624eeb9bbfd4882161',
};

export async function checkLinearFillSubrow(browser, url) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    await page.goto(url + '/scripts/oracle.html');
    await page.evaluate(async () => {
      const { loadRenderer, loadFont } = await import('/demo/renderer.js');
      const font = await loadFont();
      const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
      const series = [{ color: 'transparent', width: 2, fill: '#11c6d277' }];
      for (const target of ['js', 'wasm-gc']) {
        const renderer = await loadRenderer(target, font);
        const canvas = document.createElement('canvas');
        function render(x, values, height, yRange, xRange = [0, 4]) {
          renderer.prepare({
            width: 320, height, dpr: devicePixelRatio, xAxis: axis, yAxis: axis, series,
            operations: [
              { kind: 'data', x, series: [values] },
              { kind: 'view', x: xRange, y: yRange },
            ],
          }, canvas);
          renderer.create();
          renderer.apply(0);
          renderer.apply(1);
          renderer.draw();
          return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        }
        function assertSameRGBA(expected, actual, label) {
          const mismatch = expected.findIndex((byte, i) => byte !== actual[i]);
          if (expected.length !== actual.length || mismatch !== -1) {
            throw new Error(`${target} ${label}: full RGBA mismatch at byte ${mismatch}`);
          }
        }
        try {
          for (const [minY, anchor, flatRGBA] of [
            [0, 39.875, [[144, 228, 234, 255], [172, 235, 239, 255]]],
            [-89, -49.125],
            [-128, -88.125, [[255, 255, 255, 255], [227, 248, 250, 255]]],
          ]) {
            const other = anchor - 2 ** -46;
            const middle = anchor - 2 ** -47;
            const label = `${target} Y min ${minY}`;
            const renderSigned = (x, values, xRange) => render(x, values, 192, [minY, minY + 128], xRange);

            const anchorFlat = renderSigned([0, 4], [anchor, anchor]);
            const flat = renderSigned([0, 4], [other, other]);
            for (let offset = 0; offset < flat.length; offset += 4) {
              const pixel = offset / 4;
              const x = pixel % canvas.width;
              const y = Math.floor(pixel / canvas.width);
              const differs = flat.subarray(offset, offset + 4)
                .some((byte, i) => byte !== anchorFlat[offset + i]);
              if (differs !== (y === 100 && x >= 52 && x <= 307)) {
                throw new Error(`${label} flat coverage at (${x},${y}): differs=${differs}`);
              }
            }
            if (flatRGBA) {
              for (const x of [63, 177, 182, 301]) {
                const offset = 4 * (100 * canvas.width + x);
                for (const [i, image] of [anchorFlat, flat].entries()) {
                  const actual = image.subarray(offset, offset + 4);
                  if (actual.some((byte, channel) => byte !== flatRGBA[i][channel])) {
                    throw new Error(`${label} flat ${i} (${x},100): got ${actual}, expected ${flatRGBA[i]}`);
                  }
                }
              }
            }

            // The anchor touches sample 100.125 only at an endpoint, which
            // contributes zero coverage. Splitting at a collinear point adds no area.
            const slopes = [
              ['forward', [0, 4], [anchor, other]],
              ['reverse', [0, 4], [other, anchor]],
            ];
            // The older negative case cannot represent the exact midpoint.
            if (minY !== -128) {
              slopes.push(
                ['split forward', [0, 2, 4], [anchor, middle, other]],
                ['split reverse', [0, 2, 4], [other, middle, anchor]],
              );
            }
            for (const [name, x, values] of slopes) {
              assertSameRGBA(flat, renderSigned(x, values), `Y min ${minY} ${name}`);
            }
            if (minY !== -128) {
              const xView = [0, 2];
              const clippedFlat = renderSigned([0, 4], [other, other], xView);
              for (const [name, x, values] of slopes) {
                assertSameRGBA(clippedFlat, renderSigned(x, values, xView), `Y min ${minY} clipped ${name}`);
              }
            }
          }
          const renderShort = (x, values, range) => render(x, values, 184, range);
          const range = [0, 100];
          const anchor = 62.1875;
          const other = anchor - 2 ** -46;
          const middle = anchor - 2 ** -47;
          const flat = renderShort([0, 4], [other, other], range);
          for (const [start, end] of [[anchor, other], [other, anchor]]) {
            assertSameRGBA(flat, renderShort([0, 4], [start, end], range), `raw slope from ${start}`);
            assertSameRGBA(
              flat, renderShort([0, 2, 4], [start, middle, end], range), `split raw slope from ${start}`,
            );
          }

          for (const direction of [-1, 1]) {
            const delta = direction * 2 ** -46;
            const far = direction * 0.02;
            for (const xView of [[0.25, 3.9], [0, 1], [3, 4], [0, 1.875], [1.875, 4]]) {
              // The exact crossing at X=1.875 falls inside a pixel, outside the
              // view, or on its edge. Flat slabs supply the expected coverage.
              const expected = render(
                [0, 1.875, 1.875, 4], [anchor + far, anchor + far, anchor - far, anchor - far], 184, range, xView,
              );
              const slope = render([0, 4], [anchor + 15 * delta, anchor - 17 * delta], 184, range, xView);
              assertSameRGBA(expected, slope, `crossing from ${direction} in [${xView}]`);
            }
          }

          for (const [range, anchor, neighbor] of [
            [[-0.5, 1.1], 0.445, 0.445 - 2 ** -40],
            [[-1.1, 0.5], -0.445, -0.445 + 2 ** -40],
            [[-0.5, 1.1], 0.4050000000000001, 0.4050000000000001 + 2 ** -40],
            [[-1.1, 0.5], -0.4050000000000001, -0.4050000000000001 + 2 ** -40],
          ]) {
            const flat = renderShort([0, 4], [anchor, anchor], range);
            assertSameRGBA(flat, renderShort([0, 4], [neighbor, neighbor], range), `flat at ${anchor}`);
          }
        } finally {
          renderer.destroy();
        }
      }
    });
    console.log('PASS Chromium JS and WasmGC DPR 1: linear fill subrow coverage, collinear midpoints, and forward flat coverage');
  } finally {
    await page.close();
  }
}

export async function checkLinearFill(browser, url) {
  await checkLinearFillSubrow(browser, url);
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await page.evaluate(async ({ fixtures, unfilledHashes }) => {
        const { loadRenderer, loadFont } = await import('/demo/renderer.js');
        const font = await loadFont();
        const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
        const fill = '#11c6d277';
        const color = '#111111';
        const width = 320;
        const height = 200;
        const dpr = devicePixelRatio;
        const targets = ['js', 'wasm-gc'];

        function assert(test, message) {
          if (!test) throw new Error(`DPR ${dpr}: ${message}`);
        }

        function pixels(canvas) {
          return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        }

        function at(frame, x, y) {
          const { plot, x_range: xr, y_range: yr } = frame.layout;
          const px = plot.left + plot.width * (x - xr.min) / (xr.max - xr.min);
          const py = plot.top + plot.height * (yr.max - y) / (yr.max - yr.min);
          const offset = 4 * (Math.floor(py) * frame.stride + Math.floor(px));
          return [...frame.rgba.slice(offset, offset + 4)];
        }

        function blend(background, hex) {
          const alpha = parseInt(hex.slice(7), 16) / 255;
          return [1, 3, 5].map((offset, channel) =>
            Math.round(parseInt(hex.slice(offset, offset + 2), 16) * alpha + background[channel] * (1 - alpha)))
            .concat(255);
        }

        function near(actual, expected, label) {
          assert(actual.every((channel, i) => Math.abs(channel - expected[i]) <= 1),
            `${label}: got ${actual}, expected ${expected}`);
        }

        async function digest(rgba) {
          const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', rgba));
          return [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
        }

        async function checkUpstream(f, xView, data) {
          const host = document.querySelector('#upstream');
          const chart = new uPlot({
            width, height, pxAlign: 0, padding: [12, 12, 12, 12],
            cursor: { show: false }, legend: { show: false },
            axes: [0, 1].map(() => ({ size: 40, ...(f.pathStyle && { grid: { show: false } }) })),
            scales: { x: { time: false } },
            series: [{}, {
              stroke: color, fill, width: 2, points: { show: false }, spanGaps: f.spanGaps ?? false,
              ...(f.pathStyle && { paths: uPlot.paths.stepped({ align: f.align }) }),
            }],
          }, [f.x, data], host);
          try {
            chart.batch(() => {
              chart.setScale('x', { min: xView[0], max: xView[1] });
              chart.setScale('y', { min: f.yView[0], max: f.yView[1] });
            });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            for (const [x, y, filled] of f.samples) {
              const rgba = chart.ctx.getImageData(
                Math.floor(chart.valToPos(x, 'x', true)), Math.floor(chart.valToPos(y, 'y', true)), 1, 1,
              ).data;
              const [r, g, b] = rgba;
              const label = `upstream ${f.name} ${f.pathStyle ?? 'linear'} at (${x}, ${y})`;
              assert((g > r + 30 && b > r + 30) === filled, label);
              if (f.pathStyle && filled) near(rgba, [17, 198, 210, 119], label);
            }
          } finally {
            chart.destroy();
          }
        }

        const renderers = await Promise.all(targets.map(target => loadRenderer(target, font)));
        try {
          for (const f of fixtures) {
            const xView = f.xView ?? [0, 4];
            if (!f.localOnly) {
              await checkUpstream(f, xView, f.y.map(value => value?.kind === 'undefined' ? undefined : value));
            }
            for (const [i, renderer] of renderers.entries()) {
              const label = `${targets[i]} ${f.pathStyle ?? 'linear'} ${f.name}`;
              const canvas = document.createElement('canvas');
              const style = { color, width: 2, spanGaps: f.spanGaps ?? false,
                ...(f.pathStyle && { pathStyle: f.pathStyle }) };
              function render(series, data = [f.y], size = { width, height }) {
                renderer.prepare({
                  ...size, dpr, xAxis: axis, yAxis: axis, series,
                  operations: [{ kind: 'data', x: f.x, series: data }],
                }, canvas);
                renderer.create();
                if (f.preserveView) {
                  assert(renderer.setView(xView, f.yView), `${label} initial view`);
                  assert(renderer.setData(f.x, data, { preserveView: true }), `${label} wide data`);
                } else {
                  renderer.apply(0);
                  assert(renderer.setView(xView, f.yView), `${label} view`);
                }
                return frame();
              }
              function frame() {
                renderer.draw();
                return { rgba: pixels(canvas), layout: renderer.layout(), stride: canvas.width };
              }

              const plain = render([style]);
              const actual = render([{ ...style, fill }]);
              assert(JSON.stringify(actual.layout) === JSON.stringify(plain.layout), `${label} layout changed`);
              if (f.emptyStroke) assert(actual.layout.paths[0].length === 0, `${label} expected no stroke`);
              const { left, top, width: w, height: h } = actual.layout.plot;
              const gap = f.gap?.map(value => left + w * (value - xView[0]) / (xView[1] - xView[0]));
              assert(actual.rgba.every((value, byte) => {
                const x = (byte >> 2) % actual.stride;
                const y = Math.floor((byte >> 2) / actual.stride);
                const inGap = gap && x >= gap[0] && x + 1 <= gap[1];
                return (!f.noArea && !inGap && x + 1 > left && x < left + w && y + 1 > top && y < top + h) ||
                  value === plain.rgba[byte];
              }), `${label} unexpected paint`);
              for (const [x, y, filled] of f.samples) {
                const prior = at(plain, x, y);
                near(at(actual, x, y), filled ? blend(prior, fill) : prior, `${label} at (${x}, ${y})`);
              }
              if (f.name === 'null splits') {
                const hash = await digest(plain.rgba);
                assert(hash === unfilledHashes[dpr], `${label} baseline pixel hash ${hash}`);
                const transparent = render([{ ...style, fill: 'transparent' }]);
                assert(transparent.rgba.every((value, byte) => value === plain.rgba[byte]),
                  `${label} transparent fill changed pixels`);
              }
              if (f.emptyStroke) {
                assert(renderer.setSeriesVisible(0, false), `${label} hide series`);
                assert(frame().rgba.every((value, byte) => value === plain.rgba[byte]), `${label} hidden fill`);
              }
              if (f.runtime) {
                const replacement = [[5, 1]];
                const size = { width: 352, height: 224 };
                assert(renderer.setSize(size.width, size.height), `${label} resize`);
                assert(renderer.setData(f.x, replacement, { preserveView: true }), `${label} replace data`);
                const updated = frame();
                const fresh = render([{ ...style, fill }], replacement, size);
                assert(JSON.stringify(updated.layout) === JSON.stringify(fresh.layout), `${label} updated layout`);
                assert(updated.rgba.every((value, byte) => value === fresh.rgba[byte]), `${label} updated pixels`);
                const control = render([style], replacement, size);
                const prior = at(control, 0.5, 3);
                near(at(updated, 0.5, 3), f.align === 1 ? blend(prior, fill) : prior, `${label} updated fill`);
                const transparent = render([{ ...style, fill: 'transparent' }], replacement, size);
                assert(transparent.rgba.every((value, byte) => value === control.rgba[byte]),
                  `${label} transparent fill changed pixels`);
              }
              if (f.name === 'baseline below') {
                const later = { ...style, color: '#d01122', width: 4 };
                const first = { ...style, color: '#1020f0', width: 4 };
                const data = [[3, 3], [5, 5]];
                const bare = render([first, later], data);
                const back = render([{ ...first, fill }, later], data);
                const frontFill = '#c811a888';
                const layers = render([{ ...first, fill }, { ...later, fill: frontFill }], data);
                near(at(layers, 2, 2.5), blend(blend(at(bare, 2, 2.5), fill), frontFill), `${label} area order`);
                near(at(layers, 2, 3), blend(at(bare, 2, 3), frontFill), `${label} later fill over earlier stroke`);
                near(at(back, 2, 3), at(bare, 2, 3), `${label} own stroke over fill`);
                near(at(layers, 2, 5), at(bare, 2, 5), `${label} later stroke over own fill`);
              }
            }
          }
        } finally {
          renderers.forEach(renderer => renderer.destroy());
        }
      }, { fixtures: [...fixtures, ...stepFixtures], unfilledHashes });
      console.log(`PASS JS and WasmGC DPR ${dpr}: linear and step fills with pinned upstream interior samples`);
    } finally {
      await page.close();
    }
  }
}
