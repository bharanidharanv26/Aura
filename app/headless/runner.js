// Electron-free port of the action loop in main.js. Positions use the space
// of screen.bounds() and screen.cursor(), which must match driver.move().
const { setTimeout: sleep } = require("node:timers/promises");
const { validate } = require("../commands");
const { pointerMode, movedDuringAction } = require("../input-guard");
const { createOpen } = require("./open");

// Both need Electron (desktop capture and the image clipboard).
const unsupported = ["copy_region", "record"];
const marks = ["label", "box", "line"];

function toScreen(bounds, { x, y }) {
  return {
    x:
      bounds.x +
      Math.min(bounds.width - 1, Math.round((x * bounds.width) / 1000)),
    y:
      bounds.y +
      Math.min(bounds.height - 1, Math.round((y * bounds.height) / 1000)),
  };
}

function createRunner({
  driver,
  screen,
  platform = process.platform,
  open = createOpen({ platform, driver }),
  onMark = () => {},
  slow = false,
  pointer,
  delay = sleep,
}) {
  const mode = pointerMode(pointer, platform);
  const windows = platform === "win32";
  let busy = false;

  // Same policy as alignWindowsPointer, without Electron's DIP conversion:
  // the headless screen already reports the space SetCursorPos uses.
  async function align(target, current) {
    const atTarget = (p) => p.x === target.x && p.y === target.y;
    if (atTarget(current)) return;
    await driver.move(target);
    const observed = await screen.cursor();
    if (atTarget(observed)) return;
    if (!movedDuringAction(mode, target, observed)) {
      await driver.move(target);
      if (atTarget(await screen.cursor())) return;
    }
    throw Error("Paused · The pointer moved off target");
  }

  async function execute(steps, signal) {
    const cancelled = () => {
      if (signal?.aborted) throw Error("Cancelled");
    };
    const pause = async (ms) => {
      await delay(ms);
      cancelled();
    };
    const bounds = await screen.bounds();
    cancelled();
    let last = await screen.cursor();
    const check = async () => {
      const current = await screen.cursor();
      cancelled();
      if (movedDuringAction(mode, last, current) || driver.typing())
        throw Error("Paused · You took control");
      return current;
    };
    for (let s of steps) {
      const a = s.action;
      cancelled();
      const pointerInput = a.includes("click") || a === "scroll";
      let observed;
      if (!marks.includes(a) && a !== "open") observed = await check();
      // Keep the original destination for clicks that omitted a position.
      if (a.includes("click") && s.x == null) {
        const x = ((last.x - bounds.x) * 1000) / bounds.width,
          y = ((last.y - bounds.y) * 1000) / bounds.height;
        if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
          throw Error("Pointer outside the primary display.");
        s = { ...s, x, y };
      }
      if (marks.includes(a)) {
        const { action, x, y, w, h, text } = s;
        onMark({ action, x, y, w, h, text });
        continue;
      }
      if (a === "open") {
        await open(s.text);
        cancelled();
        await pause(220);
        continue;
      }
      if (a === "wait") {
        await pause(400);
        continue;
      }
      if (s.x != null && (a === "move" || pointerInput)) {
        const p = toScreen(bounds, s);
        const start = last;
        const frames = slow ? 16 : 1;
        for (let i = 1; i <= frames; i++) {
          await check();
          last = {
            x: Math.round(start.x + ((p.x - start.x) * i) / frames),
            y: Math.round(start.y + ((p.y - start.y) * i) / frames),
          };
          await driver.move(last);
          if (frames > 1) await pause(12);
        }
        if (a.includes("click")) await pause(15);
        if (a.includes("click") || (a === "scroll" && windows))
          observed = await check();
      }
      if (pointerInput && windows) await align(last, observed);
      if (a.includes("click")) {
        const current = await check();
        if (windows) await align(last, current);
        await driver.click(
          last,
          a === "right_click" ? "right" : "left",
          a === "double_click" ? 2 : 1,
        );
      }
      if (a === "scroll") {
        await check();
        await driver.scroll(s.dy);
      }
      if (a === "press") await driver.press(s.text);
      if (a === "type") {
        const linux = platform === "linux";
        for (const chunk of linux ? [s.text] : s.text.match(/.{1,60}/gsu)) {
          await check();
          await driver.type(chunk);
          await pause(12);
        }
      }
      await pause(slow ? 250 : 55);
    }
    return "";
  }

  async function act(steps, { signal } = {}) {
    validate(steps);
    const blocked = steps.find((s) => unsupported.includes(s.action));
    if (blocked)
      throw Error(blocked.action.replace("_", " ") + " needs the desktop app.");
    if (busy) throw Error("Paused · Another action is pending.");
    busy = true;
    try {
      return await execute(steps, signal);
    } finally {
      busy = false;
    }
  }

  return { act };
}

module.exports = { createRunner, toScreen };
