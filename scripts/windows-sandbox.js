// Separate approved round. Verify the data with a fixed assertion, never by
// executing edited code, agent replies, test commands or shell instructions.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { round, launchCli } = require("../app/developer");

async function run() {
  assert.equal(process.argv[2], "--approved");
  const root = await fs.mkdtemp(
    path.join(await fs.realpath(tmpdir()), "aura-practice-"),
  );
  const file = path.join(root, "draft.md");
  const source = "# Practice\nStatus: waiting\n";
  const task =
    "In draft.md replace only waiting with reviewed. Preserve the final newline. Do not run shell commands.";
  try {
    await fs.writeFile(file, source, { flag: "wx" });
    let calls = 0;
    const result = await round({
      file,
      task,
      edit: true,
      approve: (preview) =>
        preview.includes(file) &&
        preview.includes(source) &&
        preview.includes(task),
      launch: (options) =>
        launchCli({
          ...options,
          onSubmit: () => calls++,
        }),
    });
    assert.equal(calls, 1);
    assert.equal(await fs.readFile(file, "utf8"), source);
    assert.equal(result.proposal, "# Practice\nStatus: reviewed\n");
    console.log(
      "Verified one isolated edit; source unchanged. Exact diff:\n-Status: waiting\n+Status: reviewed",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
