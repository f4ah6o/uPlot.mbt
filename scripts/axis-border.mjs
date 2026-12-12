import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

export const borderModes = [
  { name: 'omitted', options: undefined, visible: [false, false] },
  { name: 'empty', options: [{}, {}], visible: [false, false] },
  { name: 'both off', options: [{ show: false }, { show: false }], visible: [false, false] },
  { name: 'X only', options: [{ show: true }, { show: false }], visible: [true, false] },
  { name: 'Y only', options: [{ show: false }, { show: true }], visible: [false, true] },
  { name: 'both on', options: [{ show: true }, { show: true }], visible: [true, true] },
];
const dprs = [1, 1.25, 1.7, 2];
const widthDpr = 1.25;
const offsets = [-3, -2, -1, 0, 1, 2, 3];
const white = [255, 255, 255];
const red = [255, 0, 0];
const blue = [0, 0, 255];
const defaultGray = [237, 237, 237];
const strokeModes = [
  { name: 'distinct colors', options: [{ show: true, stroke: '#ff0000' }, { show: true, stroke: '#0000ff' }],
    expected: [red, blue] },
  { name: 'stroke alone', options: [{ stroke: '#ff0000' }, { show: true, stroke: '#0000ff' }],
    expected: [white, blue] },
  { name: 'alpha and transparent', options: [{ show: true, stroke: 'rgba(255,0,0,0.5)' }, { show: true, stroke: 'transparent' }],
    expected: [[255, 128, 128], white] },
  { name: 'omitted strokes', options: [{ show: true }, { show: true }],
    expected: [defaultGray, defaultGray] },
];

export function borderConfig(dpr, mode = borderModes[0]) {
  const axis = {
    title: '', size: 41, titleSize: 0, spacing: 50, fontSize: 12,
    grid: { show: false }, ticks: { show: false },
  };
  const axes = [0, 1].map(index => mode.options ? { ...axis, border: { ...mode.options[index] } } : { ...axis });
  return {
    width: 320, height: dpr === 1.7 ? 218 : 192, dpr, xAxis: axes[0], yAxis: axes[1],
    series: [{ color: '#005adc', width: 1 }],
    operations: [
      { kind: 'data', x: [1, 2, 3], series: [[25, 50, 25]] },
      { kind: 'view', x: [0, 4], y: [0, 100] },
    ],
  };
}

export function borderStrokeConfigs() {
  return strokeModes.map(mode => {
    const config = borderConfig(1, mode);
    config.operations[0].series[0].fill(null);
    return config;
  });
}

export function borderWidthConfig() {
  return borderConfig(widthDpr, {
    options: [{ show: true, width: 1 }, { show: true, width: 2.5 }],
  });
}

function crossingConfig() {
  const config = borderConfig(1);
  config.xAxis.size = 40;
  config.yAxis.size = 40;
  config.yAxis.spacing = 25;
  config.xAxis.border = { show: true, width: 96, stroke: '#ff0000' };
  config.yAxis.grid = { show: true };
  config.operations[0].series[0].fill(null);
  return config;
}

function checkBorderGridCrossing(row, target) {
  const { left, top, width, height } = row.layout?.plot ?? row.plot;
  assert.deepEqual([left, top, width, height], [52, 12, 256, 128], target);
  const rgb = y => [...row.rgba.subarray((y * row.width + 100) * 4, (y * row.width + 100) * 4 + 3)];
  const adjacent = rgb(112);
  assert.deepEqual(adjacent, [255, 0, 0], `${target}: solid red border near the intersection`);
  const crossing = rgb(114);
  assert.ok(crossing.every(channel => Math.abs(channel - 233) <= 2),
    `${target}: Y-grid line should overlay the bottom border at (100, 114), got ${crossing}`);
  return crossing;
}

export function checkBorderStrokes(rows, target, upstream) {
  assert.equal(rows.length, strokeModes.length, target);
  const geometry = row => row.layout ?? row.plot;
  const bounds = ({ left, top, width, height }) => [left, top, width, height];
  rows.forEach((row, index) => {
    const { name, expected } = strokeModes[index];
    const label = `${target} ${name}`;
    assert.deepEqual(geometry(row), geometry(rows[0]), label);
    const [left, top, width, height] = bounds(row.layout?.plot ?? row.plot);
    if (upstream) assert.deepEqual([left, top, width, height], bounds(upstream[index].plot), label);
    const points = [[left + Math.floor(width / 2), top + height - 1], [left, top + Math.floor(height / 2)]];
    const pixelOnWhite = (frame, x, y) => {
      const offset = (y * frame.width + x) * 4;
      const [r, g, b, a] = frame.rgba.subarray(offset, offset + 4);
      return [r, g, b].map(channel => Math.round(255 - (255 - channel) * a / 255));
    };
    points.forEach(([x, y], axis) => {
      const actual = pixelOnWhite(row, x, y);
      const matches = rgb => actual.every((channel, i) => Math.abs(channel - rgb[i]) <= 1);
      assert.ok(matches(expected[axis]), `${label}: [${actual}] vs [${expected[axis]}]`);
      if (upstream) {
        const pinned = pixelOnWhite(upstream[index], x, y);
        assert.ok(matches(pinned), `${label}: [${actual}] vs pinned uPlot [${pinned}]`);
      }
    });
  });
}

