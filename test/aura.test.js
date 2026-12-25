const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { compileFunction } = require("node:vm");
const { createRequire } = require("node:module");
const manifest = require("../package.json");
const { Updates, findUpdate } = require("../app/updates");
const { takeProviderEnvironment } = require("../app/providers");
const { Login } = require("../app/login");

test("Aura ships a separate per-user installer with no publishing feed", () => {
  const { build } = manifest;
  assert.equal(manifest.name, "aura");
  assert.equal(manifest.productName, "Aura");
  assert.equal(build.appId, "app.aura.desktop");
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.nsis.shortcutName, "Aura");
  assert.equal(build.nsis.uninstallDisplayName, "Aura");
  assert.match(build.nsis.artifactName, /^Aura-/);
  assert.equal(build.publish, null);
  assert.ok(build.extraResources.includes("LICENSE"));
  assert.equal(build.linux.executableName, "aura");
  assert.match(manifest.scripts.dist, /--publish never/);
  assert.match(manifest.scripts.pack, /--publish never/);
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aura-profile-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("the profile and Windows taskbar identity are set before loading main", (t) => {
  const root = fixture(t);
  const old = path.join(root, "Opensky");
  fs.mkdirSync(old);
  const file = path.join(old, "preferences.json");
  fs.writeFileSync(file, '{"autoListen":true}');
  const main = path.resolve(__dirname, "..", manifest.main);
  const load = createRequire(main);
  const boot = compileFunction(fs.readFileSync(main, "utf8"), [
    "require",
    "process",
  ]);
  for (const [custom, local] of [
    [false, false],
    [true, false],
    [true, true],
  ]) {
    const paths = { appData: root, userData: old, sessionData: old };
    const app = {
      commandLine: { hasSwitch: () => custom },
      getPath: (name) => paths[name],
      setPath: (name, value) => (paths[name] = value),
      setName: (value) => (app.name = value),
      setAppUserModelId: (value) => (app.id = value),
    };
    let started = false;
    boot(
      (id) => {
        if (id === "electron") return { app };
        if (id !== "./main") return load(id);
        assert.equal(app.name, "Aura");
        assert.equal(app.id, manifest.build.appId);
        assert.equal(
          paths.userData,
          path.join(custom ? old : root, local ? "Aura Local" : "Aura"),
        );
        assert.equal(paths.sessionData, paths.userData);
        assert.deepEqual(fs.readdirSync(paths.userData), []);
        started = true;
      },
      { platform: "win32", argv: local ? ["Aura.exe", "--local-only"] : [] },
    );
    assert.ok(started);
    assert.equal(fs.readFileSync(file, "utf8"), '{"autoListen":true}');
  }
});

test("Aura login entries and custom provider settings are independent", (t) => {
  const root = fixture(t);
  const dir = path.join(root, "autostart");
  fs.mkdirSync(dir);
  const other = path.join(dir, "opensky.desktop");
  fs.writeFileSync(other, "X-Opensky-Managed=true");
  const login = new Login({
    platform: "linux",
    env: { XDG_CONFIG_HOME: root },
    execPath: "/opt/aura",
  });
  login.set(true);
  assert.equal(login.file, path.join(dir, "aura.desktop"));
  login.set(false);
  assert.equal(fs.readFileSync(other, "utf8"), "X-Opensky-Managed=true");
  const env = {
    OPENSKY_CUSTOM_API_KEY: "synthetic",
    OPENSKY_CUSTOM_BASE_URL: "https://example.invalid",
    OPENSKY_MODEL: "other",
  };
  assert.deepEqual(Object.keys(takeProviderEnvironment(env)), []);
  assert.equal(env.OPENSKY_CUSTOM_API_KEY, undefined);
});

test("packaged Aura cannot check, link, download or install upstream updates", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const calls = [];
  const unexpected = () => calls.push("unexpected");
  const updates = new Updates({
    app: { isPackaged: true, getVersion: () => "1.0.0" },
    request: unexpected,
    engine: unexpected,
    shell: { openExternal: unexpected },
    ask: unexpected,
  });
  updates.schedule(true);
  t.mock.timers.tick(86400000);
  assert.equal(updates.shouldTell(), false);
  assert.equal(updates.enabled, false);
  await updates.check();
  await updates.page();
  await updates.restart();
  assert.deepEqual(calls, []);
  assert.equal(
    findUpdate(
      [
        {
          tag_name: "v2.0.0",
          assets: [
            { name: "Opensky-2.0.0-win-x64-Setup.exe", state: "uploaded" },
            { name: "latest.yml", state: "uploaded" },
          ],
        },
      ],
      "1.0.0",
      "win32",
      "x64",
    ),
    undefined,
  );
});
