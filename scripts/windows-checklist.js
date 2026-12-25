// Explicit, paid-provider smoke test. Only the fixed synthetic request below.
const { strict: assert } = require("node:assert");
const fs = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { randomUUID } = require("node:crypto");
const { launchCli } = require("../app/developer");
async function run() {
  assert.equal(
    process.argv[2],
    "--approved",
    "Review the fixed test before using --approved.",
  );
  const cwd = await fs.mkdtemp(
    path.join(await fs.realpath(tmpdir()), "aura-checklist-"),
  );
  const content = "[x] Create project\n[ ] Build login page\n[x] Create README";
  const file = path.join(cwd, "checklist.md");
  const task =
    "Read only checklist.md. Return only the unchecked line number and exact text in the format 2: [ ] example. Make no edits or shell calls. Stop after returning the report.";
  let submitted = 0,
    beforeTime;
  try {
    await fs.writeFile(file, content, { flag: "wx" });
    beforeTime = (await fs.stat(file)).mtimeMs;
    const policy = {
      agents: {
        "aura-round": {
          mode: "primary",
          description: "Read only the checklist",
          permissions: [
            { action: "*", resource: "*", effect: "deny" },
            { action: "read", resource: "checklist.md", effect: "allow" },
          ],
        },
      },
    };
    await fs.writeFile(
      path.join(cwd, "opencode.json"),
      JSON.stringify(policy),
      { flag: "wx" },
    );
    const env = {};
    for (const key of [
      "SystemRoot",
      "WINDIR",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "TEMP",
      "TMP",
    ])
      if (process.env[key]) env[key] = process.env[key];
    const args = [
      "run",
      "--standalone",
      "--format",
      "json",
      "--model",
      "openai/gpt-6.3-astra",
      "--agent",
      "aura-round",
      "--title",
      "AURA " + randomUUID(),
      task,
    ];
    const answer = await launchCli({
      cwd,
      env,
      args,
      inspect(rows) {
        const types = rows.map((r) => r.type);
        console.log("Event types:", [...new Set(types)].join(", "));
        const tools = rows.filter((r) => r.type === "tool_use");
        assert.ok(
          tools.length > 0 &&
            tools.every(
              (r) =>
                r.part.tool === "read" &&
                path.resolve(cwd, r.part.state.input.path) === file,
            ),
        );
      },
      onSubmit: () => submitted++,
    });
    assert.equal(answer.text.trim(), "2: [ ] Build login page");
    assert.equal(submitted, 1);
    console.log(answer.text.trim());
  } finally {
    assert.equal(await fs.readFile(file, "utf8"), content);
    assert.equal((await fs.stat(file)).mtimeMs, beforeTime);
    console.log("Unchanged checklist. Submitted:", submitted);
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