function profiles({ rgba, width }, { left, top, bottom, width: w, height: h }, fromAlpha) {
  const x = Math.round(left);
  const y = Math.round(bottom);
  const midX = Math.floor(left + w / 2);
  const midY = Math.floor(top + h / 2);
  const ink = (px, py) => {
    const i = 4 * (py * width + px);
    const [r, g, b, a] = rgba.subarray(i, i + 4);
    assert.equal(r, g);
    assert.equal(r, b);
    if (fromAlpha) {
      if (a) assert.equal(r, 0);
      return a;
    }
    assert.equal(a, 255);
    return 255 - r;
  };
  return [offsets.map(offset => ink(midX, y + offset)), offsets.map(offset => ink(x + offset, midY))];
}

function compareProfiles(actual, expected, label) {
  for (const [axis, strip] of actual.entries()) {
    const reference = expected[axis];
    for (const [index, ink] of strip.entries()) {
      // Canvas and Skia quantize alpha and coverage at different stages.
      assert.ok(Math.abs(ink - reference[index]) <= 3,
        `${label}: ${axis === 0 ? 'bottom' : 'left'} profile [${strip}] vs [${reference}]`);
    }
  }
}

function checkCoverage(row, base, visible, plot, [xWidth, yWidth], label, fromAlpha) {
  const xHalf = xWidth / 2;
  const yHalf = yWidth / 2;
  const xOffset = xWidth % 2 / 2;
  const yOffset = yWidth % 2 / 2;
  const snapHalf = value => Math.round(value * 2) / 2;
  const left = snapHalf(plot.left) + xOffset;
  const top = snapHalf(plot.top) + yOffset;
  const bottom = Math.round(plot.bottom) + xOffset;
  const x = Math.round(plot.left) + yOffset;
  const right = left + snapHalf(plot.width);
  const endY = top + snapHalf(plot.height);
  const overlap = (coordinate, start, end) =>
    Math.max(0, Math.min(coordinate + 1, end) - Math.max(coordinate, start));
  for (let i = 0; i < row.rgba.length; i += 4) {
    const px = (i / 4) % row.width;
    const py = Math.floor(i / 4 / row.width);
    const bottomCoverage = visible[0]
      ? overlap(px, left, right) * overlap(py, bottom - xHalf, bottom + xHalf) : 0;
    const leftCoverage = visible[1]
      ? overlap(px, x - yHalf, x + yHalf) * overlap(py, top, endY) : 0;
    if (!bottomCoverage && !leftCoverage) {
      assert.ok(row.rgba[i] === base.rgba[i] && row.rgba[i + 1] === base.rgba[i + 1] &&
        row.rgba[i + 2] === base.rgba[i + 2] && row.rgba[i + 3] === base.rgba[i + 3],
      `${label}: unexpected change outside the strokes at (${px}, ${py})`);
      continue;
    }
    const transmittance = (1 - 0.07 * bottomCoverage) * (1 - 0.07 * leftCoverage);
    // Compare measured coverage over the existing ink rather than assuming a
    // white or empty pixel. Allow for native and Chromium alpha quantization.
    for (const channel of fromAlpha ? [3] : [0, 1, 2]) {
      const original = base.rgba[i + channel];
      const expected = fromAlpha ? 255 - (255 - original) * transmittance : original * transmittance;
      assert.ok(Math.abs(row.rgba[i + channel] - expected) <= 3,
        `${label}: stroke coverage at (${px}, ${py}) channel ${channel}: ` +
        `${row.rgba[i + channel]} vs ${expected}`);
    }
  }
}

function borderPlot(dpr) {
  // uPlot rounds the bbox fields to half pixels independently of the
  // one-pixel rounding applied to the original CSS axis positions.
  const config = borderConfig(dpr);
  const cssLeft = 12 + config.yAxis.size;
  return {
    left: cssLeft * dpr, top: 12 * dpr,
    bottom: (config.height - config.xAxis.size - 12) * dpr,
    width: (config.width - cssLeft - 12) * dpr,
    height: (config.height - config.xAxis.size - 24) * dpr,
  };
}

