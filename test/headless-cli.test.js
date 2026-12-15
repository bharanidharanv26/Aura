const Module = require("node:module");
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");

// Record any attempt to load Electron before the CLI or a client is required.
const loaded = [];
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") loaded.push(request);
  return load.call(this, request, ...rest);
};
const {
  main,
  parse,
  selectProvider,
  providers,
} = require("../app/headless/cli");

test("the CLI and every model client load without Electron", () => {
  for (const id of Object.keys(providers))
    assert.equal(typeof providers[id].Client(), "function", id);
  assert.deepEqual(loaded, []);
});

test("arguments become options and one request", () => {
  assert.deepEqual(
    parse([
      "--provider",
      "ollama",
      "--model=qwen3-vl:2b-instruct",
      "--json",
      "--slow",
      "open",
      "the",
      "browser",
    ]),
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      json: true,
      slow: true,
      help: false,
      request: "open the browser",
    },
  );
  assert.equal(parse([]).request, "");
  assert.equal(parse(["--", "--json"]).request, "--json");
  assert.equal(parse(["-h"]).help, true);
  assert.throws(() => parse(["--dry-run"]), { exit: 2 });
  assert.throws(() => parse(["--model"]), { exit: 2 });
});

test("a provider comes from the environment in table order", () => {
  const both = { OPENROUTER_API_KEY: "sk-or-a", AI_GATEWAY_API_KEY: "vck_b" };
  const router = selectProvider({}, both);
  assert.equal(router.id, "openrouter");
  assert.equal(router.key, "sk-or-a");
  assert.equal(router.model, "google/gemini-4-neon");
  const vercel = selectProvider({}, { AI_GATEWAY_API_KEY: "vck_b" });
  assert.equal(vercel.id, "vercel");
  assert.equal(vercel.model, "google/gemini-4-neon-fast");
  assert.equal(
    selectProvider({ provider: "vercel", model: "x/y" }, both).model,
    "x/y",
  );
});

test("a custom gateway needs a base URL and a model, and the key is optional", () => {
  const env = { OPENSKY_CUSTOM_BASE_URL: "http://127.0.0.1:8080/v1" };
  assert.throws(() => selectProvider({}, env), /Pass --model/);
  const custom = selectProvider({ model: "vision" }, env);
  assert.equal(custom.id, "custom");
  assert.equal(custom.key, "");
  assert.deepEqual(custom.options, { baseUrl: env.OPENSKY_CUSTOM_BASE_URL });
  const keyed = selectProvider(
    { model: "vision" },
    { ...env, OPENSKY_CUSTOM_API_KEY: "secret" },
  );
  assert.equal(keyed.key, "secret");
});

test("local providers are only used when chosen", () => {
  const ollama = selectProvider({ provider: "ollama" }, {});
  assert.equal(ollama.model, "qwen3-vl:2b-instruct");
  assert.equal(ollama.key, "");
  assert.equal(selectProvider({ provider: "chatgpt" }, {}).model, "");
  assert.throws(
    () => selectProvider({ provider: "openrouter" }, {}),
    /Set OPENROUTER_API_KEY to use openrouter\./,
  );
  assert.throws(
    () => selectProvider({ provider: "toString" }, {}),
    /Unknown provider toString/,
  );
});

test("without a key the error lists every variable and exits 2", async () => {
  const run = harness({ argv: ["hello"], env: {}, table: providers });
  assert.equal(await run.code, 2);
  assert.equal(run.stdout(), "");
  for (const name of [
    "OPENROUTER_API_KEY",
    "AI_GATEWAY_API_KEY",
    "OPENSKY_CUSTOM_BASE_URL",
    "OPENSKY_CUSTOM_API_KEY",
    "--provider ollama|chatgpt",
  ])
    assert.match(run.stderr(), new RegExp(name.replace("|", "\\|")));
});

test("help goes to stdout and exits 0", async () => {
  const run = harness({ argv: ["--help"] });
  assert.equal(await run.code, 0);
  assert.match(run.stdout(), /^Usage: opensky-cli/);
  assert.match(run.stdout(), /--provider <id>  fake/);
});

