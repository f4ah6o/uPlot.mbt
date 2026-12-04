import { loadFont, loadRenderer } from './renderer.js';

const canvas = document.querySelector('canvas');
const dragOverlay = document.querySelector('#x-drag');
const target = document.querySelector('#target');
const rendererError = document.querySelector('#renderer-error');
const data = document.querySelector('#data');
const rangeForm = document.querySelector('#x-range');
const rangeControls = rangeForm.querySelector('fieldset');
const minX = document.querySelector('#x-min');
const maxX = document.querySelector('#x-max');
const rangeError = document.querySelector('#x-range-error');
const status = document.querySelector('#chart-status');
const sample = document.querySelector('#sample');
const announcement = document.querySelector('#sample-announcement');
const previous = document.querySelector('#previous-sample');
const next = document.querySelector('#next-sample');
const samplePrompt = sample.textContent;
const series = [
  { name: 'Measured', color: '#005adc', width: 2 },
  { name: 'Reference', color: '#a44900', width: 2 },
];
const seriesKey = document.querySelector('#series-key');
const reference = document.createElement('input');
reference.type = 'checkbox';
reference.id = 'show-reference';
reference.defaultChecked = true;
reference.disabled = true;
for (const { name, color } of series) {
  const item = document.createElement('li');
  item.style.setProperty('--series-color', color);
  if (name === 'Reference') {
    const label = document.createElement('label');
    label.htmlFor = reference.id;
    label.append(reference, 'Show reference series');
    item.append(label);
  } else {
    item.textContent = name;
  }
  seriesKey.append(item);
}
const chart = {
  width: 640,
  height: 360,
  dpr: Math.min(window.devicePixelRatio || 1, 3),
  xAxis: { title: 'Time', size: 28, titleSize: 24, spacing: 50, fontSize: 12 },
  yAxis: { title: 'Value', size: 56, titleSize: 24, spacing: 30, fontSize: 12 },
  series,
  operations: [
    { kind: 'data', x: [0, 1, 2, 3, 4], series: [[1, 2, null, 4, 5], [2, 3, { kind: 'undefined' }, 2.5, null]] },
    { kind: 'data', x: [0, 1, 2, 3, 4], series: [[2, 3, null, 5, 7], [3, 4, 4, { kind: 'undefined' }, 6]] },
  ],
};
let renderer;
let activeTarget;
let referenceVisible = true;
let plot;
let plotCssWidth;
let xDomain;
let drag = null;
let touchTap = null;
let firstSample = 0;
let endSample = 0;
let selected = null;
let dataset = 0;
let confirmedX = null;
let fontPromise;

function getFont() {
  return fontPromise ??= loadFont().catch(error => {
    fontPromise = undefined;
    throw error;
  });
}

function paint({ preserveReadout = false } = {}) {
  cancelDrag();
  touchTap = null;
  renderer.draw();
  commitFrame(readFrame(renderer, preserveReadout));
}

function readFrame(source, preserveReadout = false) {
  const { x_range, y_range } = source.viewRanges();
  const plot = source.plotBox();
  const plotCssWidth = source.xValToPos(x_range.max);
  const { x } = chart.operations[dataset];
  const firstSample = sampleBound(x, x_range.min, false);
  const endSample = sampleBound(x, x_range.max, true);
  const visible = selected !== null && selected >= firstSample && selected < endSample;
  return {
    plot, plotCssWidth, xDomain: x_range, firstSample, endSample,
    clearSelected: selected !== null && !visible,
    readout: preserveReadout ? undefined : visible ? sampleText(selected, source) : samplePrompt,
    statusText: `X ${x_range.min} to ${x_range.max} · Y ${y_range.min} to ${y_range.max}`,
  };
}

function commitFrame(frame) {
  ({ plot, plotCssWidth, xDomain, firstSample, endSample } = frame);
  if (frame.clearSelected) clearSelection();
  if (frame.readout !== undefined) showSample(frame.readout);
  syncSampleButtons();
  status.textContent = frame.statusText;
}

