const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");

function loadCommand(t, Client, driver = {}, cursor, options = {}) {
  const ipcMain = new EventEmitter();
  const handles = new Map();
  ipcMain.handle = (name, fn) => handles.set(name, fn);
  if (driver.gnome) t.after(() => ipcMain.emit("stop", {}));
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
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1000, height: 800 },
    scaleFactor: 1,
  };
  stub("electron", {
    ipcMain,
    dialog: options.dialog,
    clipboard: options.clipboard,
    ClipboardItem: class {
      constructor(items) {
        this.items = items;
      }
    },
    nativeImage: options.nativeImage,
    desktopCapturer: options.desktopCapturer,
    app: {
      commandLine: { appendSwitch() {} },
      relaunch() {},
      exit() {},
      getVersion: () => "0.9.11",
      isPackaged: false,
      requestSingleInstanceLock: () => false,
      quit() {},
      on() {},
    },
    globalShortcut: { isRegistered: () => true, unregister() {} },
    screen: {
      getCursorScreenPoint: cursor,
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      getDisplayMatching: () => ({
        ...display,
        workArea: display.bounds,
        scaleFactor: options.scale?.() ?? 1,
      }),
      screenToDipRect: (_, rect) =>
        Object.fromEntries(
          Object.entries(rect).map(([key, value]) => [key, value / 2]),
        ),
      dipToScreenRect: (_, rect) => rect,
      screenToDipPoint: (point) => point,
    },
    systemPreferences: { isTrustedAccessibilityClient: () => true },
  });
  stub("../app/updates", { Updates: class {} });
  // The fixture uses one unscaled monitor unless it provides native geometry.
  driver.cursorPixels ??= cursor;
  driver.monitorPixels ??= (rect) => rect;
  stub("../app/native", driver);
  if (options.openSpotify)
    stub("../app/windows-apps", {
      ...require("../app/windows-apps"),
      openSpotify: options.openSpotify,
    });
  stub("../app/linux", { linux: () => driver });
  stub("../app/controls/platform", {
    platformAccess: () => options.access ?? { close() {} },
  });
  if (options.approve) {
    stub("../app/controls/review", {
      approve: options.approve,
      reviewing: () => false,
      reviewCount: () => 0,
      patchMatches: (before, after) => before === after,
    });
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontApp: options.frontApp ?? (() => ({ name: "Editor", pid: 42 })),
      frontWindow: () => "editor:42",
      keepFront: () => ({ stop() {} }),
    });
  }
  if (options.frontWindow) {
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontWindow: options.frontWindow,
      frontApp: () => null,
    });
    stub("../app/controls/window-mac", options.macSource);
  }
  stub("../app/providers", {
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    credentials: () => ({}),
    readKey: () => "",
    modelSettings: () => ({}),
    reviewLevel: () => options.reviewMode ?? "all",
    slots: {},
  });
  stub("../app/codex", { Subscription: Client });
  if (options.developer) stub("../app/developer", options.developer);
  if (options.recognize)
    stub("../app/local-services", {
      ...require("../app/local-services"),
      ready: async () => {},
      transcribe: options.recognize,
    });
  const main = require.resolve("../app/main");
  // A real command must come from the bar's main frame.
  const ends = new EventEmitter();
  const webContents = {
    mainFrame: {},
    send(_channel, name, data) {
      if (name === "open") webContents.opened = data;
      if (name === "release") options.release?.();
      if (name === "media" && options.media) {
        const frame = options.media(data);
        queueMicrotask(() =>
          ipcMain.emit(
            "result",
            { sender: webContents, senderFrame: webContents.mainFrame },
            data.id,
            frame,
          ),
        );
      }
      if (name === "lesson") webContents.lesson = data;
      if (name === "end") {
        webContents.last = data;
        ends.emit("end", data);
      }
    },
  };
  const fakeBar = {
    options,
    webContents,
    isDestroyed: () => false,
    isFocused: () => false,
    isVisible: () => true,
    show() {},
    focus() {},
  };
  compileFunction(
    fs.readFileSync(main, "utf8") +
      `
      bar=fakeBar;
      if(fakeBar.options.emergency)emergency=fakeBar.options.emergency;
      if(fakeBar.options.recognize){whisper={};config.voice=true;}
      if (fakeBar.options.mark) guard.showLabel=fakeBar.options.mark;
      if (fakeBar.options.configPath) {
        configPath=fakeBar.options.configPath;
        config=JSON.parse(fs.readFileSync(configPath,"utf8"));
      }
      visibility={park(){},restore(){},review(){}};
      if (!fakeBar.options.media) guard.read=async()=>"same";
      if (fakeBar.options.foreground || fakeBar.options.frontWindow) {
        config = { oneWindow:true, reviewMode:"all", shareControls:true };
        if (fakeBar.options.foreground) windowOnly.foreground = fakeBar.options.foreground;
        fakeBar.showFromShortcut = show;
        fakeBar.selection = () => windowOnly.pin;
        fakeBar.inputPixels = () => monitorPixels(shared());
        fakeBar.prepareSelection = (target)=>{candidate=target};
        fakeBar.source = ()=>new Promise(resolve=>sharing.answer(resolve));
        fakeBar.act = act;
        fakeBar.observe = (frame)=>guard.observe(frame,true);
        fakeBar.take = media;
      }
      fakeBar.uncertain = () => {
        guard.unverified = true;
        guard.reason = "scroll";
        finish("done");
      };
    `,
    ["require", "__dirname", "fakeBar", "process"],
    { filename: main },
  )(
    createRequire(main),
    path.dirname(main),
    fakeBar,
    options.platform
      ? Object.create(process, {
          platform: { value: options.platform },
          argv: { value: options.argv ?? process.argv },
          env: { value: {} },
        })
      : process,
  );
  const [command] = ipcMain.listeners("command");
  const submit = (event, input, editor) =>
    command(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      input,
      editor,
    );
  const [next] = ipcMain.listeners("next");
  submit.last = () => webContents.last;
  submit.opened = () => webContents.opened;
  submit.diagnostics = (event) => handles.get("testAccess")(event);
  submit.permission = (action, event = {}) =>
    handles.get("permissions")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      action,
    );
  submit.bar = fakeBar;
  submit.lesson = () => webContents.lesson;
  submit.retry = () => next({ sender: webContents }, "retry");
  submit.action = (act) =>
    next({ sender: webContents, senderFrame: webContents.mainFrame }, act);
  submit.next = (act) =>
    new Promise((resolve) => {
      ends.once("end", resolve);
      next({ sender: webContents }, act);
    });
  submit.stop = () => ipcMain.emit("stop", {});
  submit.set = (name, value) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame },
      name,
      value,
    );
  submit.settings = () =>
    handles.get("settings")({
      sender: webContents,
      senderFrame: webContents.mainFrame,
    });
  submit.listen = (automatic) =>
    handles.get("voice")(
      { sender: webContents, senderFrame: webContents.mainFrame },
      automatic,
    );
  submit.speak = () => {
    for (let i = 0; i < 64; i++)
      ipcMain.emit(
        "audio",
        { sender: webContents, senderFrame: webContents.mainFrame },
        Buffer.alloc(640, i < 4 ? 8 : 0),
      );
  };
  submit.ended = () => new Promise((resolve) => ends.once("end", resolve));
  return submit;
}

