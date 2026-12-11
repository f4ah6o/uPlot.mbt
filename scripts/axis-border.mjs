import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const offsets = [-3, -2, -1, 0, 1, 2, 3];

export function borderConfig(dpr, mode = borderModes[0]) {
  const axis = {
    title: '', size: 41, titleSize: 0, spacing: 50, fontSize: 12,
    grid: { show: false }, ticks: { show: false },
  };
  const axes = [0, 1].map(index => mode.options ? { ...axis, border: mode.options[index] } : { ...axis });
  return {
    width: 320, height: dpr === 1.7 ? 218 : 192, dpr, xAxis: axes[0], yAxis: axes[1],
    series: [{ color: '#005adc', width: 1 }],
    operations: [
      { kind: 'data', x: [1, 2, 3], series: [[25, 50, 25]] },
      { kind: 'view', x: [0, 4], y: [0, 100] },
    ],
  };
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

function checkCoverage(row, base, visible, plot, strokeWidth, label, fromAlpha) {
  const half = strokeWidth / 2;
  const offset = strokeWidth % 2 / 2;
  const snapHalf = value => Math.round(value * 2) / 2;
  const left = snapHalf(plot.left) + offset;
  const top = snapHalf(plot.top) + offset;
  const bottom = Math.round(plot.bottom) + offset;
  const x = Math.round(plot.left) + offset;
  const right = left + snapHalf(plot.width);
  const endY = top + snapHalf(plot.height);
  const overlap = (coordinate, start, end) =>
    Math.max(0, Math.min(coordinate + 1, end) - Math.max(coordinate, start));
  for (let i = 0; i < row.rgba.length; i += 4) {
    const px = (i / 4) % row.width;
    const py = Math.floor(i / 4 / row.width);
    const bottomCoverage = visible[0]
      ? overlap(px, left, right) * overlap(py, bottom - half, bottom + half) : 0;
    const leftCoverage = visible[1]
      ? overlap(px, x - half, x + half) * overlap(py, top, endY) : 0;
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

function checkRows(rows, dpr, target, fromAlpha = false) {
  const base = rows[0];
  const { left, top, width, height } = base.layout?.plot ?? base.plot;
  // uPlot rounds the bbox fields to half pixels independently of the
  // one-pixel rounding applied to the original CSS axis positions.
  const config = borderConfig(dpr);
  const cssLeft = 12 + config.yAxis.size;
  const profilesAt = {
    left: cssLeft * dpr, top: 12 * dpr,
    bottom: (config.height - config.xAxis.size - 12) * dpr,
    width: (config.width - cssLeft - 12) * dpr,
    height: (config.height - config.xAxis.size - 24) * dpr,
  };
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
      checkCoverage(row, base, visible, profilesAt, strokeWidth, label, fromAlpha);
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
    for (const dpr of dprs) {
      const rows = borderModes.map((mode, index) => {
        const output = join(dir, String(index));
        mkdirSync(output, { recursive: true });
        const input = join(dir, 'case.json');
        writeFileSync(input, JSON.stringify(borderConfig(dpr, mode)));
        execFileSync(executable, [input, output], { stdio: 'inherit' });
        const [, layout] = JSON.parse(readFileSync(join(output, 'layout.json')));
        const { data: rgba, width } = PNG.sync.read(readFileSync(join(output, '1.png')));
        return { layout, rgba, width };
      });
      result[dpr] = checkRows(rows, dpr, 'native');
    }
    console.log('PASS axis borders: native RGBA, layout and stroke coverage at DPR 1, 1.25, 1.7, 2');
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
            size, grid, ticks, ...(border === undefined ? {} : { border }),
          }));
          const plot = new uPlot({
            width, height, axes, padding: [12, 12, 12, 12],
            legend: { show: false }, cursor: { show: false },
            scales: { x: { time: false, range: view.x }, y: { range: view.y } },
            series: [{}, { stroke: '#005adc', width: 1, points: { show: false } }],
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
      }, borderModes.map(mode => borderConfig(dpr, mode)));
      const decode = rows => rows.map(row => ({ ...row, rgba: Buffer.from(row.rgba, 'base64') }));
      const expected = checkRows(decode(pinned), dpr, 'pinned uPlot', true);
      for (const [target, rows] of Object.entries(targets)) {
        const actual = checkRows(decode(rows), dpr, target);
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
