const { randomUUID } = require("node:crypto");

function fontCommand(input) {
  const text = input
    .trim()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ");
  if (
    /^(?:show me where to change (?:the )?font(?: size)?|where is (?:the )?font size|point to (?:the )?font size)$/i.test(
      text,
    )
  )
    return { mode: "guide" };
  if (/^what(?: is|’s|'s) (?:the )?font size$/i.test(text))
    return { mode: "explain" };
  if (/^pause font$/i.test(text)) return { mode: "pause" };
  if (/^resume font$/i.test(text)) return { mode: "resume" };
  const change =
    /^(?:(?:set|change) (?:it|(?:the )?font(?: size)?) to|(?:wait[,.]? )?make that) (\d+)(?: pt| points?)?$/i.exec(
      text,
    );
  if (change) return { mode: "act", size: Number(change[1]) };
}

const unavailable = "Show one editable font size and ask again.";
const unknown = "Check the font size. Aura couldn’t verify the change.";
const matches = (a, b) =>
  !!a && !!b && ["window", "id", "pid"].every((key) => a[key] === b[key]);
function inside(field, area) {
  return (
    field &&
    field.x >= area.x &&
    field.y >= area.y &&
    field.x + field.width <= area.x + area.width &&
    field.y + field.height <= area.y + area.height
  );
}

// An explicit guide grants one short-lived reference. Never put it into a
// model snapshot, workflow, history or retry. Movement doesn't change identity.
class FontTask {
  constructor({
    access,
    area,
    show,
    hide,
    tr,
    changed,
    now = () => performance.now(),
  }) {
    Object.assign(this, { access, area, show, hide, tr, changed, now });
  }
  pause() {
    clearTimeout(this.timer);
    this.tracking = null;
  }
  clear() {
    this.pause();
    clearTimeout(this.expiry);
    this.selection = null;
  }
  track(selected, handle) {
    const end = this.now() + 7000;
    const key = (this.tracking = {});
    const update = async () => {
      if (this.tracking !== key) return;
      if (this.now() >= end) {
        this.pause();
        this.hide();
        return;
      }
      try {
        const field = await this.access.run("font", { handle });
        if (this.tracking !== key) return;
        if (
          matches(selected, field) &&
          selected.value === field.value &&
          inside(field, this.area())
        ) {
          if (this.now() >= end) {
            this.pause();
            this.hide();
            return;
          }
          this.show(field);
          this.timer = setTimeout(update, 350);
          return;
        }
      } catch {
        // A closed window or display change removes the marker.
      }
      if (this.tracking === key) {
        this.clear();
        this.hide();
      }
    };
    this.timer = setTimeout(update, 350);
  }
  async run(command, { handle, generation, signal, check, pin, review }) {
    if (signal.aborted) return this.tr(unavailable);
    this.pause();
    const { mode, size } = command;
    const previous = this.selection;
    const selecting = mode === "explain" || mode === "guide";
    if (selecting) this.clear();
    const fail = (message = unavailable) => {
      if (!signal.aborted) this.clear();
      return this.tr(message);
    };
    if (!handle || !check() || signal.aborted) return fail();
    if (
      !selecting &&
      (!previous ||
        previous.handle !== handle ||
        this.now() >= previous.until ||
        !!previous.paused !== (mode === "resume"))
    )
      return fail();
    if (mode === "act" && (!Number.isInteger(size) || size < 1 || size > 200))
      return fail();
    const read = async () => {
      if (signal.aborted || !check()) return null;
      const field = await this.access.run("font", { handle });
      if (
        signal.aborted ||
        !field ||
        !check() ||
        (pin && pin !== field.window) ||
        !inside(field, this.area())
      )
        return null;
      return field;
    };
    const field = await read();
    if (!field || signal.aborted) return fail();
    const describe = (value) => this.tr("Font size: {size}.", { size: value });
    if (mode === "explain") return describe(field.value);
    if (mode === "guide") {
      this.show(field);
      this.selection = {
        taskId: randomUUID(),
        field,
        handle,
        until: this.now() + 30000,
      };
      this.expiry = setTimeout(() => {
        if (this.tracking) this.hide();
        this.clear();
      }, 30000);
      this.expiry.unref?.();
      this.track(field, handle);
      return describe(field.value);
    }
    if (
      !matches(previous.field, field) ||
      previous !== this.selection ||
      previous.field.value !== field.value ||
      this.now() >= previous.until
    )
      return fail();
    if (mode === "pause") {
      previous.paused = true;
      this.hide();
      return this.tr(
        "Font task paused. Use “resume font” to check the field again.",
      );
    }
    if (mode === "resume") {
      previous.paused = false;
      previous.field = field;
      this.show(field);
      this.track(field, handle);
      return describe(field.value);
    }
    if (mode !== "act") return fail();
    if (field.value === size) return describe(size);
    if (review) {
      if ((await review(field, size)) !== true) return fail("Cancelled");
      const current = await read();
      if (
        !matches(field, current) ||
        current.value !== field.value ||
        previous !== this.selection ||
        this.now() >= previous.until
      )
        return fail();
    }
    const step = Object.freeze({
      taskId: previous.taskId,
      stepId: randomUUID(),
      generation,
      handle,
      field: Object.freeze({ ...field }),
      size,
      expected: size,
      risk: "formatting",
      timeout: 1850,
    });
    const deadline = this.now() + step.timeout;
    const valid = () =>
      !signal.aborted &&
      this.selection === previous &&
      this.now() < Math.min(deadline, previous.until) &&
      check() &&
      inside(field, this.area());
    if (!valid()) return fail();
    const sent = await this.access.run("setFont", { ...step, check: valid });
    if (signal.aborted) return fail();
    const after = await read();
    if (
      sent !== true ||
      !matches(field, after) ||
      this.selection !== previous ||
      after.value !== step.expected
    )
      return fail(unknown);
    previous.field = after;
    this.changed?.();
    return this.tr("Font size changed from {before} to {size}.", {
      before: field.value,
      size,
    });
  }
}

module.exports = { fontCommand, FontTask };
