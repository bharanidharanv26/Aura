// Exercise the isolated approval surface without reading the desktop, sending
// input to a real app, or contacting a model.
const { BrowserWindow, ipcMain, nativeImage, screen } = require("electron");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { approve, patchMatches, reviewing } = require("../app/controls/review");

module.exports = async function checkControls(bar) {
  const step = { action: "click", x: 500, y: 500 };
  const image = (value) =>
    nativeImage
      .createFromBitmap(Buffer.alloc(320 * 140 * 4, value), {
        width: 320,
        height: 140,
      })
      .toDataURL();
  const frame = image(255);
  assert.equal(patchMatches(frame, frame, step), true);
  assert.equal(patchMatches(frame, image(0), step), false);
  assert.equal(patchMatches("", "", step), false);
  const request = { frame, step, item: { name: "Test button" } };
  for (const allow of [false, true]) {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10000),
    ]);
    const painted = once(ipcMain, "opensky:painted", { signal });
    const approval = approve(
      { ...request, signal: controller.signal },
      (text) => text,
      allow ? { display: screen.getPrimaryDisplay(), globalKeys: false } : {},
    );
    try {
      // Wait for the same ready message as the app. A closed panel should
      // fail immediately, even when the renderer never sent that message.
      const result = await Promise.race([
        painted,
        approval.then(() => null),
      ]).catch((error) => {
        throw Error("Approval preview did not finish rendering", {
          cause: error,
        });
      });
      assert(result, "Approval panel closed before rendering");
      const panel = BrowserWindow.fromWebContents(result[0].sender);
      assert(panel?.webContents.getURL().endsWith("/review.html"));
      if (!panel.isVisible()) {
        await once(panel, "show", { signal }).catch((error) => {
          throw Error("Approval panel rendered but stayed hidden", {
            cause: error,
          });
        });
      }
      assert(panel.isVisible());
      if (allow) {
        assert.equal(
          await panel.webContents.executeJavaScript(
            'document.getElementById("shortcut").textContent === "" && !document.getElementById("note").textContent.includes("Esc")',
          ),
          true,
        );
      }
      assert.equal(
        await panel.webContents.executeJavaScript(
          '!!(document.getElementById("preview").naturalWidth && document.getElementById("details").textContent.includes("Test button") && !window.sky)',
        ),
        true,
      );
      assert.equal(
        await approve(
          { ...request, signal: controller.signal },
          (text) => text,
        ),
        false,
      );
      // Renderer script clicks and IPC from a different window cannot approve.
      await panel.webContents.executeJavaScript(
        'document.getElementById("allow").click()',
      );
      ipcMain.emit(
        "opensky:review",
        { sender: bar.webContents, senderFrame: bar.webContents.mainFrame },
        true,
      );
      await wait(30);
      assert(reviewing());
      if (allow) {
        ipcMain.emit(
          "opensky:review",
          {
            sender: panel.webContents,
            senderFrame: panel.webContents.mainFrame,
          },
          true,
        );
      } else controller.abort();
      assert.equal(await approval, allow);
      assert.equal(reviewing(), false);
    } finally {
      controller.abort();
    }
  }
  console.log("Action review isolation, approval and cancellation passed");
};
