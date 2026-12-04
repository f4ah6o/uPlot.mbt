import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const dprs = [1, 1.25, 2];
const targets = ['js', 'wasm-gc'];
const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12,
  grid: { show: false }, ticks: { show: false } };
const xView = [-128, 128], yView = [-10, 10];
const white = [255, 255, 255, 255], red = [255, 0, 0, 255], blue = [0, 0, 255, 255];
const overlay = { color: '#0000ff', width: 0, points: { show: true } };
const reference = { color: '#ff0000', width: 2 };
const heroX = [-96, -37, 11, 59, 96];
const heroRows = [[-6, -6, 2, -6, -6], [2, 2, 2, 2, 2]];
const styles = ['linear', 'stepAfter', 'stepBefore'];

function config(dpr, series, x, rows) {
  return { width: 320, height: 192, dpr, xAxis: axis, yAxis: axis, series, operations: [
    { kind: 'data', x, series: rows }, { kind: 'view', x: xView, y: yView },
  ] };
}

function cases(dpr) {
  const hero = style => config(dpr, [reference, style], heroX, heroRows);
  const sample = (style, x, y) => config(dpr, [style], x, [y]);
  const off = { color: overlay.color, width: 0 };
  const blank = { ...off, color: '#0000ff00', width: .5 };
  const result = {
    hero: hero(overlay),
    connected: hero({ ...overlay, width: 2 }),
    alpha: hero({ ...overlay, color: '#0000ff77' }),
    off: hero(off),
    pointsHidden: hero({ ...off, points: { show: false } }),
    reference: hero(blank),
    singleton: sample(off, [11], [2]),
    singletonPoints: sample(overlay, [11], [2]),
    singletonPositive: sample({ ...off, width: 2 }, [11], [2]),
    isolated: sample({ ...off, showIsolatedPoints: true }, [-40, 11, 60], [null, 2, null]),
    isolatedPositive: sample({ ...off, width: 2, showIsolatedPoints: true }, [-40, 11, 60], [null, 2, null]),
    isolatedOff: sample(off, [-40, 11, 60], [null, 2, null]),
  };
  for (const pathStyle of styles) {
    const filled = { ...overlay, color: '#0000ff77', fill: reference.color, pathStyle };
    result[pathStyle] = sample(filled, [-80, 0, 80], [2, 8, 8]);
    result[pathStyle + 'Positive'] = sample({ ...filled, width: 2 }, [-80, 0, 80], [2, 8, 8]);
  }
  for (const y of [-10, 0, 10]) {
    const width = .5 / dpr;
    result['horizontal' + y] = sample({ ...off, color: '#0000ff77' }, [-96, 96], [y, y]);
    result['horizontalControl' + y] = sample({ ...off, color: '#0000ff77', width }, [-96, 96], [y, y]);
    result['horizontalBlank' + y] = sample({ ...blank, width }, [-96, 96], [y, y]);
  }
  return result;
}

