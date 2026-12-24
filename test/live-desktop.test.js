const test = require("node:test");
const assert = require("node:assert/strict");
const { local, validateModel } = require("../app/commands");
const { saveConfig } = require("../app/providers");

test("circle and arrow are bounded, non-input annotations", () => {
  const circle = local("circle 100 200 300 400 Total");
  assert.deepEqual(circle, {
    action: "box",
    shape: "circle",
    x: 100,
    y: 200,
    w: 300,
    h: 400,
    text: "Total",
  });
  const arrow = local("arrow 10 20 50 60");
  assert.equal(arrow.action, "line");
  assert.equal(arrow.shape, "arrow");
  for (const step of [circle, arrow]) {
    const mark = { ...step, effect: "none" };
    validateModel([mark]);
    for (const change of [
      { x: -1 },
      { w: 0, h: 0 },
      { h: 1001 },
      { text: {} },
      { shape: "html" },
      { action: "click" },
    ])
      assert.throws(() => validateModel([{ ...mark, ...change }]));
  }
  assert.throws(() =>
    validateModel([{ ...local("circle 900 20 200 30"), effect: "none" }]),
  );
});
test("arrows accept signed and axis-aligned deltas", () => {
  for (const [w, h] of [
    [-100, -200],
    [-100, 100],
    [100, -200],
    [0, -200],
    [-100, 0],
  ]) {
    const step = local(`arrow 500 500 ${w} ${h}`);
    assert.equal(step.w, w);
    assert.equal(step.h, h);
    validateModel([{ ...step, effect: "none" }]);
  }
  for (const input of [
    "arrow 10 20 -11 0",
    "arrow 10 20 0 -21",
    "arrow 1000 500 1 0",
    "arrow 500 1000 0 1",
    "arrow 500 500 0 0",
  ])
    assert.throws(() => validateModel([{ ...local(input), effect: "none" }]));
  assert.throws(() =>
    validateModel([{ ...local("circle 500 500 -1 20"), effect: "none" }]),
  );
});

test("switching to video cannot inherit listening or a waived review", () => {
  const prefs = {
    provider: "api",
    preferences: "",
    reviewMode: "never",
    autoListen: true,
    shareControls: true,
    models: { api: "gpt-realtime-2.1", gemini: "gemini-4-live" },
    secret: "sample",
  };
  const saved = saveConfig(prefs, { ...prefs, model: "gpt-live-1.2" }, {}, {});
  assert.equal(saved.autoListen, false);
  assert.equal(saved.reviewMode, "matters");
  assert.equal(saved.shareControls, false);
  assert.equal(saved.models.gemini, prefs.models.gemini);
});

function session(options = {}, request = assert.fail) {
  const LiveDesktop = require("../app/live-desktop");
  const events = [];
  const client = new LiveDesktop(
    "sample",
    {
      preferences: "",
      status() {},
      arm() {},
      cancel: () => events.push("cancel"),
      error: (message) => events.push(["error", message]),
      done: () => events.push("done"),
      missed: () => events.push("idle"),
      pauseVideo: async () => (events.push("pause"), true),
      confirmTask: async (text) => (events.push(["confirm", text]), true),
      workflow: (text) => {
        events.push(["task", text]);
      },
      frame: async () => (events.push("frame"), "data:image/jpeg;base64,AA=="),
      act: async (steps) => {
        events.push(["act", steps]);
      },
      ...options,
    },
    request,
  );
  const say = (words) => {
    client.speech.recognize = async () => words;
    return client.ask(null, "synthetic");
  };
  return { client, events, say };
}

test("only addressed final voice requests reach a desktop task", async () => {
  const { say, events } = session();
  await say("Please click it");
  await say("She said Aura, type red");
  await say("Opensky, type red");
  await say("Aurora, type red");
  await say("Hey, Aura, type Blue");
  assert.deepEqual(events, [
    "idle",
    "idle",
    "idle",
    "idle",
    "pause",
    ["confirm", "type Blue"],
    ["task", "type Blue"],
    ["act", [{ action: "type", text: "Blue" }]],
    "done",
  ]);
});

test("Stop bypasses approval and refusal starts no task", async () => {
  const { say, events } = session({
    confirmTask: async () => false,
    workflow: (text) => (events.push(text), "Stopped"),
  });
  await say("Aura scroll down");
  await say("Stop");
  assert.deepEqual(events, ["pause", "idle", "Stop", "done"]);
});

test("interrupting an outstanding review invalidates its answer", async () => {
  const waiting = Promise.withResolvers();
  const approved = Promise.withResolvers();
  const { say, client, events } = session({
    confirmTask: () => {
      waiting.resolve();
      return approved.promise;
    },
  });
  const old = say("Aura, click");
  await waiting.promise;
  client.interrupt();
  approved.resolve(true);
  await old;
  assert.deepEqual(events, ["pause", "cancel"]);
});

test("a stopped session discards the SDP and never exchanges it twice", async () => {
  const reply = Promise.withResolvers();
  let count = 0;
  const { client } = session({}, async (url, options) => {
    count++;
    assert.equal(url, "https://api.openai.com/v1/live/sessions");
    assert.equal(options.redirect, "error");
    assert.equal(JSON.parse(options.body).session.model, "gpt-live-1.2");
    return reply.promise;
  });
  const offer = "v=0\r\nm=audio 9\r\nm=video 9\r\n";
  assert.equal(await client.exchange("invalid"), null);
  const first = client.exchange(offer);
  assert.equal(await client.exchange(offer), null);
  client.close();
  reply.resolve(Response.json({ transport: { sdp: "v=0\r\n" } }));
  assert.equal(await first, null);
  assert.equal(count, 1);
});

