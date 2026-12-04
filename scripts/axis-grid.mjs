import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

// Full RGBA hashes from the independent oracle's unmodified f5f5ae6 build.
const legacy = {
  1: 'aa7bd985d06713cb13c02b08cce2d20a04664df3bca1a09138435ade5abb5a52',
  1.25: '5d3fb80bba9bf3ba56ded2c010ebf274113bf3a6ce4be74c04bc2ae33422bd44',
  2: '0cd7405664bee8d0a914c01b7b1e6d17ec74e65a86d5f8bf29421ccccca2b5a7',
};
export const gridDprs = [1, 1.25, 2];
export const gridModes = [
  { name: 'omitted', axes: [undefined, undefined], vertical: true, horizontal: true },
  { name: 'explicit true', axes: [{ show: true }, { show: true }], vertical: true, horizontal: true },
  { name: 'empty', axes: [{}, {}], vertical: true, horizontal: true },
  { name: 'X off', axes: [{ show: false }, undefined], vertical: false, horizontal: true },
  { name: 'Y off', axes: [undefined, { show: false }], vertical: true, horizontal: false },
  { name: 'both off', axes: [{ show: false }, { show: false }], vertical: false, horizontal: false },
];
export function gridConfig(dpr, mode = gridModes[0]) {
  const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
  const axes = mode.axes.map(grid => grid === undefined ? { ...axis } : { ...axis, grid });
  return {
    width: 320, height: 192, dpr, xAxis: axes[0], yAxis: axes[1],
    series: [{ color: 'transparent', width: 1 }],
    operations: [
      { kind: 'data', x: [0, 1, 2, 3, 4], series: [[0, 5, 0, 5, 100]] },
      { kind: 'view', x: [0, 4], y: [0, 100] },
    ],
  };
}

export function checkGridRows(rows, dpr, target, checkLegacy = true) {
  const base = rows[0];
  if (checkLegacy) {
    assert.equal(createHash('sha256').update(base.rgba).digest('hex'), legacy[dpr], target);
  }
  const { x_ticks: xt, y_ticks: yt, plot } = base.layout;
  const x = xt[Math.floor(xt.length / 2)].position;
  const y = yt[Math.floor(yt.length / 2)].position;
  const gapX = x + (xt[1].position - xt[0].position) * 0.4;
  const gapY = y + (yt[1].position - yt[0].position) * 0.4;
  // Use a one-pixel antialias margin around the original stroke footprint,
  // including boundary guides that straddle the plot.
  const edge = dpr / 2 + 1;
  const nearTick = (position, ticks) => ticks.some(tick => Math.abs(tick.position - position) <= edge);
  for (const [index, row] of rows.entries()) {
    const { name, vertical, horizontal } = gridModes[index];
    const label = `${target} DPR ${dpr} ${name}`;
    assert.deepEqual(row.layout, base.layout, label);
    assert.deepEqual(row.readouts, base.readouts, label);
    assert.equal(row.rgba.length, base.rgba.length, label);
    assert.equal(row.width, base.width, label);
    const hasGrid = (px, py) => {
      for (let yy = Math.floor(py) - 1; yy <= Math.floor(py) + 1; yy++) {
        for (let xx = Math.floor(px) - 1; xx <= Math.floor(px) + 1; xx++) {
          const i = 4 * (yy * row.width + xx);
          const [r, g, b, a] = row.rgba.subarray(i, i + 4);
          if (r < 253 && r === g && g === b && a !== 0) return true;
        }
      }
      return false;
    };
    assert.deepEqual([hasGrid(x, gapY), hasGrid(gapX, y), hasGrid(gapX, gapY)],
      [vertical, horizontal, false], label);
    if (checkLegacy) {
      for (const tick of xt) assert.equal(hasGrid(tick.position, gapY), vertical, label);
      for (const tick of yt) assert.equal(hasGrid(gapX, tick.position), horizontal, label);
    }
    if (vertical && horizontal) {
      assert.deepEqual(row.rgba, base.rgba, label);
      continue;
    }
    for (let i = 0; i < row.rgba.length; i += 4) {
      if (row.rgba[i] === base.rgba[i] && row.rgba[i + 1] === base.rgba[i + 1] &&
          row.rgba[i + 2] === base.rgba[i + 2] && row.rgba[i + 3] === base.rgba[i + 3]) continue;
      const px = (i / 4) % row.width + 0.5;
      const py = Math.floor(i / 4 / row.width) + 0.5;
      const inside = px >= plot.left - edge && px <= plot.left + plot.width + edge &&
        py >= plot.top - edge && py <= plot.top + plot.height + edge;
      // Coverage at retained guides can shift when the shared path is rasterized
      // with fewer subpaths, especially at fractional tick positions.
      if (!(inside && (nearTick(px, xt) || nearTick(py, yt)))) {
        assert.fail(`${label}: unexpected pixel change at (${px}, ${py}), ` +
          `${base.rgba.subarray(i, i + 4).join(',')} -> ${row.rgba.subarray(i, i + 4).join(',')}; ` +
          `plot ${JSON.stringify(plot)}, X ${xt.map(tick => tick.position)}, Y ${yt.map(tick => tick.position)}`);
      }
    }
  }
}

