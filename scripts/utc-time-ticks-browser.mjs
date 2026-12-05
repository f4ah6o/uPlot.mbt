import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { startServer } from './server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const fromRoot = path => new URL(`../${path}`, import.meta.url);
const manifest = JSON.parse(await readFile(fromRoot('manifests/oracle.json')));
assert.equal(require('playwright/package.json').version, manifest.recorded.playwright);
for (const path of ['vendor/uplot/uPlot.iife.min.js', 'vendor/uplot/uPlot.min.css', 'vendor/cousine/Cousine-Regular.ttf']) {
  const content = await readFile(fromRoot(path));
  assert.equal(createHash('sha256').update(content).digest('hex'), manifest.assets[path].sha256);
}

const widthBits = new BigUint64Array(1);
const widthFloat = new Float64Array(widthBits.buffer);
function adjacentWidth(width, offset) {
  widthFloat[0] = width;
  widthBits[0] += offset;
  return widthFloat[0];
}

// Every input in this matrix is an integer multiple of 2^-52. Scaling by
// that power of two is exact, so the BigInt oracle works directly on the
// stored endpoints and never rounds a subtraction or product.
const units = value => BigInt(value * 2 ** 52);
const spacingCases = [];
for (const translation of [0, 0.237, 60, -60, 120, -120, 1700000040, -1700000040]) {
  const min = 8.7 + translation;
  const max = 199.2 + translation;
  const span = units(max) - units(min);
  assert.ok(units(60) <= span && span < units(300));
  // The rough threshold only chooses probes. The exact arithmetic decides
  // which side each representable width is on, including equality.
  for (const spacing of [64, 60.1, 41]) {
    const center = 64 + (max - min) * spacing / 60;
    for (const offset of [-1n, 0n, 1n]) {
      const width = adjacentWidth(center, offset);
      const plotWidth = width - 52 - 12;
      const fits = units(plotWidth) * units(60) >= units(spacing) * span;
      spacingCases.push({ min, max, spacing, width, plotWidth, fits });
    }
  }
}