test("a failed media pause cannot open a question or start input", async () => {
  const { say, events, client } = session({ pauseVideo: async () => false });
  await say("Aura, press enter");
  assert.equal(client.closed, true);
  assert.deepEqual(events, [["error", "Aura couldn’t see the screen."]]);
});

test("a correction takes a new picture and drops an earlier tool call", async () => {
  const sent = Promise.withResolvers();
  const delayed = Promise.withResolvers();
  const bodies = [];
  const complete = (item) => {
    const event = {
      type: "response.completed",
      response: { status: "completed", output: [item] },
    };
    return new Response("data: " + JSON.stringify(event) + "\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
  const call = (step) =>
    complete({
      type: "function_call",
      call_id: "call",
      name: "desktop",
      arguments: JSON.stringify({ steps: [{ ...step, effect: "none" }] }),
    });
  const mark = local("circle 10 50 200 80");
  let frame = 0;
  const acted = [];
  const { client, say, events } = session(
    {
      frame: async () => "data:image/jpeg;base64,frame" + ++frame,
      bind: (picture) => (steps) => {
        acted.push([picture, steps]);
      },
    },
    async (url, options) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      bodies.push(JSON.parse(options.body));
      if (bodies.length === 1) {
        sent.resolve();
        return delayed.promise;
      }
      if (bodies.length === 2) return call(mark);
      return complete({
        type: "message",
        content: [{ type: "output_text", text: "Circled it." }],
      });
    },
  );
  const original = say("Aura, find the total and click it");
  await sent.promise;
  client.interrupt();
  await say("Aura, circle it instead");
  delayed.resolve(call({ action: "click", x: 100, y: 60 }));
  await original;
  assert.deepEqual(acted, [
    ["data:image/jpeg;base64,frame2", [{ ...mark, effect: "none" }]],
  ]);
  assert.equal(bodies.length, 3);
  assert.equal(bodies[1].model, "gpt-6.1-terra");
  assert.equal(bodies[1].store, false);
  assert.match(JSON.stringify(bodies[1].input), /interrupted/);
  assert.doesNotMatch(JSON.stringify(bodies[1].input), /frame1|input_audio/);
  assert.equal(events.at(-1), "done");
});

test("only the active bar session can exchange an offer or request review", async (t) => {
  const { readFileSync } = require("node:fs");
  const { createRequire } = require("node:module");
  const { compileFunction } = require("node:vm");
  const { EventEmitter } = require("node:events");
  const main = require.resolve("../app/main");
  const load = createRequire(main);
  const ipcMain = new EventEmitter();
  const handlers = {};
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  let active = 1;
  const offers = [];
  const questions = [];
  const messages = [];
  const sender = {
    mainFrame: {},
    send(channel, name, data) {
      messages.push(name);
      if (name === "media" && data.kind === "pauseVideo")
        queueMicrotask(() => ipcMain.emit("result", event, data.id, true));
    },
  };
  const event = { sender, senderFrame: sender.mainFrame };
  const screen = {
    getAllDisplays: () => [{ id: 1 }],
    getPrimaryDisplay: () => ({ id: 1 }),
  };
  const mocks = {
    electron: {
      ipcMain,
      screen,
      app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
      globalShortcut: { unregister() {}, isRegistered: () => true },
    },
    "./gemini": {},
    "./minicpm": {},
    "./setup-window": {},
    "./presence": {},
    "./updates": { Updates: class {} },
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
    "./native": {
      active: () => active,
      typing: () => false,
      pressing: () => false,
      strokes: () => 0,
      clicks: () => 0,
    },
    "./controls/review": {
      reviewing: () => false,
      approve: async (proposal, _, options) => {
        questions.push([proposal.words, proposal.hand, options.listen]);
        active++;
        return true;
      },
    },
  };
  const boot = compileFunction(
    readFileSync(main, "utf8") +
      `
      config = { provider: "api", models: { api: "gpt-live-1.2" } };
      bar = { webContents: sender, isDestroyed: () => false, isFocused: () => false };
      visibility = { restore() {} };
      const client = connect();
      client.voiceReady = async () => {};
      client.exchange = async (sdp) => { offers.push(sdp); return "answer"; };
      client.speech.recognize = async () => "Aura, type example";
      client.act = async () => { offers.push("input"); };
      return client;
    `,
    ["require", "process", "sender", "offers"],
    { filename: main },
  );
  const client = boot(
    (id) => mocks[id] ?? load(id),
    { platform: "win32", env: { OPENAI_API_KEY: "sample" }, argv: [] },
    sender,
    offers,
  );
  t.after(() => ipcMain.emit("stop", event));
  const offer = (who = event, id = client.videoId) =>
    handlers.liveOffer(who, id, "offer");
  assert.equal(await handlers.voice(event, true), undefined);
  assert.equal(await offer(), null);
  const started = await handlers.voice(event);
  assert.equal(started.rate, 16000);
  assert.equal(started.videoId, client.videoId);
  assert.equal(await offer({ ...event, senderFrame: {} }), null);
  assert.equal(await offer(event, "stale"), null);
  assert.equal(await offer(), "answer");
  await client.ask(null, "synthetic");
  assert.deepEqual(questions, [["type example", true, undefined]]);
  assert.deepEqual(offers, ["offer"]);
  assert.ok(messages.includes("reset"));
  assert.equal(await offer(), null);
});
