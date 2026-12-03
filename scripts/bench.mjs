import assert from 'node:assert/strict';

export const benchSettings = {
  points: [1000, 10000], warmups: 5, samples: 30,
  phases: {
    setData: 'alternate full-domain datasets',
    setXRange: 'alternate equal-width windows on a fixed dataset',
  },
  intervals: {
    apiCall: 'through synchronous setter return; upstream includes its batch draw',
    frameReady: 'through redraw and one explicit 1x1 getImageData at a fixed CSS coordinate',
  },
  redraw: 'one public draw() or one upstream batch commit per update',
};

export function benchmarkWorkload(points) {
  const x = Array.from({ length: points }, (_, i) => i);
  const values = x.map(i => 10 + 3 * Math.sin(i / 32) + 0.7 * Math.cos(i / 8));
  return {
    datasets: [
      [x, values],
      [x.map(i => i + 37.25), values.map((value, i) => value + 2 + Math.sin(i / 15))],
    ],
    windows: [
      { min: points / 10, max: points * 6 / 10 },
      { min: points * 4 / 10, max: points * 9 / 10 },
    ],
  };
}

export function benchmarkResult({ target, dpr, points }, { setData, setXRange }) {
  function summarize(values) {
    assert.equal(values.length, benchSettings.samples);
    assert.ok(values.every(value => Number.isFinite(value) && value >= 0));
    const sorted = values.toSorted((a, b) => a - b);
    const middle = sorted.length / 2;
    return { median: (sorted[middle - 1] + sorted[middle]) / 2, p95: sorted[Math.ceil(0.95 * sorted.length) - 1] };
  }
  function phase({ apiCall, frameReady }) {
    const api = summarize(apiCall);
    const frame = summarize(frameReady);
    assert.ok(apiCall.every((value, i) => value <= frameReady[i]));
    return { apiCall: api, frameReady: frame };
  }
  return { target, dpr, points, unit: 'ms', setData: phase(setData), setXRange: phase(setXRange) };
}

