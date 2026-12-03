import assert from 'node:assert/strict';
import { fillXRange } from './demo-samples.mjs';

async function upstreamDrag(page, { domain, fractions }) {
  return page.evaluate(async ({ domain, fractions }) => {
    const chart = new uPlot({
      width: 640, height: 360,
      scales: { x: { time: false } },
      series: [{}, {}],
      cursor: { drag: { x: true, y: false, dist: 5, setRange: true } },
    }, [[0, 1, 2, 3, 4], [1, 2, null, 4, 5]], document.querySelector('#upstream'));
    try {
      await Promise.resolve();
      chart.batch(() => chart.setScale('x', { min: domain[0], max: domain[1] }));
      const { left, top, width, height } = chart.over.getBoundingClientRect();
      function mouse(target, type, fraction) {
        const event = new MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'mouseup' ? 0 : 1 });
        // Preserve the demo's subpixel fractions through the upstream MouseEvent API.
        Object.defineProperties(event, {
          clientX: { value: left + width * fraction },
          clientY: { value: top + height / 2 },
          movementX: { value: 10 },
        });
        target.dispatchEvent(event);
      }
      mouse(chart.over, 'mousedown', fractions[0]);
      mouse(document, 'mousemove', fractions[1]);
      mouse(document, 'mouseup', fractions[1]);
      await Promise.resolve();
      const { min, max } = chart.scales.x;
      return [min, max];
    } finally {
      chart.destroy();
    }
  }, { domain, fractions });
}

