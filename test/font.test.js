const { test } = require("node:test");
const assert = require("node:assert/strict");
const { FontTask, fontCommand } = require("../app/controls/font");
const { translate } = require("../app/i18n");

function fixture(t) {
  const field = {
    pid: 13,
    id: "field",
    window: "window",
    value: 12,
    x: -23,
    y: 30,
    width: 20,
    height: 10,
  };
  const writes = [],
    marks = [];
  const state = { field, writes, marks, time: 0, focus: true };
  const access = {
    async run(method, step) {
      if (method === "font") return { ...field };
      if (state.hold) await state.hold.promise;
      if (!step.check()) return false;
      writes.push(step.size);
      if (!state.ignore) field.value = step.size;
      return true;
    },
  };
  const task = new FontTask({
    access,
    area: () => ({ x: -100, y: 0, width: 100, height: 100 }),
    show: (f) => marks.push(f.x),
    hide: () => marks.push(null),
    tr: (key, args) => translate("en", key, args),
    now: () => state.time,
  });
  t.after(() => task.clear());
  let turn,
    generation = 0;
  state.send = (text) => {
    turn?.abort();
    turn = new AbortController();
    return task.run(fontCommand(text), {
      handle: 1,
      generation: ++generation,
      signal: turn.signal,
      check: () => state.focus,
    });
  };
  state.stop = () => {
    turn.abort();
    task.clear();
  };
  state.task = task;
  return state;
}
test("Whisper can put a period after Wait without authorizing extra actions", () => {
  assert.deepEqual(fontCommand("Wait. Make that 16"), {
    mode: "act",
    size: 16,
  });
  assert.equal(fontCommand("Wait. Make that 16. Send it."), undefined);
  assert.equal(fontCommand("Stop. Make that 16."), undefined);
});
test("explain is read-only; guidance follows movement and clears stale targets", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  assert.match(await f.send("What is the font size?"), /12/);
  await f.send("Set it to 17");
  await f.send("Show me where to change the font");
  f.field.x = -40;
  t.mock.timers.tick(350);
  await Promise.resolve();
  f.field.id = "decoy";
  t.mock.timers.tick(350);
  await Promise.resolve();
  assert.deepEqual(f.marks, [-23, -40, null]);
  await f.send("Set it to 14");
  assert.deepEqual(f.writes, []);
});
test("an old turn returning from focus handoff cannot clear a newer guide", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  await f.send("Where is the font size?");
  await f.task.run(
    { mode: "guide" },
    {
      handle: 1,
      generation: 0,
      signal: AbortSignal.abort(),
      check: () => false,
    },
  );
  await f.send("Set it to 14");
  assert.deepEqual(f.writes, [14]);
});
test("a correction supersedes a pending write; Stop and takeover prevent late dispatch", async (t) => {
  for (const event of ["correction", "stop", "takeover"]) {
    const f = fixture(t);
    await f.send("Where is the font size?");
    const hold = (f.hold = Promise.withResolvers());
    const before = f.send("Set it to 14");
    await new Promise((resolve) => setImmediate(resolve));
    f.hold = null;
    if (event === "correction") await f.send("Wait, make that 16");
    if (event === "stop") f.stop();
    if (event === "takeover") f.focus = false;
    hold.resolve();
    await before;
    assert.deepEqual(f.writes, event === "correction" ? [16] : []);
  }
});
test("expired, moved off screen, ambiguous or unverified fields never retry", async (t) => {
  for (const reason of ["expired", "outside", "changed", "ignored", "range"]) {
    const f = fixture(t);
    await f.send("Where is the font size?");
    if (reason === "expired") f.time = 30001;
    if (reason === "outside") f.field.x = 2;
    if (reason === "changed") f.field.window = "other";
    if (reason === "ignored") f.ignore = true;
    const reply = await f.send(
      reason === "range" ? "Set it to 300" : "Set it to 14",
    );
    assert.doesNotMatch(reply, /changed from/);
    await f.send("Set it to 14");
    assert.deepEqual(f.writes, reason === "ignored" ? [14] : []);
  }
  assert.equal(fontCommand("Set it to 16 and send"), undefined);
});
test("a manual value change ends the selection before another write", async (t) => {
  const f = fixture(t);
  await f.send("Where is the font size?");
  await f.send("Set it to 14");
  f.field.value = 18;
  await f.send("Wait, make that 16");
  assert.deepEqual(f.writes, [14]);
  assert.equal(f.task.selection, null);
});
test("tracking invalidates a replaced field even if its old identity returns", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  await f.send("Where is the font size?");
  f.field.id = "replacement";
  t.mock.timers.tick(350);
  await Promise.resolve();
  f.field.id = "field";
  await f.send("Set it to 14");
  assert.deepEqual(f.writes, []);
});
test("a guide drops its stored reference after 30 seconds without another command", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  await f.send("Where is the font size?");
  f.time = 30000;
  t.mock.timers.tick(f.time);
  assert.equal(f.task.selection, null);
});
test("resuming a paused font task checks the original target without replaying or extending it", async (t) => {
  for (const reason of [
    "resume",
    "changed",
    "replaced",
    "expired",
    "stop",
    "write",
  ]) {
    const f = fixture(t);
    await f.send("Where is the font size?");
    await f.send("Set it to 14");
    const until = f.task.selection.until;
    assert.match(await f.send("Pause font."), /paused/i);
    f.time = 5000;
    if (reason === "changed") f.field.value++;
    if (reason === "replaced") f.field.id = "replacement";
    if (reason === "expired") f.time = until;
    if (reason === "stop") f.stop();
    if (reason === "write") await f.send("Set it to 17");
    const reply = await f.send("Resume font.");
    assert.deepEqual(f.writes, [14]);
    if (reason === "resume") {
      assert.match(reply, /Font size: 14/);
      assert.equal(f.task.selection.until, until);
    } else assert.equal(f.task.selection, null, reason);
    await f.send("Wait, make that 16");
    assert.deepEqual(f.writes, reason === "resume" ? [14, 16] : [14]);
  }
});
test("one review covers one exact font value and refuses changes while waiting", async (t) => {
  for (const reason of ["allow", "cancel", "changed", "expired", "stop"]) {
    const f = fixture(t);
    await f.send("Where is the font size?");
    const seen = [];
    await f.task.run(
      { mode: "act", size: 14 },
      {
        handle: 1,
        generation: 2,
        signal: new AbortController().signal,
        check: () => true,
        review: async (field, size) => {
          seen.push([field.value, size]);
          if (reason === "changed") f.field.value = 22;
          if (reason === "expired") f.time = 30001;
          if (reason === "stop") f.stop();
          return reason !== "cancel";
        },
      },
    );
    assert.deepEqual(seen, [[12, 14]]);
    assert.deepEqual(f.writes, reason === "allow" ? [14] : []);
  }
});