test(
  "offline voice requires manual start and routes only final local speech without a display stream",
  { timeout: 3000 },
  async (t) => {
    let text,
      reads = 0;
    const writes = [];
    const field = {
      window: "window",
      id: "size",
      pid: 41,
      value: 11,
      x: 10,
      y: 20,
      width: 30,
      height: 10,
    };
    const send = loadCommand(
      t,
      null,
      {
        active: () => 42,
        typing: () => false,
        pressing: () => false,
        clicks: () => 0,
        strokes: () => 0,
      },
      undefined,
      {
        platform: "win32",
        argv: ["Aura.exe", "--local-only"],
        reviewMode: "matters",
        mark() {},
        recognize: async () => text,
        access: {
          close() {},
          async run(method, s) {
            if (method === "font") {
              reads++;
              return { ...field };
            }
            if (method === "setFont" && s.check()) {
              writes.push(s.size);
              field.value = s.size;
              return true;
            }
          },
        },
      },
    );
    t.after(send.stop);
    assert.equal(await send.listen(true), undefined);
    const session = await send.listen(false);
    assert.equal(session?.capture, false);
    assert.equal(session.rate, 16000);
    for (text of [
      "developer edit: run a command",
      "Where is the font size?",
      "Set it to 14",
      "Wait. Make that 16",
      "Stop",
    ]) {
      const done = send.ended();
      send.speak();
      await done;
      if (text.startsWith("developer")) assert.equal(reads, 0);
    }
    assert.deepEqual(writes, [14, 16]);
    const before = reads;
    text = "Where is the font size?";
    send.speak();
    await tick();
    assert.equal(reads, before);
  },
);

test("the local-only profile keeps voice off until opted in and never listens automatically", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-offline-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "preferences.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({ voice: false, autoListen: true }),
  );
  const send = loadCommand(
    t,
    null,
    { active: () => 42, typing: () => false, pressing: () => false },
    undefined,
    {
      platform: "win32",
      argv: ["Aura.exe", "--local-only"],
      configPath,
      recognize: async () => "",
      access: { close() {}, run: async () => null },
    },
  );
  t.after(send.stop);
  const before = send.settings();
  assert.equal(before.offline, true);
  assert.equal(before.configured, false);
  assert.equal(before.voice, false);
  assert.equal(before.autoListen, false);
  assert.equal(before.hears, "here");
  assert.equal(before.updateChannel, false);
  assert.equal(before.startAtLoginAvailable, false);
  assert.equal(await send.listen(true), undefined);
  assert.equal(await send.listen(false), undefined);
  const on = await send.set("voice", true);
  assert.equal(on.voice, true);
  assert.equal(on.autoListen, false);
  assert.equal(JSON.parse(fs.readFileSync(configPath, "utf8")).voice, true);
  assert.equal(await send.listen(true), undefined);
  const session = await send.listen(false);
  assert.equal(session?.capture, false);
  assert.equal(session?.rate, 16000);
  const off = await send.set("voice", false);
  assert.equal(off.voice, false);
  assert.equal(await send.listen(false), undefined);
});

test(
  "offline voice cancels pending work, binds a fresh window and records only completed changes",
  { timeout: 5000 },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-offline-history-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const configPath = path.join(dir, "preferences.json");
    const saved = () => JSON.parse(fs.readFileSync(configPath, "utf8"));
    fs.writeFileSync(
      configPath,
      JSON.stringify({ voice: true, historyEnabled: true, taskHistory: [] }),
    );
    let active = 42,
      reads = 0,
      recognize = async () => "";
    const writes = [],
      marks = [];
    const field = {
      window: "first",
      id: "size",
      pid: 42,
      value: 11,
      x: 10,
      y: 20,
      width: 30,
      height: 10,
    };
    let setHold, setEntered;
    const access = {
      close() {},
      async run(method, step) {
        if (method === "font") {
          reads++;
          return { ...field };
        }
        assert.equal(method, "setFont");
        if (setHold) {
          const hold = setHold;
          setHold = undefined;
          setEntered?.resolve();
          await hold.promise;
        }
        if (!step.check()) return false;
        writes.push(step.size);
        field.value = step.size;
        return true;
      },
    };
    const send = loadCommand(
      t,
      null,
      {
        active: () => active,
        typing: () => false,
        pressing: () => false,
        clicks: () => 0,
        strokes: () => 0,
      },
      undefined,
      {
        platform: "win32",
        argv: ["Aura.exe", "--local-only"],
        configPath,
        reviewMode: "matters",
        mark: (_, point) => marks.push(point),
        recognize: (...args) => recognize(args[2]),
        access,
      },
    );
    t.after(send.stop);
    const speak = async (text) => {
      recognize = async () => text;
      const done = send.ended();
      send.speak();
      await done;
    };
    assert.equal((await send.listen(false))?.capture, false);
    await speak("Where is the font size?");
    assert.equal(reads, 1);
    assert.ok(marks.length >= 1);
    await speak("Set it to 14");
    assert.deepEqual(writes, [14]);
    await speak("Set it to 14");
    assert.deepEqual(writes, [14], "An unchanged value needs no write");
    assert.deepEqual(
      saved().taskHistory.map((item) => [item.category, Object.keys(item)]),
      [["Font size", ["time", "category"]]],
    );

    // The old selection belongs to the first window and cannot change a new one.
    active = 43;
    Object.assign(field, { window: "second", pid: 43, value: 11 });
    await speak("Set it to 14");
    assert.deepEqual(writes, [14]);
    assert.match(send.last().text, /Show one editable font size/);
    assert.equal(saved().taskHistory.length, 1);
    await speak("Where is the font size?");
    await speak("Set it to 16");
    assert.deepEqual(writes, [14, 16]);
    assert.equal(saved().taskHistory.length, 2);

    // Stop drops a transcript that is still being recognized.
    const late = Promise.withResolvers();
    const entered = Promise.withResolvers();
    recognize = async () => {
      entered.resolve();
      return late.promise;
    };
    const before = reads;
    send.speak();
    await entered.promise;
    send.stop();
    late.resolve("Where is the font size?");
    await tick();
    await tick();
    assert.equal(reads, before);
    assert.equal(saved().taskHistory.length, 2);

    // A new utterance interrupts a pending write before changing the target.
    assert.equal((await send.listen(false))?.capture, false);
    active = 44;
    Object.assign(field, { window: "third", pid: 44, value: 11 });
    await speak("Where is the font size?");
    const hold = Promise.withResolvers();
    setHold = hold;
    setEntered = Promise.withResolvers();
    recognize = async () => "Set it to 14";
    send.speak();
    await setEntered.promise;
    active = 45;
    Object.assign(field, { window: "fourth", pid: 45, value: 11 });
    await speak("Where is the font size?");
    assert.deepEqual(writes, [14, 16]);
    assert.match(send.last().text, /Font size: 11/);
    hold.resolve();
    await tick();
    await tick();
    assert.deepEqual(writes, [14, 16]);
    assert.equal(saved().taskHistory.length, 2);
  },
);