function showRangeError(message = '', invalidFields = []) {
  for (const input of [minX, maxX]) {
    if (invalidFields.includes(input)) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  if (rangeError.textContent !== message) rangeError.textContent = message;
}

function syncRangeFields() {
  minX.value = confirmedX?.min ?? '';
  maxX.value = confirmedX?.max ?? '';
  showRangeError();
}

function showSample(text) {
  if (sample.textContent !== text) sample.textContent = text;
}

function clearSelection() {
  selected = null;
  announcement.replaceChildren();
}

// Both zoom edges are inclusive. Keep all equal X values in input order.
function sampleBound(x, edge, includeEqual) {
  let low = 0;
  let high = x.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (x[middle] < edge || (includeEqual && x[middle] === edge)) low = middle + 1;
    else high = middle;
  }
  return low;
}

function sampleText(index, source = renderer) {
  const [x, values] = source.sampleAt(index);
  return [`X ${x}`, ...values.map((value, i) => {
    const label = value === null ? 'gap (null)' : value === undefined ? 'gap (undefined)' : value;
    return `${series[i].name} ${label}`;
  })].join(' · ');
}

function restoreSample() {
  const visible = selected !== null && selected >= firstSample && selected < endSample;
  showSample(visible ? sampleText(selected) : samplePrompt);
}

function syncSampleButtons() {
  const empty = data.disabled || firstSample === endSample;
  previous.setAttribute('aria-disabled', empty || selected === firstSample);
  next.setAttribute('aria-disabled', empty || selected === endSample - 1);
}

function selectSample(index) {
  const text = sampleText(index);
  selected = index;
  showSample(text);
  syncSampleButtons();
  announcement.textContent = `Sample ${index + 1}: ${text}`;
}

for (const [button, direction] of [[previous, -1], [next, 1]]) {
  function guardEdge(event) {
    if (button.getAttribute('aria-disabled') !== 'true') return false;
    event.preventDefault();
    return true;
  }
  for (const type of ['pointerdown', 'pointerup']) button.addEventListener(type, guardEdge);
  for (const type of ['keydown', 'keyup']) {
    button.addEventListener(type, event => {
      if (event.key === 'Enter' || event.key === ' ') guardEdge(event);
    });
  }
  button.addEventListener('click', event => {
    if (guardEdge(event)) return;
    selectSample(selected === null ? (direction < 0 ? endSample - 1 : firstSample) :
      selected + direction);
  });
}

function plotHit(event) {
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width * canvas.width - plot.left;
  const y = (event.clientY - rect.top) / rect.height * canvas.height - plot.top;
  // Allow only floating-point round-off at the inclusive plot edges.
  const xTolerance = 4 * Number.EPSILON * canvas.width;
  const yTolerance = 4 * Number.EPSILON * canvas.height;
  if (!(x >= -xTolerance && x <= plot.width + xTolerance &&
        y >= -yTolerance && y <= plot.height + yTolerance)) return null;
  return { rect, fraction: Math.max(0, Math.min(1, x / plot.width)) };
}

// Observe touch gestures without claiming them. Only the browser's trusted
// click completes a tap; pointerup alone may still belong to a scroll.
const observeTouch = { capture: true, passive: true };
const tapSlop = 5;
const compatibilityClickDelay = 450; // Also accommodate the older mobile double-tap delay.
window.addEventListener('pointerdown', event => {
  if (!event.isTrusted) return;
  // An extra finger or a physical mouse/pen press supersedes the touch.
  // Compatibility mouse events from a touch do not include a fresh pointerdown.
  touchTap = null;
  if (event.pointerType !== 'touch' || event.target !== canvas || !event.isPrimary ||
      drag || !plot || data.disabled || !plotHit(event)) return;
  touchTap = { id: event.pointerId, x: event.clientX, y: event.clientY, release: null };
}, observeTouch);

