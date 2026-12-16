const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");

test("a late typed command failure cannot stop its replacement", async (t) => {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const attempts = [];
  const errors = [];
  let restartOnAsk = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      if (restartOnAsk) this.interrupt();
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail(message) {
      errors.push(message);
    }
  }
  // Load the real command handler with no desktop, credentials, or provider.
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  stub("electron", {
    ipcMain,
    app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
    globalShortcut: { isRegistered: () => true },
  });
  stub("../app/updates", { Updates: class {} });
  stub("../app/native", {});
  stub("../app/linux", { linux: () => ({}) });
  stub("../app/controls/platform", { platformAccess: () => ({ close() {} }) });
  stub("../app/providers", {
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    readKey: () => "",
    modelSettings: () => ({}),
  });
  stub("../app/codex", { Subscription: Client });
  require("../app/main");
  const [command] = ipcMain.listeners("command");
  const first = command(null, "Describe this picture");
  await tick();
  const second = command(null, "Describe the other picture");
  await tick();
  assert.equal(attempts.length, 2);
  attempts[0].reject(Error("stale"));
  await first;
  assert.deepEqual(errors, []);
  attempts[1].reject(Error("current"));
  await second;
  assert.deepEqual(errors, ["current"]);

  // OpenAI Realtime interrupts synchronously at the start of ask().
  restartOnAsk = true;
  const third = command(null, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

test("a focus change during the Enter wait stops the typed command", async (t) => {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const attempts = [];
  let active = "first-window";
  let wait;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail() {}
  }
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  const driver = {
    active: () => active,
    typing: () => false,
    waitForEnterRelease: async (options) => {
      wait = options;
      assert.equal(options.interrupted(), false);
      active = "replacement-window";
      assert.equal(options.interrupted(), true);
      throw Error("Paused · You took control");
    },
  };
  stub("electron", {
    ipcMain,
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
    globalShortcut: { isRegistered: () => true, unregister() {} },
  });
  stub("../app/updates", { Updates: class {} });
  stub("../app/native", driver);
  stub("../app/linux", { linux: () => ({}) });
  stub("../app/controls/platform", { platformAccess: () => ({ close() {} }) });
  stub("../app/providers", {
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    readKey: () => "",
    modelSettings: () => ({}),
  });
  stub("../app/codex", { Subscription: Client });
  delete require.cache[require.resolve("../app/main")];
  t.after(() => delete require.cache[require.resolve("../app/main")]);
  require("../app/main");
  const [command] = ipcMain.listeners("command");
  await command(null, "Describe this picture");
  assert(wait);
  assert.equal(attempts.length, 0);
});