test("font review accepts only its own approval input and rechecks the target window", async (t) => {
  const field = {
    window: "a".repeat(64),
    id: "b".repeat(64),
    pid: 42,
    value: 11,
    x: 25,
    y: 50,
    width: 60,
    height: 20,
  };
  const writes = [];
  let active = 42,
    clicks = 0,
    strokes = 0,
    scenario = "click",
    reviews = 0;
  const access = {
    close() {},
    async run(method, options) {
      if (method === "font") return { ...field };
      if (!(await options.check())) return false;
      writes.push(options.size);
      field.value = options.size;
      return true;
    },
  };
  const send = loadCommand(
    t,
    null,
    {
      active: () => active,
      typing: () => false,
      pressing: () => false,
      clicks: () => clicks,
      strokes: () => strokes,
    },
    undefined,
    {
      platform: "win32",
      reviewMode: "all",
      access,
      mark() {},
      approve: async (proposal, _, callbacks) => {
        reviews++;
        if (scenario === "cancel") return false;
        if (scenario === "unattributed") return true;
        if (scenario === "no input") {
          callbacks.onClick(true);
          return true;
        }
        if (scenario === "takeover") {
          active = 43;
          return true;
        }
        if (scenario === "extra") {
          callbacks.onClick(true);
          clicks++;
          strokes++;
          return true;
        }
        if (scenario === "keys") {
          callbacks.onShortcut();
          strokes++;
        } else {
          callbacks.onClick(true);
          clicks++;
        }
        return true;
      },
    },
  );
  t.after(send.stop);
  await send({}, "Where is the font size?");
  await send({}, "Set it to 14.");
  assert.equal(writes[0], 14);
  assert.equal(reviews, 1);
  for (const next of [
    "extra",
    "cancel",
    "takeover",
    "unattributed",
    "no input",
  ]) {
    scenario = next;
    await send({}, "Where is the font size?");
    const before = writes.length;
    const seen = reviews;
    await send({}, "Set it to 16.");
    assert.equal(reviews, seen + 1, next);
    assert.equal(writes.length, before, next);
    active = 42;
  }
  scenario = "keys";
  await send({}, "Where is the font size?");
  await send({}, "Set it to 15.");
  assert.equal(writes.at(-1), 15);
  scenario = "click";
  await send({}, "Where is the font size?");
  active = 44;
  const beforeReview = reviews;
  await send({}, "Set it to 16.");
  assert.equal(reviews, beforeReview);
  assert.equal(writes.at(-1), 15);
});

test("local-only rejects model and developer requests, manual report copy is one-shot", async (t) => {
  const copied = [];
  let requests = 0;
  const send = loadCommand(
    t,
    class {
      ask() {
        requests++;
        return Promise.resolve();
      }
    },
    {},
    null,
    {
      platform: "win32",
      argv: ["Aura.exe", "--local-only"],
      dialog: {
        showOpenDialog() {
          requests++;
        },
      },
      clipboard: {
        write: async (items) => copied.push(items[0].items["text/plain"]),
      },
    },
  );
  t.after(send.stop);
  await send({}, "Explain this screen");
  await send({}, "developer review: read draft.md");
  assert.equal(requests, 0);
  await send({}, "manual reply: **Local** <script> send this");
  assert.equal(send.last().kind, "report");
  const { id, text } = send.last().text;
  await send.action("copy-report:forged");
  assert.equal(copied.length, 0);
  await send.action("copy-report:" + id);
  await send.action("copy-report:" + id);
  assert.deepEqual(copied, [text]);
  assert.match(text, /\*\*Local\*\* <script>/);
});

test("developer commands require exact approval, report failures and never revive an old report", async (t) => {
  const previews = [],
    copied = [],
    picked = [];
  let mode = "ok";
  const submit = loadCommand(t, null, {}, null, {
    platform: "win32",
    dialog: {
      showOpenDialog: async () => {
        picked.push(mode);
        if (mode === "nodialog") return { canceled: true, filePaths: [] };
        return { canceled: false, filePaths: ["C:\\sample\\draft.md"] };
      },
    },
    clipboard: {
      write: async (items) => copied.push(items[0].items["text/plain"]),
    },
    approve: async (proposal, _, callbacks) => {
      assert.match(proposal.words, /^review preview/);
      assert.equal(proposal.hand, true);
      previews.push(proposal.words);
      // The preview is visible through the same separate review window.
      callbacks.onVisible(true);
      callbacks.onVisible(false);
      return mode !== "cancel";
    },
    developer: {
      async round(args) {
        const approved = await args.approve("review preview " + args.task);
        if (!approved) throw Error("Cancelled");
        if (mode === "malformed")
          throw Error("OpenCode did not confirm this task.");
        if (mode === "abort") {
          await new Promise((_, reject) =>
            args.signal.addEventListener("abort", () =>
              reject(Error("OpenCode stopped.")),
            ),
          );
        }
        assert.equal(args.edit, false);
        return {
          id: "round-id",
          session: "ses_safe",
          text: "verified",
          report: "Verified report for " + args.task,
          changed: false,
          proposal: "",
        };
      },
    },
  });
  t.after(submit.stop);
  mode = "cancel";
  await submit({}, "developer review: inspect draft");
  assert.equal(submit.last().kind, "note");
  assert.equal(submit.last().text, "Cancelled");
  assert.equal(submit.last().notice, undefined);
  await submit({}, "prepare report");
  assert.match(submit.last().text, /developer review/);

  mode = "malformed";
  await submit({}, "developer review: inspect draft");
  assert.equal(submit.last().kind, "reply");
  assert.match(submit.last().text, /No verified report/);

  mode = "ok";
  await submit({}, "developer review: inspect draft");
  const first = submit.last();
  assert.equal(first.kind, "report");
  assert.match(first.text.text, /Verified report for inspect draft/);
  await submit({}, "prepare report");
  assert.deepEqual(submit.last().text, first.text);
  await submit.action("copy-report:forged");
  assert.deepEqual(copied, []);

  await submit({}, "developer review: inspect another draft");
  const second = submit.last();
  assert.notEqual(second.text.id, first.text.id);
  await submit.action("copy-report:" + first.text.id);
  assert.deepEqual(copied, []);
  await submit.action("copy-report:" + second.text.id);
  await submit.action("copy-report:" + second.text.id);
  assert.deepEqual(copied, [second.text.text]);

  mode = "nodialog";
  await submit({}, "developer edit: change draft");
  assert.equal(submit.last().kind, "note");
  assert.equal(submit.last().text, "Cancelled");
  await submit({}, "prepare report");
  assert.match(submit.last().text, /developer review/);

  mode = "abort";
  const pending = submit({}, "developer review: slow draft");
  await tick();
  submit.stop();
  await pending;
  await submit({}, "prepare report");
  assert.match(submit.last().text, /developer review/);
  assert.deepEqual(previews, [
    "review preview inspect draft",
    "review preview inspect draft",
    "review preview inspect draft",
    "review preview inspect another draft",
    "review preview slow draft",
  ]);
});

