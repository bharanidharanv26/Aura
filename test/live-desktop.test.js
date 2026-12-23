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
      { w: 0 },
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
  const saved = saveConfig(
    prefs,
    { ...prefs, model: "gpt-live-1.2" },
    {},
    {},
  );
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
  await say("She said Opensky, type red");
  await say("Opensky, type Blue");
  assert.deepEqual(events, [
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
  await say("Opensky scroll down");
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
  const old = say("Open Sky, click");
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
