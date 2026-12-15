const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const LOGIN_FLAG = "--login";
const unavailable = "Start at login is available in the installed app.";

// Quote one Exec argument for a desktop entry. The freedesktop spec reserves
// backslash, quotes, backticks and dollar signs inside quotes, and every
// percent sign must be doubled wherever it appears.
function quote(value) {
  if (/[\u0000-\u001f]/.test(value))
    throw Error("Unsupported character in the login path.");
  return (
    '"' + value.replace(/[\\"`$]/g, (c) => "\\" + c).replaceAll("%", "%%") + '"'
  );
}

// The autostart entry starts Opensky the same way a launcher would. An
// AppImage runs from its temporary mount, so prefer the file the user keeps.
function command(execPath, defaultApp, argv, env) {
  const parts = [env.APPIMAGE || execPath];
  if (defaultApp && argv[1]) parts.push(path.resolve(argv[1]));
  return parts.map(quote).join(" ") + " " + LOGIN_FLAG;
}

class Login {
  constructor({
    app,
    platform = process.platform,
    env = process.env,
    execPath = process.execPath,
    argv = process.argv,
    defaultApp = process.defaultApp,
    home = env.HOME || os.homedir(),
  } = {}) {
    Object.assign(this, { app, platform, env, execPath, argv, defaultApp });
    const config =
      env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
        ? env.XDG_CONFIG_HOME
        : path.join(home, ".config");
    this.file = path.join(config, "autostart", "opensky.desktop");
  }
  available() {
    if (this.platform === "linux") return true;
    return (
      (this.platform === "darwin" || this.platform === "win32") &&
      !!this.app?.isPackaged
    );
  }
  // A login launch may arrive as a flag or, on macOS, as a login item open.
  launchedAtLogin() {
    if (this.argv.includes(LOGIN_FLAG)) return true;
    if (this.platform !== "darwin" || !this.available()) return false;
    return !!this.app.getLoginItemSettings().wasOpenedAtLogin;
  }
  // Windows matches a Run entry by its executable and arguments, so read with
  // the same pair used to write it.
  settings() {
    return this.platform === "win32"
      ? { path: this.execPath, args: [LOGIN_FLAG] }
      : undefined;
  }
  enabled() {
    if (!this.available()) return false;
    if (this.platform === "linux") return fs.existsSync(this.file);
    return !!this.app.getLoginItemSettings(this.settings()).openAtLogin;
  }
  set(enabled) {
    if (typeof enabled !== "boolean")
      throw Error("Choose true or false for start at login.");
    if (!this.available()) throw Error(unavailable);
    if (this.platform === "linux") {
      if (enabled) {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(
          this.file,
          [
            "[Desktop Entry]",
            "Type=Application",
            "Name=Opensky",
            "Comment=Control your desktop by voice or text",
            "Exec=" +
              command(this.execPath, this.defaultApp, this.argv, this.env),
            "Icon=opensky",
            "Terminal=false",
            "X-GNOME-Autostart-enabled=true",
            "",
          ].join("\n"),
          { mode: 0o644 },
        );
      } else fs.rmSync(this.file, { force: true });
    } else {
      this.app.setLoginItemSettings({
        openAtLogin: enabled,
        ...this.settings(),
      });
    }
    if (this.enabled() !== enabled)
      throw Error(
        enabled
          ? "Opensky could not enable start at login."
          : "Opensky could not disable start at login.",
      );
  }
}
module.exports = { Login, LOGIN_FLAG };
