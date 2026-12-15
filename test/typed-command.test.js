const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");

test("a late typed command failure cannot stop its replacement", async (t) => {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const attempts = [];
  const errors = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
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
});