test("the answer goes to stdout and progress to stderr", async () => {
  const run = harness({
    argv: ["click", "the", "button"],
    async ask(client, text) {
      assert.equal(text, "click the button");
      assert.equal(client.key, "fake-key");
      assert.equal(client.model, "fake-model");
      client.arm();
      client.status("Looking…");
      assert.equal(await client.frame(), "data:image/jpeg;base64,AA==");
      client.status("Thinking…");
      client.status("The");
      client.status("The button");
      const result = await client.act([{ action: "click", x: 500, y: 500 }]);
      client.done("Clicked · " + result);
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.stdout(), "Clicked · Executed\n");
  assert.equal(run.stderr(), "Looking…\nThinking…\nThe\nActing: click\n");
  assert.deepEqual(run.acts, [[{ action: "click", x: 500, y: 500 }]]);
});

test("--json prints one event per line on stdout", async () => {
  const run = harness({
    argv: ["--json", "show", "me", "the", "target"],
    async ask(client) {
      client.status("Looking…");
      const steps = [{ action: "label", x: 10, y: 20, text: "Here" }];
      await client.act(steps);
      client.done("Marked");
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.stderr(), "");
  assert.deepEqual(run.stdout().trim().split("\n").map(JSON.parse), [
    { type: "status", text: "Looking…" },
    {
      type: "action",
      steps: [{ action: "label", x: 10, y: 20, text: "Here" }],
    },
    { type: "mark", action: "label", x: 10, y: 20, text: "Here" },
    { type: "done", text: "Marked" },
  ]);
});

test("a failed request exits 1 with the message on stderr", async () => {
  const run = harness({
    argv: ["anything"],
    async ask(client) {
      client.fail("Check your Fake API key.");
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "");
  assert.equal(run.stderr(), "Check your Fake API key.\n");
});

test("--json reports errors as events", async () => {
  const run = harness({
    argv: ["--json", "anything"],
    async ask() {
      throw Error("Boom");
    },
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(JSON.parse(run.stdout()), {
    type: "error",
    message: "Boom",
  });
});

test("stdin runs one request per line and keeps going after a failure", async () => {
  const run = harness({
    stdin: "first\n\nsecond\nthird\n",
    async ask(client, text) {
      if (text === "second") return client.fail("Nope");
      client.done("ok " + text);
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "ok first\nok third\n");
  assert.equal(run.stderr(), "Nope\n");
  // A failed client closes itself, so the next request gets a fresh one.
  assert.equal(run.clients.length, 2);
  assert.equal(run.clients[0].closed, true);
});

test("stdin exits 0 when every request succeeds", async () => {
  const run = harness({
    stdin: "one\ntwo",
    async ask(client, text) {
      client.done(text);
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.stdout(), "one\ntwo\n");
  assert.equal(run.clients.length, 1);
});

test("a built-in command runs without the model", async () => {
  const run = harness({ argv: ["scroll", "down"], ask: assert.fail });
  assert.equal(await run.code, 0);
  assert.deepEqual(run.acts, [[{ action: "scroll", dy: 600 }]]);
  assert.equal(run.clients.length, 0);
  assert.equal(run.stdout(), "Executed\n");
});

test("Ctrl+C cancels a one-shot request, stops input and exits 130", async () => {
  let signal;
  const run = harness({
    argv: ["--json", "fill", "in", "the", "form"],
    act: (steps, options) => {
      signal = options.signal;
      return new Promise(() => {});
    },
    async ask(client) {
      client.arm();
      await client.act([{ action: "type", text: "a lot" }]);
      client.done("too late");
    },
  });
  await delay(10);
  run.signals.emit("SIGINT");
  assert.equal(await run.code, 130);
  assert.equal(signal.aborted, true);
  assert.equal(run.clients[0].interrupted, true);
  assert.equal(run.clients[0].closed, true);
  const events = run.stdout().trim().split("\n").map(JSON.parse);
  assert.deepEqual(events.at(-1), { type: "error", message: "Cancelled" });
});

test("in stdin mode Ctrl+C cancels the current request and continues", async () => {
  const stdin = new PassThrough();
  const run = harness({
    stdin,
    async ask(client, text) {
      if (text !== "hang") client.done("ok " + text);
    },
  });
  stdin.write("hang\n");
  await delay(10);
  run.signals.emit("SIGINT");
  await delay(10);
  stdin.end("next\n");
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "ok next\n");
  assert.equal(run.stderr(), "Cancelled\n");
});

test("a second Ctrl+C exits 130 even if another request started", async () => {
  const stdin = new PassThrough();
  const run = harness({ stdin, async ask() {} });
  stdin.write("hang\nhang again\nnever\n");
  await delay(10);
  run.signals.emit("SIGINT");
  await delay(10);
  run.signals.emit("SIGINT");
  assert.equal(await run.code, 130);
  assert.equal(run.clients[0].asked.length, 2);
  assert.equal(run.signals.listenerCount("SIGINT"), 0);
});

test("Ctrl+C while waiting for input exits 130", async () => {
  const run = harness({ stdin: new PassThrough(), ask: assert.fail });
  await delay(10);
  run.signals.emit("SIGINT");
  assert.equal(await run.code, 130);
});

test("moving the pointer while the model thinks pauses the request", async () => {
  let x = 100;
  const run = harness({
    argv: ["wait"],
    cursor: async () => ({ x: (x += 20), y: 100 }),
    async ask(client) {
      client.arm();
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stderr(), "Paused · You took control\n");
  assert.equal(run.clients[0].interrupted, true);
});

test("typing while the model thinks pauses the request", async () => {
  const run = harness({
    argv: ["wait"],
    typing: () => true,
    async ask(client) {
      client.arm();
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stderr(), "Paused · You took control\n");
});

test("--slow reaches the runner", async () => {
  const run = harness({
    argv: ["--slow", "x"],
    async ask(client) {
      client.done("ok");
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.runnerOptions.slow, true);
});

class FakeClient {
  constructor(key, callbacks) {
    Object.assign(this, callbacks);
    this.key = key;
    this.asked = [];
  }
  async ask(text) {
    this.asked.push(text);
    await this.behave(this, text);
  }
  interrupt() {
    this.interrupted = true;
    this.cancel();
  }
  close() {
    this.closed = true;
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}

function sink() {
  let text = "";
  return {
    write(chunk, callback) {
      text += chunk;
      callback?.();
      return true;
    },
    text: () => text,
  };
}

function harness({
  argv = [],
  env = { FAKE_API_KEY: "fake-key" },
  stdin = "",
  ask,
  act = async () => "Executed",
  cursor = async () => ({ x: 100, y: 100 }),
  typing = () => false,
  table,
}) {
  const out = sink(),
    err = sink(),
    signals = new EventEmitter(),
    clients = [],
    acts = [],
    run = { signals, clients, acts };
  const Client = class extends FakeClient {
    constructor(...args) {
      super(...args);
      this.behave = ask;
      clients.push(this);
    }
  };
  table ??= {
    fake: { env: "FAKE_API_KEY", model: "fake-model", Client: () => Client },
  };
  const input = typeof stdin === "string" ? PassThrough.from([stdin]) : stdin;
  run.code = main({
    argv,
    env,
    stdin: input,
    stdout: out,
    stderr: err,
    signals,
    providers: table,
    interval: 5,
    driver: { typing },
    createScreen: () => ({
      bounds: async () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
      frame: async () => "data:image/jpeg;base64,AA==",
      crop: async () => "data:image/png;base64,AA==",
      cursor,
    }),
    createRunner: (options) => {
      run.runnerOptions = options;
      return {
        act(steps, settings) {
          acts.push(steps);
          for (const s of steps)
            if (["label", "box", "line"].includes(s.action)) options.onMark(s);
          return act(steps, settings);
        },
      };
    },
  });
  run.stdout = out.text;
  run.stderr = err.text;
  return run;
}
