import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

export const segmentPairs = paths => paths.flatMap(path =>
  path.slice(1).map((point, i) => [path[i], point]));

function clip([a, b], bounds) {
  let lo = 0;
  let hi = 1;
  for (const [key, first, last] of [
    ['x', bounds.left, bounds.left + bounds.width],
    ['y', bounds.top, bounds.top + bounds.height],
  ]) {
    const delta = b[key] - a[key];
    if (delta === 0) {
      if (a[key] < first || a[key] > last) return null;
    } else {
      const t0 = (first - a[key]) / delta;
      const t1 = (last - a[key]) / delta;
      lo = Math.max(lo, Math.min(t0, t1));
      hi = Math.min(hi, Math.max(t0, t1));
    }
  }
  if (lo >= hi) return null;
  return [lo, hi].map(t => ({
    x: a.x + t * (b.x - a.x),
    y: a.y + t * (b.y - a.y),
  }));
}

export function visibleSegments(record, config) {
  return config.series.map(({ color }) => record.strokes
    .filter(stroke => stroke.color === color)
    .flatMap(stroke => {
      assert.equal(stroke.transform, 'matrix(1, 0, 0, 1, 0, 0)');
      assert.ok(stroke.clips.length > 0, 'expected a recorded plot clip');
      const paths = [];
      for (const [op, x, y] of stroke.path) {
        if (op === 'moveTo' || (op === 'lineTo' && !paths.length)) paths.push([]);
        assert.ok(op === 'moveTo' || op === 'lineTo', `unexpected stroke command ${op}`);
        paths.at(-1).push({ x, y });
      }
      return segmentPairs(paths).flatMap(segment => {
        // uPlot expands the plot clip by half the stroke width. Compare
        // centerlines inside the logical plot, applying each recorded clip.
        const inPlot = clip(segment, record.layout.plot);
        if (!inPlot) return [];
        return stroke.clips.reduce((segments, rects) =>
          segments.flatMap(current => rects.map(([op, left, top, width, height]) => {
            assert.equal(op, 'rect', 'unsupported clip path');
            return clip(current, { left, top, width, height });
          }).filter(Boolean)), [inPlot]);
      }).filter(([a, b]) => a.x !== b.x || a.y !== b.y);
    }));
}

