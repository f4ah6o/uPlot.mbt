import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const routes = [
  /^\/demo\/[a-z.]+$/,
  /^\/scripts\/oracle\.html$/,
  /^\/scripts\/oracle-browser\.js$/,
  /^\/vendor\/cousine\/Cousine-Regular\.ttf$/,
  /^\/vendor\/uplot\/uPlot\.(iife\.min\.js|min\.css)$/,
  /^\/_build\/(js|wasm-gc)\/release\/build\/bridge\/bridge\.(js|wasm)$/,
];
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript',
  '.css': 'text/css', '.ttf': 'font/ttf', '.wasm': 'application/wasm',
};

export async function startServer(port = 0, { oracle = false, build = '_build' } = {}) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/') {
      response.writeHead(302, { Location: '/demo/index.html' }).end();
      return;
    }
    const oracleOnly = path.startsWith('/scripts/') || path.startsWith('/vendor/uplot/');
    if ((!oracle && oracleOnly) || !routes.some(route => route.test(path))) {
      response.writeHead(404).end();
      return;
    }
    const file = path.startsWith('/_build/') ? resolve(build, path.slice(8)) : root + path.slice(1);
    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('Expected a file.');
      response.writeHead(200, {
        'Content-Type': types[extname(file)],
        'Content-Length': info.size,
        'Cache-Control': 'no-store',
      });
      createReadStream(file).pipe(response);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', done);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(done => server.close(done)),
  };
}