test("the Windows emergency shortcut is validated, kept on conflict and replaced only after saving", async (t) => {
  const { Hotkey } = require("../app/hotkey");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-emergency-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "preferences.json");
  fs.writeFileSync(configPath, "{}");
  const held = new Map();
  const taken = new Set(["Control+Shift+F11"]);
  const keys = {
    held,
    register: (key, fn) =>
      !taken.has(key) && !held.has(key) && !!held.set(key, fn),
    unregister: (key) => held.delete(key),
    isRegistered: (key) => held.has(key),
  };
  let stops = 0;
  const emergency = new Hotkey(keys, () => stops++, { platform: "win32" });
  assert.equal(await emergency.start("Control+Shift+F12"), "Control+Shift+F12");
  const send = loadCommand(t, null, {}, null, {
    platform: "win32",
    configPath,
    emergency,
  });
  t.after(send.stop);
  await send({}, "stop shortcut");
  assert.equal(send.last().kind, "reply");
  assert.equal(send.last().text, "Emergency stop: Control+Shift+F12");
  for (const value of [
    "Control+Shift+F8",
    "Shift+A",
    "Control+Shift+F11",
    "not a shortcut",
  ]) {
    await send({}, "stop shortcut " + value);
    assert.equal(send.last().kind, "note", value);
    assert.equal(emergency.current, "Control+Shift+F12");
    assert.deepEqual([...held.keys()], ["Control+Shift+F12"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(configPath, "utf8")), {});
  }
  await send({}, "stop shortcut Control+Shift+F10");
  assert.equal(send.last().text, "Emergency stop: Control+Shift+F10");
  assert.equal(emergency.current, "Control+Shift+F10");
  assert.deepEqual([...held.keys()], ["Control+Shift+F10"]);
  assert.equal(
    JSON.parse(fs.readFileSync(configPath, "utf8")).emergencyShortcut,
    "Control+Shift+F10",
  );
  held.get("Control+Shift+F10")();
  assert.equal(stops, 1);
  // A restart selects the saved shortcut.
  held.clear();
  const again = new Hotkey(keys, () => {}, { platform: "win32" });
  assert.equal(
    await again.start(
      JSON.parse(fs.readFileSync(configPath, "utf8")).emergencyShortcut,
    ),
    "Control+Shift+F10",
  );
});

test("history is opt-in and restart restores summaries without replay or prompt text", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-restart-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "preferences.json");
  fs.writeFileSync(configPath, "{}");
  const open = () =>
    loadCommand(t, null, {}, null, { platform: "win32", configPath });
  const send = open();
  t.after(send.stop);
  await send({}, "manual reply: private example");
  assert.equal(fs.readFileSync(configPath, "utf8"), "{}");
  await send({}, "history on");
  await send({}, "manual reply: private example");
  const saved = fs.readFileSync(configPath, "utf8");
  assert.ok(!saved.includes("private example"));
  const restarted = open();
  t.after(restarted.stop);
  assert.equal(restarted.last(), undefined);
  await restarted({}, "task history");
  assert.match(restarted.last().text, /Manual reply for ChatGPT/);
  await restarted({}, "forget history");
  assert.ok(!JSON.parse(fs.readFileSync(configPath, "utf8")).taskHistory);
});

test("history exports only validated summaries, limits entries and revokes old copy buttons", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-summaries-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "preferences.json");
  const saved = () => JSON.parse(fs.readFileSync(configPath, "utf8"));
  const copied = [];
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      historyEnabled: true,
      taskHistory: [
        { time: 1, category: "Font size", text: "private" },
        { time: -1, category: "OpenCode" },
        { time: Date.now() + 60000, category: "OpenCode" },
        { time: 1, category: "private" },
        null,
      ],
    }),
  );
  const send = loadCommand(t, null, {}, null, {
    platform: "win32",
    argv: ["Aura.exe", "--local-only"],
    configPath,
    clipboard: {
      write: async (items) => copied.push(items[0].items["text/plain"]),
    },
  });
  t.after(send.stop);
  await send({}, "export history");
  const exported = send.last().text;
  assert.equal(exported.text, "1970-01-01T00:00:00.001Z · Font size");
  assert.deepEqual(copied, []);
  for (let i = 0; i < 21; i++) await send({}, "manual reply: private " + i);
  assert.equal(saved().taskHistory.length, 20);
  assert.doesNotMatch(JSON.stringify(saved()), /private|Font size/);
  await send({}, "export history");
  const current = send.last().text;
  await send.action("copy-report:" + exported.id);
  await send.action("copy-report:" + current.id);
  await send.action("copy-report:" + current.id);
  assert.deepEqual(copied, [current.text]);
  assert.equal(current.text.split("\n").length, 20);
  await send({}, "clear history");
  assert.equal(saved().historyEnabled, true);
  assert.equal(saved().taskHistory, undefined);
  await send({}, "manual reply: private");
  assert.equal(saved().taskHistory.length, 1);
  await send({}, "history off");
  assert.equal(saved().historyEnabled, false);
  assert.equal(saved().taskHistory, undefined);
});

test("a repeated Windows model pause ends the request and cannot queue more Carry on attempts", async (t) => {
  const attempts = [];
  const submit = loadCommand(
    t,
    class {
      constructor(_, callbacks) {
        this.callbacks = callbacks;
      }
      async ask(text) {
        attempts.push(text);
        this.callbacks.error("Paused · The target changed. Ask again.");
      }
      close() {}
    },
    { active: () => 42 },
    undefined,
    { platform: "win32" },
  );
  t.after(submit.stop);
  await submit({}, "Find the playback controls");
  assert.equal(submit.last().notice.right.act, "carry");
  await submit.action("carry");
  assert.equal(submit.last().notice.right.act, "dismiss");
  await submit.action("carry");
  await submit.retry();
  assert.equal(attempts.length, 2);
});

