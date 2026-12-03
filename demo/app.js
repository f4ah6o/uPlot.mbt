import { loadFont, loadRenderer } from './renderer.js';

const canvas = document.querySelector('canvas');
const target = document.querySelector('#target');
const data = document.querySelector('#data');
const view = document.querySelector('#view');
const status = document.querySelector('[role="status"]');
const chart = {
  width: 640,
  height: 360,
  dpr: Math.min(window.devicePixelRatio || 1, 3),
  xAxis: { title: 'Time', size: 28, titleSize: 24, spacing: 50, fontSize: 12 },
  yAxis: { title: 'Value', size: 56, titleSize: 24, spacing: 30, fontSize: 12 },
  series: [{ color: '#005adc', width: 2 }],
  operations: [
    { kind: 'data', x: [0, 1, 2, 3, 4], series: [[1, 2, null, 4, 5]] },
    { kind: 'data', x: [0, 1, 2, 3, 4], series: [[2, 3, null, 5, 7]] },
    { kind: 'view', x: [0.5, 3.5], y: null },
    { kind: 'view', x: null, y: null },
  ],
};
let renderer;
let dataset = 0;
let zoomed = false;
const font = loadFont();

function paint() {
  renderer.draw();
  const { x_range, y_range } = renderer.layout();
  status.textContent = `X ${x_range.min} to ${x_range.max} · Y ${y_range.min} to ${y_range.max}`;
  view.textContent = zoomed ? 'Reset zoom' : 'Zoom in';
}

async function switchRenderer() {
  target.disabled = data.disabled = view.disabled = true;
  try {
    renderer = await loadRenderer(target.value, await font);
    renderer.prepare(chart, canvas);
    renderer.create();
    renderer.apply(dataset);
    if (zoomed) renderer.apply(2);
    paint();
    data.disabled = view.disabled = false;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    target.disabled = false;
  }
}

target.addEventListener('change', switchRenderer);
data.addEventListener('click', () => {
  dataset = 1 - dataset;
  renderer.apply(dataset);
  zoomed = false;
  paint();
});
view.addEventListener('click', () => {
  zoomed = !zoomed;
  renderer.apply(zoomed ? 2 : 3);
  paint();
});
await switchRenderer();
