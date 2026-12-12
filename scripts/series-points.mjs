import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const dprs = [1, 1.25, 2];
const targets = ['js', 'wasm-gc'];
const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12,
  grid: { show: false }, ticks: { show: false } };
const color = '#005adc77';
const customSize = 15;
const xView = [-128, 128];
const yView = [-10, 10];
const legacyBarPoints = [{}, { show: false }, { show: true }, true, null, [],
  { show: 'true', radius: 3 }, { show: 'auto' }];

function config(dpr, style, x, y) {
  return {
    width: 320, height: 192, dpr, xAxis: axis, yAxis: axis,
    series: [{ color, width: 1, ...style }],
    operations: [{ kind: 'data', x, series: [y] }, { kind: 'view', x: xView, y: yView }],
  };
}

function autoPointData(max) {
  const x = Array.from({ length: max + 1 }, (_, i) => i);
  return { kind: 'data', x, series: [
    x.map(i => i === 6 ? null : i === 10 ? { kind: 'undefined' } : 4),
    x.map(() => -4),
  ] };
}

function autoPointConfig(dpr, max = 24, dataMax = 40) {
  return {
    width: 264, height: 192, dpr,
    xAxis: { ...axis, show: false }, yAxis: { ...axis, show: false },
    series: [
      { color, width: 1, pathStyle: 'stepAfter', spanGaps: true, points: { show: 'auto', size: customSize } },
      { color, width: 1.2, points: { show: 'auto' } },
    ],
    operations: [autoPointData(dataMax), { kind: 'view', x: [0, max], y: yView }],
  };
}

function pointSpaceConfig(dpr) {
  const x = [0, 1, 2, 3, 4];
  return {
    width: 64, height: 120, dpr,
    xAxis: { ...axis, show: false }, yAxis: { ...axis, show: false },
    series: [
      { color, width: 1, pathStyle: 'stepAfter', points: { show: 'auto', size: 12, space: 10 } },
      { color, width: 1, points: { show: 'auto', size: 12, space: 10.25 } },
    ],
    operations: [
      { kind: 'data', x, series: [[4, 4, null, 4, 4], [-4, -4, null, -4, -4]] },
      { kind: 'view', x: [0, 4], y: yView },
    ],
  };
}

function unionCases(dpr) {
  // Nulls separate every finite row into a run with no stroke. Only the
  // fourth frame draws the partially overlapping circle.
  const x = [-129, -128, -70, 0, 0, 0, 0, 3, 3, 60, 80, 128, 129];
  const y = [0, -10, -10.05, 0, null, 0, null, 0, null, 5, 10.05, 10, 0];
  const single = y.map((value, i) => i === 5 || i === 7 ? null : value);
  const duplicate = y.map((value, i) => i === 7 ? null : value);
  const xs = x.flatMap(value => [value, value]);
  return [y, single, duplicate, y].map((values, i) => {
    const ys = values.flatMap(value => [value, null]);
    return config(dpr, i === 0 ? {} : { points: { show: true } }, xs, ys);
  });
}

function checkUnion([baseline, single, duplicate, overlap], dpr, target) {
  const label = `${target} DPR ${dpr}`;
  const { plot } = overlap.layout;
  assert.deepEqual(baseline.layout.paths, [[]], label);
  assert.deepEqual(baseline.layout, overlap.layout, label);
  assert.deepEqual(single.data, duplicate.data, `${label}: duplicate footprint`);
  const pos = (x, y) => [
    plot.left + (x - xView[0]) / (xView[1] - xView[0]) * plot.width,
    plot.top + (yView[1] - y) / (yView[1] - yView[0]) * plot.height,
  ];
  const red = (frame, [x, y]) => frame.data[4 * (Math.floor(y) * frame.width + Math.floor(x))];
  for (const [x, y] of [[0, 0], [1.5, 0], [4, 0], [60, 5]]) {
    assert.equal(red(overlap, pos(x, y)), 136, `${label}: alpha 119 at (${x}, ${y}) over white`);
  }
  assert.equal(red(single, pos(4, 0)), 255, label);
  assert.equal(red(overlap, pos(30, 2.5)), 255, `${label}: no chord`);
  for (const [x, y] of [[-128, -10], [128, 10]]) {
    const [px, py] = pos(x, y);
    const sign = x < 0 ? 1 : -1;
    assert.ok(red(overlap, [px + sign * dpr, py - sign * dpr]) < 255, `${label}: closed XY edge`);
  }
  for (let offset = 0; offset < overlap.data.length; offset += 4) {
    if (overlap.data[offset] !== baseline.data[offset]) {
      const x = (offset / 4) % overlap.width;
      const y = Math.floor(offset / 4 / overlap.width);
      assert.ok(x + 1 > plot.left && x < plot.left + plot.width &&
        y + 1 > plot.top && y < plot.top + plot.height, `${label}: clipped pixel (${x}, ${y})`);
      assert.ok(overlap.data[offset] >= 136, `${label}: repeated marker blend`);
      const allowed = [[-128, -10], [0, 0], [3, 0], [60, 5], [128, 10]].some(pair => {
        const [cx, cy] = pos(...pair);
        return Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= 3 * dpr + 0.72;
      });
      assert.ok(allowed, `${label}: stray marker coverage at (${x}, ${y})`);
    }
  }
}