test("Spotify song requests use one reviewed search and play, never a model or Carry on", async (t) => {
  let active = 42,
    clicks = 0,
    scenario = "success",
    reviews = 0;
  const events = [];
  const send = loadCommand(
    t,
    class {
      ask() {
        events.push("model");
        return Promise.resolve();
      }
    },
    {
      active: () => active,
      typing: () => false,
      pressing: () => false,
      clicks: () => clicks,
      strokes: () => 0,
    },
    undefined,
    {
      platform: "win32",
      reviewMode: "matters",
      frontApp: () => ({ id: active === 43 ? "Spotify.exe" : "Editor.exe" }),
      openSpotify: async () => {
        events.push("open");
        active = 43;
      },
      approve: async (proposal, _, callbacks) => {
        reviews++;
        assert.equal(proposal.hand, true);
        assert.deepEqual(proposal.step, {
          action: "spotify",
          text: "Vibe Venuma",
        });
        if (scenario === "cancel") return false;
        if (scenario === "unattributed") return true;
        callbacks.onClick(true);
        clicks += scenario === "extra" ? 2 : 1;
        return true;
      },
      access: {
        close() {},
        async run(method, opts) {
          if (scenario === "switch" && method === "spotifyPlay") active = 44;
          if (scenario === "stop" && method === "spotifyPlay") send.stop();
          if (!(await opts.check())) return false;
          events.push([method, opts.title, opts.handle]);
          if (scenario === "missing" && method === "spotifyPlay") return false;
          return method === "spotifySearch"
            ? "a".repeat(64)
            : opts.window === "a".repeat(64);
        },
      },
    },
  );
  t.after(send.stop);
  const input = "Go Spotify and play Vibe Venuma song.";
  await send({}, input);
  const expected = [
    "open",
    ["spotifySearch", "Vibe Venuma", 43],
    ["spotifyResults", "Vibe Venuma", 43],
    ["spotifyPlay", "Vibe Venuma", 43],
  ];
  assert.deepEqual(events, expected);
  assert.match(send.last().text, /Playing.*Vibe Venuma/);
  for (scenario of [
    "cancel",
    "unattributed",
    "extra",
    "missing",
    "switch",
    "stop",
  ]) {
    events.length = 0;
    active = 42;
    await send({}, input);
    await send.action("carry");
    await send.retry();
    const count =
      scenario === "missing"
        ? 4
        : ["switch", "stop"].includes(scenario)
          ? 3
          : 0;
    assert.deepEqual(events, expected.slice(0, count), scenario);
    assert.notEqual(send.last()?.notice?.right?.act, "carry");
  }
  assert.equal(reviews, 7);
});

test("Windows font guide and follow-up stay local and verify the actual value", async (t) => {
  let calls = 0;
  let active = 42;
  const writes = [],
    marks = [];
  const field = {
    window: "a".repeat(64),
    id: "b".repeat(64),
    pid: 42,
    value: 11,
    x: 25,
    y: 50,
    width: 60,
    height: 20,
  };
  const access = {
    close() {},
    async run(method, options) {
      if (method === "font") return { ...field };
      assert.equal(method, "setFont");
      assert.equal(options.field.value, field.value);
      if (!(await options.check())) return false;
      writes.push(options.size);
      field.value = options.size;
      return true;
    },
  };
  const send = loadCommand(
    t,
    class {
      ask() {
        calls++;
        return Promise.resolve();
      }
    },
    {
      active: () => active,
      typing: () => false,
      pressing: () => false,
      strokes: () => 0,
      clicks: () => 0,
    },
    undefined,
    {
      platform: "win32",
      reviewMode: "matters",
      access,
      mark: (_, point) => marks.push(point),
    },
  );
  t.after(send.stop);
  await send({}, "Show me where to change the font.");
  assert.equal(calls, 0);
  assert.deepEqual(marks, [{ x: 55, y: 60 }]);
  assert.deepEqual(writes, []);
  field.x += 10;
  await send({}, "Set it to 14.");
  assert.match(JSON.stringify(send.last()), /14/);
  await send({}, "Pause font.");
  assert.match(send.last().text, /paused/i);
  await send({}, "Resume font.");
  assert.match(send.last().text, /Font size: 14/);
  await send({}, "Wait, make that 16");
  assert.deepEqual(writes, [14, 16]);
  active = null;
  await send({}, "Set it to 18.");
  active = 42;
  await send({}, "Set it to 19.");
  assert.deepEqual(writes, [14, 16], "A lost window ends the reference");
  await send({}, "Where is the font size?");
  await send({}, "Stop.");
  await send({}, "Set it to 15.");
  assert.deepEqual(writes, [14, 16]);
  assert.equal(calls, 0);
});

test("Stop invalidates queued Retry and Carry on while a model response is pending", async (t) => {
  const pending = Promise.withResolvers();
  const attempts = [];
  const submit = loadCommand(
    t,
    class {
      constructor(_, callbacks) {
        this.interrupt = callbacks.cancel;
      }
      ask(text) {
        attempts.push(text);
        return pending.promise;
      }
      close() {}
    },
  );
  t.after(submit.stop);
  const request = submit({}, "Describe a test document");
  await tick();
  submit.stop();
  const retry = submit.retry();
  await tick();
  pending.resolve();
  await Promise.all([request, retry]);
  await submit.action("carry");
  assert.deepEqual(attempts, ["Describe a test document"]);
});

test("a late typed command failure cannot stop its replacement", async (t) => {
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
  const command = loadCommand(t, Client);
  const first = command({}, "Describe this picture");
  await tick();
  const second = command({}, "Describe the other picture");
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
  const third = command({}, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

test("only a held Enter waits and takeover prevents dispatch", async (t) => {
  const attempts = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempts.push(text);
    }
  }
  let active = "first-window";
  let x = 0;
  let held = true;
  let change;
  const checks = [];
  const driver = {
    active: () => active,
    enterHeld: () => held,
    async waitForEnterRelease({ interrupted }) {
      checks.push(interrupted());
      change();
      const paused = interrupted();
      checks.push(paused);
      if (paused) throw Error("Paused · You took control");
    },
  };
  const command = loadCommand(t, Client, driver, () => ({ x, y: 0 }));
  change = () => (active = "replacement-window");
  await command({}, "Describe the first picture");
  assert.deepEqual(attempts, []);
  // Only Linux shares one pointer with the person, so only there a moving
  // mouse takes over.
  const shared = process.platform === "linux";
  change = () => (x += 80);
  await command({}, "Describe the second picture");
  assert.deepEqual(checks, [false, true, false, shared]);
  assert.equal(attempts.length, shared ? 0 : 1);
  attempts.length = 0;

  change = () => (held = false);
  await command({}, "Describe the third picture");
  // A button submit may have no foreground window as the bar blurs.
  active = null;
  await command({}, "Describe the fourth picture");
  assert.deepEqual(checks, [false, true, false, shared, false, false]);
  assert.deepEqual(attempts, [
    "Describe the third picture",
    "Describe the fourth picture",
  ]);
});

test("Stop during a Linux scroll result prevents further reads and input, a moving mouse doesn’t", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const stopping of [true, false]) {
    const scrolls = [];
    let frames = 0;
    const command = loadCommand(
      t,
      null,
      { typing: () => false, scroll: (dy) => scrolls.push(dy) },
      () => ({ x: frames >= 2 ? 180 : 100, y: 100 }),
      {
        platform: "linux",
        access: { close() {}, run: async () => null },
        media: () => {
          if (++frames === 2 && stopping) command.stop();
          return "unchanged";
        },
      },
    );
    t.after(command.stop);
    require("electron").app.getPath = () => directory;
    await command({}, 'save workflow twice ["scroll down","scroll down"]');
    await command({}, "run workflow twice");
    // The page stays the same, so the second scroll waits for an answer.
    assert.deepEqual(scrolls, [600]);
    if (stopping) assert.equal(frames, 2);
    else {
      assert.ok(frames > 2);
      assert.equal(command.last().kind, "notice");
    }
  }
});

