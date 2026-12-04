import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const axis = { title: 'Axis title', size: 40, titleSize: 20, spacing: 40, fontSize: 12 };
const x = [0, 1, 2, 3, 4], depth = [14, 20, 13, 28, 32];
const domains = { x: [0, 4], y: [0, 40] };
const sizes = { large: [260, 136], small: [112, 56] };
const modes = [[false, false], [false, true], [true, false], [true, true], [undefined, undefined]];
const dprs = [1, 1.25, 2];
const configure = (dpr, [showX, showY], [width, height], operations = []) => ({
  width, height, dpr,
  xAxis: showX === undefined ? axis : { ...axis, show: showX },
  yAxis: showY === undefined ? axis : { ...axis, show: showY },
  series: [{ color: '#005adc', width: 1 }],
  operations,
});

function assertPlot(layout, dpr, [showX, showY], [width, height]) {
  const { left, top, width: w, height: h } = layout.plot;
  const sx = showX !== false, sy = showY !== false;
  assert.deepEqual([left, top, w, h].map(v => v / dpr),
    [sy ? 72 : 12, 12, width - (sy ? 84 : 24), height - (sx ? 84 : 24)]);
  assert.equal(layout.x_ticks.length > 0, sx);
  assert.equal(layout.y_ticks.length > 0, sy);
  assert.deepEqual(layout.x_range, { min: 0, max: 4 });
  assert.deepEqual(layout.y_range, { min: 0, max: 40 });
  assert.ok(layout.paths[0].length > 0);
}

function countInk(rgba) {
  let gray = 0, blue = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b, alpha] = rgba.subarray(i, i + 4);
    if (alpha > 0 && r === g && g === b && r < 246) gray++;
    if (alpha > 0 && b > g && b > r) blue++;
  }
  return { gray, blue };
}

