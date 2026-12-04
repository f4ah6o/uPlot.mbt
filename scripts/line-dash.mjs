import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const axis = { show: false, title: '', size: 28, titleSize: 0, spacing: 40, fontSize: 12 };
const dash = [6, 4];
const boundaryWidths = dpr => dpr === 2 ? [0.25] : [0.5, 0.75];
const normal = { color: '#222222', width: 2 };
const config = (dpr, parameters, series) => {
  const { x, rows, range, width = 124, height = 124 } = parameters;
  return {
    width, height, dpr, xAxis: axis, yAxis: axis, series,
    operations: [{ kind: 'data', x, series: rows }, { kind: 'view', x: range, y: [0, 100] }],
  };
};
const threshold = {
  width: 480, height: 240, range: [0, 6],
  x: [0, 1, 2, 3, 4, 5, 6],
  rows: [[21, 29, 32, 31, 24, 27, 30], [60, 60, 60, 60, 60, 60, 60]],
};
const corner = { range: [0, 100], x: [0, 3, 23], rows: [[76, 80, 80]] };
const gaps = { range: [0, 100], x: [-17, -7, 3, 5, 12, 14, 24],
  rows: [[60, 60, { kind: 'undefined' }, 60, null, 60, 60]] };
const long = { range: [0, 100], x: [-1000000007, 42, 101, 1e200], rows: [[60, 60, 60, -1e200]] };

function cases(dpr) {
  return {
    solid: config(dpr, threshold, [normal, normal]),
    reference: config(dpr, threshold, [normal, { ...normal, dash }]),
    corner: config(dpr, corner, [{ ...normal, dash }]),
    gap: config(dpr, gaps, [{ ...normal, dash }]),
    span: config(dpr, gaps, [{ ...normal, dash, spanGaps: true }]),
    long: config(dpr, long, [{ ...normal, dash }]),
    pointsFill: config(dpr, gaps, [{ ...normal, width: 0, points: { show: true }, fill: '#00aacc' }]),
    dashedPointsFill: config(dpr, gaps, [{ ...normal, width: 0, points: { show: true }, fill: '#00aacc', dash }]),
    ...Object.fromEntries([0, 100].flatMap(y => boundaryWidths(dpr).map(width => [
      `boundary-${y}-${width}`,
      config(dpr, { range: [0, 100], x: [0, 3, 100], rows: [[y, y, y]] },
        [{ ...normal, width, dash }]),
    ]))),
  };
}

function countRow(frame, y, from, to) {
  let ink = 0, runs = 0, last = false;
  for (let x = from; x < to; x++) {
    const i = (y * frame.width + x) * 4;
    const dark = frame.rgba[i + 3] > 128 && frame.rgba[i] < 100;
    if (dark) ink++;
    if (dark && !last) runs++;
    last = dark;
  }
  return { ink, runs };
}

function verifyFrames(frames, dpr, target) {
  const label = name => `${target} DPR ${dpr}: ${name}`;
  // Check actual, even very light, inside-half coverage. At 1.25 backing
  // pixels a dash may end between columns; probe away from the endpoints.
  for (const y of [0, 100]) {
    for (const width of boundaryWidths(dpr)) {
      const frame = frames[`boundary-${y}-${width}`];
      const p = frame.layout.plot;
      const row = y === 100 ? Math.floor(p.top) : Math.ceil(p.top + p.height) - 1;
      const pixel = x => frame.rgba[(row * frame.width + Math.floor(p.left + x * dpr)) * 4];
      for (let n = 0; n < 10; n++) {
        assert.ok(pixel(n * 10 + 2) < 255, label(`boundary ink at ${y}, ${width}, ${n}`));
        assert.equal(pixel(n * 10 + 8), 255, label(`boundary gap at ${y}, ${width}, ${n}`));
      }
    }
  }
  if (dpr === 1.25) return;
  assert.deepEqual(frames.solid.layout, frames.reference.layout, label('layout unaffected'));
  const { top, height } = frames.reference.layout.plot;
  const center = Math.round(top + height * 0.4);
  assert.deepEqual(countRow(frames.solid, center, 80 * dpr, 400 * dpr),
    { runs: 1, ink: 320 * dpr }, label('solid reference'));
  assert.deepEqual(countRow(frames.reference, center, 80 * dpr, 400 * dpr),
    { runs: 32, ink: 192 * dpr }, label('dashed reference'));
  assert.equal(frames.pointsFill.png, frames.dashedPointsFill.png, label('no change to fill or points'));
  const dark = (frame, x, y) => {
    const { left, top } = frame.layout.plot;
    return countRow(frame, Math.floor(top + y * dpr),
      Math.floor(left + x * dpr), Math.floor(left + x * dpr) + 1).ink;
  };
  for (const [x, y, expected] of [[5.5,20,0], [9.5,20,1], [16.5,20,0], [19.5,20,1]]) {
    assert.equal(dark(frames.corner, x, y), expected, label(`corner at ${x}`));
  }
  for (const [name, samples] of Object.entries({
    gap: [[1.5,0], [3.5,1], [6.5,0], [14.5,1], [20.5,0]],
    span: [[1.5,0], [3.5,1], [6.5,1], [10.5,0], [14.5,1], [20.5,0]],
    long: [[1.5,0], [3.5,1], [7.5,1], [10.5,0]],
  })) {
    for (const [x, expected] of samples) {
      assert.equal(dark(frames[name], x, 40), expected, label(`${name} at ${x}`));
    }
  }
}

