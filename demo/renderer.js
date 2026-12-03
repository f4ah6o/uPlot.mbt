const bridgePath = target => `/_build/${target}/release/build/bridge/bridge`;
export const fontUrl = '/vendor/cousine/Cousine-Regular.ttf';

export async function loadFont() {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('The Cousine font could not be loaded.');
  return new Uint8Array(await response.arrayBuffer());
}

function allocateImage(context, width, height, dpr) {
  const w = width * dpr;
  const h = height * dpr;
  const pixelsWide = Math.round(w);
  const pixelsHigh = Math.round(h);
  // Match the chart's backing store limits before attempting an allocation.
  if (!(w >= 1 && h >= 1 && w * h <= 16_777_216 && pixelsWide * pixelsHigh <= 16_777_216)) {
    throw new RangeError('Invalid canvas size.');
  }
  return context.createImageData(pixelsWide, pixelsHigh);
}

function sizeCanvas(canvas, width, height, image) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
}

export async function loadRenderer(target, font) {
  if (!['js', 'wasm-gc'].includes(target)) throw new Error('Unknown render target.');
  const path = bridgePath(target);
  const api = target === 'js' ? await import(path + '.js') :
    (await WebAssembly.instantiateStreaming(fetch(path + '.wasm'))).instance.exports;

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
      resized = true;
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
