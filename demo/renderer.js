const bridgePath = target => `/_build/${target}/release/build/bridge/bridge`;
export const fontUrl = '/vendor/cousine/Cousine-Regular.ttf';

export async function loadFont() {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('The Cousine font could not be loaded.');
  return new Uint8Array(await response.arrayBuffer());
}

export async function loadRenderer(target, font) {
  if (!['js', 'wasm-gc'].includes(target)) throw new Error('Unknown render target.');
  const path = bridgePath(target);
  const api = target === 'js' ? await import(path + '.js') :
    (await WebAssembly.instantiateStreaming(fetch(path + '.wasm'))).instance.exports;

  function transfer(bytes) {
    api.input_size(bytes.length);
    for (let i = 0; i < bytes.length; i++) api.input_byte(i, bytes[i]);
  }
  function snapshot(length) {
    const bytes = Uint8Array.from({ length }, (_, i) => api.snapshot_byte(i));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  transfer(font);
  api.load_font();
  let image;
  let context;
  let config;
  let canvas;
  function sizeCanvas(width, height) {
    canvas.width = Math.round(width * config.dpr);
    canvas.height = Math.round(height * config.dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    image = context.createImageData(canvas.width, canvas.height);
  }
  let resized = false;
  return {
    prepare(nextConfig, nextCanvas) {
      config = nextConfig;
      canvas = nextCanvas;
      transfer(new TextEncoder().encode(JSON.stringify(config)));
      api.prepare();
      context = canvas.getContext('2d', { willReadFrequently: true });
      sizeCanvas(config.width, config.height);
      resized = false;
    },
    create() {
      api.create();
      if (resized) {
        sizeCanvas(config.width, config.height);
        resized = false;
      }
    },
    apply(index) {
      api.apply(index);
      const op = config.operations[index];
      if (op.kind === 'resize') {
        sizeCanvas(op.width, op.height);
        resized = true;
      }
    },
    draw() {
      api.render();
      if (target === 'js') {
        for (let i = 0; i < image.data.length; i++) image.data[i] = api.byte_at(i);
      } else {
        const words = new DataView(image.data.buffer);
        for (let offset = 0; offset < image.data.length; offset += 4) {
          words.setInt32(offset, api.rgba_at(offset >>> 2), true);
        }
      }
      context.putImageData(image, 0, 0);
    },
    layout: () => snapshot(api.snapshot_size()),
    range: ({ min, max, padding, zeroAffinity }) =>
      snapshot(api.range_snapshot(min, max, padding, Number(zeroAffinity))),
  };
}