export function checkNativeLineDash(executable) {
  const tmp = mkdtempSync(join(tmpdir(), 'uplot-dash-native-'));
  try {
    let n = 0;
    for (const dpr of [1, 1.25, 2]) {
      const frames = {};
      for (const [name, input] of Object.entries(cases(dpr))) {
        const dir = join(tmp, String(n++));
        mkdirSync(dir);
        const file = join(dir, 'input.json');
        writeFileSync(file, JSON.stringify(input));
        const run = spawnSync(executable, [file, dir], { encoding: 'utf8' });
        if (run.error) throw run.error;
        assert.equal(run.status, 0, run.stderr);
        const png = readFileSync(join(dir, '1.png'));
        const { data: rgba, width } = PNG.sync.read(png);
        frames[name] = { png: png.toString('base64'), rgba, width,
          layout: JSON.parse(readFileSync(join(dir, 'layout.json')))[1] };
      }
      verifyFrames(frames, dpr, 'native');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function checkBrowserLineDash(browser, url) {
  for (const dpr of [1, 1.25, 2]) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const { captures, upstream } = await page.evaluate(async ({ inputs, dpr, threshold, dash }) => {
        const { loadFont, loadRenderer } = await import('/demo/renderer.js');
        const font = await loadFont();
        const captures = {};
        for (const target of ['js', 'wasm-gc']) {
          const frames = captures[target] = {};
          for (const [name, input] of Object.entries(inputs)) {
            const renderer = await loadRenderer(target, font);
            const canvas = document.createElement('canvas');
            renderer.prepare(input, canvas);
            renderer.create();
            renderer.apply(0);
            renderer.apply(1);
            renderer.draw();
            frames[name] = { png: canvas.toDataURL(), layout: renderer.layout() };
            renderer.destroy();
          }
          const renderer = await loadRenderer(target, font);
          const badSeries = [
            { dash: undefined }, { dash: null }, { dash: [] }, { dash: [6] },
            { dash: [6, 4, 2] }, { dash: [0, 4] }, { dash: [6, Infinity] },
            { dash: ['6', 4] }, { pathStyle: 'bars', barWidthX: 1, dash },
          ];
          for (const style of badSeries) {
            let rejected = false;
            try {
              renderer.prepare({ ...inputs.corner, series: [{ color: '#222', width: 2, ...style }] },
                document.createElement('canvas'));
            } catch { rejected = true; }
            if (!rejected) throw new Error(`Invalid dash accepted (${target}): ${JSON.stringify(style)}`);
          }
          renderer.destroy();
        }
        const upstream = new uPlot({
          width: 480, height: 240, legend: { show: false }, cursor: { show: false },
          scales: { x: { time: false, range: [0, 6] }, y: { range: [0, 100] } },
          axes: [{ show: false }, { show: false }],
          series: [{}, { stroke: '#222222', width: 2, points: { show: false } },
            { stroke: '#222222', width: 2, points: { show: false }, dash }],
        }, [threshold.x, ...threshold.rows], document.getElementById('upstream'));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const reference = { png: upstream.root.querySelector('canvas').toDataURL(),
          y: Math.round(upstream.valToPos(60, 'y', true)) };
        upstream.destroy();
        return { captures, upstream: reference };
      }, { inputs: cases(dpr), dpr, threshold, dash });
      const expand = ({ png, ...rest }) => {
        const { data: rgba, width } = PNG.sync.read(Buffer.from(png.split(',')[1], 'base64'));
        return { png, rgba, width, ...rest };
      };
      // Upstream dash lengths are backing pixels; the port uses CSS pixels.
      if (dpr !== 1.25) {
        assert.deepEqual(countRow(expand(upstream), upstream.y, 80 * dpr, 400 * dpr),
          { runs: 32 * dpr, ink: 192 * dpr }, `upstream DPR ${dpr}`);
      }
      for (const [target, frames] of Object.entries(captures)) {
        verifyFrames(Object.fromEntries(Object.entries(frames).map(([k, v]) => [k, expand(v)])), dpr, target);
      }
      assert.deepEqual(captures.js, captures['wasm-gc'], `backend parity DPR ${dpr}`);
    } finally {
      await page.close();
    }
  }
}
