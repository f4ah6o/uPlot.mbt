import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { fillXRange } from './demo-samples.mjs';

const bundle = 'dist/browser';
const prefixes = ['/examples/a/', '/nested/elsewhere/charts/'];
const runtime = ['renderer.js', 'assets/bridge.js', 'assets/bridge.wasm', 'assets/Cousine-Regular.ttf'];
const demo = ['index.html', 'app.js', 'demo.css', ...runtime];
const notices = [
  'licenses/Cousine-OFL.txt', 'licenses/MoonBit-LICENSE.txt',
  'licenses/MoonBit-NOTICE.txt', 'licenses/NOTICE.txt',
];
const mime = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.txt': 'text/plain',
};

export async function checkBundleFiles() {
  const entries = await readdir(bundle, { recursive: true, withFileTypes: true });
  assert.ok(entries.every(entry => entry.isFile() || entry.isDirectory()));
  assert.deepEqual(entries.map(entry => relative(bundle, join(entry.parentPath, entry.name))).sort(),
    [...demo, ...notices, 'assets', 'licenses'].sort());
  for (const [name, source] of [
    ['assets/bridge.js', '_build/js/release/build/bridge/bridge.js'],
    ['assets/bridge.wasm', '_build/wasm-gc/release/build/bridge/bridge.wasm'],
    ['assets/Cousine-Regular.ttf', 'vendor/cousine/Cousine-Regular.ttf'],
    ['licenses/Cousine-OFL.txt', 'vendor/cousine/OFL.txt'],
  ]) {
    assert.deepEqual(await readFile(join(bundle, name)), await readFile(source), name);
  }
  console.log('PASS browser bundle: exact file list, release bridges, font and OFL');
}

// This server knows only its document root and standard directory indexes.
async function startStaticServer(root) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
    try {
      const bytes = await readFile(file);
      response.writeHead(200, { 'Content-Type': mime[extname(file)] }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

async function checkPage(browser, origin, prefix, entry, assets, check, fixture) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 720 }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(10_000);
  const urls = new Set([entry, ...assets].map(name => origin + prefix + name));
  const seen = new Set();
  const errors = [];
  const entryUrl = origin + prefix + entry;
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!urls.has(url)) {
      errors.push(`Unexpected request: ${url}`);
      return route.abort();
    }
    // The host document is a test fixture. It imports all its assets from the static server.
    if (fixture && url === entryUrl) return route.fulfill({ contentType: 'text/html', body: fixture });
    return route.continue();
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(`Failed request: ${request.url()}`));
  page.on('response', response => {
    const url = response.url();
    seen.add(url);
    const pathname = new URL(url).pathname;
    const expected = pathname.endsWith('/') ? mime['.html'] : mime[extname(pathname)];
    const actual = response.headers()['content-type'];
    if (response.status() !== 200 || actual !== expected) {
      errors.push(`${url}: expected 200 ${expected}, got ${response.status()} ${actual}`);
    }
  });
  try {
    await page.goto(entryUrl);
    await check(page);
    assert.deepEqual(seen, urls);
  } catch (error) {
    if (errors.length) throw new AggregateError([error, ...errors.map(message => new Error(message))]);
    throw error;
  } finally {
    await page.close();
  }
  assert.deepEqual(errors, []);
}

async function checkDemo(page) {
  const status = page.getByRole('status');
  const canvas = page.getByRole('img');
  const image = () => canvas.evaluate(node => node.toDataURL());
  await page.waitForFunction(() => !document.querySelector('#data').disabled);
  assert.match(await status.innerText(), /X 0 to 4/);
  const initial = await image();
  await fillXRange(page, 1, 3);
  await page.getByRole('button', { name: 'Apply X range' }).click();
  assert.match(await status.innerText(), /X 1 to 3/);
  const zoomed = await image();
  assert.notEqual(zoomed, initial);
  await page.getByLabel('Renderer').selectOption('wasm-gc');
  await page.waitForFunction(() => !document.querySelector('#data').disabled);
  assert.match(await status.innerText(), /X 1 to 3/);
  assert.equal(await image(), zoomed);
  const { x, y } = await canvas.boundingBox();
  await page.mouse.move(x + 360, y + 40);
  await page.waitForFunction(() =>
    document.querySelector('#sample').textContent === 'X 2 · Measured gap (null) · Reference gap (undefined)');
}

