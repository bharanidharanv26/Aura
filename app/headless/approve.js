// The desktop reviews guarded steps in its own window. Headless, the only
// channel the model and a pipe can't answer is the controlling terminal, so
// approval is read from /dev/tty and never from stdin. Each prompt shows a new
// code, so keys typed before it appeared, including by the model, don't count.
const fs = require("node:fs");
const tty = require("node:tty");
const { randomInt } = require("node:crypto");
const { createInterface } = require("node:readline");

function openTerminal(file = "/dev/tty") {
  let fd;
  try {
    fd = fs.openSync(file, "r+");
  } catch {
    return null;
  }
  if (!tty.isatty(fd)) {
    fs.closeSync(fd);
    return null;
  }
  return {
    input: new tty.ReadStream(fd),
    write: (text) => fs.writeSync(fd, text),
  };
}

// Escape control and format characters so a step can't redraw the prompt.
const quote = (text) =>
  JSON.stringify(text).replace(
    /[\p{C}]/gu,
    (c) => "\\u" + c.codePointAt(0).toString(16).padStart(4, "0"),
  );

function describe({ action, x, y, dy, text }) {
  return [
    action.replaceAll("_", " "),
    x != null && `at ${x / 10}% across, ${y / 10}% down`,
    dy != null && `by ${dy}`,
    text != null && quote(text),
  ]
    .filter(Boolean)
    .join(" ");
}

function answer(lines, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(Error("Cancelled"));
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    lines.once("line", resolve);
    lines.once("close", () => resolve(""));
  });
}

function terminalApprover({
  open = openTerminal,
  code = () => String(randomInt(1000, 10000)),
} = {}) {
  return async function approve(steps, signal) {
    const terminal = open();
    if (!terminal)
      throw Error(
        "Paused · Clicks and typing need approval in a terminal. Nothing was sent.",
      );
    const expected = code();
    const lines = createInterface({ input: terminal.input, terminal: false });
    try {
      terminal.write(
        "\nOpensky wants to:\n" +
          steps.map((s) => "  " + describe(s) + "\n").join("") +
          `Type ${expected} and press Enter to allow, anything else to refuse: `,
      );
      if ((await answer(lines, signal)).trim() !== expected)
        throw Error("Action cancelled");
    } finally {
      lines.close();
      terminal.input.destroy();
    }
  };
}

module.exports = { terminalApprover, openTerminal, describe };