const float = new DataView(new ArrayBuffer(8));
function ulps(value) {
  float.setFloat64(0, value);
  return float.getBigInt64(0);
}
function number(actual, expected, tolerance, name) {
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected), name);
  if (actual === expected) return;
  if (tolerance === 'ulps') {
    const distance = ulps(actual) - ulps(expected);
    assert.ok(Math.sign(actual) === Math.sign(expected) && distance >= -8n && distance <= 8n,
      `${name}: ${actual} vs ${expected} (maximum 8 ULP)`);
  } else {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${name}: ${actual} vs ${expected}`);
  }
}
const coordinateTolerance = 1e-7;
export function compareRange(actual, expected, name) {
  for (const key of ['min', 'max']) number(actual[key], expected[key], 'ulps', `${name}.${key}`);
}

export function compareLayout(actual, expected, name) {
  for (const key of ['left', 'top', 'width', 'height']) {
    number(actual.plot[key], expected.plot[key], coordinateTolerance, `${name}.plot.${key}`);
  }
  for (const axis of ['x', 'y']) {
    compareRange(actual[axis + '_range'], expected[axis + '_range'], `${name}.${axis}`);
    const ticks = actual[axis + '_ticks'];
    const wanted = expected[axis + '_ticks'];
    assert.deepEqual(ticks.map(t => t.label), wanted.map(t => t.label), `${name}.${axis} labels`);
    for (let i = 0; i < ticks.length; i++) {
      number(ticks[i].value, wanted[i].value, 'ulps', `${name}.${axis} tick ${i}`);
      number(ticks[i].position, wanted[i].position, coordinateTolerance, `${name}.${axis} tick position ${i}`);
    }
  }
}

export function compareSegments(actual, expected, name) {
  assert.equal(actual.length, expected.length, `${name} series count`);
  for (let series = 0; series < expected.length; series++) {
    assert.equal(actual[series].length, expected[series].length, `${name} series ${series} visible segment count`);
    for (let i = 0; i < expected[series].length; i++) {
      for (let end = 0; end < 2; end++) {
        for (const key of ['x', 'y']) {
          number(actual[series][i][end][key], expected[series][i][end][key],
            coordinateTolerance, `${name} series ${series} segment ${i} endpoint ${end}.${key}`);
        }
      }
    }
  }
}

export function imageDifference(baseline, current, vlmkit) {
  const result = spawnSync(vlmkit, ['diff', 'png', baseline, current,
    '--threshold', '0.1', '--no-heatmap', '--json'], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (!result.stdout.trim()) throw new Error(result.stderr || 'vlmkit produced no report');
  const { diffRatio, baselineSize, currentSize } = JSON.parse(result.stdout);
  assert.deepEqual(currentSize, baselineSize);
  assert.ok(Number.isFinite(diffRatio) && diffRatio <= 0.015,
    `${current}: image difference ${(100 * diffRatio).toFixed(3)}% exceeds 1.5%`);
  return diffRatio;
}

export function decodePng(path) {
  return PNG.sync.read(readFileSync(path));
}

function rgb(image, x, y) {
  const index = (y * image.width + x) * 4;
  return [image.data[index], image.data[index + 1], image.data[index + 2]];
}

function hasSeriesColor(pixel, color) {
  const difference = pixel.map((value, index) => 255 - value - (255 - color[index]) * 0.85);
  return difference.every(value => Math.abs(value) < 48) &&
    Math.max(...pixel) - Math.min(...pixel) >= 60;
}

export function verifyInk(image, baseline, record, config, name) {
  const { dpr } = config;
  const plot = record.layout.plot;
  const stage = config.operations[record.index];
  let source = stage;
  if (stage.kind === 'view') {
    source = config.operations.slice(0, record.index).findLast(op => op.kind === 'data');
  }
  const xPos = value => plot.left + plot.width *
    (value - record.layout.x_range.min) / (record.layout.x_range.max - record.layout.x_range.min);
  for (const [index, style] of config.series.entries()) {
    const color = style.color.slice(1).match(/../g).map(value => parseInt(value, 16));
    const samples = source.series[index];
    const inkIn = (from, to) => {
      let count = 0;
      for (let y = Math.ceil(plot.top); y < plot.top + plot.height; y++) {
        for (let x = from; x < to; x++) {
          if (hasSeriesColor(rgb(image, x, y), color)) count++;
        }
      }
      return count;
    };
    if (record.segments[index].length) {
      assert.ok(inkIn(Math.ceil(plot.left), Math.floor(plot.left + plot.width)) > 10,
        `${name} missing series ${index} ink`);
    }
    if (style.spanGaps) continue;
    for (let start = 1; start < samples.length - 1; start++) {
      if (samples[start] !== null || samples[start - 1] === null) continue;
      let end = start + 1;
      while (samples[end] === null) end++;
      if (typeof samples[start - 1] !== 'number' || typeof samples[end] !== 'number') continue;
      const from = Math.ceil(Math.max(plot.left, xPos(source.x[start - 1]) + 3 * dpr));
      const to = Math.floor(Math.min(plot.left + plot.width, xPos(source.x[end]) - 3 * dpr));
      if (from < to) assert.equal(inkIn(from, to), 0, `${name} series ${index} has ink inside a null gap`);
    }
  }

  const positions = [
    ...record.layout.x_ticks.map(t => [t.label, 'x']),
    ...record.layout.y_ticks.map(t => [t.label, 'y']),
    ...(config.xAxis.title ? [[config.xAxis.title, 'x']] : []),
    ...(config.yAxis.title ? [[config.yAxis.title, 'vertical']] : []),
  ];
  assert.equal(record.labels.length, positions.length, `${name} text call count`);
  const remaining = positions.slice();
  for (const label of record.labels) {
    // x and y labels may have identical strings. The plot separates their regions.
    const orientation = label.y >= plot.top + plot.height + 2 * dpr ? 'x' :
      label.x < plot.left - (config.yAxis.size / 2 + 4) * dpr ? 'vertical' : 'y';
    const index = remaining.findIndex(([text, direction]) => text === label.text && direction === orientation);
    assert.ok(index >= 0, `${name} unexpected upstream text placement for ${label.text}`);
    remaining.splice(index, 1);
    const advance = label.text.length * 8 * dpr;
    const box = {
      left: Math.max(0, Math.floor(label.x - (orientation === 'y' ? advance + dpr : orientation === 'x' ? advance / 2 + dpr : 15 * dpr))),
      right: Math.min(image.width, Math.ceil(label.x + (orientation === 'x' ? advance / 2 + dpr : 2 * dpr))),
      top: Math.max(0, Math.floor(label.y - (orientation === 'x' ? 0 : orientation === 'y' ? 8 * dpr : advance / 2 + dpr))),
      bottom: Math.min(image.height, Math.ceil(label.y + (orientation === 'x' ? 14 * dpr : orientation === 'y' ? 8 * dpr : advance / 2 + dpr))),
    };
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const mask = img => {
      const pixels = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          pixels[y * width + x] = Number(rgb(img, box.left + x, box.top + y)
            .every(channel => channel < 135));
        }
      }
      return pixels;
    };
    const reference = mask(baseline);
    const actual = mask(image);
    const count = pixels => pixels.reduce((n, pixel) => n + pixel, 0);
    const upstreamInk = count(reference);
    const targetInk = count(actual);
    let bestOverlap = 0;
    // Translate the complete region by up to one CSS pixel. A per-pixel
    // neighborhood would also accept inverted glyphs with similar silhouettes.
    for (let dy = -dpr; dy <= dpr; dy++) {
      for (let dx = -dpr; dx <= dpr; dx++) {
        let intersection = 0;
        for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++) {
          for (let x = Math.max(0, -dx); x < Math.min(width, width - dx); x++) {
            intersection += reference[y * width + x] * actual[(y + dy) * width + x + dx];
          }
        }
        bestOverlap = Math.max(bestOverlap, intersection / (upstreamInk + targetInk - intersection));
      }
    }
    const minimumOverlap = dpr === 1 ? 0.25 : 0.55;
    assert.ok(upstreamInk >= 3 && targetInk >= 3 && bestOverlap >= minimumOverlap,
      `${name} text pixels for "${label.text}": upstream ${upstreamInk}, target ${targetInk}, overlap ${bestOverlap.toFixed(3)}`);
  }
}
