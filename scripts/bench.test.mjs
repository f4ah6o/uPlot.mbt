import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bench, benchmarkResult, benchmarkWorkload } from './bench.mjs';

test('both point counts have two distinct full datasets and two populated view windows', () => {
  for (const points of [1000, 10000]) {
    const workload = benchmarkWorkload(points);
    assert.deepEqual(workload, benchmarkWorkload(points));
    const { datasets, windows } = workload;
    const [[x, y], [nextX, nextY]] = datasets;
    for (const [xs, ys] of datasets) {
      assert.equal(xs.length, points);
      assert.equal(ys.length, points);
      assert.ok(xs.every((value, i) => Number.isFinite(value) && (i === 0 || value > xs[i - 1])));
      assert.ok(ys.every(Number.isFinite));
    }
    assert.ok(nextX.every((value, i) => value !== x[i]));
    assert.ok(nextY.every((value, i) => value !== y[i]));
    assert.ok(new Set(nextY.map((value, i) => value - y[i])).size > 1);
    assert.equal(windows.length, 2);
    assert.ok(windows[0].min < windows[1].min && windows[0].max < windows[1].max);
    for (const { min, max } of windows) {
      assert.ok(min > x[0] && max < x.at(-1));
      assert.equal(x.filter(value => value >= min && value <= max).length, points / 2 + 1);
    }
  }
});

test('bench emits one environment record and an exact result for each target, DPR and point count', async t => {
  const log = t.mock.method(console, 'log', () => {});
  const durations = Array.from({ length: 30 }, (_, i) => 30 - i);
  const scale = factor => durations.map(value => value * factor);
  const setData = { apiCall: scale(1), frameReady: scale(2) };
  const setXRange = { apiCall: scale(3), frameReady: scale(4) };
  const environment = { width: 640, height: 360, dprs: [1, 2], chromium: 'pinned' };
  let closed = 0;
  const browser = {
    async newPage({ deviceScaleFactor }) {
      return {
        async goto(url) { assert.equal(url, 'http://oracle/scripts/oracle.html'); },
        async evaluate(_measure, args) {
          assert.equal(args.dpr, deviceScaleFactor);
          assert.deepEqual(args.datasets, benchmarkWorkload(args.points).datasets);
          assert.deepEqual(args.windows, benchmarkWorkload(args.points).windows);
          assert.equal(args.width, 640);
          assert.equal(args.height, 360);
          assert.equal(args.warmups, 5);
          assert.equal(args.samples, 30);
          return { setData, setXRange };
        },
        async close() { closed++; },
      };
    },
  };
  await bench(browser, 'http://oracle', environment, ['js', 'wasm-gc']);
  const records = log.mock.calls.map(({ arguments: args }) => {
    assert.equal(args.length, 1);
    return JSON.parse(args[0]);
  });
  assert.deepEqual(records, [{
    ...environment, points: [1000, 10000], warmups: 5, samples: 30,
    phases: {
      setData: 'alternate full-domain datasets',
      setXRange: 'alternate equal-width windows on a fixed dataset',
    },
    intervals: {
      apiCall: 'through synchronous setter return; upstream includes its batch draw',
      frameReady: 'through redraw and one explicit 1x1 getImageData at a fixed CSS coordinate',
    },
    redraw: 'one public draw() or one upstream batch commit per update',
  }, ...[1, 2].flatMap(dpr => [1000, 10000].flatMap(points =>
    ['upstream', 'js', 'wasm-gc'].map(target => ({
      target, dpr, points, unit: 'ms',
      setData: { apiCall: { median: 15.5, p95: 29 }, frameReady: { median: 31, p95: 58 } },
      setXRange: { apiCall: { median: 46.5, p95: 87 }, frameReady: { median: 62, p95: 116 } },
    }))))]);
  assert.equal(closed, 12);
  const key = { target: 'js', dpr: 1, points: 1000 };
  assert.throws(() => benchmarkResult(key, { setData: { ...setData, apiCall: [] }, setXRange }));
  assert.throws(() => benchmarkResult(key, { setData: { apiCall: scale(2), frameReady: scale(1) }, setXRange }));
});