const browser = await chromium.launch();
let server;
try {
  assert.equal(browser.version(), manifest.recorded.chromium);
  server = await startServer(0, { oracle: true });
  for (const dpr of [1, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr, timezoneId: 'UTC' });
    try {
      await page.goto(`${server.url}/scripts/oracle.html`);
      const rows = await page.evaluate(async ({ dpr, spacingCases }) => {
        const { prepareUpstream } = await import('/scripts/oracle-browser.js');
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const start = 1736931600;
        const axis = { title: '', size: 40, titleSize: 0, spacing: 70, fontSize: 12 };
        const config = {
          width: 640, height: 220, dpr, xAxis: axis, yAxis: axis,
          series: [{ color: '#005adc', width: 2 }],
          operations: [
            { kind: 'data', x: Array.from({ length: 13 }, (_, i) => start + 300 * i),
              series: [[18, 19, 21, 20, 22, 24, 23, 25, 24, 23, 22, 21, 20]] },
            { kind: 'view', x: [start + 420, start + 2220], y: null },
            { kind: 'view', x: null, y: null },
            { kind: 'resize', width: 400, height: 220 },
          ],
        };
        function xGrid(layout, origin = start) {
          return {
            plotWidth: layout.plot.width / dpr,
            values: layout.x_ticks.map(tick => tick.value - origin),
          };
        }
        function upstreamGrids(config, origin = start) {
          const oracle = prepareUpstream(config, { time: true });
          oracle.create();
          try {
            return config.operations.map((_, index) => {
              oracle.apply(index);
              return xGrid(oracle.snapshot(), origin);
            });
          } finally {
            oracle.destroy();
          }
        }
        const upstream = upstreamGrids(config).map(grid => grid.values);
        const thresholdConfig = {
          ...config, width: 503, xAxis: { ...axis, spacing: 60 }, yAxis: { ...axis, spacing: 60 },
          operations: [
            { kind: 'data', x: [start, start + 6600], series: [[1, 2]] },
            { kind: 'resize', width: 504, height: 220 },
            { kind: 'resize', width: 505, height: 220 },
          ],
        };
        const upstreamThreshold = upstreamGrids(thresholdConfig);
        const fractionalConfig = {
          ...thresholdConfig, width: 344.1,
          operations: [
            { kind: 'data', x: [0, 280.1], series: [[1, 2]] },
            // The immediately smaller binary64 chart width.
            { kind: 'resize', width: 344.09999999999997, height: 220 },
          ],
        };
        const upstreamFractional = upstreamGrids(fractionalConfig, 0);

        const rows = [];
        for (const target of ['js', 'wasm-gc']) {
          const renderer = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          function render(config) {
            renderer.prepare(config, canvas);
            renderer.create();
            return config.operations.map((_, index) => {
              renderer.apply(index);
              renderer.draw();
              const context = canvas.getContext('2d');
              const layout = renderer.layout();
              const gridY = Math.ceil(layout.plot.top + 2 * dpr);
              return {
                layout,
                sample: renderer.sampleAt(6),
                gridRow: context.getImageData(0, gridY, canvas.width, 1).data,
              };
            });
          }
          function boundaryLayout({ min, max, spacing, width }, enabled) {
            renderer.prepare({
              ...config, width, xAxis: { ...axis, spacing }, utcTimeTicks: enabled,
              operations: [{ kind: 'data', x: [min, max], series: [[1, 2]] }],
            }, canvas);
            renderer.create();
            renderer.apply(0);
            const layout = renderer.layout();
            return {
              ...xGrid(layout, 0),
              labels: layout.x_ticks.map(tick => tick.label),
              positions: layout.x_ticks.map(tick => tick.position / dpr),
            };
          }
          try {
            const opted = render({ ...config, utcTimeTicks: true });
            const gridOff = render({
              ...config, utcTimeTicks: true, xAxis: { ...axis, grid: { show: false } },
            });
            const legacy = render({ ...config, xLabelFormat: 'utcUnixSeconds' });
            rows.push({
              target,
              upstream,
              upstreamThreshold,
              threshold: render({ ...thresholdConfig, utcTimeTicks: true }).map(({ layout }) => xGrid(layout)),
              upstreamFractional,
              fractional: render({ ...fractionalConfig, utcTimeTicks: true }).map(({ layout }) => ({
                ...xGrid(layout, 0),
                labels: layout.x_ticks.map(tick => tick.label),
                positions: layout.x_ticks.map(tick => tick.position / dpr),
              })),
              boundaries: spacingCases.map(probe => ({
                actual: boundaryLayout(probe, true),
                numeric: probe.fits ? null : boundaryLayout(probe, false),
              })),
              stages: opted.map(({ layout, sample, gridRow }, i) => {
                const { x_ticks: ticks, ...geometry } = layout;
                const { x_ticks: previous, ...legacyGeometry } = legacy[i].layout;
                const changedColumns = [];
                for (let x = 0; x < gridRow.length / 4; x++) {
                  if (gridRow[4 * x] !== gridOff[i].gridRow[4 * x]) changedColumns.push(x);
                }
                return {
                  values: ticks.map(tick => tick.value - start),
                  previous: previous.map(tick => tick.value - start),
                  labels: ticks.map(tick => tick.label),
                  plotWidth: layout.plot.width / dpr,
                  sameGeometry: JSON.stringify(geometry) === JSON.stringify(legacyGeometry),
                  sample,
                  gridAtEveryTick: ticks.every(tick =>
                    changedColumns.some(x => Math.abs(x + 0.5 - tick.position) <= dpr)),
                  gridOnlyAtTicks: changedColumns.every(x =>
                    ticks.some(tick => Math.abs(x + 0.5 - tick.position) <= dpr)),
                };
              }),
            });
          } finally {
            renderer.destroy();
          }
        }
        return rows;
      }, { dpr, spacingCases });

      const expected = [
        [0, 600, 1200, 1800, 2400, 3000, 3600], [600, 900, 1200, 1500, 1800, 2100],
        [0, 600, 1200, 1800, 2400, 3000, 3600], [0, 900, 1800, 2700, 3600],
      ];
      const legacy = [
        [400, 900, 1400, 1900, 2400, 2900, 3400], [650, 900, 1150, 1400, 1650, 1900, 2150],
        [400, 900, 1400, 1900, 2400, 2900, 3400], [400, 1400, 2400, 3400],
      ];
      const thresholdExpected = [
        { plotWidth: 439, values: [0, 1800, 3600, 5400] },
        { plotWidth: 440, values: [0, 900, 1800, 2700, 3600, 4500, 5400, 6300] },
        { plotWidth: 441, values: [0, 900, 1800, 2700, 3600, 4500, 5400, 6300] },
      ];
      for (const { target, upstream, upstreamThreshold, threshold, upstreamFractional, fractional,
        boundaries, stages } of rows) {
        assert.deepEqual(upstream, expected);
        assert.deepEqual(upstreamThreshold, thresholdExpected, `upstream spacing threshold at DPR ${dpr}`);
        assert.deepEqual(threshold, upstreamThreshold, `${target} spacing threshold at DPR ${dpr}`);
        // Upstream rounds its reported bounding box and selects a 300-second
        // step at both widths, so only epoch zero lies in the visible range.
        assert.deepEqual(upstreamFractional, [
          { plotWidth: 280, values: [0] }, { plotWidth: 280, values: [0] },
        ], `upstream fractional threshold at DPR ${dpr}`);
        const [exact, below] = fractional;
        assert.deepEqual(exact, {
          plotWidth: 280.1,
          values: [0, 60, 120, 180, 240],
          labels: ['00:00:00', '00:01:00', '00:02:00', '00:03:00', '00:04:00'],
          positions: [52, 112, 172, 232, 292],
        }, `${target} exact fractional threshold at DPR ${dpr}`);
        assert.equal(below.plotWidth, 280.09999999999997);
        assert.deepEqual(below.values, [0, 100, 200]);
        assert.deepEqual(below.labels, ['0', '100', '200']);
        for (const [i, probe] of spacingCases.entries()) {
          const { actual, numeric } = boundaries[i];
          const { min, max, spacing, width, plotWidth, fits } = probe;
          const context = `${target} DPR ${dpr}, range [${min}, ${max}], spacing ${spacing}, width ${width}`;
          assert.equal(actual.plotWidth, plotWidth, context);
          if (fits) {
            const expected = [];
            const first = (Math.ceil(min / 60) || 0) * 60;
            for (let tick = first; tick <= max; tick += 60) expected.push(tick);
            assert.deepEqual(actual.values, expected, context);
            assert.deepEqual(actual.labels, expected.map(tick =>
              new Date(tick * 1000).toISOString().slice(11, 19)), context);
          } else {
            assert.deepEqual(actual, numeric, context);
          }
          if (min === 8.7 && max === 199.2 && spacing === 64) {
            if (width === 267.2) {
              const [a, b, c] = actual.positions;
              assert.deepEqual(actual.values, [60, 120, 180], context);
              assert.deepEqual([b - a, c - b], [64, 64], context);
            } else if (width === adjacentWidth(267.2, -1n)) {
              assert.deepEqual(actual.values, [100], context);
              assert.deepEqual(actual.labels, ['100'], context);
            }
          }
        }
        for (const [i, stage] of stages.entries()) {
          assert.deepEqual(stage.values, expected[i]);
          assert.deepEqual(stage.previous, legacy[i]);
          assert.equal(stage.plotWidth, i === 3 ? 336 : 576);
          assert.deepEqual(stage.labels, expected[i].map(offset =>
            new Date((1736931600 + offset) * 1000).toISOString().slice(11, 19)));
          assert.deepEqual(stage.sample, [1736933400, [23]]);
          assert.ok(stage.sameGeometry && stage.gridAtEveryTick && stage.gridOnlyAtTicks,
            `${target} at DPR ${dpr}, stage ${i}: ${JSON.stringify(stage)}`);
        }
        console.log(`PASS ${target} at DPR ${dpr}: UTC oracle ticks, grid pixels, labels, geometry, sample and ${spacingCases.length} spacing probes`);
      }
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server?.close();
}
