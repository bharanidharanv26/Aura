const assert = require("node:assert/strict");
const test = require("node:test");
const { checkXvfb } = require("../scripts/x11-capture");

test("screen sample refuses a regular X11 display or an unrelated X server", () => {
  const env = {
    DISPLAY: ":104",
    XAUTHORITY: "/tmp/xvfb-run.demo/Xauthority",
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: "saadkamal/opensky",
    RUNNER_ENVIRONMENT: "github-hosted",
    OPENSKY_LINUX_SOURCE: "saadkamal/opensky",
  };
  const fs = {
    readlinkSync: () => "/usr/bin/Xvfb",
    readFileSync: (file) =>
      file.startsWith("/tmp/")
        ? " 5421\n"
        : "/usr/bin/Xvfb\0:104\0-auth\0" + env.XAUTHORITY + "\0",
  };
  checkXvfb(env, fs);
  for (const change of [
    { DISPLAY: ":0" },
    { XAUTHORITY: "/home/me/.Xauthority" },
    { OPENSKY_LINUX_SOURCE: "fork" },
    { RUNNER_ENVIRONMENT: "self-hosted" },
    { GITHUB_ACTIONS: "false" },
    { XAUTHORITY: "/tmp/xvfb-run.other/Xauthority" },
  ]) {
    assert.throws(() => checkXvfb({ ...env, ...change }, fs));
  }
  assert.throws(() =>
    checkXvfb(env, { ...fs, readlinkSync: () => "/usr/bin/Xorg" }),
  );
});