export function checkNativeHiddenAxes(executable) {
  const folder = mkdtempSync(join(tmpdir(), 'uplot-hidden-axis-native-'));
  let next = 0;
  try {
    const run = config => {
      const output = join(folder, String(next++));
      mkdirSync(output);
      const input = join(output, 'case.json');
      writeFileSync(input, JSON.stringify(config));
      const result = spawnSync(executable, [input, output], { encoding: 'utf8' });
      if (result.error) throw result.error;
      return { output, result };
    };
    for (const dpr of dprs) {
      const operations = [{ kind: 'data', x, series: [depth] }, { kind: 'view', ...domains }];
      for (const visibility of modes.slice(0, 3)) {
        const bothHidden = visibility.every(v => v === false);
        const { output, result } = run(configure(dpr, visibility, sizes.large, bothHidden
          ? [...operations, { kind: 'resize', width: 112, height: 56 }] : operations));
        assert.equal(result.status, 0, result.stderr);
        const layouts = JSON.parse(readFileSync(join(output, 'layout.json')));
        for (let i = 1; i < layouts.length; i++) {
          assertPlot(layouts[i], dpr, visibility, i === 1 ? sizes.large : sizes.small);
          const ink = countInk(PNG.sync.read(readFileSync(join(output, i + '.png'))).data);
          assert.equal(ink.gray > 0, !bothHidden);
          assert.ok(ink.blue > 0);
        }
      }
      const direct = run(configure(dpr, [false, false], sizes.small, operations));
      assert.equal(direct.result.status, 0, direct.result.stderr);
      assertPlot(JSON.parse(readFileSync(join(direct.output, 'layout.json')))[1], dpr, [false, false], sizes.small);
    }
    for (const name of ['xAxis', 'yAxis']) {
      for (const bad of ['false', null, 0, {}]) {
        const config = configure(1, [false, false], sizes.large);
        config[name].show = bad;
        assert.notEqual(run(config).result.status, 0, `native accepted ${name}.show`);
      }
    }
    console.log('PASS Native JSON axes.show: direct, resized compact geometry, independent axes and strict booleans');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export async function checkBrowserHiddenAxes(browser, url) {
  for (const dpr of dprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const results = await page.evaluate(async ({ dpr, configs, direct, domains, x, depth }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const check = (v, m) => { if (!v) throw new Error(m); };
        const pixelInk = canvas => {
          const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let gray = 0, blue = 0;
          for (let i = 0; i < data.length; i += 4) {
            const [r, g, b, a] = data.subarray(i, i + 4);
            if (a > 0 && r === g && g === b && r < 246) gray++;
            if (a > 0 && b > g && b > r) blue++;
          }
          return { gray, blue };
        };
        const ready = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const upstream = new window.uPlot({
          width: direct.width, height: direct.height, padding: [12, 12, 12, 12], pxAlign: 0,
          cursor: { show: false }, legend: { show: false },
          axes: [{ show: false }, { show: false }],
          scales: { x: { time: false, range: domains.x }, y: { range: domains.y } },
          series: [{}, { stroke: '#005adc', width: 1 }],
        }, [x, depth], document.querySelector('#upstream'));
        await ready();
        const { left, top, width, height } = upstream.bbox;
        const observed = {
          bbox: [left, top, width, height].map(v => v / dpr),
          ink: pixelInk(upstream.ctx.canvas), value: upstream.data[1][3],
          at: upstream.posToIdx(upstream.valToPos(3, 'x')),
        };
        upstream.destroy();
        const targets = [];
        for (const target of ['js', 'wasm-gc']) {
          const make = async config => {
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            renderer.prepare(config, canvas);
            renderer.create();
            check(renderer.setData(x, [depth]), `${target}: input rejected`);
            return { r: renderer, c: canvas };
          };
          const snap = ({ r, c }) => {
            r.draw();
            return { layout: r.layout(), ink: pixelInk(c), pixels: c.toDataURL() };
          };
          const fixed = async config => {
            const chart = await make(config);
            check(chart.r.setView(domains.x, domains.y), `${target}: fixed range rejected`);
            return chart;
          };
          const directChart = await fixed(direct);
          const small = snap(directChart);
          const rows = [];
          for (const config of configs) {
            const chart = await fixed(config);
            rows.push(snap(chart));
            chart.r.destroy();
          }
          check(rows[3].pixels === rows[4].pixels, `${target}: true differs from omitted`);
          const chart = await fixed(configs[0]);
          const { r, c } = chart;
          check(r.setSize(direct.width, direct.height), `${target}: compact resize rejected`);
          const resized = snap(chart);
          check(resized.pixels === small.pixels, `${target}: resize changed compact pixels versus direct`);
          check(!r.setView(domains.x, [40, 0]), `${target}: hidden Y accepted reversed bounds`);
          check(r.setXRange(1, 4), `${target}: hidden axis zoom rejected`);
          const before = r.viewRanges();
          check(r.setData(x, [depth.map(y => y + 1)], { preserveView: true }), `${target}: replacement failed`);
          check(JSON.stringify(r.viewRanges().x_range) === JSON.stringify(before.x_range) &&
            r.viewRanges().y_range.max >= 33 &&
            r.nearestXSample(r.xValToPos(3))[0] === 3 && r.sampleAt(3)[1][0] === 29,
          `${target}: zoom, raw values or hit-testing changed`);
          const active = snap(chart);
          for (const name of ['xAxis', 'yAxis']) {
            for (const bad of [undefined, 'false', null, 0, {}, new Boolean(false)]) {
              let rejected = false;
              try { r.prepare({ ...direct, [name]: { ...direct[name], show: bad } }, c); }
              catch (error) { rejected = error instanceof TypeError && error.message.includes(`${name}.show`); }
              check(rejected && c.toDataURL() === active.pixels, `${target}: invalid ${name}.show mutated output`);
            }
          }
          const tickAware = { ...direct, yAutoRange: 'tickAware' };
          const automatic = await make(tickAware);
          const zero = { ...direct.yAxis, show: true, size: 0, title: '' };
          const reference = await make({ ...tickAware, yAxis: zero });
          const snapshot = item => JSON.stringify([item.r.plotBox(), item.r.viewRanges()]);
          check(snapshot(automatic) === snapshot(reference) && automatic.r.layout().y_ticks.length === 0 &&
            reference.r.layout().y_ticks.length > 0, `${target}: hidden axis altered TickAware data scale`);
          for (const item of [directChart, chart, automatic, reference]) item.r.destroy();
          targets.push({ target, small, resized, rows });
        }
        return { observed, targets };
      }, { dpr, configs: modes.map(mode => configure(dpr, mode, sizes.large)),
        direct: configure(dpr, [false, false], sizes.small), domains, x, depth });
      assert.deepEqual(results.observed.bbox, [12, 12, 88, 32]);
      assert.equal(results.observed.value, 28);
      assert.equal(results.observed.at, 3);
      assert.equal(results.observed.ink.gray, 0);
      assert.ok(results.observed.ink.blue > 0);
      for (const item of results.targets) {
        for (const row of [item.small, item.resized]) {
          assertPlot(row.layout, dpr, modes[0], sizes.small);
          assert.equal(row.ink.gray, 0, item.target);
          assert.ok(row.ink.blue > 0, item.target);
        }
        item.rows.forEach((row, i) => {
          assertPlot(row.layout, dpr, modes[i], sizes.large);
          assert.equal(row.ink.gray > 0, i > 0, item.target);
          assert.ok(row.ink.blue > 0, item.target);
        });
      }
      assert.equal(results.targets[0].small.pixels, results.targets[1].small.pixels, 'JS/GC compact pixels differ');
      console.log(`PASS JS and WasmGC DPR ${dpr}: upstream compact geometry, per-axis visibility, resize, zoom and TickAware`);
    } finally {
      await page.close();
    }
  }
}
