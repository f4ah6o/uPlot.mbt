import assert from 'node:assert/strict';

const wasm = hex => Buffer.from('0061736d01000000' + hex, 'hex');
export const wasmRecoveryCases = [
  { name: 'retry-network', recovery: 'network' },
  { name: 'retry-http', recovery: 'http', first: { status: 503 } },
  { name: 'retry-compile', recovery: 'compile', first: { body: 'corrupt wasm' } },
  { name: 'retry-missing', recovery: 'missing', first: { body: wasm('') } },
  // Valid module exporting new_input, whose body traps.
  { name: 'retry-trap', recovery: 'trap', first: {
    body: wasm('01060160017f017f03020100070d01096e65775f696e70757400000a05010300000b'),
  } },
  // Valid module whose start function traps during native instantiation.
  { name: 'retry-stale', recovery: 'stale', first: { body: wasm('010401600000030201000801000a05010300000b') } },
].map(scenario => ({ contentType: 'application/wasm', ...scenario }));

async function exerciseModuleCache({ prefixes, recovery }) {
  function check(ok, message) {
    if (!ok) throw new Error(message);
  }
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const calls = { fetch: [], stream: 0, buffer: 0, read: 0, modules: [], instances: [] };
  const responses = new Set();
  const compileErrors = [];
  const instantiateErrors = [];
  let networkError;
  const reentrantLoads = new Map();
  const reentered = [];
  const release = Promise.withResolvers();
  const fetch = window.fetch;
  window.fetch = async (url, ...args) => {
    if (!String(url).endsWith('/assets/bridge.wasm')) return fetch(url, ...args);
    const path = new URL(url).pathname;
    calls.fetch.push(path);
    const startPeer = reentrantLoads.get(path);
    if (startPeer) {
      reentrantLoads.delete(path);
      // The fetch hook starts a second chart before returning its response.
      reentered.push(startPeer());
    }
    if (recovery === 'network' && calls.fetch.length === 1) {
      try {
        return await fetch(url, { signal: AbortSignal.abort() });
      } catch (error) {
        networkError = error;
        throw error;
      }
    }
    const response = await fetch(url, ...args);
    check(response.headers.get('Cache-Control') === 'no-store', 'expected no-store from file server');
    responses.add(response);
    return response;
  };
  const arrayBuffer = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = function () {
    if (responses.has(this)) calls.read++;
    return arrayBuffer.call(this);
  };
  const compileStreaming = WebAssembly.compileStreaming;
  const compile = WebAssembly.compile;
  const instantiate = WebAssembly.instantiate;
  WebAssembly.compileStreaming = async (response, ...args) => {
    calls.stream++;
    check(responses.has(response), 'expected original streaming response');
    try {
      return await compileStreaming(response, ...args);
    } catch (error) {
      compileErrors.push(error);
      throw error;
    }
  };
  WebAssembly.compile = (...args) => {
    calls.buffer++;
    return compile(...args);
  };
  WebAssembly.instantiate = async (module, ...args) => {
    check(module instanceof WebAssembly.Module, 'expected compiled Module');
    const index = calls.modules.push(module) - 1;
    try {
      const instance = await instantiate(module, ...args);
      check(instance instanceof WebAssembly.Instance, 'expected native Instance');
      calls.instances.push(instance);
      return instance;
    } catch (error) {
      instantiateErrors[index] = error;
      if (recovery === 'stale' && index === 1) {
        await release.promise;
      }
      throw error;
    }
  };

  async function loader(prefix) {
    const { loadRenderer, loadFont } = await import(prefix + 'renderer.js');
    const font = await loadFont();
    return () => loadRenderer('wasm-gc', font.slice());
  }

  function chart(renderer) {
    check(renderer.layout() === null && renderer.sampleAt(1) === null, 'initial state leaked');
    const canvas = document.createElement('canvas');
    const axis = { size: 42, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
    renderer.prepare({
      width: 320, height: 200, dpr: 1, xAxis: axis, yAxis: axis,
      series: [{ color: '#c1121f', width: 2 }],
      operations: [{ kind: 'data', x: [0, 1, 2], series: [[1, 3, 1]] }],
    }, canvas);
    renderer.create();
    renderer.apply(0);
    renderer.draw();
    check(same(renderer.sampleAt(1), [1, [3]]), 'wrong sample');
    return () => canvas.getContext('2d').getImageData(0, 0, 320, 200).data;
  }

  function checkInstances(count) {
    check(calls.instances.length === count && new Set(calls.instances).size === count,
      'loads did not create independent native instances');
  }

  const load = await loader(prefixes[0]);
  if (!recovery) {
    const loadOther = await loader(prefixes[1]);
    reentrantLoads.set(prefixes[0] + 'assets/bridge.wasm', load);
    reentrantLoads.set(prefixes[1] + 'assets/bridge.wasm', loadOther);
    const [one, two, other, otherPeer] = await Promise.all([load(), load(), loadOther(), loadOther()]);
    check(reentered.length === 2, 'expected a reentrant load for each MIME path');
    const nested = await Promise.all(reentered);
    const later = await load();
    const otherLater = await loadOther();
    checkInstances(8);
    const streamModule = calls.modules.at(-2);
    const bufferModule = calls.modules.at(-1);
    check(streamModule !== bufferModule &&
      calls.modules.filter(module => module === streamModule).length === 4 &&
      calls.modules.filter(module => module === bufferModule).length === 4, 'wrong module sharing across prefixes');
    check(same(calls.fetch, prefixes.map(prefix => prefix + 'assets/bridge.wasm')), 'wrong asset requests');
    check(calls.stream === 1 && calls.buffer === 1 && calls.read === 1, 'wrong compile/body-read counts');

    const readOne = chart(one);
    const baseline = readOne();
    check(baseline.some((value, i) => i % 4 === 0 && value > baseline[i + 2]), 'missing painted series');
    const equalRgba = bytes => bytes.every((value, i) => value === baseline[i]);
    const peers = [two, other, otherPeer, later, otherLater, ...nested].map(renderer => ({ renderer, read: chart(renderer) }));
    check(peers.every(({ read }) => equalRgba(read())), 'exact streaming/buffer RGBA mismatch');
    check(one.setData([0, 1, 2], [[5, 8, 5]]) && one.setXRange(0, 1), 'runtime mutation rejected');
    one.draw();
    check(same(one.sampleAt(1), [1, [8]]) && !equalRgba(readOne()), 'runtime state did not change');
    one.destroy();
    check(one.layout() === null && one.sampleAt(1) === null, 'destroy did not clear runtime state');
    for (const { renderer, read } of peers) {
      renderer.draw();
      check(same(renderer.sampleAt(1), [1, [3]]) && equalRgba(read()), 'mutation or destroy affected a peer');
      renderer.destroy();
    }
  } else {
    const first = load().catch(error => error);
    const second = load().catch(error => error);
    const error = await first;
    const isError = value => value instanceof Error || value instanceof DOMException;
    check(isError(error) && calls.fetch.length === 1, 'first load did not fail without retry');
    if (recovery === 'stale') {
      check(error instanceof WebAssembly.RuntimeError && error === instantiateErrors[0], 'lost first native start trap');
    } else {
      const peer = await second;
      check(isError(peer) && calls.fetch.length === 1, 'peer did not share the failed attempt');
      if (recovery === 'network') check(error === peer && error === networkError, 'lost native abort error');
      if (recovery === 'http') {
        check(error === peer && error.message.includes('HTTP 503') &&
          [...responses].every(response => !response.bodyUsed), 'HTTP error consumed the body');
      }
      if (recovery === 'compile') {
        check(error === peer && error === compileErrors[0] &&
          error instanceof WebAssembly.CompileError, 'lost native CompileError');
      }
      if (recovery === 'missing') check(error instanceof TypeError && peer instanceof TypeError, 'missing export');
      if (recovery === 'trap') {
        check(error instanceof WebAssembly.RuntimeError && peer instanceof WebAssembly.RuntimeError, 'export trap');
      }
    }

    const fresh = await load();
    chart(fresh);
    if (recovery === 'stale') {
      release.resolve();
      const old = await second;
      check(old instanceof WebAssembly.RuntimeError && old === instantiateErrors[1], 'lost delayed native start trap');
      check(calls.modules[0] === calls.modules[1] && calls.modules[0] !== calls.modules[2],
        'failed peers did not share the original module');
    }
    const cached = await load();
    chart(cached);
    check(calls.fetch.length === 2 && calls.modules.at(-1) === calls.modules.at(-2),
      'retry did not stay cached');
    const compiledFirst = ['compile', 'missing', 'trap', 'stale'].includes(recovery);
    const bootstrappedFirst = ['missing', 'trap'].includes(recovery);
    check(calls.stream === (compiledFirst ? 2 : 1) && calls.buffer === 0 && calls.read === 0,
      'wrong recovery compile/body-read counts');
    check(calls.modules.length === (bootstrappedFirst || recovery === 'stale' ? 4 : 2),
      'wrong recovery instantiation count');
    checkInstances(bootstrappedFirst ? 4 : 2);
    fresh.destroy();
    check(same(cached.sampleAt(1), [1, [3]]), 'destroy affected recovered peer');
    cached.destroy();
  }
  return { fetch: calls.fetch.length, stream: calls.stream, buffer: calls.buffer,
    read: calls.read, instantiate: calls.modules.length, instances: calls.instances.length };
}

async function checkPage(browser, origin, host, scenarios, recovery) {
  const prefixes = scenarios.map(({ prefix }) => prefix);
  const before = scenarios.map(({ requests }) => requests.length);
  const page = await browser.newPage({ serviceWorkers: 'block' });
  try {
    await page.goto(origin + prefixes[0] + host);
    const result = await page.evaluate(exerciseModuleCache, { prefixes, recovery });
    const expectedRequests = recovery && recovery !== 'network' ? ['GET', 'GET'] : ['GET'];
    scenarios.forEach(({ requests, name }, index) => {
      assert.deepEqual(requests.slice(before[index]), expectedRequests, name);
    });
    return result;
  } finally {
    await page.close();
  }
}

export async function checkWasmModuleReuse(browser, origin, scenarios, host) {
  const pair = ['canonical', 'octet-stream'].map(name => scenarios.find(scenario => scenario.name === name));
  const reuse = await checkPage(browser, origin, host, pair);
  console.log('PASS WasmGC module reuse: two nested prefixes, reentrant loads, exact RGBA and samples, independent runtime/destroy', reuse);
  for (const scenario of scenarios.filter(({ recovery }) => recovery)) {
    const result = await checkPage(browser, origin, host, [scenario], scenario.recovery);
    console.log(`PASS WasmGC ${scenario.name}: shared first attempt, explicit retry and healthy recache`, result);
  }
}