async function exercise(page, oracle, url, backend, prompt) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const ready = () => page.waitForFunction(() => !document.querySelector('#data').disabled);
  const target = page.getByLabel('Renderer');
  const canvas = page.getByRole('img');
  const overlay = page.locator('#x-drag');
  const sample = page.locator('#sample');
  const cdp = await page.context().newCDPSession(page);
  await ready();
  if (backend !== 'js') {
    await target.selectOption(backend);
    await ready();
  }
  await fillXRange(page, -0.25, 4.25);
  await page.locator('#x-max').press('Enter');
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    Object.assign(canvas.style, {
      width: '593.375px', height: '331.625px', transformOrigin: 'top left',
      transform: 'translate(0.375px, 0.625px) scale(0.937, 0.863)',
    });
    const surface = canvas.parentElement;
    const live = document.querySelector('#sample-announcement');
    const overlay = document.querySelector('#x-drag');
    const log = window.dragTest = { draws: 0, captures: 0, losses: 0, rectReads: 0, live: [], overlayWrites: 0 };
    for (const element of [canvas, surface]) {
      const read = element.getBoundingClientRect.bind(element);
      element.getBoundingClientRect = () => {
        log.rectReads++;
        return read();
      };
    }
    const capture = canvas.setPointerCapture.bind(canvas);
    canvas.setPointerCapture = id => {
      log.captures++;
      capture(id);
    };
    canvas.addEventListener('lostpointercapture', () => { log.losses++; });
    const context = canvas.getContext('2d');
    const draw = context.putImageData.bind(context);
    context.putImageData = (...args) => {
      log.draws++;
      draw(...args);
    };
    for (const type of ['pointerdown', 'pointerup']) {
      document.addEventListener(type, event => {
        if (event.isTrusted && event.button === 0) {
          log[type] = { id: event.pointerId, x: event.clientX };
        }
      }, { capture: true });
    }
    new MutationObserver(() => log.live.push(live.textContent))
      .observe(live, { childList: true, characterData: true, subtree: true });
    new MutationObserver(records => { log.overlayWrites += records.length; })
      .observe(overlay, { attributes: true });
  });

  async function geometry() {
    return canvas.evaluate(node => {
      const rect = node.getBoundingClientRect();
      // The demo's plot dimensions in nominal CSS pixels, before DPR and CSS sizing.
      const x = value => rect.left + value * devicePixelRatio / node.width * rect.width;
      const y = value => rect.top + value * devicePixelRatio / node.height * rect.height;
      return { left: x(92), right: x(628), top: y(12), bottom: y(296), dpr: devicePixelRatio,
        intrinsic: node.width, cssWidth: rect.width, cssHeight: rect.height };
    });
  }
  let plot = await geometry();
  assert.equal(plot.intrinsic, 853);
  assert.ok(Math.abs(plot.dpr - 1.333) < 1e-6);
  assert.ok(!Number.isInteger(plot.cssWidth) && !Number.isInteger(plot.cssHeight));
  assert.equal(await canvas.evaluate(node => getComputedStyle(node).touchAction), 'auto');
  assert.equal(await overlay.getAttribute('aria-hidden'), 'true');
  assert.equal(await overlay.evaluate(node => getComputedStyle(node).pointerEvents), 'none');

  const x = fraction => plot.left + (plot.right - plot.left) * fraction;
  const y = () => (plot.top + plot.bottom) / 2;
  const snapshot = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const log = window.dragTest;
    return {
      ...log, pixels: canvas.toDataURL(),
      fields: ['#x-min', '#x-max'].map(selector => document.querySelector(selector).value),
      status: document.querySelector('#chart-status').textContent,
      hidden: document.querySelector('#x-drag').hidden,
      captured: log.pointerdown ? canvas.hasPointerCapture(log.pointerdown.id) : false,
    };
  });
  function unchanged(before, after, label) {
    assert.equal(after.draws, before.draws, label);
    assert.ok(after.pixels === before.pixels, label);
    assert.deepEqual(after.fields, before.fields, label);
    assert.equal(after.status, before.status, label);
    assert.deepEqual(after.live, before.live, label);
  }
  async function start(fraction = 0.3) {
    await page.mouse.move(x(fraction), y());
    await page.mouse.down();
  }
  async function begin() {
    await start();
    await page.mouse.move(x(0.65), y());
    assert.ok(await overlay.isVisible());
  }
  async function clean(label) {
    const state = await snapshot();
    assert.equal(state.hidden, true, label);
    assert.equal(state.captured, false, label);
    return state;
  }
  async function compareCommit(before, after) {
    assert.equal(after.draws, before.draws + 1);
    assert.ok(after.pixels !== before.pixels);
    const fractions = [after.pointerdown.x, after.pointerup.x]
      .map(clientX => (clientX - plot.left) / (plot.right - plot.left));
    const domain = before.fields.map(Number);
    const result = after.fields.map(Number);
    const expected = await upstreamDrag(oracle, { domain, fractions });
    assert.notDeepEqual(expected, domain, 'upstream cursor drag must change the scale');
    for (const [i, actual] of result.entries()) {
      assert.ok(Math.abs(actual - expected[i]) < 1e-10, `${backend}: ${result} vs pinned drag ${expected}`);
    }
    assert.ok(after.status.startsWith(`X ${result[0]} to ${result[1]} ·`));
  }

  const initial = await snapshot();
  for (const [fromX, fromY, toX, toY, button] of [
    [x(0.3), y(), x(0.3), y(), 'left'], // click
    [x(0.3), y(), x(0.3) + 4, y() + 50, 'left'],
    [plot.left - 12, y(), x(0.7), y(), 'left'],
    [x(0.3), plot.bottom + 15, x(0.7), y(), 'left'],
    [x(0.3), y(), x(0.7), y(), 'right'],
  ]) {
    await page.mouse.move(fromX, fromY);
    await page.mouse.down({ button });
    await page.mouse.move(toX, toY);
    assert.ok(await overlay.isHidden());
    await page.mouse.up({ button });
    unchanged(initial, await clean('ignored mouse gesture'), 'ignored mouse gesture');
  }
  const captures = (await snapshot()).captures;
  await canvas.evaluate(node => {
    const rect = node.getBoundingClientRect();
    for (const [pointerType, isPrimary] of [['mouse', false], ['touch', true], ['pen', true]]) {
      for (const [type, offset, buttons] of [
        ['pointerdown', 150, 1], ['pointermove', 250, 1], ['pointerup', 250, 0],
      ]) {
        const event = new PointerEvent(type, { pointerId: 13, pointerType, isPrimary, button: 0,
          buttons, clientX: rect.left + offset, clientY: rect.top + 35, cancelable: true });
        if (!node.dispatchEvent(event)) throw new Error(`Default action cancelled for ${pointerType}`);
      }
    }
  });
  const ignored = await clean('ignored pointer types');
  assert.equal(ignored.captures, captures, 'ignored pointer must not attempt capture');
  unchanged(initial, ignored, 'ignored pointer types');

  for (const [label, cancel] of [
    ['Escape', () => page.keyboard.press('Escape')],
    ['pointercancel', () => canvas.evaluate(node => node.dispatchEvent(new PointerEvent('pointercancel', {
      pointerId: window.dragTest.pointerdown.id, pointerType: 'mouse',
    })))],
    ['lostpointercapture', () => canvas.evaluate(node => node.releasePointerCapture(window.dragTest.pointerdown.id))],
    ['window resize', () => page.setViewportSize({ width: 820, height: 760 })],
    ['canvas CSS resize', () => canvas.evaluate(node => { node.style.width = '591.75px'; })],
  ]) {
    const before = await snapshot();
    await begin();
    await cancel();
    // A real lostpointercapture is delivered as the next pointer event is processed.
    await page.mouse.move(x(0.8), y());
    await overlay.waitFor({ state: 'hidden' });
    unchanged(before, await clean(label), label);
    assert.equal(await sample.innerText(), prompt, label);
    await page.mouse.up();
    unchanged(before, await clean(label), `${label} release`);
    assert.equal(await sample.innerText(), prompt, `${label} release`);
    plot = await geometry();
  }

  for (const [label, act] of [
    ['form apply', async () => {
      await fillXRange(page, -0.5, 4.5);
      await page.locator('#x-max').press('Enter');
    }],
    ['data update', () => page.locator('#data').evaluate(node => node.click())],
    ['renderer change', async () => {
      await target.selectOption(backend === 'js' ? 'wasm-gc' : 'js');
      await ready();
    }],
    ['range reset', () => page.locator('#reset-x').evaluate(node => node.click())],
  ]) {
    const before = await snapshot();
    await begin();
    await act();
    const accepted = await clean(label);
    assert.equal(accepted.draws, before.draws + 1, label);
    await page.mouse.move(x(0.8), y());
    await page.mouse.up();
    unchanged(accepted, await clean(label), `stale gesture after ${label}`);
    if (label === 'renderer change') {
      await target.selectOption(backend);
      await ready();
      await canvas.evaluate(node => Object.assign(node.style, {
        width: '593.375px', height: '331.625px',
      }));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    plot = await geometry();
  }

  // Select X=2 and leave a different hovered row under the mouse at drag start.
  const next = page.getByRole('button', { name: 'Next sample' });
  await next.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  const selected = 'X 2 · Measured gap (null) · Reference 4';
  const selectedAnnouncement = `Sample 3: ${selected}`;
  assert.equal(await sample.innerText(), selected);
  await fillXRange(page, -0.25, 4.25);
  await page.locator('#x-max').press('Enter');
  const axNodes = async () => (await cdp.send('Accessibility.getFullAXTree')).nodes
    .filter(node => !node.ignored);
  const axContainsSelection = async () => (await axNodes())
    .some(node => node.name?.value?.includes(selectedAnnouncement));

  // A real click releases capture without another hover move to refresh the readout.
  const sampleOneX = x(1.25 / 4.5);
  const sampleOne = 'X 1 · Measured 3 · Reference 4';
  await fillXRange(page, -0.5, 4.5); // Leave a draft distinct from the confirmed scale.
  await page.mouse.move(sampleOneX, y());
  assert.equal(await sample.innerText(), sampleOne);
  const beforeClick = await snapshot();
  await page.mouse.click(sampleOneX, y());
  const afterClick = await clean('click');
  assert.equal(afterClick.captures, beforeClick.captures + 1);
  assert.equal(afterClick.losses, beforeClick.losses + 1);
  assert.equal(afterClick.overlayWrites, beforeClick.overlayWrites);
  assert.equal(await sample.innerText(), sampleOne);
  unchanged(beforeClick, afterClick, 'click');
  const nodes = await axNodes();
  assert.equal(nodes.find(node => node.role?.value === 'image')?.description?.value, sampleOne);
  assert.ok(nodes.some(node => node.name?.value?.includes(selectedAnnouncement)));

  // Cross the X=0/1 nearest-sample boundary when returning below the threshold.
  const midpoint = x(0.75 / 4.5);
  await page.mouse.move(midpoint + 2, y());
  assert.equal(await sample.innerText(), sampleOne);
  await page.mouse.down();
  await page.mouse.move(x(0.65), y());
  assert.ok(await overlay.isVisible());
  await page.mouse.move(midpoint - 2, y());
  assert.ok(await overlay.isHidden());
  assert.equal(await sample.innerText(), selected);
  await page.mouse.up();
  assert.equal(await sample.innerText(), 'X 0 · Measured 2 · Reference 3');
  unchanged(beforeClick, await clean('returned below threshold'), 'returned below threshold');

  await page.mouse.move(sampleOneX, y());
  await page.mouse.down();
  await page.mouse.move(sampleOneX, plot.bottom + 5);
  await page.mouse.up();
  assert.equal(await sample.innerText(), selected);
  unchanged(beforeClick, await clean('short release outside plot'), 'short release outside plot');
  assert.deepEqual(await geometry(), plot);
  await fillXRange(page, -0.25, 4.25);

  const beforeRight = await snapshot();
  await start(0.3);
  assert.notEqual(await sample.innerText(), selected);
  const afterDown = await snapshot();
  await page.mouse.move(x(1.07), y());
  assert.equal(await sample.innerText(), selected);
  const bounds = await overlay.boundingBox();
  assert.ok(bounds);
  assert.ok(Math.abs(bounds.x + bounds.width - plot.right) < 0.05);
  assert.ok(Math.abs(bounds.y - plot.top) < 0.05);
  assert.ok(Math.abs(bounds.y + bounds.height - plot.bottom) < 0.05);
  const atEdge = await snapshot();
  await page.mouse.move(x(1.09), plot.top - 12);
  const during = await snapshot();
  assert.equal(during.rectReads, afterDown.rectReads, 'drag motion must use cached geometry');
  assert.equal(during.overlayWrites, atEdge.overlayWrites, 'same clamped endpoint rewrote the overlay');
  unchanged(beforeRight, during, 'drag motion');
  await page.mouse.up();
  const afterRight = await clean('rightward commit');
  await compareCommit(beforeRight, afterRight);
  assert.equal(afterRight.fields[1], beforeRight.fields[1]);
  assert.equal(await sample.innerText(), selected);
  assert.deepEqual(afterRight.live, beforeRight.live);
  assert.ok(await axContainsSelection());

  await start(0.21);
  await page.mouse.move(x(0.05), y());
  assert.ok(await overlay.isVisible());
  // Release beyond the left edge without first sending a move at that X.
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', button: 'left', x: x(-0.1), y: y(),
  });
  const afterLeft = await clean('leftward commit');
  await compareCommit(afterRight, afterLeft);
  assert.equal(afterLeft.fields[0], afterRight.fields[0]);
  assert.equal(await sample.innerText(), prompt);
  assert.deepEqual(afterLeft.live, [...afterRight.live, '']);
  assert.equal(await axContainsSelection(), false);
  assert.deepEqual(errors, []);
}

export async function checkDragZoom(browser, demoUrl, oracleUrl, backends, prompt) {
  const oracle = await browser.newPage();
  try {
    await oracle.goto(oracleUrl + '/scripts/oracle.html');
    for (const backend of backends) {
      const page = await browser.newPage({ viewport: { width: 800, height: 760 }, deviceScaleFactor: 1.333 });
      try {
        await exercise(page, oracle, demoUrl, backend, prompt);
        console.log(`PASS ${backend}: demo mouse X zoom vs pinned cursor.drag, fractional geometry, cancellation and readout`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await oracle.close();
  }
}
