import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism, arch, platform, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { chromium } from 'playwright';
import { bench } from './bench.mjs';
import { rangeNum } from '../vendor/uplot/utils.mjs';
import { startServer } from './server.mjs';
import { checkBundleFiles, checkStaticBundle } from './browser-bundle.mjs';
import { checkSampleControls, fillXRange } from './demo-samples.mjs';
import { checkDragZoom } from './demo-drag.mjs';
import { checkDemoReference } from './demo-reference.mjs';
import { checkRgbaCopy } from './rgba-copy-browser.mjs';
import { checkTypedColumns } from './typed-columns-browser.mjs';
import { checkAlignedSeries } from './align-series-browser.mjs';
import { checkNearestSeriesSample } from './nearest-series-browser.mjs';
import { checkReverseY } from './reverse-y-browser.mjs';
import { checkSingletons } from './singleton-browser.mjs';
import { checkIsolatedPoints } from './isolated-points-browser.mjs';
import { checkBrowserSeriesPoints, checkNativeSeriesPoints } from './series-points.mjs';
import { checkBrowserZeroWidth, checkNativeZeroWidth } from './zero-width.mjs';
import { checkBrowserLineDash, checkNativeLineDash } from './line-dash.mjs';
import { checkLinearDuplicates } from './linear-duplicates-browser.mjs';
import { checkAutoYFromCrossingSegments } from './auto-y-crossing-browser.mjs';
import { checkLinearClipPrecision } from './linear-clip-precision-browser.mjs';
import { checkBrowserBars, checkNativeBars } from './bars.mjs';
import { checkBrowserMixedBars } from './mixed-bars-browser.mjs';
import { checkLinearFill, checkLinearFillTo } from './linear-fill-browser.mjs';
import { checkBrowserAxisGrid, checkNativeAxisGrid } from './axis-grid.mjs';
import { checkBrowserAxisBorder, checkNativeAxisBorder } from './axis-border.mjs';
import { checkBrowserHiddenAxes, checkNativeHiddenAxes } from './hidden-axes.mjs';
import { checkBrowserAxisTicks, checkNativeAxisTicks } from './axis-ticks.mjs';
import { checkConstantClip } from './constant-clip-browser.mjs';
import { checkTopBoundary } from './top-boundary-browser.mjs';
import { checkSubpixelBoundary } from './subpixel-boundary-browser.mjs';
import { checkInteriorHorizontal } from './interior-horizontal-browser.mjs';
import { checkXEdgeLabels } from './x-edge-labels-browser.mjs';
import {
  checkLiveDprOracle, checkNearestX, checkPrepareReentry, checkPreservedView, checkRawRows, checkRendererIsolation,
  checkRuntimeView, checkScriptedResizePreflight, checkSeriesVisibility, checkXPosToVal, checkYCoordinates,
} from './renderer-browser.mjs';
import {
  compareLayout, compareRange, compareSegments, decodePng, imageDifference,
  segmentPairs, verifyInk, visibleSegments,
} from './compare.mjs';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const targets = ['js', 'wasm-gc', 'native'];
const browsers = targets.slice(0, 2);
const samplePrompt = 'Use the sample buttons or move the pointer over the plot to inspect a sample.';
const vlmkit = resolve('node_modules/.bin/vlmkit');
const upstreamSha = '2cf3fca2d05ae2336f7a8a669a803db518b25690';
const fontSha = '659809eda7ec80537c26fcc286990c183a71dab0';
const expectedPath = 'fixtures/expected.json';
const chartInput = 'fixtures/charts.json';
const rangeInput = 'fixtures/range-inputs.json';
const output = 'test-results/uplot';
const manifestPath = 'manifests/oracle.json';
const nativeExecutable = resolve('_build/native/release/build/native/native.exe');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const playwrightVersion = readJson('node_modules/playwright/package.json').version;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed`);
}

function runVlmkitGate(group, gate, url, options) {
  return new Promise((ok, fail) => {
    const child = spawn(vlmkit, [group, gate, url, ...options, '--no-ledger'], { stdio: 'inherit' });
    child.once('error', fail);
    child.once('exit', status => status === 0 ? ok() : fail(new Error(`${gate} gate failed for ${url}`)));
  });
}

function writeJson(path, value) {
  const temporary = path + '.tmp';
  writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n');
  renameSync(temporary, path);
}

function manifest() {
  const metadata = readJson(manifestPath);
  assert.equal(metadata.upstream.commit, upstreamSha);
  assert.equal(metadata.font.commit, fontSha);
  assert.equal(playwrightVersion, '1.65.2');
  const pinned = {
    'vendor/uplot/LICENSE': 'https://github.com/leeoniya/uPlot/blob/' + upstreamSha + '/LICENSE',
    'vendor/uplot/uPlot.iife.min.js': 'https://github.com/leeoniya/uPlot/blob/' + upstreamSha + '/dist/uPlot.iife.min.js',
    'vendor/uplot/uPlot.min.css': 'https://github.com/leeoniya/uPlot/blob/' + upstreamSha + '/dist/uPlot.min.css',
    'vendor/uplot/utils.mjs': 'https://github.com/leeoniya/uPlot/blob/' + upstreamSha + '/src/utils.js',
    'vendor/cousine/Cousine-Regular.ttf': 'https://github.com/google/fonts/blob/' + fontSha + '/ofl/cousine/Cousine-Regular.ttf',
    'vendor/cousine/OFL.txt': 'https://github.com/google/fonts/blob/' + fontSha + '/ofl/cousine/OFL.txt',
  };
  assert.deepEqual(Object.keys(metadata.assets).sort(), Object.keys(pinned).sort());
  for (const [path, url] of Object.entries(pinned)) {
    assert.equal(metadata.assets[path].source, url);
    assert.equal(hash(path), metadata.assets[path].sha256, `SHA-256 mismatch for ${path}`);
  }
  return metadata;
}

function configurations() {
  const { cases, dprs, ...shared } = readJson(chartInput);
  assert.ok(cases.length > 0, 'no chart cases');
  assert.deepEqual(dprs, [1, 2]);
  assert.equal(shared.width, 640);
  assert.equal(shared.height, 360);
  assert.equal(new Set(cases.map(item => item.id)).size, cases.length, 'duplicate case id');
  for (const item of cases) {
    assert.match(item.id, /^[a-z0-9-]+$/);
    assert.ok(item.operations.length >= 3, `${item.id}: missing operation stages`);
    assert.deepEqual(item.operations.slice(0, 3).map(op => op.kind), ['data', 'data', 'view']);
    assert.ok(item.series.length > 0, `${item.id}: no series`);
  }
  return cases.flatMap(item => dprs.map(dpr => ({ ...shared, ...item, dpr })));
}

function build(target, options = {}) {
  run('moon', ['build', '--release', '--target', target, target === 'native' ? 'native' : 'bridge'], options);
}

async function upstreamFrame(page, config) {
  const stages = await page.evaluate(async config => {
    const { recordCanvas, prepareUpstream, whitePng } = await import('/scripts/oracle-browser.js');
    await document.fonts.load('12px Cousine');
    await document.fonts.ready;
    if (devicePixelRatio !== config.dpr) throw new Error('Unexpected browser DPR');
    const recorder = recordCanvas();
    const app = prepareUpstream(config);
    try {
      const result = [];
      for (let i = 0; i < config.operations.length; i++) {
        recorder.clear();
        if (i === 0) {
          app.create();
          await Promise.resolve();
        } else {
          app.apply(i);
        }
        result.push({
          index: i, layout: app.snapshot(), strokes: structuredClone(recorder.strokes),
          labels: structuredClone(recorder.labels), png: whitePng(app.canvas),
        });
      }
      return result;
    } finally {
      app.destroy();
      recorder.dispose();
    }
  }, config);
  return stages.map(stage => {
    const segments = visibleSegments(stage, config);
    const { strokes, ...capture } = stage;
    return { ...capture, segments };
  });
}

async function moonFrames(page, target, config, ranges) {
  return page.evaluate(async ({ target, config, ranges }) => {
    const { loadFont, loadRenderer } = await import('/demo/renderer.js');
    const renderer = await loadRenderer(target, await loadFont());
    const canvas = document.querySelector('#moon');
    renderer.prepare(config, canvas);
    renderer.create();
    const capture = () => ({
      layout: renderer.layout(),
      png: canvas.toDataURL('image/png').split(',')[1],
    });
    return {
      ranges: ranges.map(row => renderer.range(row)),
      stages: config.operations.map((op, i) => {
        if (op.kind === 'resize') {
          if (!renderer.setSize(op.width, op.height)) throw new Error('Public resize was rejected');
        } else {
          renderer.apply(i);
        }
        renderer.draw();
        const scripted = capture();
        if (config.id !== 'mixed' || i !== 1) return scripted;

        // The upstream oracle stage uses setData(next, true). Replay the same
        // values through the public API from an explicit X and Y view.
        renderer.apply(2);
        const series = op.series.map(row => row.map(value =>
          value?.kind === 'undefined' ? undefined : value));
        if (!renderer.setData(op.x, series)) throw new Error('Public data replacement was rejected');
        renderer.draw();
        const runtime = capture();
        if (JSON.stringify(runtime) !== JSON.stringify(scripted)) {
          throw new Error('Public data replacement differs from scripted apply');
        }
        return runtime;
      }),
    };
  }, { target, config, ranges });
}

function caseKey(config) {
  return `${config.id}-dpr${config.dpr}`;
}

async function demoCheck(browser, url) {
  for (const viewport of [{ width: 800, height: 600 }, { width: 375, height: 620 }]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => errors.push(request.url()));
    const upstreamRequests = [];
    page.on('request', request => {
      if (request.url().includes('/vendor/uplot/')) upstreamRequests.push(request.url());
    });
    try {
      await page.goto(url);
      const status = page.getByRole('status');
      const canvas = page.getByRole('img');
      const sample = page.locator('#sample');
      const prompt = samplePrompt;
      const image = () => canvas.evaluate(node => node.toDataURL());
      async function point(canvasX, expected) {
        const rect = await canvas.boundingBox();
        await page.mouse.move(rect.x + canvasX, rect.y + 40);
        await page.waitForFunction(text => document.querySelector('#sample').textContent === text, expected);
      }
      const update = page.getByRole('button', { name: 'Update data' });
      const target = page.getByLabel('Renderer');
      await update.waitFor();
      await page.waitForFunction(() => !document.querySelector('#data').disabled);
      assert.match(await status.innerText(), /Y 0.6 to 5.4/);
      const initial = await image();
      await point(226, 'X 1 · Measured 2 · Reference 3');
      assert.equal(await image(), initial);
      await update.evaluate(button => button.click());
      assert.equal(await sample.innerText(), prompt);
      await point(227, 'X 1 · Measured 3 · Reference 4');
      assert.notEqual(await image(), initial);
      await fillXRange(page, 0.5, 3.5);
      await page.getByRole('button', { name: 'Apply X range' }).click();
      assert.equal(await sample.innerText(), prompt);
      assert.match(await status.innerText(), /X 0.5 to 3.5/);
      const zoomed = await image();
      await point(101, 'X 1 · Measured 3 · Reference 4');
      await target.selectOption('wasm-gc');
      await page.waitForFunction(() => !document.querySelector('#target').disabled);
      assert.equal(await sample.innerText(), prompt);
      assert.equal(await image(), zoomed);
      await point(102, 'X 1 · Measured 3 · Reference 4');
      await page.getByRole('button', { name: 'Reset X range' }).click();
      assert.equal(await sample.innerText(), prompt);
      assert.match(await status.innerText(), /X 0 to 4/);
      assert.notEqual(await image(), zoomed);
      if (viewport.width === 375) {
        assert.ok(await canvas.evaluate(node => {
          const scrollport = node.closest('.chart');
          return scrollport.scrollWidth > scrollport.clientWidth;
        }));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
        await point(226, 'X 1 · Measured 3 · Reference 4');
        await canvas.evaluate(node => { node.closest('.chart').scrollLeft = 200; });
        await page.waitForFunction(text => document.querySelector('#sample').textContent === text, prompt);
      }
      const updated = await image();
      await point(360, 'X 2 · Measured gap (null) · Reference 4');
      await page.mouse.move(1, 1);
      assert.equal(await sample.innerText(), prompt);
      assert.equal(await image(), updated);
      assert.deepEqual(errors, []);
      assert.deepEqual(upstreamRequests, []);
    } finally {
      await page.close();
    }
  }
}

async function demoFractionalEdges(browser, url) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1.333 });
  try {
    await page.goto(url);
    const target = page.getByLabel('Renderer');
    const waitForRenderer = () => page.waitForFunction(() => !document.querySelector('#data').disabled);
    await waitForRenderer();
    for (const backend of browsers) {
      if (await target.inputValue() !== backend) {
        await target.selectOption(backend);
        await waitForRenderer();
      }
      const result = await page.getByRole('img').evaluate((canvas, prompt) => {
        canvas.style.transformOrigin = 'top left';
        canvas.style.transform = 'translate(0.375px, 0.625px) scale(0.937, 0.863)';
        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio;
        // The demo's 640×360 chart has this plot rectangle in nominal CSS pixels.
        const [left, top, width, height] = [92, 12, 536, 284].map(value => value * dpr);
        const right = left + width;
        const bottom = top + height;
        const middleX = left + width / 2;
        const middleY = top + height / 2;
        const offset = 0.02;
        const context = canvas.getContext('2d');
        const draw = context.putImageData;
        let draws = 0;
        context.putImageData = () => { draws++; };
        const observations = [];
        try {
          for (const [edge, x, y, expected] of [
            ['left inside', left + offset, middleY, 'X 0 · Measured 1 · Reference 2'],
            ['left edge', left, middleY, 'X 0 · Measured 1 · Reference 2'],
            ['left outside', left - offset, middleY, prompt],
            ['right inside', right - offset, middleY, 'X 4 · Measured 5 · Reference gap (null)'],
            ['right edge', right, middleY, 'X 4 · Measured 5 · Reference gap (null)'],
            ['right outside', right + offset, middleY, prompt],
            ['top inside', middleX, top + offset, 'X 2 · Measured gap (null) · Reference gap (undefined)'],
            ['top edge', middleX, top, 'X 2 · Measured gap (null) · Reference gap (undefined)'],
            ['top outside', middleX, top - offset, prompt],
            ['bottom inside', middleX, bottom - offset, 'X 2 · Measured gap (null) · Reference gap (undefined)'],
            ['bottom edge', middleX, bottom, 'X 2 · Measured gap (null) · Reference gap (undefined)'],
            ['bottom outside', middleX, bottom + offset, prompt],
          ]) {
            const event = new PointerEvent('pointermove', {
              clientX: rect.left + x / canvas.width * rect.width,
              clientY: rect.top + y / canvas.height * rect.height,
            });
            canvas.dispatchEvent(event);
            observations.push({ edge, actual: document.querySelector('#sample').textContent, expected });
          }
        } finally {
          context.putImageData = draw;
        }
        return { dpr, canvasWidth: canvas.width, rectWidth: rect.width, rectHeight: rect.height, draws, observations };
      }, samplePrompt);
      assert.ok(Math.abs(result.dpr - 1.333) < 1e-6);
      assert.equal(result.canvasWidth, 853);
      assert.notEqual(result.canvasWidth, 640 * result.dpr);
      assert.ok(!Number.isInteger(result.rectWidth) && !Number.isInteger(result.rectHeight));
      assert.equal(result.draws, 0, `${backend} redrew the canvas on pointermove`);
      for (const { edge, actual, expected } of result.observations) {
        assert.equal(actual, expected, `${backend} fractional DPR ${edge}`);
      }
    }
    console.log('PASS standalone demo: inclusive fractional-DPR edges on JS and WasmGC');
  } finally {
    await page.close();
  }
}

async function verifyCases(browser, url, configList, ranges, record, expected) {
  const rows = {};
  const maxima = Object.fromEntries(targets.map(target => [target, 0]));
  const nativeRangePath = join(output, 'native-ranges');
  if (!record) {
    mkdirSync(nativeRangePath, { recursive: true });
    run(nativeExecutable, [rangeInput, nativeRangePath]);
    const actualRanges = readJson(join(nativeRangePath, 'ranges.json'));
    assert.equal(actualRanges.length, ranges.length);
    actualRanges.forEach((range, i) => {
      compareRange(range, expected.ranges[i].range, `native ${ranges[i].id}`);
    });
  }
  for (const recorded of configList) {
    // Keep resize stages live-only: explicit XY zoom in mixed, automatic Y in tick-aware-gaps.
    const resize = {
      mixed: { kind: 'resize', width: 416, height: 256 },
      'tick-aware-gaps': { kind: 'resize', width: recorded.width, height: 201 },
    }[recorded.id];
    const config = !record && resize ? {
      ...recorded,
      operations: [...recorded.operations, resize],
    } : recorded;
    const key = caseKey(config);
    const dir = join(output, key);
    mkdirSync(dir, { recursive: true });
    const page = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: config.dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const stages = await upstreamFrame(page, config);
      assert.equal(stages.length, config.operations.length);
      rows[key] = stages.map(({ layout, segments }) => ({ layout, segments }));
      if (record) continue;
      if (config.id === 'tick-aware-gaps') {
        compareRange(stages.at(-1).layout.y_range, { min: -2.5, max: 5 }, `upstream ${key} automatic Y resize`);
      }
      assert.equal(expected.cases[key].length, recorded.operations.length);
      for (const [index, stage] of stages.entries()) {
        if (index < recorded.operations.length) {
          compareLayout(stage.layout, expected.cases[key][index].layout, `upstream ${key} stage ${index}`);
          compareSegments(stage.segments, expected.cases[key][index].segments, `upstream ${key} stage ${index}`);
        }
        writeFileSync(join(dir, `upstream-${index}.png`), Buffer.from(stage.png, 'base64'));
      }
      const input = join(dir, 'case.json');
      writeJson(input, config);
      run(nativeExecutable, [input, dir]);
      const native = readJson(join(dir, 'layout.json'));
      assert.equal(native.length, stages.length);
      function checkStage(target, layout, index, file) {
        const stage = stages[index];
        const name = `${target} ${key} stage ${index}`;
        compareLayout(layout, stage.layout, name);
        compareSegments(layout.paths.map(segmentPairs), stage.segments, name);
        const baseline = join(dir, `upstream-${index}.png`);
        verifyInk(decodePng(file), decodePng(baseline), stage, config, name);
        maxima[target] = Math.max(maxima[target], imageDifference(baseline, file, vlmkit));
      }
      for (const [index, layout] of native.entries()) {
        checkStage('native', layout, index, join(dir, `${index}.png`));
      }
      for (const target of browsers) {
        const actual = await moonFrames(page, target, config, ranges);
        assert.equal(actual.ranges.length, ranges.length);
        actual.ranges.forEach((range, i) => compareRange(range, expected.ranges[i].range, `${target} ${ranges[i].id}`));
        assert.equal(actual.stages.length, stages.length);
        for (const [index, stage] of actual.stages.entries()) {
          const file = join(dir, `${target}-${index}.png`);
          writeFileSync(file, Buffer.from(stage.png, 'base64'));
          checkStage(target, stage.layout, index, file);
          assert.ok(decodePng(file).data.equals(decodePng(join(dir, `${index}.png`)).data),
            `${target} ${key} stage ${index} pixels differ from native`);
        }
      }
      const runtime = config.id === 'mixed' ? ', public setData vs upstream setData(next, true)' : '';
      console.log(`PASS ${key}: ${stages.length} stages, all targets${runtime}`);
    } finally {
      await page.close();
    }
  }
  if (!record) for (const [target, maximum] of Object.entries(maxima)) {
    console.log(`PASS ${target}: maximum image difference ${(maximum * 100).toFixed(3)}%`);
  }
  return rows;
}

async function mutationCheck(browser, url, config) {
  const workspace = mkdtempSync(join(tmpdir(), 'uplot-gap-'));
  const files = [
    'moon.mod', 'moon.pkg', 'numeric.mbt', 'range_y.mbt', 'chart.mbt', 'coordinates.mbt',
    'draw.mbt', 'linear_fill.mbt', 'line_dash.mbt', 'x_label_format.mbt', 'sample_union.mbt',
    'bridge', 'support',
  ];
  let server;
  try {
    for (const file of files) cpSync(file, join(workspace, file), { recursive: true });
    const source = join(workspace, 'chart.mbt');
    const original = readFileSync(source, 'utf8');
    const gap = /^([ \t]*)Null => \{\s*previous = None\s*break_path\(\)\s*\}$/gm;
    assert.equal([...original.matchAll(gap)].length, 1, 'unique shared null-gap reset not found');
    writeFileSync(source, original.replace(gap, '$1Null => ()'));
    build('js', { cwd: workspace });
    server = await startServer(0, { oracle: true, build: join(workspace, '_build') });
    const bridge = 'js/release/build/bridge/bridge.js';
    const mutatedBridge = readFileSync(join(workspace, '_build', bridge));
    for (const path of ['/_build/' + bridge, '/demo/assets/bridge.js']) {
      const response = await fetch(server.url + path);
      assert.equal(response.status, 200, path);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), mutatedBridge, path);
    }
    const page = await browser.newPage({ deviceScaleFactor: config.dpr });
    try {
      await page.goto(url + '/scripts/oracle.html');
      const [stage] = await upstreamFrame(page, config);
      await page.goto(server.url + '/scripts/oracle.html');
      const mutant = (await moonFrames(page, 'js', config, [])).stages[0];
      assert.throws(() => compareSegments(mutant.layout.paths.map(segmentPairs), stage.segments, 'mutation'),
        /visible segment count/);
      const dir = join(output, caseKey(config));
      const broken = join(dir, 'mutation.png');
      const baseline = join(dir, 'upstream-0.png');
      writeFileSync(broken, Buffer.from(mutant.png, 'base64'));
      assert.throws(() => verifyInk(decodePng(broken), decodePng(baseline), stage, config, 'mutation'),
        /ink inside a null gap/);

      const dashed = { ...config, series: config.series.map(style => ({ ...style, dash: [6, 4] })) };
      const dashedMutant = (await moonFrames(page, 'js', dashed, [])).stages[0];
      const brokenDash = join(dir, 'mutation-dash.png');
      writeFileSync(brokenDash, Buffer.from(dashedMutant.png, 'base64'));
      assert.throws(() => verifyInk(decodePng(brokenDash), decodePng(baseline), stage, dashed, 'dashed mutation'),
        /ink inside a null gap/);

      await page.goto(url + '/scripts/oracle.html');
      const good = (await moonFrames(page, 'js', config, [])).stages[0];
      compareSegments(good.layout.paths.map(segmentPairs), stage.segments, 'original');
      const restored = join(dir, 'restored.png');
      writeFileSync(restored, Buffer.from(good.png, 'base64'));
      verifyInk(decodePng(restored), decodePng(baseline), stage, config, 'original');
      imageDifference(baseline, restored, vlmkit);
      const dashedGood = (await moonFrames(page, 'js', dashed, [])).stages[0];
      const restoredDash = join(dir, 'restored-dash.png');
      writeFileSync(restoredDash, Buffer.from(dashedGood.png, 'base64'));
      verifyInk(decodePng(restoredDash), decodePng(baseline), stage, dashed, 'dashed original');
      console.log('PASS gap mutation: geometry and solid/dashed ink gates reject the mutation and pass the original');
    } finally {
      await page.close();
    }
  } finally {
    if (server) await server.close();
    rmSync(workspace, { recursive: true, force: true });
  }
}

const command = process.argv[2];
assert.ok(['verify', 'record', 'demo', 'bench', 'fill-to'].includes(command),
  'expected verify, record, demo, bench or fill-to');
if (command === 'demo') {
  const server = await startServer(8000);
  console.log(`Demo running at ${server.url}/demo/index.html`);
} else {
  const metadata = manifest();
  let nativeBorders;
  if (command === 'verify') {
    await checkBundleFiles();
    checkNativeAxisGrid(nativeExecutable);
    nativeBorders = checkNativeAxisBorder(nativeExecutable);
    checkNativeHiddenAxes(nativeExecutable);
    checkNativeAxisTicks(nativeExecutable);
    checkNativeBars(nativeExecutable);
    checkNativeSeriesPoints(nativeExecutable);
    checkNativeZeroWidth(nativeExecutable);
    checkNativeLineDash(nativeExecutable);
  }
  const browser = await chromium.launch();
  let server;
  try {
    server = await startServer(0, { oracle: true });
    const environment = {
      playwright: playwrightVersion, chromium: browser.version(), platform: platform(), arch: arch(),
      width: 640, height: 360, dprs: [1, 2],
    };
    if (command !== 'record') {
      assert.equal(environment.chromium, metadata.recorded.chromium, 'Chromium differs from the oracle');
    }
    if (command === 'fill-to') {
      await checkLinearFillTo(browser, server.url);
    } else if (command === 'bench') {
      await bench(browser, server.url, {
        ...environment, cpus: availableParallelism(), node: process.version,
        upstream: upstreamSha, browserMode: 'headless',
      }, browsers);
    } else {
      const configs = configurations();
      const ranges = readJson(rangeInput);
      assert.ok(ranges.length > 0, 'no range cases');
      const liveRanges = ranges.map(row => {
        const [min, max] = rangeNum(row.min, row.max, row.padding, row.zeroAffinity);
        return { id: row.id, range: { min, max } };
      });
      const record = command === 'record';
      const expected = record ? null : readJson(expectedPath);
      if (!record) {
        await checkStaticBundle(browser, url => runVlmkitGate('check', 'integrity', url, ['--viewports', '800,375']));
        assert.deepEqual(metadata.fixtureHashes, Object.fromEntries([chartInput, rangeInput, expectedPath]
          .map(path => [path, hash(path)])));
        assert.equal(expected.upstream, upstreamSha);
        assert.deepEqual(Object.keys(expected.cases), configs.map(caseKey));
        assert.equal(expected.ranges.length, liveRanges.length);
        for (const [index, row] of liveRanges.entries()) {
          assert.equal(row.id, expected.ranges[index].id);
          compareRange(row.range, expected.ranges[index].range, `recorded ${row.id}`);
        }
        await checkRendererIsolation(browser, server.url, configs[0]);
        await checkPrepareReentry(browser, server.url, configs[0]);
        await checkScriptedResizePreflight(browser, server.url, configs[0]);
        await checkRgbaCopy(browser, server.url, configs[0]);
        await checkNearestX(browser, server.url, configs[0]);
        await checkXPosToVal(browser, server.url, configs[0]);
        await checkYCoordinates(browser, server.url);
        await checkLiveDprOracle(browser, server.url);
        await checkRuntimeView(browser, server.url, configs.find(({ id }) => id === 'mixed'));
        await checkRawRows(browser, server.url, configs[0]);
        await checkTypedColumns(browser, server.url);
        await checkAlignedSeries(browser, server.url);
        await checkNearestSeriesSample(browser, server.url);
        await checkReverseY(browser, server.url);
        await checkPreservedView(browser, server.url, configs[0]);
        await checkSeriesVisibility(browser, server.url, configs[0]);
        await checkSingletons(browser, server.url, configs[0]);
        await checkIsolatedPoints(browser, server.url, configs[0]);
        await checkBrowserSeriesPoints(browser, server.url);
        await checkBrowserZeroWidth(browser, server.url);
        await checkBrowserLineDash(browser, server.url);
        await checkLinearDuplicates(browser, server.url);
        await checkAutoYFromCrossingSegments(browser, server.url);
        await checkConstantClip(browser, server.url);
        await checkLinearClipPrecision(browser, server.url);
        await checkLinearFill(browser, server.url);
        await checkLinearFillTo(browser, server.url);
        await checkBrowserBars(browser, server.url);
        await checkBrowserMixedBars(browser, server.url);
        await checkBrowserAxisGrid(browser, server.url);
        await checkBrowserAxisBorder(browser, server.url, nativeBorders);
        await checkBrowserHiddenAxes(browser, server.url);
        await checkBrowserAxisTicks(browser, server.url);
        await checkTopBoundary(browser, server.url);
        await checkSubpixelBoundary(browser, server.url);
        await checkInteriorHorizontal(browser, server.url);
        await checkXEdgeLabels(browser, server.url);
      }
      const cases = await verifyCases(browser, server.url, configs, ranges, record, expected);
      if (record) {
        writeJson(expectedPath, { upstream: upstreamSha, ranges: liveRanges, cases });
        writeJson(manifestPath, {
          ...metadata, recorded: environment,
          fixtureHashes: Object.fromEntries([chartInput, rangeInput, expectedPath].map(path => [path, hash(path)])),
        });
        console.log(`Recorded ${ranges.length} range cases and ${configs.length} chart/DPR cases`);
      } else {
        const demo = await startServer();
        try {
          await demoCheck(browser, demo.url);
          console.log('PASS standalone demo: renderers, nearest X, data updates, zoom, desktop and mobile');
          await demoFractionalEdges(browser, demo.url);
          await checkSampleControls(browser, demo.url, browsers, samplePrompt);
          await checkDragZoom(browser, demo.url, server.url, browsers, samplePrompt);
          await checkDemoReference(browser, demo.url, server.url, browsers, samplePrompt);
          const url = demo.url + '/demo/index.html';
          for (const [group, gate, options] of [
            ['check', 'integrity', ['--viewports', '800,375']],
            ['verify', 'flow', ['--flow', 'scripts/demo-flow.json']],
          ]) {
            await runVlmkitGate(group, gate, url, options);
          }
        } finally {
          await demo.close();
        }
        await mutationCheck(browser, server.url, configs[0]);
      }
    }
  } finally {
    await browser.close();
    if (server) await server.close();
  }
}
