import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { gridConfig, gridDprs, gridModes } from './axis-grid.mjs';

export const tickModes = gridModes.map(({ name, axes, vertical, horizontal }) => ({
  name, axes, show: [vertical, horizontal],
}));

export const tickSizeModes = [
  { name: 'omitted sizes', axes: [undefined, undefined] },
  { name: 'explicit default', axes: [{ size: 5 }, { size: 5 }] },
  { name: 'symmetric', axes: [{ size: 8 }, { size: 8 }] },
  { name: 'asymmetric', axes: [{ size: 2.5 }, { size: 8 }] },
  { name: 'zero X', axes: [{ size: 0 }, { size: 8 }] },
  { name: 'hidden X', axes: [{ show: false, size: 8 }, { size: 8 }] },
  { name: 'default X, zero Y', axes: [undefined, { size: 0 }] },
  { name: 'default X, hidden Y', axes: [undefined, { show: false, size: 8 }] },
];

export function tickConfig(dpr, mode, grid = true) {
  const config = gridConfig(dpr);
  config.xAxis = { ...config.xAxis, title: 'Horizontal', titleSize: 12 };
  config.yAxis = { ...config.yAxis, title: 'Vertical', titleSize: 12 };
  config.series = [{ color: '#005adc', width: 2 }];
  for (const [index, axis] of [config.xAxis, config.yAxis].entries()) {
    if (mode.axes[index] !== undefined) axis.ticks = mode.axes[index];
    if (!grid) axis.grid = { show: false };
  }
  return config;
}

export function checkTickFrames(frames, dpr, target) {
  const base = frames[0];
  const { left, top, height } = base.layout.plot;
  const bottom = top + height;
  const mark = Math.round(5 * dpr);
  const gap = Math.round(4 * dpr);
  const rowStride = base.width * 4;
  const ink = (rgba, x, y) => rgba[y * rowStride + x * 4];
  // These strips include each axis's label ink in both positions, with room
  // for glyph bearings at the edges. The titles lie outside the strips.
  const xLabel = (x, y) => y >= bottom + gap && y < bottom + gap + mark + 16 * dpr;
  const yLabel = (x, y) => x >= left - 38 * dpr && x < left - gap &&
    y >= top - 8 * dpr && y < bottom + gap;
  const nearTick = (position, ticks) =>
    ticks.some(tick => Math.abs(tick.position - position) <= 1 + dpr / 2);
  const xMarks = (x, y) => y >= bottom && y < bottom + mark &&
    nearTick(x + 0.5, base.layout.x_ticks);
  const yMarks = (x, y) => x >= left - mark && x < left &&
    nearTick(y + 0.5, base.layout.y_ticks);
  const hasMark = (rgba, x, y) => [-1, 0, 1].some(dx => [-1, 0, 1].some(dy => {
    const red = ink(rgba, x + dx, y + dy);
    return red >= 165 && red < 230;
  }));

  const labelEdges = frames.map((frame, index) => {
    const { name, show: [showX, showY] } = tickModes[index];
    const label = `${target} DPR ${dpr} ${name}`;
    assert.deepEqual(frame.layout, base.layout, label);
    assert.deepEqual(frame.readouts, base.readouts, label);
    assert.equal(frame.width, base.width, label);
    assert.equal(frame.rgba.length, base.rgba.length, label);
    if (showX && showY) assert.deepEqual(frame.rgba, base.rgba, label);
    for (const { position } of base.layout.x_ticks) {
      assert.equal(hasMark(frame.rgba, Math.floor(position), Math.floor(bottom + mark / 2)), showX, label);
    }
    for (const { position } of base.layout.y_ticks) {
      assert.equal(hasMark(frame.rgba, Math.floor(left - mark / 2), Math.floor(position)), showY, label);
    }

    let xTop = Infinity;
    let yRight = -Infinity;
    const rows = base.rgba.length / rowStride;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < base.width; x++) {
        const isX = xLabel(x, y);
        const isY = yLabel(x, y);
        // At the lower left, boundary marks can share antialias coverage in
        // the combined stroke. Interior and label pixels are checked exactly.
        if ((!showX || !showY) && (xMarks(x, y) || yMarks(x, y)) &&
            x >= left - mark && x < left + dpr && y >= bottom && y < bottom + dpr) continue;
        if ((!showX && xMarks(x, y)) || (!showY && yMarks(x, y))) continue;
        const dx = isY && !showY ? -mark : 0;
        const dy = isX && !showX ? mark : 0;
        const inSource = (!dx || yLabel(x + dx, y)) && (!dy || xLabel(x, y + dy));
        const source = (y + dy) * rowStride + (x + dx) * 4;
        const actual = y * rowStride + x * 4;
        for (let channel = 0; channel < 4; channel++) {
          const expected = inSource ? base.rgba[source + channel] : 255;
          if (frame.rgba[actual + channel] !== expected) {
            assert.fail(`${label}: unexpected pixel at (${x}, ${y}) channel ${channel}, ` +
              `expected ${expected}, got ${frame.rgba[actual + channel]}`);
          }
        }
        if (frame.rgba[actual] < 150) {
          if (isX) xTop = Math.min(xTop, y);
          if (isY) yRight = Math.max(yRight, x);
        }
      }
    }
    assert.ok(Number.isFinite(xTop) && Number.isFinite(yRight), `${label}: both labels have ink`);
    return [xTop, yRight];
  });
  const shifts = labelEdges.map(([xTop, yRight]) => [labelEdges[0][0] - xTop, yRight - labelEdges[0][1]]);
  assert.deepEqual(shifts, tickModes.map(({ show }) => show.map(visible => visible ? 0 : mark)),
    `${target} DPR ${dpr} label bounds`);
  return shifts;
}

