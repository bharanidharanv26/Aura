// Only this process's disposable window can receive a change. No SendInput.
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { setTimeout: wait } = require("node:timers/promises");
const { platformAccess } = require("../app/controls/platform");
const { FontTask, fontCommand } = require("../app/controls/font");
const { translate } = require("../app/i18n");

async function run() {
  assert.equal(process.platform, "win32");
  require("./windows-helper").build();
  const dir = mkdtempSync(join(tmpdir(), "aura-font-"));
  const app = join(dir, "font.exe");
  const access = platformAccess();
  const driver = require("../app/native");
  // Establish the runner's Windows desktop before creating the test window.
  driver.active();
  let child;
  try {
    execFileSync(
      join(
        process.env.SystemRoot,
        "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
      ),
      [
        "/nologo",
        "/target:winexe",
        "/out:" + app,
        join(__dirname, "../test/fixtures/font-window.cs"),
      ],
    );
    child = spawn(app, [], {
      windowsHide: false,
      env: { SystemRoot: process.env.SystemRoot },
      timeout: 25000,
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const handle = (await lines.next()).value;
    assert.match(handle, /^\d+$/);
    const fixture = async (action) => {
      child.stdin.write(action + "\n");
      return (await lines.next()).value;
    };
    const marks = [];
    const task = new FontTask({
      access,
      area: () => ({ x: -100000, y: -100000, width: 200000, height: 200000 }),
      show: (field) => {
        assert.equal(field.pid, child.pid);
        marks.push(field.y);
      },
      hide: () => {},
      tr: (key, args) => translate("en", key, args),
    });
    const controller = new AbortController();
    let generation = 0;
    const send = async (text) => {
      const start = performance.now();
      const reply = await task.run(fontCommand(text), {
        generation: ++generation,
        handle,
        signal: controller.signal,
        check: () =>
          child.exitCode === null && String(driver.active()) === handle,
      });
      console.log(reply, Math.round(performance.now() - start), "ms");
      return reply;
    };
    try {
      await wait(250);
      console.log("Checking the disposable window’s foreground status.");
      for (let i = 0; i < 40 && String(driver.active()) !== handle; i++)
        await wait(100);
      assert.ok(
        String(driver.active()) === handle,
        driver.active()
          ? "Windows kept the foreground in another process"
          : "No foreground window on this desktop",
      );
      assert.equal(
        await fixture("focus"),
        "True",
        "The disposable window must own focus",
      );
      assert.match(await send("Show me where to change the font."), /11/);
      assert.equal(await fixture("move"), "11:99:0");
      for (let i = 0; i < 40 && marks.length < 2; i++) await wait(100);
      assert.ok(
        marks.length >= 2 && marks[0] !== marks.at(-1),
        "Marker follows the field",
      );
      task.pause();
      assert.match(await send("Set it to 14."), /11 to 14/);
      assert.equal(await fixture("read"), "14:99:1");
      assert.match(await send("Wait, make that 16"), /14 to 16/);
      assert.equal(await fixture("duplicate"), "16:99:2");
      assert.match(await send("Set it to 18."), /Show one/);
      assert.equal(await fixture("read"), "16:99:2");
      console.log(
        "Verified: moved target, decoy, two changes and duplicate refusal.",
      );
    } finally {
      controller.abort();
      task.clear();
    }
  } finally {
    access.close();
    if (child && child.exitCode === null) {
      const exited = once(child, "exit");
      child.stdin.end("close\n");
      await exited;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
