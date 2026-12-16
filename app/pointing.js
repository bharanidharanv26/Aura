const { Worker } = require("node:worker_threads");

const READ_TIMEOUT = 700;
const IDLE_TIMEOUT = 120000;
const MAX_PIXELS = 4_000_000;

// Accept only an unambiguous, complete label. Never turn a match into input.
function matchLabel(words, target, width, height) {
  const clean = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const full = clean(target).replace(/^(?:the )/, "");
  // "the copy link" may name a "Copy link" control or a "Copy" link.
  const names = [full, full.replace(/ (?:button|tab|link)$/, "")];
  if (names[1].length < 2 || /[^\x00-\x7f]/.test(target)) return null;
  const matches = [];
  let line = [];
  for (const word of words) {
    const text = clean(word.text);
    if (text) line.push({ ...word, text });
    if (!(word.flags & 2)) continue;
    if (
      line.length > 1 &&
      line[0].confidence < 0.65 &&
      /^(?:ii|ll|il|li|1)$/.test(line[0].text)
    )
      line.shift();
    if (
      names.includes(line.map((w) => w.text).join(" ")) &&
      line.every((w) => w.confidence >= 0.78)
    ) {
      const rects = line.map((w) => w.rect);
      const x = Math.round(
        (500 * (rects[0].left + rects.at(-1).right)) / width,
      );
      const y = Math.round(
        (500 *
          (Math.min(...rects.map((r) => r.top)) +
            Math.max(...rects.map((r) => r.bottom)))) /
          height,
      );
      if (x >= 0 && x <= 1000 && y >= 0 && y <= 1000) matches.push({ x, y });
    }
    line = [];
  }
  return matches.length === 1 ? matches[0] : null;
}

function decodeFrame(frame) {
  const { nativeImage } = require("electron");
  const img = nativeImage.createFromDataURL(frame);
  const { width, height } = img.getSize();
  if (!width || !height || width * height > MAX_PIXELS) return null;
  return { width, height, data: img.toBitmap() };
}

// Keep one OCR worker and its engine alive across requests. Requests carry an
// id so a timed-out or aborted response can never resolve a later request.
class LabelPool {
  constructor(options = {}) {
    this.timeout = options.timeout ?? READ_TIMEOUT;
    this.idleMs = options.idleMs ?? IDLE_TIMEOUT;
    this.decode = options.decode ?? decodeFrame;
    this.createWorker =
      options.createWorker ??
      (() =>
        new Worker(require.resolve("./label-worker"), {
          stdout: true,
          stderr: true,
          env: {},
        }));
    this.worker = null;
    this.pending = new Map();
    this.nextId = 0;
    this.idleTimer = null;
  }

  ensureWorker() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.worker) return this.worker;
    const worker = (this.worker = this.createWorker());
    worker.on("message", (message) => this.receive(worker, message));
    worker.on("error", () => this.fail(worker));
    worker.on("exit", () => this.fail(worker));
    worker.unref?.();
    return worker;
  }

  receive(worker, message) {
    if (worker !== this.worker) return;
    const request = this.pending.get(message?.id);
    if (!request) return;
    this.settle(message.id, {
      words: message.words,
      width: request.width,
      height: request.height,
    });
  }

  settle(id, value) {
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    clearTimeout(request.timer);
    request.signal?.removeEventListener("abort", request.abort);
    request.resolve(value);
    this.afterSettle();
  }

  afterSettle() {
    if (this.pending.size) return;
    this.worker?.unref?.();
    if (!this.worker) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.worker || this.pending.size) return;
      const worker = this.worker;
      this.worker = null;
      this.idleTimer = null;
      worker.terminate();
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  fail(worker) {
    if (worker !== this.worker) return;
    this.worker = null;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    for (const id of [...this.pending.keys()]) this.settle(id, null);
  }

  read(frame, signal) {
    if (!frame || signal?.aborted) return Promise.resolve(null);
    let image;
    try {
      image = this.decode(frame);
    } catch {
      return Promise.resolve(null);
    }
    if (!image) return Promise.resolve(null);
    const { width, height, data } = image;
    if (!width || !height || width * height > MAX_PIXELS)
      return Promise.resolve(null);
    let worker;
    try {
      worker = this.ensureWorker();
    } catch {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const id = ++this.nextId;
      const request = { resolve, width, height, signal };
      request.abort = () => this.settle(id, null);
      request.timer = setTimeout(() => this.settle(id, null), this.timeout);
      this.pending.set(id, request);
      worker.ref?.();
      signal?.addEventListener("abort", request.abort, { once: true });
      try {
        worker.postMessage({ id, width, height, data });
      } catch {
        this.fail(worker);
      }
    });
  }

  close() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const worker = this.worker;
    this.worker = null;
    for (const id of [...this.pending.keys()]) this.settle(id, null);
    worker?.terminate();
  }
}

let pool;

// Resolve the OCR words of one frame, or null.
function readWords(frame, signal) {
  if (!frame || signal?.aborted) return Promise.resolve(null);
  if (!pool) pool = new LabelPool();
  return pool.read(frame, signal);
}

function closeLabelWorker() {
  pool?.close();
  pool = null;
}

// Find one target on a frame. The demo recorder uses this directly.
function readLabel(frame, target, signal, read = readWords) {
  return read(frame, signal).then(
    (r) => r && matchLabel(r.words, target, r.width, r.height),
  );
}

module.exports = {
  matchLabel,
  readWords,
  readLabel,
  LabelPool,
  closeLabelWorker,
};
