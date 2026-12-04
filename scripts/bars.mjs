import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const dprs = [1, 1.25, 2];
const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12, grid: { show: false } };
const x = [0, 1.25, 3, 5, 7.25];
const y = [4, 0, null, -4, { kind: 'undefined' }];

// First two profiles follow the fixed-width disp oracle, including centers
// outside the zoomed viewport. The others exercise the omitted and Y-clipped bars.
const profiles = [
  { view: [[-1, 6], [-6, 6]], samples: [
    [-.59, 2, false], [-.42, 2, true], [.42, 2, true], [.58, 2, false],
    [1.25, 1, false], [3, 1, false], [5, -2, true], [5, 2, false], [5.56, -2, false],
  ], upstream: true },
  { view: [[.27, 5.25], [-2, 2]], samples: [
    [.32, 1, true], [.45, 1, true], [.55, 1, false], [1.25, 1, false],
    [3, 1, false], [4.52, -1, true], [5.2, -1, true], [5.2, 1, false],
  ], upstream: true },
  { view: [[-1, 8], [1, 3]], samples: [
    [0, 2, true], [1.25, 2, false], [3, 2, false], [5, 2, false], [7.25, 2, false],
  ] },
  { view: [[-1, 8], [-3, -1]], samples: [[0, -2, false], [5, -2, true]] },
];

export function barConfig(dpr, xData = x, yData = y, style = {}) {
  return {
    width: 320, height: 192, dpr, xAxis: axis, yAxis: axis,
    series: [{ color: '#ff000077', width: 3, pathStyle: 'bars', barWidthX: 1, ...style }],
    operations: [{ kind: 'data', x: xData, series: [yData] }],
  };
}

function view([x, y]) {
  return { kind: 'view', x, y };
}

function configurations(dpr) {
  const base = barConfig(dpr);
  const operations = [...base.operations, ...profiles.map(profile => view(profile.view))];
  return [
    { ...barConfig(dpr, x, y, { showIsolatedPoints: true, spanGaps: true }), operations },
    { ...barConfig(dpr, x, y, { color: '#123456', fill: '#ff000077' }), operations },
    ...[
      [[64.25, 64.75], [1, 1], .5], [[64.5], [1], 1], [[64.125, 64.625], [1, 1], .25],
    ].map(([xs, ys, barWidthX]) => {
      const config = barConfig(dpr, xs, ys, { barWidthX });
      return { ...config, operations: [...config.operations, view([[0, 512], [-2, 2]])] };
    }),
  ];
}

function rgbaAt(frame, x, y) {
  const { left, top, width, height } = frame.layout.plot;
  const { x_range: xr, y_range: yr } = frame.layout;
  const px = Math.floor(left + width * (x - xr.min) / (xr.max - xr.min));
  const py = Math.floor(top + height * (yr.max - y) / (yr.max - yr.min));
  const offset = 4 * (py * frame.width + px);
  return [...frame.data.subarray(offset, offset + 4)];
}

function checkFrames(rows, dpr, target) {
  const [fallback, override, [touching], [singleton], [gapped]] = rows;
  const prefix = `${target} DPR ${dpr}`;
  for (const [index, stage] of profiles.entries()) {
    const frame = fallback[index];
    assert.deepEqual(frame.layout.paths, [[]], prefix);
    assert.deepEqual(frame.data, override[index].data, `${prefix}: fill overrides series color`);
    const { left, top, width, height } = frame.layout.plot;
    for (let i = 0; i < frame.data.length; i += 4) {
      if (frame.data[i] <= frame.data[i + 1]) continue;
      const column = (i / 4) % frame.width;
      const row = Math.floor(i / 4 / frame.width);
      assert.ok(column + 1 > left && column < left + width && row + 1 > top && row < top + height,
        `${prefix}: escaped plot clip at (${column}, ${row})`);
    }
    for (const [x, y, inside] of stage.samples) {
      assert.deepEqual(rgbaAt(frame, x, y), inside ? [255, 136, 136, 255] : [255, 255, 255, 255],
        `${prefix}: profile ${index} at (${x}, ${y})`);
    }
  }
  assert.deepEqual(touching.data, singleton.data, `${prefix}: touching bars share column alpha`);
  assert.deepEqual(singleton.layout.paths, [[]], prefix);
  const [r, g, b, a] = rgbaAt(gapped, 64, .5);
  const expected = 255 - 119 * dpr / 4;
  assert.ok(r === 255 && a === 255 && g === b && Math.abs(g - expected) <= 1,
    `${prefix}: gapped bars in one column: ${r},${g},${b},${a}; green ~= ${expected}`);
}

