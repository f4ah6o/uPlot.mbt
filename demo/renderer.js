export const fontUrl = new URL('./assets/Cousine-Regular.ttf', import.meta.url).href;
const MAX_CANVAS_AXIS_PIXELS = 32_768;

export async function loadFont() {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('The Cousine font could not be loaded.');
  return new Uint8Array(await response.arrayBuffer());
}

function backingSize(width, height, dpr) {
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
  return [pixelsWide, pixelsHigh];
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

function transfer(api, bytes) {
  const input = api.new_input(bytes.length);
  for (let i = 0; i < bytes.length; i++) api.set_input_byte(input, i, bytes[i]);
  return input;
}

export async function loadRenderer(target, font) {
  if (!['js', 'wasm-gc'].includes(target)) throw new Error('Unknown render target.');
  const api = target === 'js' ? await import('./assets/bridge.js') :
    (await WebAssembly.instantiateStreaming(
      fetch(new URL('./assets/bridge.wasm', import.meta.url)),
    )).instance.exports;

  return wrapRenderer(target, api, api.new_renderer(transfer(api, font)));
}

function wrapRenderer(target, api, renderer) {
  const decoder = new TextDecoder();
  function snapshot(data) {
    if (!renderer) return null;
    const bridge = api;
    const length = bridge.snapshot_size(data);
    const bytes = Uint8Array.from({ length }, (_, i) => bridge.snapshot_byte(data, i));
    const value = JSON.parse(decoder.decode(bytes));
    return renderer ? value : null;
  }

  let image;
  let context;
  let config;
  let canvas;
  let currentSize;
  let resized = false;

  // User-provided inputs and wrapped Canvas methods can synchronously destroy
  // the renderer. Check again before committing state or touching the canvas.
  function allocateImage(context, width, height, dpr) {
    const [w, h] = backingSize(width, height, dpr);
    if (!renderer) return;
    const createImageData = context.createImageData;
    if (renderer) return createImageData.call(context, w, h);
  }

  function sizeCanvas(canvas, width, height, image) {
    const pixelsWide = image.width;
    if (!renderer) return false;
    const pixelsHigh = image.height;
    if (!renderer) return false;
    const cssWidth = width + 'px';
    if (!renderer) return false;
    const cssHeight = height + 'px';
    if (!renderer) return false;
    canvas.width = pixelsWide;
    if (!renderer) return false;
    canvas.height = pixelsHigh;
    if (!renderer) return false;
    const style = canvas.style;
    if (!renderer) return false;
    style.width = cssWidth;
    if (!renderer) return false;
    style.height = cssHeight;
    return Boolean(renderer);
  }

  function encodeInput(value) {
    const bytes = new TextEncoder().encode(value);
    if (renderer) return transfer(api, bytes);
  }

  return {
    destroy() {
      renderer = undefined;
      api = undefined;
      canvas = undefined;
      context = undefined;
      image = undefined;
      config = undefined;
      currentSize = undefined;
    },
    prepare(nextConfig, nextCanvas) {
      if (!renderer) return;
      const accepted = structuredClone(nextConfig);
      if (!renderer) return;
      const serialized = JSON.stringify(accepted, (_, value) => {
        // JSON would otherwise turn a non-finite Y into an accepted null gap.
        if (typeof value === 'number' && !Number.isFinite(value)) {
          throw new RangeError('Chart configuration numbers must be finite.');
        }
        return value;
      });
      if (!renderer) return;
      const { width, height, dpr } = accepted;
      const getContext = nextCanvas.getContext;
      if (!renderer) return;
      const nextContext = getContext.call(nextCanvas, '2d', { willReadFrequently: true });
      if (!renderer) return;
      const nextImage = allocateImage(nextContext, width, height, dpr);
      if (!renderer) return;
      const input = encodeInput(serialized);
      if (!renderer) return;
      api.prepare(renderer, input);
      if (!sizeCanvas(nextCanvas, width, height, nextImage)) return;
      config = accepted;
      canvas = nextCanvas;
      context = nextContext;
      image = nextImage;
      currentSize = undefined;
      resized = false;
    },
    create() {
      if (!renderer) return;
      const { width, height, dpr } = config;
      const nextImage = resized ? allocateImage(context, width, height, dpr) : image;
      if (!renderer) return;
      api.create(renderer);
      if (resized) {
        if (!sizeCanvas(canvas, width, height, nextImage)) return;
        image = nextImage;
        resized = false;
      }
      currentSize = { width, height };
    },
    apply(index) {
      if (!renderer) return;
      const operations = config.operations;
      // Resolve an object's property key before entering the JS bridge so
      // its array lookup cannot run caller coercion with a live chart handle.
      const key = Object(index) === index ? Reflect.ownKeys({ [index]: null })[0] : index;
      if (!renderer) return;
      const op = operations[key];
      const resize = op?.kind === 'resize';
      const nextImage = resize ? allocateImage(context, op.width, op.height, config.dpr) : undefined;
      if (!renderer) return;
      const bridgeIndex = target === 'wasm-gc' ? +index : key;
      if (!renderer) return;
      api.apply(renderer, bridgeIndex);
      if (!resize || !sizeCanvas(canvas, op.width, op.height, nextImage)) return;
      image = nextImage;
      if (currentSize) currentSize = { width: op.width, height: op.height };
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
        if (!renderer) return false;
        const data = {
          __proto__: null,
          x: copyDataArray(x, finiteNumber),
          series: copyDataArray(series, row => copyDataArray(row, value => {
            if (value === undefined) return { __proto__: null, kind: 'undefined' };
            return value === null ? null : finiteNumber(value);
          })),
        };
        if (!renderer) return false;
        const input = encodeInput(JSON.stringify(data));
        if (!renderer) return false;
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
        if (!renderer || !api.set_size(renderer, width, height)) return false;
      } catch {
        return false;
      }
      // Canvas dimension assignments clear pixels. Allocate and validate the layout first.
      if (!sizeCanvas(canvas, width, height, nextImage)) return false;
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
      if (!renderer || !Number.isFinite(min) || !Number.isFinite(max)) return false;
      return Boolean(api.set_x_range(renderer, min, max));
    },
    resetXRange: () => Boolean(renderer && api.reset_x_range(renderer)),
    draw() {
      if (!renderer) return;
      const pixels = api.render(renderer);
      const data = image.data;
      if (!renderer) return;
      if (target === 'js') {
        for (let i = 0; i < data.length; i++) data[i] = api.byte_at(pixels, i);
      } else {
        const words = new DataView(data.buffer);
        for (let offset = 0; offset < data.length; offset += 4) {
          words.setInt32(offset, api.rgba_at(pixels, offset >>> 2), true);
        }
      }
      if (!renderer) return;
      const putImageData = context.putImageData;
      if (renderer) putImageData.call(context, image, 0, 0);
    },
    layout: () => renderer ? snapshot(api.layout_snapshot(renderer)) : null,
    plotBox: () => renderer && currentSize ? snapshot(api.plot_box_snapshot(renderer)) : null,
    xValToPos(value) {
      if (!renderer) return null;
      if (target === 'wasm-gc') value = +value;
      if (!renderer) return null;
      const position = api.x_val_to_pos(renderer, value);
      return renderer ? position : null;
    },
    nearestXSample(positionCss) {
      if (!renderer) return null;
      if (target === 'wasm-gc') positionCss = +positionCss;
      return renderer ? snapshot(api.nearest_x_sample(renderer, positionCss)) : null;
    },
    sampleAt(index) {
      // Wasm converts to i32, so reject values that would coerce or wrap.
      if (!renderer || !Number.isInteger(index) || index < 0 || index > 0x7fffffff) return null;
      const row = snapshot(api.sample_at(renderer, index));
      if (row !== null) {
        for (const [i, value] of row[1].entries()) {
          if (value === 'undefined') row[1][i] = undefined;
        }
      }
      return row;
    },
    range(options) {
      if (!renderer) return null;
      const { min, max, padding, zeroAffinity } = options;
      const zero = Number(zeroAffinity);
      return renderer ? snapshot(api.range_snapshot(min, max, padding, zero)) : null;
    },
  };
}