export function checkBorderWidths(row, base, target) {
  assert.deepEqual(row.layout, base.layout, target);
  assert.equal(row.width, base.width, target);
  assert.equal(row.rgba.length, base.rgba.length, target);
  const plot = borderPlot(widthDpr);
  checkCoverage(row, base, [true, true], plot, [1.25, 3.125], target, false);
  return profiles(row, plot, false);
}

function checkRows(rows, dpr, target, fromAlpha = false) {
  const base = rows[0];
  const { left, top, width, height } = base.layout?.plot ?? base.plot;
  const profilesAt = borderPlot(dpr);
  for (const [field, value] of Object.entries({ left, top, width, height })) {
    assert.ok(Math.abs(value - profilesAt[field]) <= 0.25, `${target} DPR ${dpr}: plot ${field}`);
  }
  const strokeWidth = 2 * dpr;
  const centerOffset = strokeWidth % 2 / 2;
  const ideal = offsets.map(start => Math.round(255 * 0.07 * Math.max(0,
    Math.min(start + 1, centerOffset + strokeWidth / 2) -
    Math.max(start, centerOffset - strokeWidth / 2))));
  return rows.map((row, index) => {
    const { name, visible } = borderModes[index];
    const label = `${target} DPR ${dpr} ${name}`;
    assert.deepEqual(row.layout ?? row.plot, base.layout ?? base.plot, label);
    assert.equal(row.width, base.width, label);
    assert.equal(row.rgba.length, base.rgba.length, label);
    if (!visible.some(Boolean)) {
      assert.deepEqual(row.rgba, base.rgba, label);
    } else {
      checkCoverage(row, base, visible, profilesAt, [strokeWidth, strokeWidth], label, fromAlpha);
    }
    const strips = profiles(row, profilesAt, fromAlpha);
    compareProfiles(strips, visible.map(show => show ? ideal : offsets.map(() => 0)), label);
    return strips;
  });
}