function checkFrames(frames, dpr, target) {
  const label = (description) => `${target} DPR ${dpr}: ${description}`;
  const pixel = (name, x, y, dx = 0, dy = 0) => {
    const { width, data, layout: { plot, x_range, y_range } } = frames[name];
    const px = Math.floor(plot.left + (x - x_range.min) / (x_range.max - x_range.min) * plot.width + dx * dpr);
    const py = Math.floor(plot.top + (y_range.max - y) / (y_range.max - y_range.min) * plot.height + dy * dpr);
    const offset = (py * width + px) * 4;
    return Array.from(data.subarray(offset, offset + 4));
  };
  for (const x of heroX) assert.deepEqual(pixel('hero', x, 2), blue, label(`observed X ${x}`));
  assert.deepEqual(pixel('hero', -37, 2, 0, -2), blue, label('circle above its center'));
  assert.deepEqual(pixel('hero', -37, 2, 3, -3), white, label('outside the circle'));
  for (const x of [-64, -13, 35, 77]) {
    assert.deepEqual(pixel('hero', x, 2), white, label(`unsampled connector at X=${x}`));
    assert.deepEqual(pixel('connected', x, 2), blue, label(`positive-width connector at X=${x}`));
  }
  assert.deepEqual(pixel('hero', -64, -6), red, label('positive-width reference'));
  assert.deepEqual(pixel('alpha', -37, 2), [136, 136, 255, 255], label('one marker over white'));
  assert.deepEqual(pixel('alpha', 11, 2), [136, 0, 119, 255], label('one marker over the red reference'));
  assert.deepEqual(frames.hero.layout, frames.connected.layout, label('invisible path geometry and domains'));
  assert.deepEqual(frames.off.data, frames.reference.data, label('zero width with omitted points'));
  assert.deepEqual(frames.pointsHidden.data, frames.off.data, label('zero width with points off'));
  for (const pathStyle of styles) {
    assert.deepEqual(frames[pathStyle].layout, frames[pathStyle + 'Positive'].layout, label(pathStyle));
    assert.deepEqual(pixel(pathStyle, -40, 1), red, label(`${pathStyle} fill retained`));
    assert.deepEqual(pixel(pathStyle, -40, 4), pathStyle === 'stepAfter' ? white : red,
      label(`${pathStyle} held fill below Y=5`));
    assert.deepEqual(pixel(pathStyle, -40, 6), pathStyle === 'stepBefore' ? red : white,
      label(`${pathStyle} held fill above Y=5`));
    assert.deepEqual(pixel(pathStyle, 0, 8, .75, 1), [136, 0, 119, 255], label(`${pathStyle} marker over fill`));
    assert.equal(pixel(pathStyle, 40, 8)[0], 255, label(`${pathStyle} fill edge without connecting stroke`));
    assert.ok(pixel(pathStyle + 'Positive', 40, 8)[0] < 255, label(`${pathStyle} positive connecting stroke`));
  }
  assert.deepEqual(frames.singleton.data, frames.singletonPositive.data, label('singleton bytes'));
  assert.deepEqual(frames.singleton.data, frames.singletonPoints.data, label('singleton with points'));
  assert.deepEqual(pixel('singleton', 11, 2), blue, label('singleton fallback'));
  assert.deepEqual(frames.isolated.data, frames.isolatedPositive.data, label('isolated point bytes'));
  assert.deepEqual(pixel('isolated', 11, 2), blue, label('isolated point on'));
  assert.deepEqual(pixel('isolatedOff', 11, 2), white, label('isolated point off'));
  for (const y of [-10, 0, 10]) {
    const blank = frames['horizontalBlank' + y].data;
    assert.deepEqual(frames['horizontal' + y].data, blank, label(`zero stroke at Y=${y}`));
    assert.notDeepEqual(frames['horizontalControl' + y].data, blank, label(`recovered thin stroke at Y=${y}`));
  }
}

export function checkNativeZeroWidth(executable) {
  const dir = mkdtempSync(join(process.cwd(), '.zero-width-native-'));
  const input = join(dir, 'case.json');
  try {
    for (const dpr of dprs) {
      const frames = Object.entries(cases(dpr)).map(([name, value]) => {
        writeFileSync(input, JSON.stringify(value));
        execFileSync(executable, [input, dir]);
        const layout = JSON.parse(readFileSync(join(dir, 'layout.json'))).at(-1);
        return [name, { ...PNG.sync.read(readFileSync(join(dir, '1.png'))), layout }];
      });
      checkFrames(Object.fromEntries(frames), dpr, 'Native');
    }
    const output = join(dir, 'rejected');
    mkdirSync(output);
    writeFileSync(input, JSON.stringify(config(1, [{ ...overlay, pathStyle: 'bars', barWidthX: 1 }], [0, 2], [[1, 2]])));
    const rejected = spawnSync(executable, [input, output], { encoding: 'utf8' });
    assert.ifError(rejected.error);
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, /InvalidSeries/);
    assert.deepEqual(readdirSync(output), [], 'bar preflight writes no output');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('PASS Native zero-width strokes at DPR 1, 1.25 and 2');
}

