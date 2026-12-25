const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { round, events, selectFile } = require("../app/developer");

function source(t) {
  const root = mkdtempSync(
    path.join(require("node:fs").realpathSync.native(tmpdir()), "aura-source-"),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "checklist.md");
  writeFileSync(
    file,
    "[x] Create project\n[ ] Build login page\n[x] Create README",
  );
  return file;
}
test("Developer refuses unapproved data or a changed destination before dispatch", async (t) => {
  const file = source(t);
  let launched = 0;
  for (const approve of [
    () => false,
    () => {
      writeFileSync(file, "changed");
      return true;
    },
  ]) {
    await assert.rejects(
      round({
        file,
        task: "Read it",
        approve,
        launch: () => {
          launched++;
        },
      }),
    );
  }
  assert.equal(launched, 0);
  await assert.rejects(selectFile(require.resolve("../app/main")));
});
test("Developer sends one reviewed copy and never runs prompt or file instructions", async (t) => {
  const file = source(t);
  const task = "Review this; $(Get-Content secret) & echo bad";
  let count = 0;
  const result = await round({
    file,
    task,
    approve: (preview) => preview.includes(task) && preview.includes(file),
    launch: async ({ cwd, args, env }) => {
      count++;
      assert.notEqual(cwd, path.dirname(file));
      assert.ok(!args.includes("--auto"));
      assert.equal(env.OPENAI_API_KEY, undefined);
      assert.equal(env.OPENCODE_SESSION_ID, undefined);
      assert.equal(
        readFileSync(path.join(cwd, "checklist.md"), "utf8"),
        readFileSync(file, "utf8"),
      );
      return { text: "line 2: [ ] Build login page", session: "ses_other" };
    },
  });
  assert.equal(count, 1);
  assert.match(result.report, /Build login page/);
  assert.match(result.report, /unchanged/i);
});
test("empty, permission, failure and wrong-session results cannot succeed", () => {
  const output = {
    type: "text",
    sessionID: "ses_one",
    part: { text: "2: [ ] Build login page" },
  };
  assert.throws(() => events([output]));
  assert.deepEqual(
    events([
      output,
      { type: "step_finish", sessionID: "ses_one", part: { reason: "stop" } },
    ]),
    { session: "ses_one", text: output.part.text },
  );
  assert.throws(() => events([]));
  for (const type of ["permission", "error", "permission.asked"]) {
    assert.throws(() => events([{ type, sessionID: "ses_1" }]));
  }
  assert.throws(() =>
    events([
      { type: "text", sessionID: "ses_1", part: { text: "hello" } },
      { type: "text", sessionID: "ses_2", part: { text: "hi" } },
    ]),
  );
});
test("malformed OpenCode output fails without echoing private text", () => {
  const { parseRows } = require("../app/developer");
  assert.deepEqual(parseRows('{"type":"step_start"}\n'), [
    { type: "step_start" },
  ]);
  try {
    parseRows('{"type":"text","part":{"text":"private sample"');
    assert.fail("malformed JSON must fail");
  } catch (error) {
    assert.equal(error.message, "OpenCode did not confirm this task.");
    assert.doesNotMatch(error.message, /private sample/);
  }
});
test("a completion must have a matching terminal event and no trailing activity", () => {
  const text = { type: "text", sessionID: "ses_one", part: { text: "ok" } };
  const finish = {
    type: "step_finish",
    sessionID: "ses_one",
    part: { reason: "stop" },
  };
  for (const rows of [
    [text, { ...finish, part: {} }],
    [text, { ...finish, part: { reason: "unknown" } }],
    [text, finish, text],
    [text, finish, { ...text, type: "reasoning" }],
    [{ ...text, part: { ...text.part, sessionID: "ses_other" } }, finish],
  ])
    assert.throws(() => events(rows));
});
test("an edited copy is scoped to the selected file, including patch destinations", async (t) => {
  const file = source(t);
  await round({
    file,
    task: "Propose a change",
    edit: true,
    approve: () => true,
    launch: async ({ inspect, verify }) => {
      await verify();
      const tool = (tool, input) => ({
        type: "tool_use",
        part: { tool, state: { input, status: "completed" } },
      });
      const reads = ["task.txt", "checklist.md"].map((path) =>
        tool("read", { path }),
      );
      const patch = (header) =>
        tool("patch", {
          patchText: `*** Begin Patch\n*** Update File: checklist.md\n${header}@@\n-before\n+after\n*** End Patch`,
        });
      inspect([...reads, patch("")]);
      for (const extra of [
        tool("write", { path: "../other.md" }),
        tool("bash", {}),
        patch("*** Move to: other.md\n"),
        patch("*** Add File: other.md\n"),
      ]) {
        assert.throws(() => inspect([...reads, extra]));
      }
      return { session: "ses_safe", text: "No change." };
    },
  });
});
test("Stop and changed staging abort the round and remove private copies", async (t) => {
  const file = source(t);
  for (const stage of ["abort", "staging", "extra"]) {
    const controller = new AbortController();
    let folder;
    await assert.rejects(
      round({
        file,
        task: "Read the file",
        approve: () => true,
        signal: controller.signal,
        launch: async ({ cwd, verify }) => {
          folder = cwd;
          if (stage === "abort") controller.abort();
          else
            writeFileSync(
              path.join(cwd, stage === "extra" ? "AGENTS.md" : "task.txt"),
              "changed",
            );
          await verify();
          return { session: "ses_old", text: "late" };
        },
      }),
    );
    assert.ok(folder && !require("node:fs").existsSync(folder));
  }
});
