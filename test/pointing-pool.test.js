const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { LabelPool } = require("../app/pointing");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWorker extends EventEmitter {
  constructor() {
    super();
    this.jobs = [];
    this.terminated = false;
    this.refs = 0;
    this.unrefs = 0;
  }
  postMessage(job) {
    this.jobs.push(job);
  }
  ref() {
    this.refs++;
  }
  unref() {
    this.unrefs++;
  }
  terminate() {
    this.terminated = true;
    return Promise.resolve();
  }
}

const decode = () => ({ width: 100, height: 100, data: new Uint8Array(4) });

function poolWith(worker, options = {}) {
  return new LabelPool({
    decode,
    createWorker: () => worker,
    ...options,
  });
}

test("reuses one worker across sequential pointing requests", async () => {
  const worker = new FakeWorker();
  let created = 0;
  const pool = new LabelPool({
    decode,
    createWorker: () => {
      created++;
      return worker;
    },
  });
  const first = pool.read("frame-one");
  const second = pool.read("frame-two");
  assert.equal(created, 1);
  assert.deepEqual(
    worker.jobs.map((job) => job.id),
    [1, 2],
  );
  worker.emit("message", { id: 2, words: [{ text: "Second" }] });
  worker.emit("message", { id: 1, words: [{ text: "First" }] });
  assert.deepEqual(await first, {
    words: [{ text: "First" }],
    width: 100,
    height: 100,
  });
  assert.deepEqual(await second, {
    words: [{ text: "Second" }],
    width: 100,
    height: 100,
  });
  assert.equal(created, 1);
  assert(worker.unrefs >= 2);
  assert(worker.refs >= 2);
  pool.close();
});

test("drops a late response after timeout without polluting the next request", async () => {
  const worker = new FakeWorker();
  const pool = poolWith(worker, { timeout: 20, idleMs: 10000 });
  const first = await pool.read("frame-one");
  assert.equal(first, null);
  assert.equal(worker.jobs.length, 1);
  const second = pool.read("frame-two");
  assert.equal(worker.jobs.length, 2);
  assert.equal(worker.jobs[1].id, 2);
  worker.emit("message", { id: 1, words: [{ text: "Late" }] });
  let settled = false;
  second.then(() => {
    settled = true;
  });
  await wait(0);
  assert.equal(settled, false);
  worker.emit("message", { id: 2, words: [{ text: "Fresh" }] });
  assert.deepEqual(await second, {
    words: [{ text: "Fresh" }],
    width: 100,
    height: 100,
  });
  pool.close();
});

test("AbortSignal cancels a request and ignores its late response", async () => {
  const worker = new FakeWorker();
  const pool = poolWith(worker, { timeout: 1000, idleMs: 10000 });
  const controller = new AbortController();
  const first = pool.read("frame-one", controller.signal);
  assert.equal(worker.jobs.length, 1);
  controller.abort();
  assert.equal(await first, null);
  worker.emit("message", { id: 1, words: [{ text: "Late" }] });
  const second = pool.read("frame-two");
  assert.equal(worker.jobs[1].id, 2);
  worker.emit("message", { id: 2, words: [{ text: "Fresh" }] });
  assert.deepEqual(await second, {
    words: [{ text: "Fresh" }],
    width: 100,
    height: 100,
  });
  assert.equal(await pool.read("frame-three", controller.signal), null);
  assert.equal(worker.jobs.length, 2);
  pool.close();
});

test("clears pending requests and rebuilds the worker after a crash or exit", async () => {
  for (const event of ["error", "exit"]) {
    const workers = [];
    const pool = new LabelPool({
      decode,
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const pending = pool.read("frame-one");
    workers[0].emit(event, new Error("boom"));
    assert.equal(await pending, null);
    const next = pool.read("frame-two");
    assert.equal(workers.length, 2);
    workers[1].emit("message", { id: 2, words: [{ text: "Rebuilt" }] });
    assert.deepEqual(await next, {
      words: [{ text: "Rebuilt" }],
      width: 100,
      height: 100,
    });
    pool.close();
  }
});

test("terminates an idle worker and creates a new one for later work", async () => {
  const workers = [];
  const pool = new LabelPool({
    decode,
    idleMs: 20,
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const first = pool.read("frame-one");
  workers[0].emit("message", { id: 1, words: [] });
  assert.deepEqual(await first, { words: [], width: 100, height: 100 });
  assert.equal(workers[0].terminated, false);
  await wait(60);
  assert.equal(workers[0].terminated, true);
  const second = pool.read("frame-two");
  assert.equal(workers.length, 2);
  workers[1].emit("message", { id: 2, words: [] });
  assert.deepEqual(await second, { words: [], width: 100, height: 100 });
  pool.close();
});

test("rejects frames larger than 4 megapixels without creating a worker", async () => {
  let created = 0;
  const pool = new LabelPool({
    decode: () => ({ width: 3000, height: 3000, data: new Uint8Array(4) }),
    createWorker: () => {
      created++;
      return new FakeWorker();
    },
  });
  assert.equal(await pool.read("large-frame"), null);
  assert.equal(created, 0);
  pool.close();
});