export async function checkBrowserZeroWidth(browser, url) {
  for (const dpr of dprs) {
    const page = await browser.newPage({ deviceScaleFactor: dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const configs = cases(dpr);
      await page.evaluate(async base => {
        const [{ x, series }, view] = base.operations;
        const expect = (condition, label) => { if (!condition) throw new Error(label); };
        const equal = (a, b) => a.every((v, i) => v === b[i]);
        const pinned = new uPlot({
          width: base.width, height: base.height, pxAlign: 0, cursor: { show: false }, legend: { show: false },
          axes: [base.xAxis, base.yAxis],
          scales: { x: { time: false, range: view.x }, y: { range: view.y } },
          series: [{}, { stroke: '#ff0000', width: 2, points: { show: false } },
            { stroke: null, width: 0, points: { show: true, size: 6, width: 0, fill: '#0000ff' } }],
        }, [x, ...series], document.querySelector('#upstream'));
        try {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const rgb = (x, y) => Array.from(pinned.ctx.getImageData(
            Math.floor(pinned.valToPos(x, 'x', true)), Math.floor(pinned.valToPos(y, 'y', true)), 1, 1).data);
          expect(x.every(x => equal(rgb(x, 2), [0, 0, 255, 255])), 'pinned upstream observations');
          expect(rgb(-64, 2)[3] === 0 && equal(rgb(-64, -6), [255, 0, 0, 255]), 'pinned upstream connector and reference');
        } finally {
          pinned.destroy();
        }
      }, configs.hero);
      const captures = await page.evaluate(async ({ targets, configs }) => {
        const { loadRenderer, loadFont } = await import('/demo/renderer.js');
        const font = await loadFont();
        const base = configs.hero;
        const [{ x, series }] = base.operations;
        const expect = (condition, label) => { if (!condition) throw new Error(label); };
        const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const result = [];
        for (const target of targets) {
          const r = await loadRenderer(target, font);
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          const png = () => canvas.toDataURL();
          const read = () => ({ ranges: r.viewRanges(), nearest: r.nearestXSample(r.xValToPos(13)),
            raw: x.map((_, i) => r.sampleAt(i)) });
          const prepare = value => {
            r.prepare(value, canvas);
            r.create();
            value.operations.forEach((_, i) => r.apply(i));
          };
          const draw = () => { r.draw(); return png(); };
          try {
            result.push(Object.fromEntries(Object.entries(configs).map(([name, value]) => {
              prepare(value);
              return [name, { png: draw().split(',')[1], layout: r.layout() }];
            })));
            prepare(configs.connected);
            const reads = read();
            prepare(base);
            expect(equal(read(), reads) && equal(r.sampleAt(2), [11, [2, 2]]) && equal(reads.nearest, [2, 11]),
              `${target}: ranges, nearest and raw observations`);
            const active = draw(), layout = r.layout();
            const borrowed = document.createElement('canvas');
            const other = borrowed.getContext('2d');
            other.fillStyle = 'lime';
            other.fillRect(0, 0, 300, 150);
            const ownSize = () => [canvas.width, canvas.height, canvas.style.width, canvas.style.height];
            const size = ownSize(), borrowedPng = borrowed.toDataURL();
            const line = base.series[1];
            const invalid = [undefined, null, '0', false, NaN, Infinity, -Infinity].map(width => ({
              ...base, series: [base.series[0], { ...line, width }],
            }));
            const bar = { ...line, pathStyle: 'bars', barWidthX: 1 };
            for (const width of [0, -1, 256 / base.dpr + 1]) {
              invalid.push({ ...base, series: [{ ...bar, width }], operations: [] });
            }
            for (const config of invalid) {
              let rejected = false;
              try { r.prepare(config, borrowed); } catch { rejected = true; }
              expect(rejected && equal(ownSize(), size) && borrowed.width === 300 && borrowed.height === 150 &&
                borrowed.toDataURL() === borrowedPng && png() === active && equal(r.layout(), layout),
              `${target}: rejected width preserves canvases and active layout`);
            }
            r.create();
            base.operations.forEach((_, i) => r.apply(i));
            expect(draw() === active, `${target}: rejected width preserves prepared zero-width chart`);

            expect(r.setSize(360, 208) && r.setView([-75, 75], [-8, 8]), `${target}: resize and zoom`);
            const ranges = r.viewRanges();
            expect(r.setData(x, series, { preserveView: true }) && equal(r.viewRanges(), ranges),
              `${target}: replacement preserves zoom`);
            const { plot } = r.layout();
            const at = (x, y) => Array.from(ctx.getImageData(Math.floor(plot.left + (x + 75) / 150 * plot.width),
              Math.floor(plot.top + (8 - y) / 16 * plot.height), 1, 1).data);
            const resized = draw();
            expect(equal(at(-37, 2), [0, 0, 255, 255]) && equal(at(-60, 2), [255, 255, 255, 255]),
              `${target}: resized marker and gap`);
            expect(r.setSeriesVisible(1, false), `${target}: hide overlay`);
            draw();
            expect(equal(at(-37, 2), [255, 255, 255, 255]) && equal(at(-60, -6), [255, 0, 0, 255]),
              `${target}: reference remains when overlay is hidden`);
            expect(r.setSeriesVisible(1, true) && draw() === resized, `${target}: show overlay again`);
          } finally {
            r.destroy();
          }
        }
        return result;
      }, { targets, configs });
      for (const [index, capture] of captures.entries()) {
        const frames = Object.entries(capture).map(([name, { png, layout }]) =>
          [name, { ...PNG.sync.read(Buffer.from(png, 'base64')), layout }]);
        checkFrames(Object.fromEntries(frames), dpr, targets[index]);
      }
    } finally {
      await page.close();
    }
  }
  console.log('PASS pinned upstream, JS and WasmGC zero-width strokes at DPR 1, 1.25 and 2');
}