export function checkNativeBars(executable) {
  const dir = mkdtempSync(join(process.cwd(), '.bars-native-'));
  const input = join(dir, 'case.json');
  try {
    for (const dpr of dprs) {
      const rows = configurations(dpr).map(config => {
        writeFileSync(input, JSON.stringify(config));
        execFileSync(executable, [input, dir], { stdio: 'inherit' });
        const layouts = JSON.parse(readFileSync(join(dir, 'layout.json')));
        const auto = layouts[0];
        const { x } = config.operations[0];
        const half = config.series[0].barWidthX / 2;
        assert.deepEqual(auto.x_range, { min: x[0] - half, max: x.at(-1) + half });
        assert.ok(auto.y_range.min <= 0 && auto.y_range.max >= 1);
        assert.deepEqual(auto.paths, [[]]);
        return layouts.slice(1).map((layout, index) => ({
          ...PNG.sync.read(readFileSync(join(dir, `${index + 1}.png`))), layout,
        }));
      });
      checkFrames(rows, dpr, 'Native');
    }
    const output = mkdtempSync(join(dir, 'invalid-'));
    const config = barConfig(1);
    config.operations.push({ kind: 'data', x: [1, 1.75], series: [[1, null]] });
    writeFileSync(input, JSON.stringify(config));
    const rejected = spawnSync(executable, [input, output]);
    assert.equal(rejected.status, 1, rejected.stderr?.toString());
    assert.deepEqual(readdirSync(output), [], 'invalid bar case wrote partial output');
    console.log('PASS Native bars at DPR 1, 1.25, 2: gaps, sign, clipping, fill alpha and atomic validation');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkBrowserBars(browser, url) {
  for (const dpr of dprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const configs = configurations(dpr);
      const images = await page.evaluate(async ({ configs, profiles }) => {
        const { loadRenderer, loadFont } = await import('/demo/renderer.js');
        const font = await loadFont();
        const { width, height, operations, series: [style] } = configs[0];
        const [{ x: allX, series: [allSamples] }] = operations;
        const x = allX.slice(0, 4);
        const samples = allSamples.slice(0, 4);
        for (const { view: [xView, yView], samples: probes, upstream } of profiles) {
          if (!upstream) continue;
          const chart = new uPlot({
            width, height, pxAlign: 0, padding: [12, 12, 12, 12],
            cursor: { show: false }, legend: { show: false },
            axes: [0, 1].map(() => ({ size: 40, grid: { show: false } })),
            scales: { x: { time: false } },
            series: [{}, { stroke: null, width: 0, fill: style.color, points: { show: false }, paths: uPlot.paths.bars({
              size: [1, Infinity, 0],
              disp: { x0: { unit: 1, values: () => x.map(x => x - style.barWidthX / 2) },
                size: { unit: 1, values: () => style.barWidthX } },
            }) }],
          }, [x, samples], document.querySelector('#upstream'));
          try {
            chart.batch(() => {
              chart.setScale('x', { min: xView[0], max: xView[1] });
              chart.setScale('y', { min: yView[0], max: yView[1] });
            });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            for (const [x, y, inside] of probes) {
              const pos = (value, key) => Math.floor(chart.valToPos(value, key, true));
              const [r, g, b, a] = chart.ctx.getImageData(pos(x, 'x'), pos(y, 'y'), 1, 1).data;
              if (inside ? !(r === 255 && g === 0 && b === 0 && a === 119) : a !== 0) {
                throw Error(`upstream DPR ${devicePixelRatio} (${x}, ${y}): ${[r, g, b, a]}`);
              }
            }
          } finally {
            chart.destroy();
          }
        }
        const result = {};
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          try {
            const canvas = document.createElement('canvas');
            result[target] = configs.map(config => {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              return config.operations.slice(1).map((_, stage) => {
                renderer.apply(stage + 1);
                renderer.draw();
                return { png: canvas.toDataURL(), layout: renderer.layout() };
              });
            });

            renderer.prepare(configs[0], canvas);
            renderer.create();
            renderer.apply(0);
            const [xView, yView] = profiles[1].view;
            if (!renderer.setView(xView, yView)) throw Error(`${target}: valid zoom rejected`);
            renderer.draw();
            const before = canvas.toDataURL();
            const snapshot = JSON.stringify(renderer.layout());
            if (renderer.setData([0, .75], [[1, null]], { preserveView: true }) ||
                renderer.setSize(20, 20) || renderer.setView([1, 1], null)) {
              throw Error(`${target}: invalid data, size or zoom accepted`);
            }
            renderer.draw();
            if (before !== canvas.toDataURL() || snapshot !== JSON.stringify(renderer.layout())) {
              throw Error(`${target}: rejected update changed canvas or layout`);
            }
            if (!renderer.setSeriesVisible(0, false)) throw Error(`${target}: hide rejected`);
            renderer.draw();
            if (before === canvas.toDataURL()) throw Error(`${target}: hidden bars still visible`);
            if (!renderer.setSeriesVisible(0, true)) throw Error(`${target}: show rejected`);
            renderer.draw();
            if (before !== canvas.toDataURL()) throw Error(`${target}: show did not restore pixels`);
          } finally {
            renderer.destroy();
          }
        }
        return result;
      }, { configs, profiles });
      const decode = rows => rows.map(stages => stages.map(({ png, layout }) => ({
        ...PNG.sync.read(Buffer.from(png.split(',')[1], 'base64')), layout,
      })));
      const js = decode(images.js);
      const wasm = decode(images['wasm-gc']);
      checkFrames(js, dpr, 'JS');
      checkFrames(wasm, dpr, 'WasmGC');
      assert.deepEqual(js, wasm, `DPR ${dpr} browser bar pixel and layout parity`);
      console.log(`PASS pinned Chromium fixed-width bars at DPR ${dpr}: uPlot, JS and WasmGC`);
    } finally {
      await page.close();
    }
  }
}