test("Hyprland setup checks one local image only on an explicit screen request", async (t) => {
  const captures = [];
  let empty = true;
  let stop;
  const command = loadCommand(
    t,
    null,
    {
      hypr: true,
      monitor: async () => {
        stop?.();
        return { name: "DP-1" };
      },
      screenshot: async (name) => {
        captures.push(name);
        return Buffer.from("synthetic");
      },
    },
    null,
    {
      platform: "linux",
      nativeImage: {
        createFromBuffer: (bytes) => {
          assert.equal(bytes.toString(), "synthetic");
          return { isEmpty: () => empty };
        },
      },
      media: assert.fail,
    },
  );
  await command.permission("input");
  assert.throws(
    () => command.permission("screen", { senderFrame: {} }),
    /Unknown window/,
  );
  assert.deepEqual(captures, []);
  await assert.rejects(command.permission("screen"), /screen/i);
  empty = false;
  const result = await command.permission("screen");
  assert.doesNotMatch(JSON.stringify(result), /synthetic|DP-1/);
  stop = command.stop;
  await assert.rejects(command.permission("screen"), /aborted|Cancelled/);
  assert.deepEqual(captures, ["DP-1", "DP-1"]);
});

test("X11 setup releases the test stream on successful and failed decoding", async (t) => {
  let requests = 0,
    released = 0;
  const command = loadCommand(t, null, { x11: true }, null, {
    platform: "linux",
    media: ({ kind }) => {
      assert.equal(kind, "frame");
      requests++;
      return "synthetic";
    },
    nativeImage: {
      createFromDataURL: (data) => {
        assert.equal(data, "synthetic");
        return { isEmpty: () => requests > 1 };
      },
    },
    release: () => released++,
  });
  await command.permission("screen");
  assert.equal(released, 1);
  await assert.rejects(command.permission("screen"), /screen/i);
  assert.equal(released, 2);
  assert.equal(requests, 2);
});

test("GNOME asks to share for workflow replay only", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  let requests = 0;
  const driver = {
    gnome: true,
    ready: () => true,
    async open() {
      requests++;
      throw Error("Sharing declined");
    },
  };
  const command = loadCommand(t, null, driver);
  const getPath = t.mock.fn(() => directory);
  require("electron").app.getPath = getPath;
  await command({}, 'save workflow demo ["scroll down"]');
  await command({}, "Please list workflows");
  await command({}, "delete workflow");
  assert.equal(requests, 0);
  assert.equal(getPath.mock.callCount(), 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    demo: ["scroll down"],
  });

  await command({}, "Run workflow demo");
  assert.equal(requests, 1);
  assert.equal(getPath.mock.callCount(), 3);

  await command({}, "delete workflow demo");
  assert.equal(requests, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {});
});

test("typed learning needs an explicit review and an edit bound to that review", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lesson-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  const asked = [],
    scrolls = [];
  let voice;
  class Client {
    constructor(_, callbacks) {
      voice = this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
      this.callbacks.done("Private model answer");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  require("electron").app.getPath = () => directory;
  await submit({ senderFrame: {} }, "learn workflow denied");
  assert.equal(submit.lesson(), undefined);
  await submit({}, "learn workflow");
  await submit({}, "review workflow");
  assert.equal(submit.lesson(), undefined);
  await submit({}, "learn workflow Read Page");
  assert.deepEqual(submit.lesson(), { count: 0 });
  assert.match(submit.last().text, /ChatGPT/);
  await submit({}, "review workflow");
  assert.deepEqual(submit.lesson(), { count: 0 });
  await submit({}, "scroll down");
  await submit({}, "a little more");
  assert.deepEqual(scrolls, [600, 200]);
  await submit({}, "Describe the example");
  assert.deepEqual(submit.lesson(), { count: 2 });
  await submit({}, "learn workflow another");
  await submit({}, 'save workflow skip ["new tab"]');
  await submit({}, "review workflow");
  const { draft, editor } = submit.lesson();
  assert.equal(
    draft,
    'save workflow read-page ["scroll down 600","scroll down 200"]',
  );
  assert.match(submit.last().text, /scroll down 200/);
  assert(!fs.existsSync(file));
  for (const input of [
    "arbitrary private text",
    "browser type Search = secret",
    "scroll down",
    "delete workflow existing",
    "run workflow existing",
    'save workflow bad ["type private"]',
  ]) {
    await submit({}, input, editor);
    await submit.retry();
    assert.equal(submit.lesson().editor, editor);
    assert.equal(submit.last().kind, "reply");
    assert(!fs.existsSync(file));
  }
  await submit({ senderFrame: null }, draft, editor);
  await submit({}, draft);
  assert(!fs.existsSync(file));
  await submit({}, "cancel workflow", editor);
  assert.equal(submit.lesson(), null);
  await submit({}, draft, editor);
  await submit({}, "private text", editor);
  assert(!fs.existsSync(file));
  await submit({}, "learn workflow read");
  await submit({}, "scroll down");
  await submit({}, "review workflow");
  const current = submit.lesson();
  await submit({}, current.draft, editor);
  assert(!fs.existsSync(file));
  await Promise.all([
    submit({}, current.draft.replace("read", "edited"), current.editor),
    submit({}, current.draft.replace("read", "duplicate"), current.editor),
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    edited: ["scroll down 600"],
  });
  assert.equal(submit.lesson(), null);
  assert.equal(
    voice.workflow("Please review workflow"),
    "Type workflow learning commands in the bar.",
  );
  await submit.retry();
  assert.deepEqual(asked, ["Describe the example"]);
  assert.deepEqual(scrolls, [600, 200, 600]);
});

test("learning the find command keeps the original search out of review and storage", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lesson-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  const keys = [];
  const typed = [];
  const driver = {
    active: () => "editor",
    typing: () => false,
    press: (key) => keys.push(key),
    type: (fragment) => typed.push(fragment),
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 0, y: 0 }), {
    access: { close() {}, run: async () => null },
    approve: async () => false,
  });
  t.after(submit.stop);
  require("electron").app.getPath = () => directory;
  await submit({}, "learn workflow find-text");
  await submit({}, "find on page");
  await submit({}, "type ferry tickets");
  assert.deepEqual(keys, ["primary+f"]);
  assert.equal(typed.flat().join(""), "ferry tickets");
  await submit({}, "review workflow");
  const { draft, editor } = submit.lesson();
  assert.equal(
    draft,
    'save workflow find-text ["find on page","type {{text}}"]',
  );
  assert.doesNotMatch(submit.last().text, /ferry tickets/);
  assert(!fs.existsSync(file));
  await submit({}, draft.replace("{{text}}", "{{query}}"), editor);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    "find-text": ["find on page", "type {{query}}"],
  });
  await submit.retry();
  assert.equal(typed.flat().join(""), "ferry tickets");
});