async function measureRuntime({ target, dpr, width, height, warmups, samples, datasets, windows }) {
  const { loadFont, loadRenderer } = await import('/demo/renderer.js');
  await document.fonts.load('12px Cousine');
  await document.fonts.ready;
  if (devicePixelRatio !== dpr) throw new Error('Unexpected browser DPR');
  const upstream = target === 'upstream';
  const font = upstream ? null : await loadFont();
  const plotColor = '#005adc';
  const config = {
    width, height, dpr,
    xAxis: { title: 'Time', size: 28, titleSize: 24, spacing: 50, fontSize: 12 },
    yAxis: { title: 'Value', size: 56, titleSize: 24, spacing: 30, fontSize: 12 },
    series: [{ color: plotColor, width: 2 }],
    operations: [],
  };
  const axis = ({ title, size, titleSize, spacing, fontSize }, side) => ({
    side, label: title, size, labelSize: titleSize, space: spacing,
    font: `${fontSize}px Cousine`, labelFont: `${fontSize}px Cousine`, gap: 4, labelGap: 4,
    grid: { stroke: '#e9e9e9', width: 1 }, ticks: { stroke: '#aaaaaa', width: 1, size: 5 },
  });
  const yRange = (min, max) => uPlot.rangeNum(min, max, 0.1, true);
  const options = {
    width, height, padding: [12, 12, 12, 12], pxAlign: 0,
    cursor: { show: false }, legend: { show: false }, select: { show: false },
    scales: { x: { time: false }, y: { range: (_chart, min, max) => yRange(min, max) } },
    axes: [axis(config.xAxis, 2), axis(config.yAxis, 3)],
    series: [{}, { stroke: plotColor, width: 2, points: { show: false }, pxAlign: 0 }],
  };

  async function measure(phase) {
    const canvas = document.createElement('canvas');
    let chart;
    let renderer;
    const check = (condition, message) => {
      if (!condition) throw new Error(`${target}/DPR${dpr}/${datasets[0][0].length}/${phase}: ${message}`);
    };
    try {
      if (upstream) {
        chart = new uPlot(options, datasets[0], document.querySelector('#upstream'));
        await Promise.resolve(); // Let the constructor's queued initial draw finish.
      } else {
        document.body.append(canvas);
        renderer = await loadRenderer(target, font);
        renderer.prepare(config, canvas);
        renderer.create();
      }
      const context = chart ? chart.ctx : canvas.getContext('2d');
      const series = datasets.map(([, y]) => [y]);
      // uPlot batches commit the setter's scheduled draw synchronously.
      const updateData = chart ? datasets.map(data => () => chart.batch(() => chart.setData(data, true))) :
        datasets.map(([x], i) => () => {
          check(renderer.setData(x, series[i]) === true, 'setData rejected the dataset');
        });
      const updateView = chart ? windows.map(range => () => chart.batch(() => chart.setScale('x', range))) :
        windows.map(({ min, max }) => () => {
          check(renderer.setXRange(min, max) === true, 'setXRange rejected the window');
        });
      const update = phase === 'setData' ? updateData : updateView;
      // Initialize to variant 0, so the first warmup is a real transition.
      if (!chart) updateData[0]();
      if (phase === 'setXRange') updateView[0]();
      renderer?.draw();

      const elapsed = { apiCall: [], frameReady: [] };
      let variant = 0;
      for (let i = 0; i < warmups + samples; i++) {
        variant = 1 - variant;
        const operation = update[variant];
        const start = performance.now();
        operation();
        const apiCall = performance.now() - start;
        renderer?.draw();
        context.getImageData(200 * dpr, 100 * dpr, 1, 1);
        const frameReady = performance.now() - start;
        if (i >= warmups) {
          elapsed.apiCall.push(apiCall);
          elapsed.frameReady.push(frameReady);
        }
      }

      // Start with the final measured state. Exercise the other variant and
      // return to this one, checking both directions after all timing reads.
      function verify(index) {
        const [x, y] = datasets[phase === 'setData' ? index : 0];
        const { min, max } = phase === 'setData' ? { min: x[0], max: x.at(-1) } : windows[index];
        const first = x.findIndex(value => value >= min);
        const last = x.findLastIndex(value => value <= max);
        check(first >= 0 && last > first, 'window has fewer than two visible samples');
        const visible = y.slice(first, last + 1);
        const [yMin, yMax] = yRange(Math.min(...visible), Math.max(...visible));
        const layout = renderer?.layout();
        const xScale = chart?.scales.x ?? layout.x_range;
        const yScale = chart?.scales.y ?? layout.y_range;
        const close = (actual, expected) => Math.abs(actual - expected) <= 1e-9;
        check(close(xScale.min, min) && close(xScale.max, max), 'X range did not update');
        check(close(yScale.min, yMin) && close(yScale.max, yMax), 'Auto Y range did not update');
        const plot = chart?.bbox ?? layout.plot;
        if (chart) {
          const [pickedFirst, pickedLast] = chart.series[0].idxs;
          check(pickedFirst === first && pickedLast === last, 'wrong visible uPlot picks');
        } else {
          const left = renderer.nearestXSample(0);
          const right = renderer.nearestXSample(plot.width / dpr);
          check(left?.[0] === first && left[1] === x[first] &&
            right?.[0] === last && right[1] === x[last], 'wrong visible renderer picks');
        }
        for (const row of [0, first, (first + last) >> 1, last, x.length - 1]) {
          const [actualX, actualY] = chart ? [chart.data[0][row], chart.data[1][row]] :
            renderer.sampleAt(row) ?? [];
          check(actualX === x[row] && close(chart ? actualY : actualY?.[0], y[row]), 'wrong sample values');
        }

        // Compare plotted series ink so changing only tick labels cannot pass.
        const pixels = context.getImageData(plot.left, plot.top, plot.width, plot.height).data;
        const ink = new Uint8Array(pixels.length / 4);
        for (let i = 0; i < ink.length; i++) {
          const offset = i * 4;
          ink[i] = pixels[offset + 3] >= 128 && pixels[offset + 2] - pixels[offset] > 80;
        }
        check(ink.some(value => value === 1), 'no visible series ink');
        return ink;
      }
      const before = verify(variant);
      update[1 - variant]();
      renderer?.draw();
      const changed = verify(1 - variant);
      check(before.some((value, i) => value !== changed[i]), 'visible series did not change');
      update[variant]();
      renderer?.draw();
      const restored = verify(variant);
      check(changed.some((value, i) => value !== restored[i]), 'reverse update did not change the visible series');
      return elapsed;
    } finally {
      chart?.destroy();
      renderer?.destroy();
      canvas.remove();
    }
  }

  return { setData: await measure('setData'), setXRange: await measure('setXRange') };
}

export async function bench(browser, url, environment, targets) {
  console.log(JSON.stringify({ ...environment, ...benchSettings }));
  const { width, height, dprs } = environment;
  for (const dpr of dprs) {
    for (const points of benchSettings.points) {
      const workload = benchmarkWorkload(points);
      for (const target of ['upstream', ...targets]) {
        const page = await browser.newPage({ deviceScaleFactor: dpr });
        try {
          await page.goto(url + '/scripts/oracle.html');
          const key = { target, dpr, points };
          const timings = await page.evaluate(measureRuntime, {
            ...key, ...workload, width, height,
            warmups: benchSettings.warmups, samples: benchSettings.samples,
          });
          console.log(JSON.stringify(benchmarkResult(key, timings)));
        } finally {
          await page.close();
        }
      }
    }
  }
}
