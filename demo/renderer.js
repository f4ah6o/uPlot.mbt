export const fontUrl = new URL('./assets/Cousine-Regular.ttf', import.meta.url).href;
const MAX_CANVAS_AXIS_PIXELS = 32_768;

export async function loadFont() {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('The Cousine font could not be loaded.');
  return new Uint8Array(await response.arrayBuffer());
}

function allocateImage(context, width, height, dpr) {
  const w = width * dpr;
  const h = height * dpr;
  const pixelsWide = Math.floor(w + 0.5);
  const pixelsHigh = Math.floor(h + 0.5);
  // Match the chart's backing store limits before attempting an allocation.
  if (!(w >= 1 && h >= 1 && w * h <= 16_777_216 && pixelsWide * pixelsHigh <= 16_777_216)) {
    throw new RangeError('Invalid canvas size.');
  }
  // ImageData can allocate dimensions that the Canvas backing store cannot draw.
  if (pixelsWide > MAX_CANVAS_AXIS_PIXELS || pixelsHigh > MAX_CANVAS_AXIS_PIXELS) {
    throw new RangeError(`Canvas backing width and height must each be at most ${MAX_CANVAS_AXIS_PIXELS} pixels.`);
  }
  return context.createImageData(pixelsWide, pixelsHigh);
}

function sizeCanvas(canvas, width, height, image) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
}

function copyDataArray(array, convert) {
  if (!Array.isArray(array)) throw new TypeError('Expected an array.');
  const { value: length } = Object.getOwnPropertyDescriptor(array, 'length');
  if (!Number.isInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new TypeError('Invalid array length.');
  }
  // Serialize fresh arrays without running caller methods or inherited toJSON hooks.
  const result = Object.setPrototypeOf([], null);
  for (let i = 0; i < length; i++) {
    const entry = Object.getOwnPropertyDescriptor(array, i);
    if (!entry || !Object.hasOwn(entry, 'value')) throw new TypeError('Expected an own array entry.');
    result[i] = convert(entry.value);
  }
  return result;
}

function finiteNumber(value) {
  if (!Number.isFinite(value)) throw new TypeError('Expected a finite number.');
  return value;
}