function movedFromTap(tap, point) {
  return Math.hypot(point.clientX - tap.x, point.clientY - tap.y) >= tapSlop;
}

window.addEventListener('pointermove', event => {
  const tap = touchTap;
  if (!event.isTrusted || event.pointerType !== 'touch' || tap?.id !== event.pointerId || tap.release) return;
  if (movedFromTap(tap, event) || event.getCoalescedEvents?.().some(point => movedFromTap(tap, point))) {
    touchTap = null;
  }
}, observeTouch);

window.addEventListener('pointerup', event => {
  if (!event.isTrusted || event.pointerType !== 'touch' || touchTap?.id !== event.pointerId) return;
  if (!plot || data.disabled || movedFromTap(touchTap, event) || !plotHit(event)) touchTap = null;
  else touchTap.release = { x: event.clientX, y: event.clientY, time: event.timeStamp };
}, observeTouch);

window.addEventListener('pointercancel', event => {
  if (event.isTrusted && event.pointerType === 'touch' && touchTap?.id === event.pointerId) touchTap = null;
}, observeTouch);

function matchesTapClick(event, tap) {
  if (event.pointerType === 'touch') return event.pointerId === tap.id;
  // Older Safari used a MouseEvent for click. WebKit can also report a
  // touch-generated click as a mouse PointerEvent (WebKit bug 282988).
  if (event.pointerType && event.pointerType !== 'mouse') return false;
  const { x, y, time } = tap.release;
  const elapsed = event.timeStamp - time;
  return event.button === 0 && event.detail > 0 && elapsed >= 0 &&
    elapsed <= compatibilityClickDelay && Math.hypot(event.clientX - x, event.clientY - y) < tapSlop;
}

window.addEventListener('click', event => {
  if (!event.isTrusted) return;
  const tap = touchTap;
  touchTap = null; // A trusted click has only one chance to complete this tap.
  if (event.target !== canvas || !tap?.release || drag || !plot || data.disabled ||
      !matchesTapClick(event, tap)) return;
  const hit = plotHit(event);
  if (!hit) return;
  try {
    const match = renderer.nearestXSample(hit.fraction * plotCssWidth);
    if (match !== null) selectSample(match[0]);
  } catch {
    // As for hover, a failing readout must not affect chart state.
  }
}, observeTouch);

const dragThreshold = 5;

function cancelDrag() {
  if (!drag) return;
  const { pointerId } = drag;
  drag = null;
  if (!dragOverlay.hidden) dragOverlay.hidden = true;
  if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}

canvas.addEventListener('pointerdown', event => {
  if (drag || event.pointerType !== 'mouse' || !event.isPrimary ||
      event.button !== 0 || event.buttons !== 1 || !plot || data.disabled) return;
  const hit = plotHit(event);
  if (!hit || !Number.isFinite(xDomain.max - xDomain.min) || !(xDomain.min < xDomain.max)) return;
  const { rect, fraction } = hit;
  const surface = dragOverlay.parentElement.getBoundingClientRect();
  if (!(surface.width > 0 && surface.height > 0)) return;
  const left = rect.left + plot.left / canvas.width * rect.width;
  const width = plot.width / canvas.width * rect.width;
  const top = rect.top + plot.top / canvas.height * rect.height;
  const height = plot.height / canvas.height * rect.height;
  try {
    canvas.setPointerCapture(event.pointerId);
    if (!canvas.hasPointerCapture(event.pointerId)) return;
  } catch {
    return;
  }
  // Project viewport geometry into the overlay's containing block once.
  drag = {
    pointerId: event.pointerId, start: fraction * width, left, width, domain: xDomain, end: null,
    overlayLeft: (left - surface.left) / surface.width * 100,
    overlayScale: 100 / surface.width,
    overlayTop: (top - surface.top) / surface.height * 100 + '%',
    overlayHeight: height / surface.height * 100 + '%',
  };
});

function dragPosition(clientX) {
  return Math.max(0, Math.min(drag.width, clientX - drag.left));
}

