const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const { EventEmitter } = require("node:events");
const { linux } = require("../app/linux");
const { local } = require("../app/commands");

const niri = {
  OPENSKY_WAYLAND_LOCAL: "1",
  WAYLAND_DISPLAY: "wayland-test",
  XDG_CURRENT_DESKTOP: "niri",
  NIRI_SOCKET: "test",
};
const sway = {
  ...niri,
  XDG_CURRENT_DESKTOP: "Sway:wlroots",
  NIRI_SOCKET: undefined,
  SWAYSOCK: "test",
};
const window = { id: 42, pid: process.pid + 1 };
const bar = { id: 43, pid: process.pid };

function session(env = niri) {
  const controller = new AbortController();
  const state = { active: window, outputs: ["DP-1"], calls: [], controller };
  const { signal } = controller;
  const driver = linux(
    env,
    async (file, args, input, running) => {
      running.throwIfAborted();
      const reply = (value) => Buffer.from(JSON.stringify(value));
      switch (args.at(-1)) {
        case "outputs":
          assert.equal(file, "niri");
          return reply(
            Object.fromEntries(
              state.outputs.map((name) => [name, { name, logical: {} }]),
            ),
          );
        case "get_outputs":
          assert.equal(file, "swaymsg");
          return reply([
            { active: false },
            ...state.outputs.map((name) => ({ name, active: true })),
          ]);
        case "focused-window":
          return reply(
            state.active && {
              ...state.active,
              is_focused: true,
              title: "Private",
            },
          );
        case "get_tree":
          return reply({
            nodes: [
              {
                nodes: [],
                floating_nodes: [
                  { ...state.active, focused: true, name: "Private" },
                ],
              },
            ],
          });
      }
      state.calls.push([file, args, input]);
      return state.run?.(file, running);
    },
    (bin, args) => {
      assert.equal(bin, env === niri ? "niri" : "swaymsg");
      assert(args.includes(env === niri ? "event-stream" : "subscribe"));
      const child = new EventEmitter();
      child.stdout = state.stream = new PassThrough();
      child.kill = () => {
        state.closed = true;
        child.stdout.end();
      };
      return child;
    },
  );
  state.focus = (id) => {
    const event =
      env === niri
        ? { WindowFocusChanged: { id } }
        : { change: "focus", container: { id } };
    const line = JSON.stringify(event);
    state.stream.write(line.slice(0, 5));
    state.stream.write(line.slice(5) + "\n");
  };
  state.target = () => driver.wayland.target(signal);
  state.send = async (command, hide, source = bar) => {
    const target = await state.target();
    state.active = source;
    const step = typeof command === "string" ? local(command) : command;
    return driver.wayland.send(step, target, signal, () => {
      state.active = window;
      if (hide) hide();
      else if (state.stream) state.focus(window.id);
    });
  };
  return state;
}

test("the opt-in never grants the model-facing driver Wayland input", async () => {
  for (const env of [
    { ...niri, OPENSKY_WAYLAND_LOCAL: undefined },
    { ...niri, WAYLAND_DISPLAY: undefined },
    { ...niri, HYPRLAND_INSTANCE_SIGNATURE: "existing" },
    { ...niri, XDG_CURRENT_DESKTOP: "GNOME" },
  ])
    assert(!linux(env).wayland);
  const driver = linux(niri, async () => assert.fail("unexpected input"));
  await assert.rejects(driver.type("hello"), /Hyprland/);
  await assert.rejects(driver.press("enter"), /Hyprland/);
  await assert.rejects(driver.click({}, "left", 1), /Hyprland/);
  await assert.rejects(driver.scroll(100), /Hyprland/);
  for (const env of [
    { ...niri, NIRI_SOCKET: undefined },
    { ...sway, NIRI_SOCKET: "stale" },
    { ...sway, XDG_CURRENT_DESKTOP: "unknown" },
  ])
    await assert.rejects(session(env).target(), /session/);
});