export async function loadRenderer(target, font) {
  if (!['js', 'wasm-gc'].includes(target)) throw new Error('Unknown render target.');
  const api = target === 'js' ? await import('./assets/bridge.js') :
    (await WebAssembly.instantiateStreaming(
      fetch(new URL('./assets/bridge.wasm', import.meta.url)),
    )).instance.exports;

  function transfer(bytes) {
    const input = api.new_input(bytes.length);
    for (let i = 0; i < bytes.length; i++) api.set_input_byte(input, i, bytes[i]);
    return input;
  }
  const decoder = new TextDecoder();
  function snapshot(data) {
    const length = api.snapshot_size(data);
    const bytes = Uint8Array.from({ length }, (_, i) => api.snapshot_byte(data, i));
    return JSON.parse(decoder.decode(bytes));
  }

  const renderer = api.new_renderer(transfer(font));
  let image;
  let context;
  let config;
  let canvas;
  let currentSize;
  let resized = false;
  return {
    prepare(nextConfig, nextCanvas) {
      const accepted = structuredClone(nextConfig);
      const serialized = JSON.stringify(accepted, (_, value) => {
        // JSON would otherwise turn a non-finite Y into an accepted null gap.
        if (typeof value === 'number' && !Number.isFinite(value)) {
          throw new RangeError('Chart configuration numbers must be finite.');
        }
        return value;
      });
      const { width, height, dpr } = accepted;
      const nextContext = nextCanvas.getContext('2d', { willReadFrequently: true });
      const nextImage = allocateImage(nextContext, width, height, dpr);
      api.prepare(renderer, transfer(new TextEncoder().encode(serialized)));
      sizeCanvas(nextCanvas, width, height, nextImage);
      config = accepted;
      canvas = nextCanvas;
      context = nextContext;
      image = nextImage;
      currentSize = undefined;
      resized = false;
    },
    create() {
      const { width, height, dpr } = config;
      const nextImage = resized ? allocateImage(context, width, height, dpr) : image;
      api.create(renderer);
      if (resized) {
        sizeCanvas(canvas, width, height, nextImage);
        image = nextImage;
        resized = false;
      }
      currentSize = { width, height };
    },
    apply(index) {
      const op = config.operations[index];
      if (op?.kind !== 'resize') {
        api.apply(renderer, index);
        return;
      }
      const { width, height } = op;
      const nextImage = allocateImage(context, width, height, config.dpr);
      api.apply(renderer, index);
      sizeCanvas(canvas, width, height, nextImage);
      image = nextImage;
      if (currentSize) currentSize = { width, height };
      resized = true;
    },
    setData(x, series, options) {
      if (!currentSize) return false;
      try {
        let preserveView = false;
        if (options !== undefined) {
          if (options === null || typeof options !== 'object' || Array.isArray(options)) return false;
          const entry = Object.getOwnPropertyDescriptor(options, 'preserveView');
          if (entry) {
            if (!Object.hasOwn(entry, 'value') || typeof entry.value !== 'boolean') return false;
            preserveView = entry.value;
          }
        }
        const data = {
          __proto__: null,
          x: copyDataArray(x, finiteNumber),
          series: copyDataArray(series, row => copyDataArray(row, value => {
            if (value === undefined) return { __proto__: null, kind: 'undefined' };
            return value === null ? null : finiteNumber(value);
          })),
        };
        const input = transfer(new TextEncoder().encode(JSON.stringify(data)));
        return Boolean(api.set_data(renderer, input, preserveView ? 1 : 0));
      } catch {
        return false;
      }
    },
    setSize(width, height) {
      // Match the constructor's fractional CSS sizes and pass Doubles to both backends.
      if (!currentSize || !Number.isFinite(width) || !Number.isFinite(height) ||
          width <= 0 || height <= 0 ||
          (width === currentSize.width && height === currentSize.height)) return false;
      let nextImage;
      let nextSize;
      try {
        nextSize = { width, height };
        nextImage = allocateImage(context, width, height, config.dpr);
        if (!api.set_size(renderer, width, height)) return false;
      } catch {
        return false;
      }
      // Canvas dimension assignments clear pixels. Allocate and validate the layout first.
      sizeCanvas(canvas, width, height, nextImage);
      image = nextImage;
      currentSize = nextSize;
      resized = true;
      return true;
    },
    setSeriesVisible(index, visible) {
      if (!currentSize || typeof visible !== 'boolean' || !Number.isInteger(index) ||
          index < 0 || index > 0x7fffffff || index >= config.series.length) return false;
      return Boolean(api.set_series_visible(renderer, index, visible ? 1 : 0));
    },
    setXRange(min, max) {
      if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
      return Boolean(api.set_x_range(renderer, min, max));
    },
    resetXRange: () => Boolean(api.reset_x_range(renderer)),
    draw() {
      const pixels = api.render(renderer);
      if (target === 'js') {
        for (let i = 0; i < image.data.length; i++) image.data[i] = api.byte_at(pixels, i);
      } else {
        const words = new DataView(image.data.buffer);
        for (let offset = 0; offset < image.data.length; offset += 4) {
          words.setInt32(offset, api.rgba_at(pixels, offset >>> 2), true);
        }
      }
      context.putImageData(image, 0, 0);
    },
    layout: () => snapshot(api.layout_snapshot(renderer)),
    xValToPos: value => api.x_val_to_pos(renderer, value),
    nearestXSample: positionCss => snapshot(api.nearest_x_sample(renderer, positionCss)),
    sampleAt(index) {
      // Wasm converts to i32, so reject values that would coerce or wrap.
      if (!Number.isInteger(index) || index < 0 || index > 0x7fffffff) return null;
      const row = snapshot(api.sample_at(renderer, index));
      if (row !== null) {
        for (const [i, value] of row[1].entries()) {
          if (value === 'undefined') row[1][i] = undefined;
        }
      }
      return row;
    },
    range: ({ min, max, padding, zeroAffinity }) =>
      snapshot(api.range_snapshot(min, max, padding, Number(zeroAffinity))),
  };
}