function updateDrag(event) {
  if (event.pointerId !== drag.pointerId) return;
  if (event.buttons !== 1) {
    resetPointerInteraction();
    return;
  }
  const end = dragPosition(event.clientX);
  if (end === drag.end) return;
  drag.end = end;
  const span = Math.abs(end - drag.start);
  if (span < dragThreshold) {
    if (!dragOverlay.hidden) dragOverlay.hidden = true;
    return;
  }
  dragOverlay.style.left = drag.overlayLeft + Math.min(drag.start, end) * drag.overlayScale + '%';
  dragOverlay.style.width = span * drag.overlayScale + '%';
  if (dragOverlay.hidden) {
    dragOverlay.style.top = drag.overlayTop;
    dragOverlay.style.height = drag.overlayHeight;
    restoreSample();
    dragOverlay.hidden = false;
  }
}

canvas.addEventListener('pointerup', event => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const end = dragPosition(event.clientX);
  const { start, width, domain } = drag;
  cancelDrag();
  if (event.button !== 0) {
    restoreSample();
    return;
  }
  if (Math.abs(end - start) < dragThreshold) {
    showHoverSample(event);
    return;
  }
  const valueAt = position => position === width ? domain.max :
    domain.min + (position / width) * (domain.max - domain.min);
  const min = valueAt(Math.min(start, end));
  const max = valueAt(Math.max(start, end));
  if (!(min < max && applyXRange(min, max))) restoreSample();
});

function showHoverSample(event) {
  if (event.pointerType === 'touch' || (event.pointerType === 'mouse' && (event.buttons & 1)) ||
      !plot || data.disabled) return;
  const hit = plotHit(event);
  if (!hit) {
    restoreSample();
    return;
  }
  try {
    const match = renderer.nearestXSample(hit.fraction * plotCssWidth);
    if (match !== null) {
      showSample(sampleText(match[0]));
      return;
    }
  } catch {
    // A readout failure should leave the chart and selection intact.
  }
  restoreSample();
}
canvas.addEventListener('pointermove', event => {
  if (drag) updateDrag(event);
  else showHoverSample(event);
});
canvas.addEventListener('pointerleave', event => {
  if (!drag && event.pointerType !== 'touch') restoreSample();
});
canvas.addEventListener('pointercancel', event => {
  if (drag && event.pointerId === drag.pointerId) cancelDrag();
  if (!drag && event.pointerType !== 'touch') restoreSample();
});
canvas.addEventListener('lostpointercapture', event => {
  // The gesture that ended owns the readout once drag is cleared.
  if (drag && event.pointerId === drag.pointerId) resetPointerInteraction();
});
function resetPointerInteraction() {
  touchTap = null;
  cancelDrag();
  restoreSample();
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && drag) resetPointerInteraction();
});
window.addEventListener('scroll', resetPointerInteraction, { capture: true, passive: true });
window.addEventListener('resize', resetPointerInteraction);
let canvasSize;
new ResizeObserver(([{ contentRect: { width, height } }]) => {
  if (canvasSize && (width !== canvasSize.width || height !== canvasSize.height)) {
    resetPointerInteraction();
  }
  canvasSize = { width, height };
}).observe(canvas);

