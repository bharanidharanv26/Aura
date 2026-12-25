// Set both Chromium's profile and the single-instance lock directory before
// loading any code that reads preferences, starts services or opens a window.
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

app.setName("Aura");
if (process.platform === "win32") app.setAppUserModelId("app.aura.desktop");

// Treat a custom profile directory as a parent, never as a profile to import.
const parent = app.commandLine.hasSwitch("user-data-dir")
  ? app.getPath("userData")
  : app.getPath("appData");
// A second launch must never forward a local-only request to an existing
// provider-enabled instance, or import its listening preferences.
const local =
  process.platform === "win32" && process.argv?.includes("--local-only");
const profile = path.join(parent, local ? "Aura Local" : "Aura");
fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
if (fs.lstatSync(profile).isSymbolicLink())
  throw Error("Aura needs a separate profile directory.");
app.setPath("userData", profile);
app.setPath("sessionData", profile);
require("./main");