async function checkEmbed(page) {
  await page.waitForFunction(() => window.charts);
  const before = await page.evaluate(() => Object.fromEntries(Object.entries(window.charts).map(([target, renderer]) => {
    const canvas = document.getElementById(target);
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const hasInk = data.some((value, i) => i % 4 === 0 && value === 0 && data[i + 1] === 90 && data[i + 2] === 220);
    return [target, { range: renderer.layout().x_range, image: canvas.toDataURL(), hasInk }];
  })));
  assert.ok(before.js.hasInk && before['wasm-gc'].hasInk);
  assert.deepEqual(before.js.range, { min: 0, max: 4 });
  assert.deepEqual(before['wasm-gc'].range, { min: 10, max: 14 });
  const after = await page.evaluate(() => {
    const js = window.charts.js;
    const accepted = js.setXRange(1, 3);
    js.draw();
    return {
      accepted, range: js.layout().x_range,
      otherRange: window.charts['wasm-gc'].layout().x_range,
      jsImage: document.getElementById('js').toDataURL(),
      wasmImage: document.getElementById('wasm-gc').toDataURL(),
      outside: js.sampleAt(0), jsGap: js.sampleAt(2), wasmGap: window.charts['wasm-gc'].sampleAt(2),
    };
  });
  assert.equal(after.accepted, true);
  assert.deepEqual(after.range, { min: 1, max: 3 });
  assert.deepEqual(after.otherRange, before['wasm-gc'].range);
  assert.notEqual(after.jsImage, before.js.image);
  assert.equal(after.wasmImage, before['wasm-gc'].image);
  assert.deepEqual(after.outside, [0, [1, 8]]);
  assert.deepEqual(after.jsGap, [2, [null, undefined]]);
  assert.deepEqual(after.wasmGap, [12, [null, undefined]]);

  for (const [target, value] of [['js', 2], ['wasm-gc', 12]]) {
    const point = await page.evaluate(({ target, value }) => {
      const renderer = window.charts[target];
      const { left, top, height } = renderer.layout().plot;
      const rect = document.getElementById(target).getBoundingClientRect();
      return [rect.x + left + renderer.xValToPos(value), rect.y + top + height / 2];
    }, { target, value });
    await page.mouse.move(...point);
    await page.waitForFunction(text => document.querySelector('#sample').textContent === text,
      `${target} ${value} null undefined`);
  }
}

export async function checkStaticBundle(browser) {
  const fixture = await readFile(new URL('./browser-embed.html', import.meta.url), 'utf8');
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp('test-results/browser-static-');
  let server;
  try {
    for (const prefix of prefixes) {
      await cp(bundle, join(root, prefix), { recursive: true });
    }
    server = await startStaticServer(root);
    for (const [index, prefix] of prefixes.entries()) {
      for (const name of ['', 'index.html']) {
        const response = await fetch(server.origin + prefix + name);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'text/html');
        assert.equal(await response.text(), await readFile(join(bundle, 'index.html'), 'utf8'));
      }
      for (const path of ['/', '/demo/renderer.js', '/_build/js/release/build/bridge/bridge.js',
        '/vendor/cousine/Cousine-Regular.ttf', '/scripts/oracle.html']) {
        const response = await fetch(server.origin + path);
        assert.equal(response.status, 404, path);
      }
      await checkPage(browser, server.origin, prefix, index === 0 ? '' : 'index.html',
        demo.slice(1), checkDemo);
      await checkPage(browser, server.origin, prefix, 'host/embed.html', runtime, checkEmbed, fixture);
      console.log(`PASS detached browser bundle at ${prefix}: demo and independent JS/WasmGC canvases`);
    }
  } finally {
    if (server) await server.close();
    await rm(root, { recursive: true, force: true });
  }
}