export function checkNativeAxisGrid(executable) {
  const dir = mkdtempSync(join(tmpdir(), 'uplot-axis-grid-native-'));
  try {
    for (const dpr of gridDprs) {
      const rows = gridModes.map((mode, index) => {
        const output = join(dir, String(index));
        mkdirSync(output, { recursive: true });
        const input = join(dir, 'case.json');
        writeFileSync(input, JSON.stringify(gridConfig(dpr, mode)));
        execFileSync(executable, [input, output], { stdio: 'inherit' });
        const [, layout] = JSON.parse(readFileSync(join(output, 'layout.json')));
        const { data: rgba, width } = PNG.sync.read(readFileSync(join(output, '1.png')));
        return { layout, rgba, width };
      });
      checkGridRows(rows, dpr, 'native executable');
    }
    console.log('PASS axis grids: native executable, exact legacy RGBA and plot-only changes at DPR 1, 1.25, 2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkBrowserAxisGrid(browser, url) {
  for (const dpr of gridDprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const { pinned, targets } = await page.evaluate(async configs => {
        const { width, height, operations: [data, view] } = configs[0];
        const pinned = [];
        for (const { xAxis, yAxis } of configs) {
          const axes = [
            { size: 40, splits: () => [0, 1, 2, 3, 4] },
            { size: 40, splits: () => [0, 25, 50, 75, 100] },
          ];
          if (xAxis.grid) axes[0].grid = xAxis.grid;
          if (yAxis.grid) axes[1].grid = yAxis.grid;
          const plot = new uPlot({
            width, height, axes, padding: [12, 12, 12, 12],
            legend: { show: false }, cursor: { show: false }, scales: { x: { time: false } },
            series: [{}, { show: false }],
          }, [data.x, data.series[0]], document.querySelector('#upstream'));
          try {
            plot.batch(() => {
              plot.setScale('x', { min: view.x[0], max: view.x[1] });
              plot.setScale('y', { min: view.y[0], max: view.y[1] });
            });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            pinned.push([[2, 40], [2.22, 50], [2.22, 40]].map(([x, y]) => {
              const px = Math.floor(plot.valToPos(x, 'x', true));
              const py = Math.floor(plot.valToPos(y, 'y', true));
              const ink = plot.ctx.getImageData(px - 1, py - 1, 3, 3).data;
              for (let i = 0; i < ink.length; i += 4) {
                if (ink[i] < 253 && ink[i] === ink[i + 1] &&
                    ink[i] === ink[i + 2] && ink[i + 3] !== 0) return true;
              }
              return false;
            }));
          } finally {
            plot.destroy();
          }
        }
        const { loadRenderer, loadFont } = await import('/demo/renderer.js');
        const font = await loadFont();
        const targets = {};
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d', { willReadFrequently: true });
          const snapshot = () => {
            renderer.draw();
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            return {
              layout: renderer.layout(), width: canvas.width,
              rgba: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).toBase64(),
              readouts: [renderer.plotBox(), renderer.viewRanges(), renderer.xValToPos(2),
                renderer.nearestXSample(renderer.xValToPos(2)), renderer.sampleAt(2)],
            };
          };
          try {
            targets[target] = configs.map(config => {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              return snapshot();
            });
            for (const [axis, grid] of [['xAxis', { show: undefined }], ['yAxis', []]]) {
              const invalid = structuredClone(configs[0]);
              invalid.width = width + 60;
              invalid[axis].grid = grid;
              let rejected = false;
              try {
                renderer.prepare(invalid, canvas);
              } catch (error) {
                if (!(error instanceof TypeError)) throw error;
                rejected = true;
              }
              if (!rejected || JSON.stringify(snapshot()) !== JSON.stringify(targets[target].at(-1))) {
                throw new Error(`${target}: invalid ${axis}.grid changed the current chart`);
              }
            }
          } finally {
            renderer.destroy();
          }
        }
        return { pinned, targets };
      }, gridModes.map(mode => gridConfig(dpr, mode)));
      assert.deepEqual(pinned, gridModes.map(({ vertical, horizontal }) => [vertical, horizontal, false]),
        `pinned uPlot at DPR ${dpr}`);
      for (const [target, rows] of Object.entries(targets)) {
        checkGridRows(rows.map(row => ({ ...row, rgba: Buffer.from(row.rgba, 'base64') })), dpr, target);
      }
    } finally {
      await page.close();
    }
  }
  console.log('PASS axis grids: pinned uPlot, JS and WasmGC at DPR 1, 1.25, 2 in Chromium');
}