for (const env of [niri, sway]) {
  test(
    env.XDG_CURRENT_DESKTOP + " checks focus and sends Unicode as stdin",
    async () => {
      const s = session(env);
      assert.deepEqual(await s.target(), { ...window, output: "DP-1" });
      const text = "--help $(id) " + "你好🌤".repeat(8);
      await s.send("type " + text);
      assert(s.closed);
      assert(s.calls.length > 1);
      for (const [file, args] of s.calls) {
        assert.equal(file, "wtype");
        assert.deepEqual(args, ["-d", "20", "-"]);
      }
      assert.equal(s.calls.map((call) => call[2]).join(""), text);
    },
  );
  test(
    env.XDG_CURRENT_DESKTOP + " cancels a running helper on focus loss",
    async () => {
      const s = session(env);
      s.run = (_, signal) => {
        s.focus(99);
        signal.throwIfAborted();
        assert.fail("typing continued");
      };
      await assert.rejects(s.send("type " + "x".repeat(80)), /target changed/);
      assert.equal(s.calls.length, 1);
      assert(s.closed);
    },
  );
}

test("Stop or losing the subscription cancels pending input", async () => {
  for (const stop of [
    (s) => s.controller.abort(),
    (s) => s.stream.end(),
    (s) => s.stream.write("malformed\n"),
    (s) => s.focus(null),
  ]) {
    const s = session();
    await assert.rejects(
      s.send("type hello", () => stop(s)),
      /aborted|target changed/i,
    );
    assert.deepEqual(s.calls, []);
    assert(s.closed);
  }
});

test("Stop aborts the current helper before the next text chunk", async () => {
  const s = session();
  s.run = (_, signal) => {
    s.controller.abort();
    signal.throwIfAborted();
  };
  await assert.rejects(s.send("type " + "x".repeat(80)), {
    name: "AbortError",
  });
  assert.equal(s.calls.length, 1);
  assert(s.closed);
});

test("ambiguous displays, stale focus and a mismatched session never receive input", async () => {
  const s = session();
  await assert.rejects(s.send("press enter", assert.fail, window), /session/);
  s.outputs.push("DP-2");
  await assert.rejects(s.target(), /one active display/);
  s.outputs = [];
  await assert.rejects(s.target(), /one active display/);
  s.outputs = ["DP-1"];
  s.active = null;
  await assert.rejects(s.target(), /Focus a window/);
  for (const replace of [
    () => {
      s.active = { ...window, id: 101 };
    },
    () => {
      s.active = { ...window, pid: window.pid + 1 };
    },
    () => {
      s.outputs = ["DP-2"];
    },
  ]) {
    s.active = window;
    await assert.rejects(s.send("press enter", replace), /target changed/);
  }
  assert.deepEqual(s.calls, []);
});

test("reject control characters and partial captures before hiding the bar", async () => {
  for (const step of [
    { action: "type", text: "first\nsecond" },
    { ...local("screenshot"), w: 100 },
  ]) {
    const s = session();
    await assert.rejects(s.send(step, assert.fail), /Invalid/);
    assert.deepEqual(s.calls, []);
  }
});

test("malformed IPC replies do not disclose window titles", async () => {
  const driver = linux(niri, async () => Buffer.from("Private window title"));
  await assert.rejects(driver.wayland.target(new AbortController().signal), {
    message: "Cannot read the Wayland session.",
  });
});

test("named keys, scroll and screenshot use fixed argv and one verified output", async () => {
  const s = session(sway);
  const image = Buffer.from("example");
  s.run = (file) => (file === "grim" ? image : undefined);
  await s.send("press primary+a");
  await s.send("scroll up");
  await s.send("screenshot");
  assert.deepEqual(s.calls, [
    [
      "wtype",
      [
        "-s",
        "30",
        "-M",
        "ctrl",
        "-k",
        "a",
        "-m",
        "ctrl",
        "-p",
        "VoidSymbol",
        "-s",
        "25",
      ],
      undefined,
    ],
    ["wlrctl", ["pointer", "scroll", "-6", "0"], undefined],
    ["grim", ["-o", "DP-1", "-t", "png", "-l", "1", "-"], undefined],
    ["wl-copy", ["--type", "image/png"], image],
  ]);
});

test("a focus change during capture leaves the clipboard alone", async () => {
  const s = session();
  s.run = () => {
    s.active = { ...window, id: 123 };
    return Buffer.from("example");
  };
  await assert.rejects(s.send("screenshot"), /target changed/);
  assert.deepEqual(
    s.calls.map((c) => c[0]),
    ["grim"],
  );
});