async function switchRenderer() {
  if (target.disabled) return;
  const requested = target.value;
  const label = target.selectedOptions[0]?.text ?? 'the selected renderer';
  let restoreFocus = document.activeElement === target;
  function trackFocus(event) {
    if (event.target !== target && event.target !== document.body) restoreFocus = false;
  }
  if (restoreFocus) document.addEventListener('focusin', trackFocus);
  cancelDrag();
  touchTap = null;
  target.disabled = data.disabled = rangeControls.disabled = reference.disabled = true;
  syncSampleButtons();
  let candidate;
  let frame;
  let geometry;
  try {
    if (requested !== activeTarget) {
      candidate = await loadRenderer(requested, await getFont());
      if (target.value !== requested) {
        candidate.destroy();
        candidate = undefined;
      } else {
        // prepare can clear the bitmap even when the dimensions stay the same.
        geometry = {
          width: canvas.width, height: canvas.height,
          cssWidth: canvas.style.width, cssHeight: canvas.style.height,
        };
        candidate.prepare(chart, canvas);
        candidate.create();
        candidate.apply(dataset);
        if (confirmedX && !candidate.setXRange(confirmedX.min, confirmedX.max)) {
          throw new Error('The renderer could not restore the X range.');
        }
        if (!referenceVisible && !candidate.setSeriesVisible(1, false)) {
          throw new Error('The renderer could not restore Reference visibility.');
        }
        candidate.draw();
        frame = readFrame(candidate);
      }
    }
  } catch {
    candidate?.destroy();
    candidate = undefined;
    if (geometry) {
      const { width, height, cssWidth, cssHeight } = geometry;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (canvas.style.width !== cssWidth) canvas.style.width = cssWidth;
      if (canvas.style.height !== cssHeight) canvas.style.height = cssHeight;
      renderer?.draw();
    }
    if (target.value === requested) {
      const activeLabel = Array.from(target.options).find(option => option.value === activeTarget)?.text;
      rendererError.textContent = renderer
        ? `Could not switch to ${label}. Still using ${activeLabel}.`
        : `Could not start ${label}. Choose another renderer to try again.`;
    }
  }
  if (candidate) {
    renderer?.destroy();
    renderer = candidate;
    activeTarget = requested;
    syncRangeFields();
  }
  target.value = activeTarget ?? target.value;
  reference.checked = referenceVisible;
  target.disabled = false;
  data.disabled = rangeControls.disabled = reference.disabled = !renderer;
  if (candidate) {
    commitFrame(frame);
    rendererError.textContent = '';
  } else {
    if (!renderer) status.textContent = 'No chart is loaded.';
    syncSampleButtons();
  }
  document.removeEventListener('focusin', trackFocus);
  if (restoreFocus && document.activeElement === document.body && document.hasFocus()) {
    target.focus({ preventScroll: true });
  }
}

target.addEventListener('change', switchRenderer);
reference.addEventListener('change', () => {
  const proposed = reference.checked;
  if (!reference.disabled && proposed !== referenceVisible &&
      renderer.setSeriesVisible(1, proposed)) {
    referenceVisible = proposed;
    paint({ preserveReadout: true });
  }
  reference.checked = referenceVisible;
});
data.addEventListener('click', () => {
  cancelDrag();
  const nextDataset = 1 - dataset;
  renderer.apply(nextDataset);
  dataset = nextDataset;
  clearSelection();
  confirmedX = null;
  syncRangeFields();
  paint();
});
rangeForm.addEventListener('input', () => showRangeError());
rangeForm.addEventListener('submit', event => {
  event.preventDefault();
  if (rangeControls.disabled) return;
  const invalidFields = [minX, maxX].filter(input =>
    input.validity.badInput || !Number.isFinite(input.valueAsNumber));
  if (invalidFields.length) {
    showRangeError('Enter a finite number for each X limit.', invalidFields);
    return;
  }
  const min = minX.valueAsNumber;
  const max = maxX.valueAsNumber;
  if (!(min < max)) {
    showRangeError('Minimum X must be less than maximum X.', [minX, maxX]);
    return;
  }
  applyXRange(min, max);
});

function applyXRange(min, max) {
  if (!renderer.setXRange(min, max)) {
    showRangeError('This X range cannot be displayed. Choose a different minimum or maximum.', [minX, maxX]);
    return false;
  }
  confirmedX = { min, max };
  syncRangeFields();
  paint();
  return true;
}
document.querySelector('#reset-x').addEventListener('click', () => {
  if (rangeControls.disabled) return;
  if (!renderer.resetXRange()) {
    showRangeError('The automatic X range could not be restored.');
    return;
  }
  confirmedX = null;
  syncRangeFields();
  paint();
});
await switchRenderer();
