// Look for white UI text on a colored surface. Runs in an isolated worker that
// stays alive between requests. Never download the engine or model.
const { parentPort } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { gunzipSync } = require("node:zlib");

function mask({ data, width: w, height: h }) {
  // A summed-area table gives a constant-time local contrast check per pixel.
  const stride = w + 1;
  const sum = new Uint32Array(stride * (h + 1));
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        k = i * 4;
      // Electron's native image bitmap uses BGRA on little-endian desktops.
      gray[i] = (data[k] + data[k + 1] * 6 + data[k + 2] * 3) / 10;
      row += gray[i];
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  const radius = 16;
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - radius),
      bottom = Math.min(y + radius, h);
    const a = top * stride,
      b = bottom * stride;
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - radius),
        right = Math.min(x + radius, w);
      const mean =
        (sum[b + right] - sum[b + left] - sum[a + right] + sum[a + left]) /
        ((right - left) * (bottom - top));
      const i = y * w + x;
      const ink = gray[i] > 194 && gray[i] > mean + 33 && mean < 165;
      data.fill(ink ? 0 : 255, i * 4, i * 4 + 3);
    }
  }
}

let engine;
let loading;

async function createEngine() {
  const { createOCREngine, supportsFastBuild } = await import("tesseract-wasm");
  const wasm = supportsFastBuild()
    ? "tesseract-core.wasm"
    : "tesseract-core-fallback.wasm";
  const instance = await createOCREngine({
    wasmBinary: readFileSync(
      join(dirname(require.resolve("tesseract-wasm")), wasm),
    ),
  });
  try {
    instance.loadModel(
      gunzipSync(
        readFileSync(
          require.resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"),
        ),
      ),
    );
    instance.setVariable("tessedit_pageseg_mode", "11");
    return instance;
  } catch (error) {
    instance.destroy();
    throw error;
  }
}

function getEngine() {
  if (engine) return Promise.resolve(engine);
  if (!loading) {
    loading = createEngine().then(
      (instance) => {
        engine = instance;
        loading = null;
        return instance;
      },
      (error) => {
        loading = null;
        throw error;
      },
    );
  }
  return loading;
}

function resetEngine() {
  const instance = engine;
  engine = null;
  try {
    instance?.destroy();
  } catch {}
}

async function locate({ data, width, height }) {
  const instance = await getEngine();
  try {
    mask({ data, width, height });
    instance.loadImage({ data, width, height });
    return instance.getTextBoxes("word");
  } catch (error) {
    resetEngine();
    throw error;
  }
}

async function handle(job) {
  let words = [];
  try {
    words = await locate(job);
  } catch {
    words = [];
  }
  parentPort.postMessage({ id: job.id, words });
}

let queue = Promise.resolve();
parentPort.on("message", (job) => {
  queue = queue.then(() => handle(job)).catch(() => {});
});
