const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { local, maxSteps, validate } = require("./commands");
const { findLabel, hit } = require("./controls/map");

// Reserve these prefixes even on a typo in the arguments. Never forward a
// malformed definition or a missing workflow's inputs to the model.
const isWorkflow = (text) =>
  /^(?:(?:run|save|delete)\s+workflow|list\s+workflows)\b/i.test(text.trim());

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("Check the workflow JSON.");
  }
}

function compile(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > maxSteps)
    throw Error("Expected 1–" + maxSteps + " workflow steps.");
  const fields = new Set();
  const steps = lines.map((line) => {
    if (typeof line !== "string" || line.length > 5000)
      throw Error("Expected a local command.");
    const command = line.trim();
    if (/^wait$/i.test(command)) return { action: "wait" };
    const target = /^(click|wait for|expect) (.+)$/i.exec(command);
    const step = target
      ? { action: target[1].toLowerCase(), text: target[2].trim() }
      : local(command, "auto");
    if (!step) throw Error("Unknown workflow step.");
    const field = /^\{\{([a-z][a-z0-9_]{0,31})\}\}$/i.exec(step.text || "");
    if (field && (target || step.action === "type")) {
      fields.add(field[1]);
      step.field = field[1];
    } else if (step.action === "type" || /[{}]/.test(line)) {
      throw Error("Use a separate input such as type {{query}}.");
    }
    if (!target) validate([step]);
    return step;
  });
  return { steps, fields: [...fields] };
}

function bind({ steps, fields }, argument, single) {
  const inputs = single
    ? fields.length === 1
      ? { [fields[0]]: single }
      : null
    : argument
      ? json(argument)
      : {};
  if (
    !inputs ||
    Array.isArray(inputs) ||
    typeof inputs !== "object" ||
    Object.keys(inputs).length !== fields.length ||
    fields.some(
      (k) =>
        !Object.hasOwn(inputs, k) ||
        typeof inputs[k] !== "string" ||
        !inputs[k].trim() ||
        inputs[k].length > 5000,
    )
  )
    throw Error(
      fields.length
        ? "Expected inputs · " + fields.join(", ")
        : "This workflow takes no inputs.",
    );
  // Parse commands first. Values can only fill their designated text field.
  return steps.map(({ field, ...step }) => {
    if (field) step.text = inputs[field];
    if (
      ["click", "wait for", "expect"].includes(step.action) &&
      step.text != null &&
      (!step.text.trim() || step.text.length > 96)
    )
      throw Error("Expected a control name up to 96 characters.");
    return step;
  });
}

function save(file, workflows) {
  const next = file + "." + randomUUID();
  try {
    fs.writeFileSync(next, JSON.stringify(workflows), {
      mode: 0o600,
      flag: "wx",
    });
    fs.renameSync(next, file);
  } finally {
    fs.rmSync(next, { force: true });
  }
}

async function replay(steps, { guard, act, arm }) {
  const { signal } = guard;
  let expectedWindow;
  for (const step of steps) {
    signal.throwIfAborted();
    arm();
    if (step.action === "wait") {
      await delay(400, undefined, { signal });
      continue;
    }
    const waiting = step.action === "wait for";
    const named = step.action === "click" && step.text;
    if (waiting || step.action === "expect") {
      const until = performance.now() + 4000;
      for (;;) {
        const items = await guard.map();
        signal.throwIfAborted();
        const item = findLabel(items, { label: step.text });
        if (item) {
          if (!(await guard.access.run("matches", item.target)))
            throw Error("The workflow target changed.");
          signal.throwIfAborted();
          expectedWindow = item.target.window;
          break;
        }
        if (!waiting || performance.now() >= until)
          throw Error("Expected one matching control in the active window.");
        await delay(150, undefined, { signal });
      }
      continue;
    }
    if (step.action === "label") {
      await act([step]);
      signal.throwIfAborted();
      continue;
    }
    const frame = await guard.read();
    signal.throwIfAborted();
    if (!frame) throw Error("No current screen. Paused.");
    await guard.observe(frame);
    signal.throwIfAborted();
    let action = step;
    if (named || expectedWindow) {
      const items = await guard.observation.map;
      signal.throwIfAborted();
      if (
        expectedWindow &&
        !items.some((item) => item.target.window === expectedWindow)
      )
        throw Error("The active window changed.");
      expectedWindow = undefined;
      if (named) {
        const item = findLabel(items, { label: step.text });
        if (!item || hit(items, item.x, item.y) !== item)
          throw Error("Expected one matching control in the active window.");
        if (!(await guard.access.run("matches", item.target)))
          throw Error("The workflow target changed.");
        signal.throwIfAborted();
        action = { action: "click", x: item.x, y: item.y };
      }
    }
    // Use the normal reviewed path, including post-action verification.
    await act([action]);
    signal.throwIfAborted();
    if (guard.unverified) return "No visible change. Workflow paused.";
  }
  return "Workflow complete";
}

async function workflow(text, options) {
  const { directory, voice } = options;
  const line = voice ? text.trim().replace(/[.?!]+$/, "") : text.trim();
  const file = path.join(directory, "workflows.json");
  const workflows = fs.existsSync(file)
    ? json(fs.readFileSync(file, "utf8"))
    : {};
  if (!workflows || typeof workflows !== "object" || Array.isArray(workflows))
    throw Error("Check the saved workflows.");
  if (/^list workflows$/i.test(line))
    return Object.keys(workflows).sort().join(", ") || "No saved workflows";
  const match =
    /^(save|delete|run) workflow ([a-z][a-z0-9 -]*?)(?: (?:with (.+)|([\[{].*)))?$/i.exec(
      line,
    );
  if (!match) throw Error("Check the workflow name and arguments.");
  const [, operation, words, single, argument] = match;
  const verb = operation.toLowerCase();
  if (voice && verb !== "run")
    throw Error("Type changes to saved workflows in the bar.");
  const name = words.trim().toLowerCase().replace(/\s+/g, "-");
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(name))
    throw Error("Use a short workflow name with letters, numbers or hyphens.");
  const exists = Object.hasOwn(workflows, name);
  if (verb === "save") {
    if (exists) throw Error("This workflow already exists.");
    const lines = json(argument);
    const { fields } = compile(lines);
    workflows[name] = lines;
    save(file, workflows);
    return "Saved " + [name, ...fields].join(" · ");
  }
  if (!exists) throw Error("Workflow not found.");
  if (verb === "delete") {
    if (single || argument) throw Error("Specify only a workflow name.");
    delete workflows[name];
    save(file, workflows);
    return "Deleted " + name;
  }
  return replay(bind(compile(workflows[name]), argument, single), options);
}

module.exports = { isWorkflow, workflow };
