// Explicit bar commands only. Neither compositor lets us independently
// verify pointer movement, so never expose these helpers to desktop tools.
const { setTimeout: wait } = require("node:timers/promises");
const { createInterface } = require("node:readline");
const changed = "Paused · The target changed. Ask again.";

function scrollSteps(dy) {
  return Math.sign(dy) * Math.max(1, Math.round(Math.abs(dy) / 100));
}

function focused(node) {
  if (node.focused === true && node.pid) return node;
  for (const child of [...(node.nodes || []), ...(node.floating_nodes || [])]) {
    const match = focused(child);
    if (match) return match;
  }
}

// A wtype process can still be typing after focus changes. Require an event
// confirming the return to the original window, then interrupt the subprocess
// on a focus change or a lost subscription. No background desktop monitoring.
function watchTyping(niri, target, start, parent) {
  const child = start(
    niri ? "niri" : "swaymsg",
    niri
      ? ["msg", "-j", "event-stream"]
      : [
          "-r",
          "-m",
          "-t",
          "subscribe",
          '["window","workspace","output","shutdown"]',
        ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const lines = createInterface({ input: child.stdout });
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  const ready = Promise.withResolvers();
  const stop = () => controller.abort(Error(changed));
  const timer = setTimeout(stop, 2000);
  signal.addEventListener("abort", ready.resolve, { once: true });
  child.once("error", stop);
  lines.once("close", stop);
  lines.once("error", stop);
  lines.on("line", (line) => {
    try {
      const e = JSON.parse(line);
      if (niri) {
        if (
          e.WindowClosed?.id === target.id ||
          e.OverviewOpenedOrClosed?.is_open
        )
          return stop();
        const opened = e.WindowOpenedOrChanged?.window;
        if (!e.WindowFocusChanged && !opened?.is_focused) return;
        if ((e.WindowFocusChanged || opened).id !== target.id) return stop();
      } else {
        if (
          (e.change === "close" && e.container?.id === target.id) ||
          ["exit", "restart", "unspecified"].includes(e.change)
        )
          return stop();
        if (e.change !== "focus") return;
        if (e.container?.id !== target.id) return stop();
      }
      clearTimeout(timer);
      ready.resolve();
    } catch {
      stop();
    }
  });
  return {
    signal,
    ready: ready.promise,
    close() {
      clearTimeout(timer);
      lines.close();
      child.kill();
    },
  };
}

function waylandCommands(env, exec, keys, start) {
  if (env.OPENSKY_WAYLAND_LOCAL !== "1" || !env.WAYLAND_DISPLAY) return;
  const desktops = (env.XDG_CURRENT_DESKTOP || "").toLowerCase().split(":");
  const niri = desktops.includes("niri");
  const sway = desktops.includes("sway");
  const socket = niri ? env.NIRI_SOCKET : env.SWAYSOCK;

  async function read(request, signal) {
    signal.throwIfAborted();
    if (niri === sway || !socket || (env.NIRI_SOCKET && env.SWAYSOCK))
      throw Error("Check your niri or Sway session.");
    const data = niri
      ? await exec("niri", ["msg", "-j", request], undefined, signal)
      : await exec("swaymsg", ["-r", "-t", request], undefined, signal);
    signal.throwIfAborted();
    try {
      return JSON.parse(data);
    } catch {
      // A JSON parser error may include window titles.
      throw Error("Cannot read the Wayland session.");
    }
  }

  async function active(signal) {
    const window = niri
      ? await read("focused-window", signal)
      : focused(await read("get_tree", signal));
    const { id, pid } = window || {};
    if (
      !Number.isSafeInteger(id) ||
      !Number.isSafeInteger(pid) ||
      pid <= 0 ||
      (niri && window.is_focused !== true)
    )
      throw Error("Focus a window before opening Opensky.");
    return { id, pid };
  }

  async function target(signal) {
    const outputs = niri
      ? Object.values(await read("outputs", signal)).filter((o) => o.logical)
      : (await read("get_outputs", signal)).filter((o) => o.active === true);
    const output = outputs[0]?.name;
    if (outputs.length !== 1 || typeof output !== "string" || !output)
      throw Error("Use one active display on niri or Sway.");
    const { id, pid } = await active(signal);
    if (pid === process.pid)
      throw Error("Focus a window before opening Opensky.");
    return { output, id, pid };
  }

  async function send(step, previous, parent, hide) {
    parent.throwIfAborted();
    if (step.action === "type" && /[\x00-\x1f\x7f]/.test(step.text))
      throw Error("Invalid text");
    if (
      step.action === "copy_region" &&
      (step.x !== 0 || step.y !== 0 || step.w !== 1000 || step.h !== 1000)
    )
      throw Error("Invalid region");
    if (step.action === "scroll" && !step.dy) return;
    const watch =
      step.action === "type"
        ? watchTyping(niri, previous, start, parent)
        : null;
    const signal = watch?.signal || parent;
    try {
      // Check the IPC socket belongs to the session that has our bar in focus.
      if ((await active(signal)).pid !== process.pid)
        throw Error("Check your niri or Sway session.");
      signal.throwIfAborted();
      hide();
      const check = async () => {
        signal.throwIfAborted();
        const current = await target(signal);
        signal.throwIfAborted();
        if (
          current.output !== previous.output ||
          current.id !== previous.id ||
          current.pid !== previous.pid
        )
          throw Error(changed);
      };
      // Let the compositor return focus. Never force focus back from another app.
      await wait(50, undefined, { signal });
      if (watch) await watch.ready;
      if (step.action === "type") {
        for (const chunk of step.text.match(/.{1,24}/gsu)) {
          await check();
          // Give the compositor time to report a change between keystrokes.
          await exec("wtype", ["-d", "20", "-"], chunk, signal);
        }
      } else if (step.action === "press") {
        await check();
        // Some GTK versions skip the last keycode in wtype's temporary map
        // (GNOME/gtk@dd3eac6). Reserve it with a release, no extra key press.
        // Leave time for GTK to install and use the temporary keymap.
        await exec(
          "wtype",
          ["-s", "30", ...keys(step.text), "-p", "VoidSymbol", "-s", "25"],
          undefined,
          signal,
        );
      } else if (step.action === "scroll") {
        await check();
        await exec(
          "wlrctl",
          ["pointer", "scroll", String(scrollSteps(step.dy)), "0"],
          undefined,
          signal,
        );
      } else if (step.action === "copy_region") {
        await check();
        const png = await exec(
          "grim",
          ["-o", previous.output, "-t", "png", "-l", "1", "-"],
          undefined,
          signal,
        );
        await check();
        if (!png.length) throw Error("No screen image from the desktop.");
        // Electron may silently lose clipboard ownership once the bar hides.
        await exec("wl-copy", ["--type", "image/png"], png, signal);
      } else throw Error("Unsupported action");
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      watch?.close();
    }
  }
  return { target, send };
}

module.exports = { waylandCommands, scrollSteps };