export function checkNativeAxisBorder(executable) {
  const dir = mkdtempSync(join(tmpdir(), 'uplot-axis-border-native-'));
  try {
    const result = {};
    const render = (config, index) => {
      const output = join(dir, String(index));
      mkdirSync(output, { recursive: true });
      const input = join(dir, 'case.json');
      writeFileSync(input, JSON.stringify(config));
      execFileSync(executable, [input, output], { stdio: 'inherit' });
      const [, layout] = JSON.parse(readFileSync(join(output, 'layout.json')));
      const { data: rgba, width } = PNG.sync.read(readFileSync(join(output, '1.png')));
      return { layout, rgba, width };
    };
    for (const dpr of dprs) {
      const rows = borderModes.map((mode, index) => render(borderConfig(dpr, mode), index));
      result[dpr] = checkRows(rows, dpr, 'native');
      if (dpr === widthDpr) {
        result.widths = checkBorderWidths(render(borderWidthConfig(), 'widths'), rows[0], 'native');
      }
    }
    result.crossing = checkBorderGridCrossing(render(crossingConfig(), 'crossing'), 'native');
    result.strokes = borderStrokeConfigs().map(render);
    checkBorderStrokes(result.strokes, 'native');
    const input = join(dir, 'invalid.json');
    const output = join(dir, 'invalid');
    mkdirSync(output);
    const config = borderConfig(1);
    for (const axis of ['xAxis', 'yAxis']) {
      for (const stroke of [null, 42, 'not-a-color']) {
        config[axis].border = { stroke };
        writeFileSync(input, JSON.stringify(config));
        const rejected = spawnSync(executable, [input, output], { stdio: 'ignore' });
        assert.ifError(rejected.error);
        assert.equal(rejected.status, 1, `native must reject ${axis}.border.stroke = ${JSON.stringify(stroke)}`);
        delete config[axis].border;
      }
      for (const [width, dpr] of [[null, 1], [false, 1], ['2', 1], [[], 1], [{}, 1],
        [0, 1], [-1, 1], [128.01, 1], [128, 2.01], [0.00049, 1]]) {
        const invalid = borderConfig(dpr);
        Object.assign(invalid[axis], { show: false, border: { width } });
        writeFileSync(input, JSON.stringify(invalid));
        const rejected = spawnSync(executable, [input, output], { stdio: 'ignore' });
        assert.ifError(rejected.error);
        assert.equal(rejected.status, 1, `native must reject ${axis}.border.width = ${JSON.stringify(width)} at DPR ${dpr}`);
      }
    }
    assert.deepEqual(readdirSync(output), []);
    console.log('PASS axis borders: native color and width validation, RGBA, layout and stroke coverage');
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkBrowserAxisBorder(browser, url, native) {
  for (const dpr of dprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const configs = borderModes.map(mode => borderConfig(dpr, mode));
      if (dpr === 1) configs.push(...borderStrokeConfigs(), crossingConfig());
      if (dpr === widthDpr) configs.push(borderWidthConfig());
      const { pinned, targets } = await page.evaluate(async configs => {
        const capture = (ctx, geometry) => {
          const { width, height } = ctx.canvas;
          const pixels = ctx.getImageData(0, 0, width, height).data;
          return { ...geometry, width, rgba: new Uint8Array(pixels.buffer).toBase64() };
        };
        const pinned = [];
        for (const config of configs) {
          const { width, height, xAxis, yAxis, operations: [data, view] } = config;
          const axes = [xAxis, yAxis].map(({ size, grid, ticks, border }) => ({
            size, ticks, ...(border === undefined ? {} : { border }),
            grid: grid.show ? { ...grid, stroke: '#e9e9e9', width: 1 } : grid,
            // Use the renderer's 20-unit Y splits so we compare paint order,
            // not the two engines' distinct automatic tick choices.
            ...(grid.show ? { splits: () => [0, 20, 40, 60, 80, 100] } : {}),
          }));
          const plot = new uPlot({
            width, height, axes, padding: [12, 12, 12, 12],
            legend: { show: false }, cursor: { show: false },
            scales: { x: { time: false, range: view.x }, y: { range: view.y } },
            series: [{}, {
              show: !data.series[0].every(value => value === null),
              stroke: '#005adc', width: 1, points: { show: false },
            }],
          }, [data.x, data.series[0]], document.querySelector('#upstream'));
          try {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            pinned.push(capture(plot.ctx, { plot: { ...plot.bbox } }));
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
          try {
            targets[target] = configs.map(config => {
              renderer.prepare(config, canvas);
              renderer.create();
              renderer.apply(0);
              renderer.apply(1);
              renderer.draw();
              return capture(context, { layout: renderer.layout() });
            });
          } finally {
            renderer.destroy();
          }
        }
        return { pinned, targets };
      }, configs);
      const decode = rows => rows.map(row => ({ ...row, rgba: Buffer.from(row.rgba, 'base64') }));
      const pinnedRows = decode(pinned);
      const pinnedCrossing = dpr === 1 ? checkBorderGridCrossing(pinnedRows.pop(), 'pinned uPlot') : null;
      let pinnedWidths;
      if (dpr === widthDpr) {
        const row = pinnedRows.pop();
        assert.deepEqual(row.plot, pinnedRows[0].plot, 'pinned uPlot fractional border layout');
        pinnedWidths = profiles(row, borderPlot(dpr), true);
        compareProfiles(native.widths, pinnedWidths, 'native vs pinned uPlot fractional widths');
      }
      const pinnedStrokes = pinnedRows.splice(borderModes.length);
      const expected = checkRows(pinnedRows, dpr, 'pinned uPlot', true);
      if (dpr === 1) {
        checkBorderStrokes(pinnedStrokes, 'pinned uPlot');
        checkBorderStrokes(native.strokes, 'native', pinnedStrokes);
        assert.deepEqual(native.crossing, pinnedCrossing, 'native vs pinned uPlot at the grid crossing');
      }
      for (const [target, rows] of Object.entries(targets)) {
        const targetRows = decode(rows);
        if (pinnedCrossing) {
          const actual = checkBorderGridCrossing(targetRows.pop(), target);
          assert.deepEqual(actual, pinnedCrossing, `${target} vs pinned uPlot at the grid crossing`);
        }
        if (pinnedWidths) {
          const actualWidths = checkBorderWidths(targetRows.pop(), targetRows[0], target);
          compareProfiles(actualWidths, pinnedWidths, `${target} vs pinned uPlot fractional widths`);
        }
        const targetStrokes = targetRows.splice(borderModes.length);
        const actual = checkRows(targetRows, dpr, target);
        if (dpr === 1) checkBorderStrokes(targetStrokes, target, pinnedStrokes);
        actual.forEach((strips, i) =>
          compareProfiles(strips, expected[i], `${target} vs pinned uPlot DPR ${dpr} ${borderModes[i].name}`));
      }
      native[dpr].forEach((strips, i) =>
        compareProfiles(strips, expected[i], `native vs pinned uPlot DPR ${dpr} ${borderModes[i].name}`));
    } finally {
      await page.close();
    }
  }
  console.log('PASS axis borders: native, JS and WasmGC vs pinned uPlot in Chromium at DPR 1, 1.25, 1.7, 2');
}
