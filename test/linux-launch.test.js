const test = require("node:test");
const assert = require("node:assert/strict");
const { isGnomeWayland } = require("../app/gnome");
const {
  launchEnvironment,
  checkOwner,
} = require("../scripts/check-linux-launch");

test("release launches use a disposable X11 profile without inherited credentials", () => {
  const source = {
    DISPLAY: ":99",
    XAUTHORITY: "/tmp/Xauthority",
    HYPRLAND_INSTANCE_SIGNATURE: "other",
    WAYLAND_DISPLAY: "wayland",
    GITHUB_TOKEN: "synthetic",
    APPIMAGE_EXTRACT_AND_RUN: "1",
  };
  for (const mode of ["x11", "relaunch"]) {
    const env = launchEnvironment(source, "/tmp/launch test", mode);
    assert.equal(isGnomeWayland(env), mode === "relaunch");
    assert.equal(env.XDG_SESSION_TYPE, "x11");
    assert.equal(env.HOME, "/tmp/launch test");
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.APPIMAGE_EXTRACT_AND_RUN, undefined);
  }
});

test("only the expected archive or a FUSE-mounted AppImage can pass startup", () => {
  const profile = "--user-data-dir=/tmp/test profile";
  const archive = "/tmp/app dir/opensky";
  const image = "/tmp/app dir/Opensky.AppImage";
  const mounted = "/tmp/.mount_test/opensky";
  const flag = "--ozone-platform=x11";
  const check = (extra) =>
    checkOwner({
      target: image,
      exe: mounted,
      type: "fuse.Opensky",
      args: [mounted, profile, flag],
      profile,
      mode: "relaunch",
      pid: 12,
      original: 11,
      ...extra,
    });
  check({});
  check({
    target: archive,
    exe: archive,
    type: "ext4",
    mode: "x11",
    pid: 11,
    args: [archive, profile],
  });
  assert.throws(() => check({ type: "ext4" }), /mount/);
  assert.throws(() => check({ target: archive }), /archive/);
  assert.throws(() => check({ args: [mounted, flag] }), /profile/);
  assert.throws(() => check({ args: [mounted, profile] }), /relaunch/);
  assert.throws(
    () => check({ args: [mounted, profile, flag, flag] }),
    /relaunch/,
  );
  assert.throws(() => check({ pid: 11 }), /relaunch/);
});