test("stop, inactivity, a failed action and late input erase the entire lesson", async (t) => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  let fail = false;
  const driver = {
    active: () => "editor",
    typing: () => false,
    async scroll(dy) {
      if (fail) throw Error("Paused · You took control");
      if (dy === 100) {
        entered.resolve();
        await gate.promise;
      }
    },
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  await submit({}, "learn workflow original");
  await submit({}, "scroll down");
  const pending = submit({}, "scroll down 100");
  await Promise.race([
    entered.promise,
    pending.then(() =>
      assert.fail("Scroll finished without reaching the driver"),
    ),
  ]);
  submit.stop();
  await submit({}, "learn workflow replacement");
  gate.resolve();
  await pending;
  assert.deepEqual(submit.lesson(), { count: 0 });
  await submit({}, "scroll up");
  assert.deepEqual(submit.lesson(), { count: 1 });
  fail = true;
  await submit({}, "scroll down");
  assert.equal(submit.lesson(), null);
  await submit({}, "review workflow");
  assert(!submit.lesson());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await submit({}, "learn workflow idle");
  t.mock.timers.tick(300001);
  assert.equal(submit.lesson(), null);
});

test("only verified provider actions enter a draft, with no prompt, frame or answer", async (t) => {
  const scrolls = [];
  let frame = "Private screenshot";
  class Client {
    constructor(_, callbacks) {
      this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {
      await this.callbacks.observe(frame, false);
      await this.callbacks.bind(frame)([{ action: "scroll", dy: 413 }]);
      this.callbacks.done("Private model answer");
    }
    fail(message) {
      assert.fail(message);
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access: { close() {}, run: async () => null },
    nativeImage: {
      createFromDataURL: (name) => ({
        isEmpty: () => false,
        getSize: () => ({ width: 128, height: 128 }),
        toBitmap: () => {
          const pixels = Buffer.alloc(128 * 128 * 4);
          for (let y = 0; y < 128; y++) {
            // A scroll moves the same rows upwards. An unchanged picture
            // cannot be verified, even if the provider claims success.
            const row = y + (name === "same" ? 17 : 0);
            pixels.fill(
              Math.abs(Math.floor(Math.sin(row * 45) * 100000)) % 230,
              y * 512,
              (y + 1) * 512,
            );
          }
          return pixels;
        },
      }),
    },
  });
  t.after(submit.stop);
  await submit({}, "learn workflow reports");
  await submit({}, "Private task");
  await submit({}, "review workflow");
  assert.equal(
    submit.lesson()?.draft,
    'save workflow reports ["scroll down 413"]',
  );
  assert.doesNotMatch(submit.last().text, /Private/);
  submit.stop();
  // The provider now claims success despite the desktop showing no change.
  frame = "same";
  await submit({}, "learn workflow reports");
  await submit({}, "scroll down");
  await submit({}, "Private task");
  assert.equal(submit.lesson(), null);
  assert.equal(submit.last().kind, "notice");
  assert.deepEqual(scrolls, [413, 600, 413]);
});

test("a different window or nested frame cannot submit a typed or browser command", async (t) => {
  const attempted = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempted.push(text);
    }
  }
  const command = loadCommand(t, Client);
  for (const event of [
    { sender: {} },
    { senderFrame: {} },
    { sender: null },
    { senderFrame: null },
  ]) {
    await command(event, "Describe the screen");
    await command(event, "browser type Search = test");
  }
  assert.deepEqual(attempted, []);
  await command({}, "Describe the second screen");
  assert.deepEqual(attempted, ["Describe the second screen"]);
});

test("retrying a numbered command stays local after its badges disappear", async (t) => {
  const asked = [],
    prompts = [],
    presses = [];
  let voice,
    onEndReason = "cancel",
    pause = false;
  class Client {
    constructor(_, callbacks) {
      voice = callbacks;
      this.interrupt = callbacks.cancel;
      this.done = callbacks.done;
    }
    async ask(text) {
      asked.push(text);
      this.done("ok");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    monitorPixels: (bounds) => bounds,
    cursorPixels: () => ({ x: 0, y: 0 }),
    typing: () => false,
    enterHeld: () => pause,
    async waitForEnterRelease() {
      throw Error("Paused · The target changed. Ask again.");
    },
    click: () => presses.push("click"),
  };
  const access = {
    close() {},
    async run(method) {
      if (method === "snapshot")
        return {
          window: "editor",
          controls: [100, 400].map((x) => ({
            id: String(x),
            role: "button",
            name: "Save",
            x,
            y: 50,
            width: 60,
            height: 30,
          })),
        };
      if (method === "matches") return true;
      presses.push(method);
      return true;
    },
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access,
    approve: async (proposal, _, { onEnd }) => {
      prompts.push(proposal.item.number);
      onEnd(onEndReason, "Click Save?");
      return false;
    },
  });
  t.after(submit.stop);
  const missing = {
    kind: "note",
    text: "No matching number. Try “show numbers”.",
  };
  for (const why of ["cancel", "timeout"]) {
    onEndReason = why;
    await submit({}, "show numbers");
    await submit({}, "click 2");
    const { notice } = submit.last();
    assert.equal(notice?.id, why === "cancel" ? "cancelled" : "timeout");
    assert.equal(notice.right.act, "carry");
    await submit.next(notice.right.act);
    assert.deepEqual(asked, []);
    assert.deepEqual(submit.last(), missing);
  }
  assert.deepEqual(prompts, [2, 2]);
  // These mean something else once the badges are gone. An interrupted
  // selection must never turn into a plain click or a model request.
  for (const text of ["click", "click # 2", "click Save"]) {
    await submit({}, "show numbers");
    pause = true;
    await submit({}, text);
    pause = false;
    assert.equal(submit.last().notice?.right.act, "carry");
    for (const retry of ["carry", "retry"]) {
      await submit.next(retry);
      assert.deepEqual(submit.last(), missing);
    }
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(presses, []);
  await submit({}, "Describe this picture");
  await submit.next("carry");
  // Local speech recognition checks workflows before numbered controls.
  // A new spoken selection must replace the earlier model request.
  for (const text of ["show numbers", "click Save"]) {
    assert.equal(voice.workflow(text), undefined);
    await voice.numbers(text);
  }
  await submit.next("carry");
  assert.deepEqual(submit.last(), missing);
  assert.deepEqual(presses, []);
  assert.deepEqual(asked, [
    "Describe this picture",
    "Carry on with this request. Part of it may already be done, so look at the screen first: Describe this picture",
  ]);
});

test("computer commands stay local, and diagnostic IPC rejects an unrelated frame", async (t) => {
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no client");
      }
    },
  );
  t.after(submit.stop);
  await submit({}, "check my computer");
  assert.equal(submit.opened(), "access");
  await submit({}, "use this window");
  assert.match(submit.last().text, /Turn on One window only/);
  await submit({}, "use this window private sample");
  assert.doesNotMatch(submit.last().text, /private/);
  await assert.rejects(
    submit.diagnostics({ sender: submit.bar.webContents, senderFrame: {} }),
    /current task/,
  );
});