export function checkTickSizeFrames(frames, dpr, target, oracle) {
  const [base, explicit, , , zeroX, hiddenX, zeroY, hiddenY] = frames;
  assert.deepEqual(explicit.rgba, base.rgba, `${target}: explicit size 5 matches omission`);
  assert.deepEqual(zeroX.rgba, hiddenX.rgba, `${target}: zero X matches hidden X`);
  assert.deepEqual(zeroY.rgba, hiddenY.rgba, `${target}: zero Y matches hidden Y`);
  const { left, top, width, height } = base.layout.plot;
  const bottom = top + height;
  const gap = Math.round(4 * dpr);
  const center = ticks => Math.floor(ticks[Math.floor(ticks.length / 2)].position);
  const x = center(base.layout.x_ticks);
  const y = center(base.layout.y_ticks);

  // Inspect one interior tick per axis and its neighboring label, away from
  // the corners, axis titles and clipped series. The fixture has a clear
  // gap between each mark and its label.
  const rows = frames.map((frame, index) => {
    const label = `${target} DPR ${dpr} ${tickSizeModes[index].name}`;
    assert.deepEqual(frame.layout, base.layout, label);
    assert.deepEqual(frame.readouts, base.readouts, label);
    assert.equal(frame.width, base.width, label);
    assert.equal(frame.rgba.length, base.rgba.length, label);
    const red = (px, py) => frame.rgba[(py * frame.width + px) * 4];
    const markInk = (px, py) => {
      const value = red(px, py);
      return value >= 165 && value < 255;
    };
    const extent = sample => {
      let length = 0;
      while (length < 12 * dpr && [-1, 0, 1].some(offset => sample(length, offset))) length++;
      return length;
    };
    const lengths = [
      extent((step, offset) => markInk(x + offset, bottom + step)),
      extent((step, offset) => markInk(left - 1 - step, y + offset)),
    ];
    let xLabel = Infinity;
    let yLabel = -Infinity;
    for (let offset = -Math.ceil(18 * dpr); offset <= 18 * dpr; offset++) {
      for (let step = gap; step < 34 * dpr; step++) {
        if (red(x + offset, bottom + step) < 150) xLabel = Math.min(xLabel, bottom + step);
        if (red(left - 1 - step, y + offset) < 150) yLabel = Math.max(yLabel, left - 1 - step);
      }
    }
    assert.ok(Number.isFinite(xLabel) && Number.isFinite(yLabel), `${label}: both labels have ink`);
    // Plot interior is byte-identical, including grid guides and series ink.
    for (let py = top; py < bottom; py++) {
      const begin = (py * frame.width + left) * 4;
      const end = begin + width * 4;
      assert.ok(frame.rgba.subarray(begin, end).equals(base.rgba.subarray(begin, end)), label);
    }
    return { lengths, xLabel, yLabel };
  });
  for (const [index, { lengths, xLabel, yLabel }] of rows.entries()) {
    const label = `${target} DPR ${dpr} ${tickSizeModes[index].name}`;
    const expected = tickSizeModes[index].axes.map(ticks =>
      Math.round((ticks?.show === false ? 0 : ticks?.size ?? 5) * dpr));
    const shifts = [xLabel - rows[1].xLabel, rows[1].yLabel - yLabel];
    assert.deepEqual(lengths, expected, `${label}: mark lengths`);
    assert.deepEqual(shifts, expected.map(length => length - Math.round(5 * dpr)), `${label}: label shifts`);
    if (oracle) {
      assert.deepEqual(lengths, oracle[index].lengths, `${label}: upstream mark lengths`);
      assert.deepEqual(shifts, oracle[index].shifts, `${label}: upstream label shifts`);
    }
  }
}

