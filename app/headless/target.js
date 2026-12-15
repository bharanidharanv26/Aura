// The terminal prompt takes focus and can cover the target, and the user may
// move the pointer while answering. So a guarded batch is bound to what was on
// screen when the prompt appeared, and only runs once that is back.
const { setTimeout: sleep } = require("node:timers/promises");

const pointer = (a) => a.includes("click") || a === "scroll";
const keyboard = (a) => a === "type" || a === "press";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const changed = () => Error("Paused · The target changed. Ask again.");

// About the patch main.js compares around a click, in the 0–1000 grid.
function patch({ x, y }, bounds) {
  const w = Math.min(1000, 240000 / bounds.width),
    h = Math.min(1000, 108000 / bounds.height);
  const start = (v, size) => Math.min(1000 - size, Math.max(0, v - size / 2));
  return { x: start(x, w), y: start(y, h), w, h };
}

async function bindTarget(steps, screen) {
  const bounds = await screen.bounds();
  const at = await screen.cursor();
  // Model clicks and scrolls without a position use the pointer as it was.
  const bound = steps.map((s) => {
    if (!pointer(s.action) || s.x != null) return s;
    const x = ((at.x - bounds.x) * 1000) / bounds.width,
      y = ((at.y - bounds.y) * 1000) / bounds.height;
    if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
      throw Error("Pointer outside the primary display.");
    return { ...s, x, y };
  });
  // Keys sent before a click or open go to whichever window has focus now.
  const end = bound.findIndex(
    (s) => s.action.includes("click") || s.action === "open",
  );
  const focused = new Set(
    bound.slice(0, end < 0 ? undefined : end).filter((s) => keyboard(s.action)),
  );
  const focus = async () => {
    try {
      return (await screen.focus?.()) || null;
    } catch {
      return null;
    }
  };
  const window = focused.size ? await focus() : null;
  if (focused.size && !window)
    throw Error(
      "Paused · Can’t check which window has focus here, so this typing can’t be approved.",
    );
  const patches = bound
    .filter((s) => pointer(s.action))
    .map((s) => patch(s, bounds));
  const look = () => Promise.all(patches.map((p) => screen.crop(p)));
  const expected = await look();

  const display = async () => {
    if (!same(await screen.bounds(), bounds)) throw changed();
  };
  // Focus and occlusion come back once the user leaves the terminal.
  const restored = async () =>
    (!window || (await focus()) === window) && same(await look(), expected);
  return {
    steps: bound,
    // Before every input of the approved batch.
    async verify(step) {
      await display();
      if (focused.has(step) && (await focus()) !== window) throw changed();
    },
    async ready({ signal, patience = 15000, interval = 150, onWait }) {
      const deadline = Date.now() + patience;
      const cancelled = () => {
        if (signal?.aborted) throw Error("Cancelled");
      };
      // Answering needs the terminal focused. If the typing would go to that
      // same window, it would reach the CLI's own input.
      if (window && (await focus()) === window)
        throw Error(
          "Paused · This would type into the terminal running Opensky. Nothing was sent.",
        );
      for (let waited = false; ; waited = true) {
        cancelled();
        await display();
        if (await restored()) return cancelled();
        if (Date.now() >= deadline) throw changed();
        if (!waited) onWait?.();
        await sleep(interval).then(cancelled);
      }
    },
  };
}

module.exports = { bindTarget, patch };
