import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const dprs = [1, 1.25, 2];
const targets = ['js', 'wasm-gc'];
const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12,
  grid: { show: false }, ticks: { show: false } };
const color = '#005adc77';
const xView = [-128, 128];
const yView = [-10, 10];
const legacyBarPoints = [{}, { show: false }, { show: true }, true, null, [],
  { show: 'true', radius: 3 }];

function config(dpr, style, x, y) {
  return {
    width: 320, height: 192, dpr, xAxis: axis, yAxis: axis,
    series: [{ color, width: 1, ...style }],
    operations: [{ kind: 'data', x, series: [y] }, { kind: 'view', x: xView, y: yView }],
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
      execFileSync(executable, [input, dir]);
      const layouts = JSON.parse(readFileSync(join(dir, 'layout.json')));
      return { ...PNG.sync.read(readFileSync(join(dir, '1.png'))), layout: layouts.at(-1) };
    };
    for (const dpr of dprs) {
      checkUnion(unionCases(dpr).map(render), dpr, 'Native');
    }
    const bar = { pathStyle: 'bars', barWidthX: 24 };
    const bars = style => render(config(1.25, style, [-96, 0, 96], [2, -2, 2]));
    const baseline = bars(bar);
    assert.deepEqual(baseline.layout.paths, [[]]);
    for (const points of legacyBarPoints) {
      assert.deepEqual(bars({ ...bar, points }), baseline, `Native bars with points ${JSON.stringify(points)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('PASS Native series points: closed clip, duplicate and overlapping translucent circles');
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

async function checkDenseSeriesPoints(page, dpr) {
  const frames = await page.evaluate(async ({ targets, base }) => {
    const { loadRenderer, loadFont } = await import('/demo/renderer.js');
    const font = await loadFont();
    const [xView, yView] = [base.operations[1].x, base.operations[1].y];
    const counts = [1, 51, 1201, 2401];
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
          points: { show: true, size: 6, width: 0, fill: base.series[0].color } }],
      }, [x, y], document.querySelector('#upstream'));
      try {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const cx = Math.floor(chart.valToPos(0, 'x', true));
        const cy = Math.floor(chart.valToPos(0, 'y', true));
        pinned.push(chart.ctx.getImageData(cx, cy - Math.floor(2 * devicePixelRatio), 1, 1).data[3]);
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
          const margin = Math.ceil(3 * devicePixelRatio);
          const size = 2 * margin + 1;
          const { data } = ctx.getImageData(cx - margin, cy - margin, size, size);
          const reds = Array.from({ length: size * size }, (_, i) => data[4 * i]);
          return { reds, probe: reds[(margin - Math.floor(2 * devicePixelRatio)) * size + margin] };
        }));
      } finally {
        renderer.destroy();
      }
    }
    return { counts, captures, pinned };
  }, { targets, base: config(dpr, { points: { show: true } }, [0, 0], [0, null]) });
  const { counts, captures, pinned } = frames;
  assert.deepEqual(pinned, [119, 119, 119, 119], `pinned Chromium DPR ${dpr}`);
  assert.deepEqual(captures[0], captures[1], `JS and WasmGC dense markers DPR ${dpr}`);
  for (const [target, rows] of captures.entries()) {
    const full = rows[0].reds.flatMap((red, i) => red === 136 ? [i] : []);
    assert.ok(full.length > 0);
    for (const [index, { reds, probe }] of rows.entries()) {
      const label = `${targets[target]} DPR ${dpr}, ${counts[index]} marks`;
      assert.equal(probe, 255 - pinned[index], label);
      assert.ok(full.every(i => reds[i] === 136), `${label}: original full coverage retained`);
      assert.ok(reds.every(red => red >= 136), `${label}: single blend`);
    }
  }
}

export async function checkBrowserSeriesPoints(browser, url) {
  for (const dpr of dprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      await checkUpstreamSeriesPoints(page, dpr);
      await checkDenseSeriesPoints(page, dpr);
      const rows = await page.evaluate(async ({ targets, union, base, legacyBarPoints }) => {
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
              for (const points of [{}, { show: false }]) {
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
            prepare(base);
            const active = draw(), snapshot = r.layout();
            const next = document.createElement('canvas');
            const size = [canvas.width, canvas.height, next.width, next.height];
            const invalid = [undefined, null, true, 3, [], new Date(), { show: undefined },
              { show: null }, { show: 'true' }, { show: new Boolean(true) }, { radius: 3 }]
              .map(points => ({ ...base.series[0], points }));
            invalid.push(
              { ...base.series[0], pathStyle: new String('linear'), points: undefined },
              { ...base.series[0], pathStyle: new String('stepBefore'), points: { show: undefined } },
              { ...base.series[0], pathStyle: new String('stepAfter'), points: { show: new Boolean(true) } },
            );
            const bar = { ...base.series[0], pathStyle: 'bars', barWidthX: 24 };
            for (const style of invalid) {
              let rejected = false;
              try { r.prepare({ ...base, series: [style] }, next); } catch { rejected = true; }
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
      }, { targets, union: unionCases(dpr), legacyBarPoints,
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
