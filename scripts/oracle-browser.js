// Adapted from the pinned upstream recorder's Path2D snapshots and copy
// semantics. Calls still reach Chromium so the same frame supplies the PNG.
export function recordCanvas() {
  const paths = new WeakMap();
  const NativePath = window.Path2D;
  const context = CanvasRenderingContext2D.prototype;
  const replace = (object, key, wrap) => {
    const original = object[key];
    object[key] = wrap(original);
    return () => { object[key] = original; };
  };
  const restore = [replace(window, 'Path2D', Original => class extends Original {
    constructor(source) {
      super(source);
      paths.set(this, structuredClone(paths.get(source) ?? []));
    }
  })];
  for (const name of ['moveTo', 'lineTo', 'rect', 'closePath', 'addPath']) {
    restore.push(replace(NativePath.prototype, name, original => function (...args) {
      const log = paths.get(this);
      if (log) {
        if (name === 'addPath') {
          if (args.length !== 1) throw new Error('Transformed addPath in the oracle.');
          log.push(...structuredClone(paths.get(args[0]) ?? []));
        } else {
          log.push([name, ...args]);
        }
      }
      return original.apply(this, args);
    }));
  }
  const states = new WeakMap();
  const state = ctx => {
    if (!states.has(ctx)) states.set(ctx, [[]]);
    return states.get(ctx);
  };
  const strokes = [];
  const labels = [];
  for (const [name, capture] of Object.entries({
    save() { state(this).push(state(this).at(-1).slice()); },
    restore() { if (state(this).length > 1) state(this).pop(); },
    clip(path) { state(this).at(-1).push(structuredClone(paths.get(path))); },
    stroke(path) {
      if (path) strokes.push({
        color: this.strokeStyle,
        path: structuredClone(paths.get(path)),
        clips: structuredClone(state(this).at(-1)),
        transform: this.getTransform().toString(),
      });
    },
    fillText(text, x, y) {
      const point = this.getTransform().transformPoint({ x, y });
      labels.push({ text, x: point.x, y: point.y });
    },
  })) {
    restore.push(replace(context, name, original => function (...args) {
      capture.apply(this, args);
      return original.apply(this, args);
    }));
  }
  return {
    strokes, labels,
    clear() { strokes.length = labels.length = 0; },
    dispose() { for (const undo of restore.reverse()) undo(); },
  };
}

function dataFor(op) {
  return [op.x, ...op.series.map(samples => samples.map(value =>
    value?.kind === 'undefined' ? undefined : value))];
}

function axisOptions(axis, side) {
  return {
    side, label: axis.title || undefined, size: axis.size, labelSize: axis.titleSize,
    font: `${axis.fontSize}px Cousine`, labelFont: `${axis.fontSize}px Cousine`,
    space: axis.spacing, gap: 4, labelGap: 4,
    grid: { stroke: '#e9e9e9', width: 1 },
    ticks: { stroke: '#aaaaaa', width: 1, size: 5 },
  };
}

function seriesPath(style) {
  switch (style) {
    case 'linear': return uPlot.paths.linear();
    case 'stepAfter': return uPlot.paths.stepped({ align: 1 });
    case 'stepBefore': return uPlot.paths.stepped({ align: -1 });
    default: throw new Error(`Unknown path style: ${style}`);
  }
}

export function prepareUpstream(config, { time = false } = {}) {
  const data = config.operations.map(op => op.kind === 'data' ? dataFor(op) : null);
  const tickAware = config.yAutoRange === 'tickAware';
  const yAxis = axisOptions(config.yAxis, 3);
  if (tickAware) delete yAxis.space;
  const options = {
    width: config.width, height: config.height, padding: [12, 12, 12, 12],
    cursor: { show: false }, legend: { show: false }, select: { show: false },
    pxAlign: 0,
    scales: {
      x: { time },
      y: tickAware ? { axis: 1 } :
        { range: (_chart, min, max) => min == null ? [0, 100] : uPlot.rangeNum(min, max, 0.1, true) },
    },
    axes: [axisOptions(config.xAxis, 2), yAxis],
    series: [{}, ...config.series.map(style => ({
      stroke: style.color, width: style.width, points: { show: false }, pxAlign: 0,
      spanGaps: style.spanGaps ?? false,
      ...(style.pathStyle === undefined ? {} : { paths: seriesPath(style.pathStyle) }),
    }))],
  };
  const host = document.querySelector('#upstream');
  let chart;
  return {
    create() { chart = new uPlot(options, data[0], host); },
    resize(width, height, dpr) {
      chart.batch(() => {
        chart.setPxRatio(dpr);
        chart.setSize({ width, height });
      });
    },
    apply(index) {
      const op = config.operations[index];
      chart.batch(() => {
        if (op.kind === 'data') chart.setData(data[index], true);
        else if (op.kind === 'resize') chart.setSize({ width: op.width, height: op.height });
        else {
          const domain = bounds => ({ min: bounds?.[0] ?? null, max: bounds?.[1] ?? null });
          chart.setScale('x', domain(op.x));
          chart.setScale('y', domain(op.y));
        }
      });
    },
    replaceDataRetainingX(index, xForAutoY) {
      chart.batch(() => {
        chart.setData(data[index], false);
        if (xForAutoY) {
          // Reapply explicit X to pick the new visible indices and request a
          // fresh Auto Y scan over those picks. setData(false) alone is not
          // the oracle for Auto Y.
          chart.setScale('x', { min: xForAutoY[0], max: xForAutoY[1] });
          chart.setScale('y', { min: null, max: null });
        } else {
          // Redraw without resetting scales. This case keeps both explicit
          // ranges and uses matching visible indices before and after.
          chart.redraw(false);
        }
      });
      const [first, last] = chart.series[0].idxs;
      return chart.data[0].slice(first, last + 1);
    },
    get canvas() { return chart.ctx.canvas; },
    hideSeries(index, explicitY) {
      chart.batch(() => {
        chart.setSeries(index + 1, { show: false });
        // setSeries requests a Y rescale. Compare explicit Y at the same domain.
        if (explicitY) chart.setScale('y', { min: explicitY[0], max: explicitY[1] });
      });
      const [first, last] = chart.series[0].idxs;
      return chart.data[0].slice(first, last + 1).map((x, offset) =>
        [x, ...chart.series.slice(1).flatMap((series, i) =>
          series.show ? [chart.data[i + 1][first + offset]] : [])]);
    },
    snapshot() {
      const { left, top, width, height } = chart.bbox;
      const range = key => ({ min: chart.scales[key].min, max: chart.scales[key].max });
      const ticks = (index, key) => chart.axes[index]._splits.map((value, i) => ({
        value, label: chart.axes[index]._values[i], position: chart.valToPos(value, key, true),
      }));
      return {
        plot: { left, top, width, height }, x_range: range('x'), y_range: range('y'),
        x_ticks: ticks(0, 'x'), y_ticks: ticks(1, 'y'),
      };
    },
    destroy() { chart.destroy(); },
  };
}

export function whitePng(canvas) {
  const opaque = document.createElement('canvas');
  opaque.width = canvas.width;
  opaque.height = canvas.height;
  const ctx = opaque.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, opaque.width, opaque.height);
  ctx.drawImage(canvas, 0, 0);
  return opaque.toDataURL('image/png').split(',')[1];
}