export function checkNativeSeriesPoints(executable) {
  const dir = mkdtempSync(join(process.cwd(), '.points-native-'));
  const input = join(dir, 'case.json');
  try {
    const render = value => {
      writeFileSync(input, JSON.stringify(value));
      execFileSync(executable, [input, dir], { stdio: 'inherit' });
      const layouts = JSON.parse(readFileSync(join(dir, 'layout.json')));
      return { ...PNG.sync.read(readFileSync(join(dir, `${layouts.length - 1}.png`))), layout: layouts.at(-1) };
    };
    for (const dpr of dprs) {
      checkUnion(unionCases(dpr).map(render), dpr, 'Native');
      for (const [width, shows] of [[64, [true, false]], [66, [true, true]]]) {
        const base = pointSpaceConfig(dpr);
        const auto = width === base.width ? base : { ...base, operations: [
          ...base.operations, { kind: 'resize', width, height: base.height },
        ] };
        const explicit = flags => ({ ...auto, series: auto.series.map((style, i) => ({
          ...style, points: { show: flags[i], size: style.points.size },
        })) });
        const label = `Native point space, plot ${width - 24} CSS px, DPR ${dpr}`;
        const actual = render(auto);
        assert.deepEqual(actual, render(explicit(shows)), label);
        assert.notDeepEqual(actual.data, render(explicit(shows.map(show => !show))).data, label);
        assert.deepEqual(actual, render({ ...auto, series: auto.series.map((style, i) => ({
          ...style, points: { ...style.points, show: shows[i], space: shows[i] ? 100 : 0 },
        })) }), `${label}: explicit flags ignore space`);
      }
      for (const [max, dataMax, show] of [[25, 40, false], [24, 40, true], [48, 12, false]]) {
        const auto = autoPointConfig(dpr, max, dataMax);
        const explicit = enabled => ({ ...auto, series: auto.series.map((style, i) => ({
          ...style, points: { ...style.points, show: i === 0 && enabled },
        })) });
        const label = `Native Auto [0,${max}], DPR ${dpr}`;
        const actual = render(auto);
        assert.deepEqual(actual, render(explicit(show)), label);
        assert.notDeepEqual(actual.data, render(explicit(!show)).data, label);
      }
      const style = { color, pathStyle: 'stepAfter', width: 4.5 };
      for (const [x, y] of [[[0], [0]], [[-70, 0, 70], [0, 0, 0]]]) {
        const custom = config(dpr, { ...style, points: { show: true, size: customSize } }, x, y);
        custom.operations[1] = { kind: 'view', x: [-100, 100], y: [-8, 8] };
        const frame = render(custom);
        const { left, top, width, height } = frame.layout.plot;
        const cx = Math.floor(left + width / 2), cy = Math.floor(top + height / 2);
        const red = dy => frame.data[4 * ((cy - Math.floor(dy * dpr)) * frame.width + cx)];
        assert.equal(red(5), 136, 'Native custom marker reaches past the default radius');
        assert.equal(red(9), 255, 'Native custom marker stays within its fixed diameter');
        const baseline = render({ ...custom, series: [style] });
        for (const points of [{ size: customSize }, { show: false, size: customSize }]) {
          assert.deepEqual(render({ ...custom, series: [{ ...style, points }] }), baseline);
        }
      }
    }
    const bar = { pathStyle: 'bars', barWidthX: 24 };
    const bars = style => render(config(1.25, style, [-96, 0, 96], [2, -2, 2]));
    const baseline = bars(bar);
    assert.deepEqual(baseline.layout.paths, [[]]);
    for (const points of legacyBarPoints) {
      assert.deepEqual(bars({ ...bar, points }), baseline, `Native bars with points ${JSON.stringify(points)}`);
    }
    const previous = readFileSync(join(dir, '1.png'));
    for (const [dpr, style] of [
      [1, { points: { show: true, size: 0 } }],
      [3, { points: { size: 100 } }],
      [1, { ...bar, points: { size: 12 } }],
      [1, { points: { show: false, space: -1 } }],
      [1, { ...bar, points: { space: 0 } }],
    ]) {
      writeFileSync(input, JSON.stringify(config(dpr, style, [-96, 0, 96], [2, -2, 2])));
      assert.equal(spawnSync(executable, [input, dir], { stdio: 'ignore' }).status, 1,
        'Native invalid points rejected');
      assert.deepEqual(readFileSync(join(dir, '1.png')), previous, 'Native invalid points preserves output');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('PASS Native series points: Auto vs explicit flags, closed clip, translucent marker union');
}

export async function checkUpstreamSeriesPoints(page, dpr) {
  const samples = await page.evaluate(async ({ dpr, xView, yView }) => {
    const width = 320, height = 192;
    const draw = async (x, y, show, transparent) => {
      const ch = new uPlot({
        width, height, pxAlign: 0, legend: { show: false }, cursor: { show: false },
        axes: Array.from({ length: 2 }, () => ({ size: 40, grid: { show: false } })),
        scales: { x: { time: false, range: xView }, y: { range: yView } },
        series: [{}, { stroke: transparent ? null : '#005adc', width: transparent ? 0 : 1,
          spanGaps: true, points: { show, size: 6, width: 0, fill: transparent ? '#005adc77' : '#005adc' } }],
      }, [x, y], document.querySelector('#upstream'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const alpha = (x, y, dy = 0) => ch.ctx.getImageData(
        Math.floor(ch.valToPos(x, 'x', true)),
        Math.floor(ch.valToPos(y, 'y', true) + dy * dpr), 1, 1).data[3];
      try {
        return transparent ? [alpha(1.5, 0), alpha(30, 2.5), alpha(60, 5), alpha(4, 0)] :
          [-64, 0, 64].map(x => alpha(x, 0, -2));
      } finally {
        ch.destroy();
      }
    };
    const x = [-96, -64, 0, 64, 96];
    const on = await draw(x, [0, 0, 0, 0, 0], true, false);
    const gap = await draw(x, [0, 0, undefined, 0, 0], true, false);
    const off = await draw(x, [0, 0, 0, 0, 0], false, false);
    const single = await draw([-128, 0, 60, 128], [undefined, 0, 5, undefined], true, true);
    const duplicate = await draw([-128, 0, 0, 60, 128], [undefined, 0, 0, 5, undefined], true, true);
    const overlap = await draw([-128, 0, 0, 3, 60, 128], [undefined, 0, 0, 0, 5, undefined], true, true);
    return { on, gap, off, single, duplicate, overlap };
  }, { dpr, xView, yView });
  assert.deepEqual(samples.off, [0, 0, 0]);
  assert.ok(samples.on.every(alpha => alpha > 150), JSON.stringify(samples));
  assert.deepEqual(samples.gap, [samples.on[0], 0, samples.on[2]]);
  assert.equal(samples.single[0], 119);
  assert.equal(samples.single[3], 0);
  assert.deepEqual(samples.duplicate, samples.single);
  assert.deepEqual(samples.overlap, [119, 0, 119, 119]);
}

async function checkAutoSeriesPoints(page, dpr) {
  const base = autoPointConfig(dpr);
  const frames = await page.evaluate(async ({ base, targets, compressed }) => {
    const { loadRenderer, loadFont } = await import('/demo/renderer.js');
    const font = await loadFont();
    const data = op => [op.x, ...op.series.map(y => y.map(v => v?.kind === 'undefined' ? undefined : v))];
    const [x, ...ys] = data(base.operations[0]);
    const chart = new uPlot({
      width: base.width, height: base.height, padding: [12, 12, 12, 12], pxAlign: 0,
      legend: { show: false }, cursor: { show: false },
      axes: [{ show: false }, { show: false }],
      scales: { x: { time: false } },
      series: [{}, ...base.series.map(({ color, width, points, spanGaps, pathStyle }) => ({
        stroke: color, width, spanGaps,
        ...(pathStyle === 'stepAfter' && { paths: uPlot.paths.stepped({ align: 1 }) }),
        // Leave show unset to use the pinned distribution's density predicate.
        points: { size: points.size ?? 6, width: 0, fill: color },
      }))],
    }, [x, ...ys], document.querySelector('#upstream'));
    const probes = [[4, 4, 3], [6, 4, 3], [10, 4, 3], [4, -4, 2]];
    const sample = (ctx, xPos, yPos, channel, hasInk) => probes.map(([x, y, dy]) => {
      const px = Math.floor(xPos(x));
      const py = Math.floor(yPos(y) - dy * base.dpr);
      return hasInk(ctx.getImageData(px, py, 1, 1).data[channel]);
    });
    const steps = [
      [25, null], [24, null], [23, null], [24, null], [null, 216], [null, 264],
      // At DPR 1.25 only, 259 * DPR rounds to 324 device px, which
      // is exactly 24 intervals of the fractional-width series' spacing.
      [null, 259],
      // 194 * 1.25 stays 242.5 device px, below the 243 needed
      // for 18 intervals. Whole-pixel rounding would wrongly show it.
      [18, 194], [48, 240],
    ];
    const oracle = [], rendered = [];
    try {
      for (const [max, width] of steps) {
        chart.batch(() => {
          if (max === 48) chart.setData(data(compressed));
          if (width !== null) chart.setSize({ width: width + 24, height: base.height });
          if (max !== null) chart.setScale('x', { min: 0, max });
          chart.setScale('y', { min: -10, max: 10 });
        });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const oracleWidth = Math.round((width ?? 240) * base.dpr * 2) / 2;
        if (chart.bbox.width !== oracleWidth) throw new Error('Incorrect oracle plot width');
        oracle.push(sample(chart.ctx, x => chart.valToPos(x, 'x', true),
          y => chart.valToPos(y, 'y', true), 3, alpha => alpha > 0));
      }
      for (const target of targets) {
        const renderer = await loadRenderer(target, font);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        try {
          renderer.prepare(base, canvas);
          renderer.create();
          renderer.apply(0);
          renderer.apply(1);
          rendered.push(steps.map(([max, width]) => {
            if (max === 48) {
              const [x, ...ys] = data(compressed);
              if (!renderer.setData(x, ys)) throw new Error('Auto setData failed');
            }
            if (width !== null && !renderer.setSize(width + 24, base.height)) {
              throw new Error('Auto resize failed');
            }
            if (max !== null && !renderer.setView([0, max], base.operations[1].y)) {
              throw new Error('Auto zoom failed');
            }
            renderer.draw();
            const { left, top, width: plotWidth } = renderer.plotBox();
            if (plotWidth !== (width ?? 240) * base.dpr) throw new Error('Incorrect renderer plot width');
            return sample(ctx, x => left + renderer.xValToPos(x) * base.dpr,
              y => top + renderer.yValToPos(y) * base.dpr, 0, red => red < 255);
          }));
        } finally {
          renderer.destroy();
        }
      }
    } finally {
      chart.destroy();
    }
    return { oracle, rendered };
  }, { base, targets, compressed: autoPointData(12) });
  const expected = [false, true, true, true, false, true, true, true, false]
    .map((show, i) => [show, false, false, i === 5 || (i === 6 && dpr === 1.25)]);
  assert.deepEqual(frames.oracle, expected, `Pinned Auto marker ink, DPR ${dpr}`);
  for (const [i, target] of targets.entries()) {
    assert.deepEqual(frames.rendered[i], frames.oracle, `${target} Auto marker ink, DPR ${dpr}`);
  }
}

async function checkPointSpace(page, dpr) {
  const widths = [64, 66, 64];
  const shows = [[true, false], [true, true], [true, false]];
  const frames = await page.evaluate(async ({ base, targets, widths, shows }) => {
    const { loadRenderer, loadFont } = await import('/demo/renderer.js');
    const font = await loadFont();
    const { dpr } = base;
    const [{ x, series }, view] = base.operations;
    const probe = (ctx, xPos, yPos, hasInk) => [4, -4].map(y => [1, 2, 3].map(x =>
      hasInk(ctx.getImageData(Math.floor(xPos(x)), Math.floor(yPos(y) - 3 * dpr), 1, 1).data)));
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pinned = [];
    const prototype = Path2D.prototype;
    const originalArc = prototype.arc;
    const arcYs = [];
    let chart, signedPinned;
    try {
      prototype.arc = function (x, y, ...args) {
        arcYs.push(y);
        return originalArc.call(this, x, y, ...args);
      };
      chart = new uPlot({
        width: base.width, height: base.height, padding: [12, 12, 12, 12], pxAlign: 0,
        legend: { show: false }, cursor: { show: false },
        axes: [{ show: false }, { show: false }],
        scales: { x: { time: false, range: view.x }, y: { range: view.y } },
        series: [{}, ...base.series.map(({ color, width, pathStyle, points }) => ({
          stroke: color, width,
          ...(pathStyle === 'stepAfter' && { paths: uPlot.paths.stepped({ align: 1 }) }),
          points: { space: points.space, size: points.size, width: 0, fill: color },
        }))],
      }, [x, ...series], document.querySelector('#upstream'));
      for (const [i, width] of widths.entries()) {
        if (i > 0) {
          arcYs.length = 0;
          chart.setSize({ width, height: base.height });
        }
        await settle();
        if (chart.bbox.width !== (width - 24) * dpr) throw new Error('Unexpected pinned plot width');
        const yPos = y => chart.valToPos(y, 'y', true);
        pinned.push({
          arcs: [4, -4].map(y => arcYs.filter(cy => Math.abs(cy - yPos(y)) < 1).length),
          ink: probe(chart.ctx, x => chart.valToPos(x, 'x', true), yPos, rgba => rgba[3] > 0),
        });
      }
      chart.series[1].points.space = -0;
      chart.series[2].points.space = 0;
      chart.redraw(true);
      await settle();
      signedPinned = probe(chart.ctx, x => chart.valToPos(x, 'x', true),
        y => chart.valToPos(y, 'y', true), rgba => rgba[3] > 0);
    } finally {
      prototype.arc = originalArc;
      chart?.destroy();
    }

    const rendered = [], signedRendered = [];
    for (const target of targets) {
      const renderer = await loadRenderer(target, font);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const prepare = config => {
        renderer.prepare(config, canvas);
        renderer.create();
        config.operations.forEach((_, i) => renderer.apply(i));
      };
      try {
        prepare(base);
        const auto = widths.map((width, i) => {
          if (i > 0 && !renderer.setSize(width, base.height)) throw new Error('Point space resize failed');
          renderer.draw();
          const { left, top, width: plotWidth } = renderer.plotBox();
          if (plotWidth !== (width - 24) * dpr) throw new Error('Unexpected renderer plot width');
          return {
            png: canvas.toDataURL(),
            ink: probe(ctx, x => left + renderer.xValToPos(x) * dpr,
              y => top + renderer.yValToPos(y) * dpr, rgba => rgba[0] < 255),
          };
        });
        rendered.push(auto.map(({ png, ink }, i) => {
          prepare({ ...base, width: widths[i], series: base.series.map((style, j) => ({
            ...style, points: { show: shows[i][j], size: style.points.size },
          })) });
          renderer.draw();
          return { ink, matchesExplicit: png === canvas.toDataURL() };
        }));
        prepare({ ...base,
          // A property-looking literal in normal config is unrelated.
          xAxis: { ...base.xAxis, title: 'Quoted "series" and "points": {"space":0}' },
          series: base.series.map((style, j) => ({
            ...style, points: { ...style.points, space: j === 0 ? -0 : 0 },
          })),
        });
        renderer.draw();
        const { left, top } = renderer.plotBox();
        signedRendered.push(probe(ctx, x => left + renderer.xValToPos(x) * dpr,
          y => top + renderer.yValToPos(y) * dpr, rgba => rgba[0] < 255));
      } finally {
        renderer.destroy();
      }
    }
    return { pinned, rendered, signedPinned, signedRendered };
  }, { base: pointSpaceConfig(dpr), targets, widths, shows });
  const ink = shows.map(flags => flags.map(show => [show, false, show]));
  assert.deepEqual(frames.pinned, shows.map((flags, i) => ({
    arcs: flags.map(show => show ? 4 : 0), ink: ink[i],
  })), `Pinned point space DPR ${dpr}`);
  assert.deepEqual(frames.signedPinned, [[false, false, false], [true, false, true]],
    `Pinned signed-zero point space DPR ${dpr}`);
  for (const [i, target] of targets.entries()) {
    assert.deepEqual(frames.rendered[i], ink.map(ink => ({ ink, matchesExplicit: true })),
      `${target} point space and raster parity DPR ${dpr}`);
    assert.deepEqual(frames.signedRendered[i], frames.signedPinned,
      `${target} signed-zero point space DPR ${dpr}`);
  }
}

async function checkDenseSeriesPoints(page, dpr, size) {
  const frames = await page.evaluate(async ({ targets, base }) => {
    const { loadRenderer, loadFont } = await import('/demo/renderer.js');
    const font = await loadFont();
    const [xView, yView] = [base.operations[1].x, base.operations[1].y];
    const counts = [1, 51, 1201, 2401];
    const diameter = base.series[0].points.size ?? 6;
    const sampleOffset = Math.floor((diameter / 2 - 1) * devicePixelRatio);
    const data = counts.map(count => {
      const x = [], y = [];
      for (let i = 0; i < count; i++) {
        const value = count === 1 ? 0 : -4 + 8 * i / (count - 1);
        x.push(value, value);
        y.push(0, null);
      }
      return [x, y];
    });
    const pinned = [];
    for (const [x, y] of data) {
      const chart = new uPlot({
        width: base.width, height: base.height, pxAlign: 0, legend: { show: false },
        cursor: { show: false },
        axes: Array.from({ length: 2 }, () => ({ size: 40, grid: { show: false } })),
        scales: { x: { time: false, range: xView }, y: { range: yView } },
        series: [{}, { stroke: null, width: 0, spanGaps: false,
          points: { show: true, size: diameter, width: 0, fill: base.series[0].color } }],
      }, [x, y], document.querySelector('#upstream'));
      try {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const cx = Math.floor(chart.valToPos(0, 'x', true));
        const cy = Math.floor(chart.valToPos(0, 'y', true));
        pinned.push(chart.ctx.getImageData(cx, cy - sampleOffset, 1, 1).data[3]);
      } finally {
        chart.destroy();
      }
    }
    const captures = [];
    for (const target of targets) {
      const renderer = await loadRenderer(target, font);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      try {
        renderer.prepare(base, canvas);
        renderer.create();
        captures.push(data.map(([x, y]) => {
          if (!renderer.setData(x, [y]) || !renderer.setView(xView, yView)) {
            throw new Error('dense marker setup failed');
          }
          renderer.draw();
          const { plot, paths } = renderer.layout();
          if (paths.length !== 1 || paths[0].length !== 0) throw new Error('unexpected line stroke');
          const cx = Math.floor(plot.left + plot.width / 2);
          const cy = Math.floor(plot.top + plot.height / 2);
          const margin = Math.ceil(diameter / 2 * devicePixelRatio) + 1;
          const size = 2 * margin + 1;
          const { data } = ctx.getImageData(cx - margin, cy - margin, size, size);
          const reds = Array.from({ length: size * size }, (_, i) => data[4 * i]);
          return { reds, probe: reds[(margin - sampleOffset) * size + margin],
            outside: reds[margin] };
        }));
      } finally {
        renderer.destroy();
      }
    }
    return { counts, captures, pinned };
  }, { targets, base: config(dpr, { points: { show: true, ...(size !== undefined && { size }) } }, [0, 0], [0, null]) });
  const { counts, captures, pinned } = frames;
  assert.deepEqual(pinned, [119, 119, 119, 119], `pinned Chromium DPR ${dpr}`);
  assert.deepEqual(captures[0], captures[1], `JS and WasmGC dense markers DPR ${dpr}`);
  for (const [target, rows] of captures.entries()) {
    const full = rows[0].reds.flatMap((red, i) => red === 136 ? [i] : []);
    assert.ok(full.length > 0);
    for (const [index, { reds, probe, outside }] of rows.entries()) {
      const label = `${targets[target]} DPR ${dpr}, ${counts[index]} marks, size ${size ?? 'default'}`;
      assert.equal(probe, 255 - pinned[index], label);
      assert.equal(outside, 255, `${label}: outside the marker radius`);
      assert.ok(full.every(i => reds[i] === 136), `${label}: original full coverage retained`);
      assert.ok(reds.every(red => red >= 136), `${label}: single blend`);
    }
  }
}

async function checkSizedSeriesPoints(page, dpr) {
  const comparisons = await page.evaluate(async ({ targets, base, size }) => {
    const { loadRenderer, loadFont } = await import('/demo/renderer.js');
    const font = await loadFont();
    const ready = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const views = [base.operations[1], { x: [-96, 32], y: [-8, 8] }];
    const color = '#005adc';
    const width = 4.5;
    // The extent of the ink in the center column includes the whole circle.
    // The horizontal stroke lies inside that extent.
    const bounds = (ctx, x, y, channel) => {
      const margin = Math.ceil(size * devicePixelRatio);
      const { data } = ctx.getImageData(Math.floor(x), Math.floor(y) - margin, 1, 2 * margin + 1);
      const offsets = [];
      for (let i = 0; i <= 2 * margin; i++) {
        const ink = channel === 3 ? data[4 * i + 3] : 255 - data[4 * i];
        if (ink >= 128) offsets.push(i - margin);
      }
      return [offsets[0], offsets.at(-1)];
    };
    const result = [];
    for (const pathStyle of ['linear', 'stepAfter', 'stepBefore']) {
      for (const singleton of [false, true]) {
        const x = singleton ? [0] : [-96, -64, 0, 64, 96];
        const y = x.map(() => 0);
        const upstream = new uPlot({
          width: base.width, height: base.height, pxAlign: 0, legend: { show: false },
          cursor: { show: false },
          axes: Array.from({ length: 2 }, () => ({ size: 40, grid: { show: false } })),
          scales: { x: { time: false, range: views[0].x }, y: { range: views[0].y } },
          series: [{}, {
            stroke: color, width,
            ...(pathStyle !== 'linear' && { paths: uPlot.paths.stepped({ align: pathStyle === 'stepAfter' ? 1 : -1 }) }),
            points: { show: true, size, width: 0, fill: color },
          }],
        }, [x, y], document.querySelector('#upstream'));
        const captures = [];
        try {
          for (const view of views) {
            upstream.batch(() => {
              upstream.setScale('x', { min: view.x[0], max: view.x[1] });
              upstream.setScale('y', { min: view.y[0], max: view.y[1] });
            });
            await ready();
            captures.push({ pinned: bounds(upstream.ctx, upstream.valToPos(0, 'x', true),
              upstream.valToPos(0, 'y', true), 3), actual: [] });
          }
          for (const target of targets) {
            const r = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            try {
              r.prepare({ ...base, series: [{ color, width, pathStyle, points: { show: true, size } }] }, canvas);
              r.create();
              if (!r.setData(x, [y])) throw new Error('custom points data');
              for (const [index, view] of views.entries()) {
                if (!r.setView(view.x, view.y)) throw new Error('custom points view');
                r.draw();
                const { left, top, width, height } = r.plotBox();
                const cx = left + (-view.x[0]) / (view.x[1] - view.x[0]) * width;
                captures[index].actual.push(bounds(canvas.getContext('2d'), cx, top + height / 2, 0));
              }
            } finally {
              r.destroy();
            }
          }
        } finally {
          upstream.destroy();
        }
        result.push({ pathStyle, singleton, captures });
      }
    }
    return result;
  }, { targets, base: config(dpr, {}, [], []), size: customSize });
  for (const { pathStyle, singleton, captures } of comparisons) {
    for (const { pinned, actual } of captures) {
      const label = `${pathStyle} singleton=${singleton} DPR ${dpr}`;
      assert.ok(Math.abs(pinned[1] - pinned[0] + 1 - customSize * dpr) <= 1, `${label}: upstream diameter`);
      assert.deepEqual(actual[0], actual[1], label);
      for (const edge of [0, 1]) {
        assert.ok(Math.abs(actual[0][edge] - pinned[edge]) <= 1, `${label}: ${pinned} vs ${actual[0]}`);
      }
    }
    assert.deepEqual(captures[0].actual, captures[1].actual, 'zoom preserves marker diameter');
  }
}

export async function checkBrowserSeriesPoints(browser, url) {
  for (const dpr of dprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await checkUpstreamSeriesPoints(page, dpr);
      await checkAutoSeriesPoints(page, dpr);
      await checkPointSpace(page, dpr);
      await checkDenseSeriesPoints(page, dpr);
      if (dpr !== 1.25) {
        await checkDenseSeriesPoints(page, dpr, customSize);
        await checkSizedSeriesPoints(page, dpr);
      }
      const rows = await page.evaluate(async ({ targets, union, base, legacyBarPoints, customSize }) => {
        const { loadRenderer, loadFont } = await import('/demo/renderer.js');
        const font = await loadFont();
        const expect = (condition, label) => { if (!condition) throw new Error(label); };
        const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const result = [];
        for (const target of targets) {
          const r = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const identical = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
          const prepare = value => {
            r.prepare(value, canvas);
            r.create();
            value.operations.forEach((_, i) => r.apply(i));
          };
          const draw = () => { r.draw(); return pixels(); };
          try {
            result.push(union.map(value => {
              prepare(value);
              r.draw();
              return { layout: r.layout(), png: canvas.toDataURL().split(',')[1] };
            }));
            for (const pathStyle of ['linear', 'stepAfter', 'stepBefore']) {
              const style = { ...base.series[0], pathStyle, spanGaps: true };
              const make = extra => prepare({ ...base, series: [{ ...style, ...extra }] });
              const x = [-96, -64, 0, 64, 96], row = [0, 0, 0, 0, 0];
              const write = samples => expect(r.setData(x, [samples], { preserveView: true }), 'setData');
              const probe = x => {
                const { plot } = r.layout();
                const px = Math.floor(plot.left + (x + 128) / 256 * plot.width);
                const py = Math.floor(plot.top + plot.height / 2 - 2 * devicePixelRatio);
                return ctx.getImageData(px, py, 1, 1).data[0];
              };
              make({});
              write(row);
              const legacy = draw();
              const layout = r.layout(), view = r.viewRanges();
              const center = 4 * (Math.floor(layout.plot.top + layout.plot.height / 2) * canvas.width +
                Math.floor(layout.plot.left + layout.plot.width / 2));
              const nearest = r.nearestXSample(r.xValToPos(0));
              for (const points of [{}, { show: false }, { size: customSize }, { show: false, size: customSize }]) {
                make({ points });
                write(row);
                expect(identical(draw(), legacy), 'off frame bytes');
              }
              make({ points: { show: true } });
              write(row);
              const marked = draw();
              expect(equal(r.layout(), layout) && equal(r.viewRanges(), view), 'unchanged layout and ranges');
              expect(equal(r.sampleAt(2), [0, [0]]), 'zero raw row');
              expect(equal(r.nearestXSample(r.xValToPos(0)), nearest), 'unchanged nearest index');
              expect([-64, 0, 64].every(x => probe(x) < 210), 'actual interior samples');
              expect(marked[center] === Math.round(legacy[center] * 136 / 255),
                'one translucent marker over the existing stroke');
              make({ points: { show: true, size: 6 } });
              write(row);
              expect(identical(draw(), marked), 'explicit default diameter matches existing pixels');
              make({ points: { show: true } });
              for (const gap of [null, undefined]) {
                write([0, 0, gap, 0, 0]);
                draw();
                expect(Object.is(r.sampleAt(2)[1][0], gap), 'raw gap');
                expect(probe(0) === 255 && probe(-64) < 210 && probe(64) < 210, 'only raw samples mark');
              }
              expect(r.setSize(360, 208), 'resize');
              expect(r.setView([-100, 100], [-8, 8]), 'change ranges');
              const resizedView = r.viewRanges();
              write(row);
              expect(equal(r.viewRanges(), resizedView), 'preserved ranges');
              draw();
              const plot = r.plotBox();
              const px = Math.floor(plot.left + plot.width / 2);
              const py = Math.floor(plot.top + plot.height / 2 - 2 * devicePixelRatio);
              expect(ctx.getImageData(px, py, 1, 1).data[0] < 210, 'mark reprojects after resize');
              expect(r.setSeriesVisible(0, false), 'hide');
              draw();
              expect(ctx.getImageData(px, py, 1, 1).data[0] === 255, 'hidden series');
            }
            for (const x of [[0], [-1, 0, 1]]) {
              const y = x.length === 1 ? [0] : [null, 0, null];
              const capture = (points, showIsolatedPoints) => {
                const value = { ...base, series: [{ ...base.series[0], showIsolatedPoints,
                  ...(points && { points }) }] };
                prepare(value);
                expect(r.setData(x, [y], { preserveView: true }), 'isolated data');
                return draw();
              };
              const enabled = capture({ show: true }, true);
              expect(identical(enabled, capture({ show: true }, false)), 'all points supersede isolated');
              expect(identical(enabled, capture(undefined, true)), 'same single-circle raster');
              expect(identical(enabled, capture({ show: false, size: customSize }, true)),
                'disabled custom size preserves singleton and isolated raster');
            }
            for (const show of [false, true]) {
              prepare({ ...base, series: [{ ...base.series[0], fill: '#ff0000', points: { show } }] });
              expect(r.setData([-96, 0, 96], [[2, 2, 2]], { preserveView: true }), 'filled line data');
              draw();
              const { plot } = r.layout();
              const x = Math.floor(plot.left + plot.width / 2);
              const y = Math.floor(plot.top + plot.height * 0.4 + 2 * devicePixelRatio);
              const [red, green] = ctx.getImageData(x, y, 1, 1).data;
              expect(show ? red < 210 && green > 0 : red === 255 && green === 0, 'marker over fill');
            }
            const activeCase = { ...base, series: [{ ...base.series[0], points: { show: true, size: customSize } }] };
            prepare(activeCase);
            const active = draw(), snapshot = r.layout();
            const next = document.createElement('canvas');
            const size = [canvas.width, canvas.height, next.width, next.height];
            const invalid = [undefined, null, true, 3, [], new Date(), { show: undefined },
              { show: null }, { show: 'true' }, { show: new Boolean(true) }, { radius: 3 }]
              .map(points => ({ ...base.series[0], points }));
            invalid.push(...[undefined, null, '12', true, new Number(12), 0, -1, NaN, Infinity, 129]
              .map(size => ({ ...base.series[0], points: { show: true, size } })));
            invalid.push(
              { ...base.series[0], pathStyle: new String('linear'), points: undefined },
              { ...base.series[0], pathStyle: new String('stepBefore'), points: { show: undefined } },
              { ...base.series[0], pathStyle: new String('stepAfter'), points: { show: new Boolean(true) } },
            );
            const bar = { ...base.series[0], pathStyle: 'bars', barWidthX: 24 };
            invalid.push({ ...bar, points: { size: undefined } }, { ...bar, points: { size: customSize } });
            for (const value of [
              ...invalid.map(style => ({ ...base, series: [style] })),
              { ...base, dpr: 3, series: [{ ...base.series[0], points: { size: 100 } }] },
            ]) {
              let rejected = false;
              try { r.prepare(value, next); } catch { rejected = true; }
              expect(rejected, 'invalid points rejected');
              expect(equal(size, [canvas.width, canvas.height, next.width, next.height]) &&
                identical(pixels(), active) && equal(r.layout(), snapshot), 'failed prepare keeps ownership');
            }
            r.create();
            base.operations.forEach((_, i) => r.apply(i));
            expect(identical(draw(), active), 'previous prepared case retained');
            const line = { ...base.series[0], pathStyle: 'linear', points: { show: true } };
            prepare({ ...base, series: [line] });
            const linePixels = draw(), lineLayout = r.layout();
            prepare({ ...base, series: [{ ...line, pathStyle: new String('linear') }] });
            expect(identical(draw(), linePixels) && equal(r.layout(), lineLayout),
              'boxed linear path preserves points output');
            const barCase = { ...base, operations: [
              { kind: 'data', x: [-96, 0, 96], series: [[2, -2, 2]] },
              base.operations[1],
            ] };
            prepare({ ...barCase, series: [bar] });
            const bars = draw();
            const barLayout = r.layout();
            expect(equal(barLayout.paths, [[]]), 'bar layout paths');
            for (const points of [...legacyBarPoints, undefined, new Date(0), { show: undefined }]) {
              prepare({ ...barCase, series: [{ ...bar, points }] });
              expect(identical(draw(), bars) && equal(r.layout(), barLayout),
                `${target}: legacy points metadata preserves exact bar output`);
            }
            prepare({ ...barCase, series: [{ ...bar, pathStyle: new String('bars'), points: { show: 'legacy ignored' } }] });
            expect(identical(draw(), bars) && equal(r.layout(), barLayout),
              `${target}: boxed bar path ignores malformed points`);
          } finally {
            r.destroy();
          }
        }
        return result;
      }, { targets, union: unionCases(dpr), legacyBarPoints, customSize,
        base: config(dpr, {}, [-96, 0, 96], [0, { kind: 'undefined' }, 0]) });
      const decoded = rows.map(frames => frames.map(({ png, layout }) => ({
        ...PNG.sync.read(Buffer.from(png, 'base64')), layout,
      })));
      for (const [index, frames] of decoded.entries()) checkUnion(frames, dpr, targets[index]);
      assert.deepEqual(decoded[0], decoded[1], 'JS and WasmGC union frames');
    } finally {
      await page.close();
    }
  }
  console.log('PASS browser series points: pinned upstream, JS and WasmGC at DPR 1, 1.25 and 2');
}