export function checkNativeAxisTicks(executable) {
  const dir = mkdtempSync(join(tmpdir(), 'uplot-axis-ticks-native-'));
  try {
    const input = join(dir, 'case.json');
    const output = join(dir, 'frames');
    mkdirSync(output);
    for (const dpr of gridDprs) {
      const frames = [...tickModes, ...tickSizeModes].map((mode, index) => {
        const config = tickConfig(dpr, mode, index < tickModes.length);
        config.operations.push({ kind: 'resize', width: 360, height: 224 });
        writeFileSync(input, JSON.stringify(config));
        execFileSync(executable, [input, output], { stdio: 'inherit' });
        return JSON.parse(readFileSync(join(output, 'layout.json'))).map((layout, index) => {
          const { data: rgba, width } = PNG.sync.read(readFileSync(join(output, `${index}.png`)));
          return { layout, rgba, width };
        });
      });
      for (const index of [1, 2]) {
        const stage = frames.map(stages => stages[index]);
        checkTickFrames(stage.slice(0, tickModes.length), dpr, `native fixture stage ${index}`);
        checkTickSizeFrames(stage.slice(tickModes.length), dpr, `native fixture stage ${index}`);
      }
    }
    const invalid = tickConfig(1, { axes: [{ size: 129 }, undefined] });
    const rejectedOutput = join(dir, 'rejected');
    mkdirSync(rejectedOutput);
    writeFileSync(input, JSON.stringify(invalid));
    const result = spawnSync(executable, [input, rejectedOutput], { stdio: 'ignore' });
    assert.ifError(result.error);
    assert.equal(result.status, 1, 'native must reject a tick size above 128');
    assert.deepEqual(readdirSync(rejectedOutput), []);
    console.log('PASS axis ticks: native PNG and size validation, DPR 1, 1.25, 2 including resize');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkBrowserAxisTicks(browser, url) {
  const modes = [...tickModes, ...tickSizeModes];
  for (const dpr of gridDprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const { pinned, targets } = await page.evaluate(async configs => {
        const { width, height, operations: [data, view] } = configs[0];
        const pinned = [];
        const calls = new Map();
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
          calls.set(text, [x, y]);
          return Reflect.apply(fillText, this, [text, x, y, ...rest]);
        };
        try {
          for (const { xAxis, yAxis } of configs) {
            calls.clear();
            const axes = [[0, 1, 2, 3, 4], [0, 25, 50, 75, 100]].map((splits, index) => ({
              size: 52, splits: () => splits,
              values: (_, values) => values.map(value => `${index}:${value}`),
              ticks: { show: true, size: 5, ...[xAxis, yAxis][index].ticks, stroke: '#f404f4' },
            }));
            const plot = new uPlot({
              width, height, axes, pxAlign: 0, padding: [12, 12, 12, 12],
              legend: { show: false }, cursor: { show: false }, scales: { x: { time: false } },
              series: [{}, { show: false }],
            }, [data.x, data.series[0]], document.querySelector('#upstream'));
            try {
              plot.batch(() => {
                plot.setScale('x', { min: view.x[0], max: view.x[1] });
                plot.setScale('y', { min: view.y[0], max: view.y[1] });
              });
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const { left, top, height } = plot.bbox;
              const bottom = top + height;
              const x = Math.floor(plot.valToPos(2, 'x', true));
              const y = Math.floor(plot.valToPos(50, 'y', true));
              const hasMark = (px, py, width, height) => {
                const ink = plot.ctx.getImageData(px, py, width, height).data;
                return ink.some((red, index) => index % 4 === 0 && red > 100 &&
                  ink[index + 1] < 80 && ink[index + 2] > 100 && ink[index + 3] > 0);
              };
              const extent = sample => {
                let length = 0;
                while (length < 12 * devicePixelRatio && sample(length)) length++;
                return length;
              };
              pinned.push({
                lengths: [
                  extent(step => hasMark(x - 1, bottom + step, 3, 1)),
                  extent(step => hasMark(left - 1 - step, y - 1, 1, 3)),
                ],
                anchors: [calls.get('0:2'), calls.get('1:50')],
              });
            } finally {
              plot.destroy();
            }
          }
        } finally {
          CanvasRenderingContext2D.prototype.fillText = fillText;
        }
        const { loadRenderer, loadFont } = await import('/demo/renderer.js');
        const font = await loadFont();
        const targets = {};
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d', { willReadFrequently: true });
          try {
            targets[target] = configs.map(config => {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              renderer.draw();
              const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
              return {
                width: canvas.width, layout: renderer.layout(),
                readouts: [renderer.plotBox(), renderer.viewRanges(), renderer.sampleAt(2)],
                rgba: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).toBase64(),
              };
            });
          } finally {
            renderer.destroy();
          }
        }
        return { pinned, targets };
      }, modes.map((mode, index) => tickConfig(dpr, mode, index < tickModes.length)));

      const [[x0, y0], [x1, y1]] = pinned[0].anchors;
      const upstream = pinned.map(({ lengths, anchors: [[x, y], [labelX, labelY]] }) => {
        assert.deepEqual([x, labelY], [x0, y1], `pinned uPlot label phase at DPR ${dpr}`);
        return { lengths, shifts: [y - y0, x1 - labelX] };
      });
      for (const [target, frames] of Object.entries(targets)) {
        const decoded = frames.map(frame => ({ ...frame, rgba: Buffer.from(frame.rgba, 'base64') }));
        const shifts = checkTickFrames(decoded.slice(0, tickModes.length), dpr, target);
        assert.deepEqual(shifts, upstream.slice(0, tickModes.length).map(row => row.shifts.map(shift => 0 - shift)),
          `${target} visibility shifts at DPR ${dpr}`);
        checkTickSizeFrames(decoded.slice(tickModes.length), dpr, target, upstream.slice(tickModes.length));
      }
    } finally {
      await page.close();
    }
  }
  console.log('PASS axis ticks: pinned uPlot stroke lengths and label shifts, JS and WasmGC at DPR 1, 1.25, 2 in Chromium');
}
