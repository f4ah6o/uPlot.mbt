import { loadFont, loadRenderer } from './renderer.js';

const canvas = document.querySelector('canvas');
const target = document.querySelector('#target');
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
for (const { name, color } of series) {
  const label = document.createElement('li');
  label.style.setProperty('--series-color', color);
  label.textContent = name;
  seriesKey.append(label);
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
let plot;
let plotCssWidth;
let firstSample = 0;
let endSample = 0;
let selected = null;
let dataset = 0;
let confirmedX = null;
const font = loadFont();

function paint() {
  renderer.draw();
  const { x_range, y_range, plot: nextPlot } = renderer.layout();
  plot = nextPlot;
  plotCssWidth = renderer.xValToPos(x_range.max);
  const { x } = chart.operations[dataset];
  firstSample = sampleBound(x, x_range.min, false);
  endSample = sampleBound(x, x_range.max, true);
  if (selected !== null && !(selected >= firstSample && selected < endSample)) clearSelection();
  restoreSample();
  syncSampleButtons();
  status.textContent = `X ${x_range.min} to ${x_range.max} · Y ${y_range.min} to ${y_range.max}`;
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

function sampleText(index) {
  const [x, values] = renderer.sampleAt(index);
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
  const empty = firstSample === endSample;
  previous.setAttribute('aria-disabled', empty || selected === firstSample);
  next.setAttribute('aria-disabled', empty || selected === endSample - 1);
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
    selected = selected === null ? (direction < 0 ? endSample - 1 : firstSample) :
      selected + direction;
    const text = sampleText(selected);
    showSample(text);
    syncSampleButtons();
    announcement.textContent = `Sample ${selected + 1}: ${text}`;
  });
}

canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || !plot || data.disabled) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width * canvas.width - plot.left;
  const y = (event.clientY - rect.top) / rect.height * canvas.height - plot.top;
  // Allow only floating-point round-off at the inclusive plot edges.
  const xTolerance = 4 * Number.EPSILON * canvas.width;
  const yTolerance = 4 * Number.EPSILON * canvas.height;
  if (!(x >= -xTolerance && x <= plot.width + xTolerance &&
        y >= -yTolerance && y <= plot.height + yTolerance)) {
    restoreSample();
    return;
  }
  const fraction = Math.max(0, Math.min(1, x / plot.width));
  try {
    const match = renderer.nearestXSample(fraction * plotCssWidth);
    if (match !== null) {
      showSample(sampleText(match[0]));
      return;
    }
  } catch {
    // A readout failure should leave the chart and selection intact.
  }
  restoreSample();
});
for (const type of ['pointerleave', 'pointercancel']) {
  canvas.addEventListener(type, event => {
    if (event.pointerType !== 'touch') restoreSample();
  });
}
window.addEventListener('scroll', restoreSample, { capture: true, passive: true });
window.addEventListener('resize', restoreSample);

async function switchRenderer() {
  target.disabled = data.disabled = rangeControls.disabled = true;
  firstSample = endSample = 0;
  syncSampleButtons();
  restoreSample();
  try {
    const candidate = await loadRenderer(target.value, await font);
    candidate.prepare(chart, canvas);
    candidate.create();
    candidate.apply(dataset);
    if (confirmedX && !candidate.setXRange(confirmedX.min, confirmedX.max)) {
      throw new Error('The renderer could not restore the X range.');
    }
    renderer = candidate;
    syncRangeFields();
    paint();
    data.disabled = rangeControls.disabled = false;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    target.disabled = false;
  }
}

target.addEventListener('change', switchRenderer);
data.addEventListener('click', () => {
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
  if (!renderer.setXRange(min, max)) {
    showRangeError('This X range cannot be displayed. Choose a different minimum or maximum.', [minX, maxX]);
    return;
  }
  confirmedX = { min, max };
  syncRangeFields();
  paint();
});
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
