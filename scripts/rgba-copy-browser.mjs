export async function checkRgbaCopy(browser, url, { xAxis, yAxis, series, operations }) {
  const page = await browser.newPage();
  try {
    // Observe the real generated bridge through a test-only module facade.
    await page.route('**/demo/assets/bridge.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: `
        import * as actual from '/_build/js/release/build/bridge/bridge.js';
        export * from '/_build/js/release/build/bridge/bridge.js';
        export const probe = { reads: 0 };
        export function render(...args) {
          const pixels = actual.render(...args);
          probe.actualPixels = pixels;
          return probe.source ? probe.source(pixels) : pixels;
        }
        export function byte_at(...args) {
          probe.reads++;
          return actual.byte_at(...args);
        }
      `,
    }));
    await page.goto(url + '/scripts/oracle.html');
    await page.evaluate(async config => {
      const { loadRenderer, loadFont } = await import('/demo/renderer.js');
      const { probe } = await import('/demo/assets/bridge.js');
      const check = (ok, label) => { if (!ok) throw new Error(label); };
      const font = await loadFont();
      const frame = document.body.appendChild(document.createElement('iframe'));
      const foreign = frame.contentWindow;
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const allocate = context.createImageData.bind(context);
      const canvasPut = context.putImageData.bind(context);
      const length = config.width * config.height * 4;
      const noLookup = () => { throw new Error('unexpected property lookup'); };
      class ByteSubclass extends Uint8Array {}
      class ClampedSubclass extends Uint8ClampedArray {}
      const synthetic = makeData => (width, height) => ({ width, height, data: makeData() });

      async function draw(label, {
        reads = length, writes = length, source, makeImage = allocate, fails = false,
        nativeCanvas = false, sameBytes = true, load = loadRenderer,
      } = {}) {
        const renderer = await load('js', font);
        let image;
        let draws = 0;
        context.createImageData = (...size) => (image = makeImage(...size));
        context.putImageData = value => {
          check(value === image, label + ': replaced ImageData');
          draws++;
          if (nativeCanvas) canvasPut(value, 0, 0);
        };
        probe.reads = 0;
        probe.source = source;
        renderer.prepare(config, canvas);
        renderer.create();
        renderer.apply(0);
        const data = image.data;
        let error;
        try {
          renderer.draw();
        } catch (caught) {
          error = caught;
        } finally {
          renderer.destroy();
        }
        check(Object.getPrototypeOf(probe.actualPixels) === Uint8Array.prototype,
          label + ': generated bridge output is not an ordinary Uint8Array');
        check(probe.reads === reads, label + ': bridge reads ' + probe.reads + ', expected ' + reads);
        check(fails ? error?.message === 'Index out of bounds' : error === undefined, label + ': ' + error);
        check(draws === Number(!fails), label + ': putImageData count');
        check(image.data === data, label + ': replaced destination');
        if (sameBytes) {
          const output = nativeCanvas
            ? context.getImageData(0, 0, config.width, config.height).data : data;
          for (let i = 0; i < writes; i++) check(output[i] === probe.actualPixels[i], label + ': byte ' + i);
        }
        return data;
      }

      await draw('ordinary', { reads: 0, nativeCanvas: true });
      const clampedPrototype = Uint8ClampedArray.prototype;
      Object.defineProperty(clampedPrototype, 'set', { get: noLookup, configurable: true });
      try {
        await draw('replaced inherited set', {
          reads: 0, nativeCanvas: true,
          makeImage(width, height) {
            const image = allocate(width, height);
            Object.defineProperty(image.data, 'set', { get: noLookup });
            return image;
          },
        });
      } finally {
        delete clampedPrototype.set;
      }
      const typedPrototype = Object.getPrototypeOf(clampedPrototype);
      const set = typedPrototype.set;
      let replacedSetRenderer;
      typedPrototype.set = Map.prototype.set;
      try {
        ({ loadRenderer: replacedSetRenderer } = await import('/demo/renderer.js?replaced-set'));
      } finally {
        typedPrototype.set = set;
      }
      await draw('unrelated native set before import', { load: replacedSetRenderer });

      await draw('cross-realm source', { source: bytes => new foreign.Uint8Array(bytes) });
      await draw('source subclass', { source: bytes => new ByteSubclass(bytes) });
      await draw('proxy source', {
        source: bytes => new Proxy(bytes, {
          getPrototypeOf: noLookup,
          get: (target, key) => target[key],
        }),
      });
      await draw('spoofed source prototype', {
        source: bytes => Object.setPrototypeOf(new Int8Array(bytes), Uint8Array.prototype),
        sameBytes: false,
      });
      await draw('alternate destination', { makeImage: synthetic(() => new Uint8Array(length)) });
      await draw('custom ImageData descriptor', {
        makeImage(width, height) {
          const image = allocate(width, height);
          Object.defineProperty(image, 'data', { value: image.data, enumerable: false });
          return image;
        },
      });
      await draw('cross-realm destination', {
        makeImage: (width, height) => new foreign.ImageData(width, height),
      });
      await draw('destination subclass', {
        makeImage: (width, height) => new ImageData(new ClampedSubclass(length), width, height),
      });
      await draw('proxy ImageData', {
        makeImage: (width, height) => new Proxy(allocate(width, height), {
          getPrototypeOf: noLookup,
          get: (target, key) => target[key],
        }),
      });
      await draw('short source', {
        source: bytes => bytes.subarray(0, length - 1), reads: length, writes: length - 1, fails: true,
      });
      await draw('short destination', {
        makeImage: synthetic(() => new Uint8ClampedArray(length - 1)), reads: length - 1, writes: length - 1,
      });
      await draw('detached source', {
        source(bytes) {
          const copy = bytes.slice();
          copy.buffer.transfer();
          return copy;
        },
        reads: 1, writes: 0, fails: true,
      });
      await draw('resizable source', {
        source(bytes) {
          const copy = new Uint8Array(new ArrayBuffer(length, { maxByteLength: length + 1 }));
          copy.set(bytes);
          return copy;
        },
      });
      let lengthReads = 0;
      await draw('shadowed source length', {
        source(bytes) {
          return Object.defineProperty(bytes, 'length', { get() { lengthReads++; return length; } });
        },
      });
      check(lengthReads === length, 'source length read count');
      const backing = new ArrayBuffer(length + 1);
      const overlap = await draw('overlapping views', {
        source(bytes) {
          const view = new Uint8Array(backing, 0, length);
          view.set(bytes);
          return view;
        },
        makeImage: (width, height) => new ImageData(new Uint8ClampedArray(backing, 1), width, height),
        sameBytes: false,
      });
      check(overlap.every(byte => byte === probe.actualPixels[0]), 'overlap lost sequential writes');
    }, { width: 224, height: 144, dpr: 1, xAxis, yAxis, series, operations });
  } finally {
    await page.close();
  }
  console.log('PASS JS RGBA copy: native ImageData, typed source, guarded fallback and exact bytes');
}