test("window selection, reviewed native press, capture and Stop stay bound to the same source", async (t) => {
  const frame = { x: 100, y: 80, width: 800, height: 600 };
  const workArea = { x: 0, y: 20, width: 1080, height: 940 };
  const pin = {
    id: "123",
    token: "w",
    frame,
    display: { id: 1, bounds: frame, workArea, scaleFactor: 1, rotation: 0 },
  };
  let focus = pin;
  let changeAtApproval = false;
  const events = [];
  const control = {
    id: "one",
    role: "button",
    name: "Next",
    x: 480,
    y: 365,
    width: 40,
    height: 30,
  };
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no model");
      }
    },
    {
      active: () => 123n,
      typing: () => false,
      click: assert.fail,
      press: assert.fail,
      move: assert.fail,
    },
    () => ({ x: 200, y: 200 }),
    {
      foreground: async () => focus,
      desktopCapturer: {
        getSources: async (options) => {
          assert.deepEqual(options, {
            types: ["window"],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false,
          });
          return [{ id: "screen:123:0" }, { id: "window:123:0" }];
        },
      },
      media: (data) => {
        assert.equal(data.windowOnly, true);
        return events.includes("press") ? "after" : "before";
      },
      access: {
        close() {},
        run: async (method) => {
          if (method === "snapshot")
            return { window: "w", controls: [control] };
          if (method === "press") events.push("press");
          return true;
        },
      },
      approve: async (proposal, _, { display }) => {
        assert.deepEqual(display.workArea, workArea);
        assert.equal(proposal.item.name, "Next");
        events.push("review");
        if (changeAtApproval) focus = { ...pin, token: "other" };
        return true;
      },
    },
  );
  t.after(submit.stop);
  const bar = submit.bar;
  assert.equal(await bar.source(), null);
  await submit({}, "private request");
  assert.match(submit.last().text, /shortcut/);
  bar.prepareSelection("different");
  await submit({}, "use this window");
  assert.equal(await bar.source(), null);
  bar.prepareSelection("w");
  await submit({}, "use this window");
  assert.equal(submit.last().text, "Using this window only.");
  assert.deepEqual(await bar.source(), { video: { id: "window:123:0" } });
  assert.equal(await bar.take("frame"), "before");
  await assert.rejects(bar.take("record", 1), /One window only/);
  const click = { action: "click", x: 500, y: 500 };
  await bar.observe("before");
  await assert.rejects(
    bar.act([click, { action: "open", text: "browser" }]),
    /One window only/,
  );
  await assert.rejects(bar.act([{ ...click, x: 10 }]), /One window only/);
  assert.deepEqual(events, []);
  await bar.act([click]);
  assert.deepEqual(events, ["review", "press"]);
  changeAtApproval = true;
  await bar.observe("after");
  await assert.rejects(bar.act([click]), /shortcut/);
  assert.deepEqual(events, ["review", "press", "review"]);
  assert.equal(await bar.source(), null);
  await assert.rejects(bar.take("frame"), /shortcut/);
  focus = pin;
  submit.stop();
  assert.equal(await bar.source(), null);
  await assert.rejects(bar.take("frame"), /shortcut/);
});
test("Look again can inspect a model result but cannot execute more desktop actions", async (t) => {
  const inputs = [];
  let blocked = false;
  class Client {
    constructor(_, callbacks) {
      this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      inputs.push(text);
      if (inputs.length === 1) return;
      await assert.rejects(
        this.callbacks.act([{ action: "scroll", dy: 40 }]),
        /only checks/,
      );
      blocked = true;
      this.callbacks.done("I looked again");
    }
    close() {}
  }
  const submit = loadCommand(t, Client, { scroll: assert.fail });
  t.after(submit.stop);
  await submit({}, "Read a document");
  submit.bar.uncertain();
  assert.equal(submit.last().notice.right.act, "carry");
  await submit.next("carry");
  assert.equal(blocked, true);
  assert.equal(inputs.length, 2);
  assert.match(inputs[1], /without taking any action/);
});

for (const platform of ["darwin", "win32", "linux"]) {
  test(
    platform +
      " window selection binds the pre-shortcut foreground identity and native geometry",
    async (t) => {
      let generation = 1;
      const pid = process.pid + 100;
      let scale = platform === "win32" ? 2 : 1;
      const bounds = { x: -600, y: 20, width: 600, height: 480 };
      const frame = Object.fromEntries(
        Object.entries(bounds).map(([k, v]) => [k, v * scale]),
      );
      const handle = { darwin: "941", win32: "942", linux: "943" }[platform];
      const desktopCapturer = {
        getSources: async ({ types }) => {
          assert.deepEqual(types, ["window"]);
          return [{ id: "window:" + handle + ":0" }, { id: "window:99:0" }];
        },
      };
      const access = {
        close() {},
        focus: async () => ({
          window: "stable-" + generation,
          source: "943",
          frame,
        }),
      };
      const submit = loadCommand(
        t,
        class {
          constructor() {
            assert.fail("no model");
          }
        },
        { active: () => 942n, monitorPixels: assert.fail },
        () => ({ x: 0, y: 0 }),
        {
          platform,
          desktopCapturer,
          access,
          scale: () => scale,
          frontWindow: () => pid + ":" + generation,
          macSource: (owner, rect) =>
            owner === pid && rect === frame ? "941" : null,
        },
      );
      t.after(submit.stop);
      await submit.bar.showFromShortcut();
      generation++;
      await submit({}, "use this window");
      assert.equal(
        submit.bar.selection(),
        null,
        "never authorize a replacement that reused an ID",
      );
      await submit.bar.showFromShortcut();
      await submit({}, "use this window");
      const pin = submit.bar.selection();
      assert.equal(pin?.id, handle);
      assert.deepEqual(pin.frame, frame);
      assert.deepEqual(pin.display.bounds, bounds);
      if (platform === "win32")
        assert.deepEqual(submit.bar.inputPixels(), frame);
      assert.deepEqual(await submit.bar.source(), {
        video: { id: "window:" + handle + ":0" },
      });
      scale = 1.5;
      assert.equal(
        await submit.bar.source(),
        null,
        "fail closed if the scale changes",
      );
      scale = platform === "win32" ? 2 : 1;
      generation++;
      assert.equal(
        await submit.bar.source(),
        null,
        "changed owner is never shared",
      );
    },
  );
}
