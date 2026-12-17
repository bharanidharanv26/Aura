// Draws the link preview and the README banner from the website's opening view.
const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const docs = join(__dirname, "../docs");
const covers = [
  {
    file: "social.png",
    width: 1280,
    height: 640,
    css: `.stage { padding-top: 70px }
      .pitch { padding-bottom: 54px }
      h1 { font-size: 104px }
      .pitch p { font-size: 25px; max-width: none }
      .hero .bar { font-size: 27px }`,
    words:
      "The open-source alternative to OpenAI Skydive, for Mac, Windows and Linux.",
  },
  {
    file: "banner.png",
    width: 1800,
    height: 563,
    css: `.hero { border-radius: 56px; overflow: hidden }
      .stage { place-items: start end; padding: 92px 110px 0 }
      .pitch { margin: 0 110px; padding-bottom: 72px; width: auto }
      h1 { font-size: 148px }
      .pitch p { font-size: 40px; max-width: none }
      .hero .bar { font-size: 38px; width: 18.5em }`,
    title: "Opensky",
    words: "Your computer, by voice. Free and open source.",
  },
];
async function draw({ file, width, height, css, title, words }) {
  const window = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });
  await window.loadFile(join(docs, "index.html"));
  const style = `html { background: none } body { overflow: hidden }
    nav, main, .summit, .altimeter, .links, .fits { display: none !important }
    .hero { height: ${height}px; min-height: 0 } ${css}`;
  await window.webContents.executeJavaScript(`
    document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(style)} }));
    if (${!!title}) document.querySelector("h1").textContent = ${JSON.stringify(title)};
    document.querySelector(".pitch p").textContent = ${JSON.stringify(words)};
    hero.querySelector(".words").textContent = "Put my screenshots in a folder";
    runs.set(hero, {});
    hero.classList.remove("finished");
    hero.classList.add("talking");
    dispatchEvent(new Event("resize"));`);
  await new Promise((done) => setTimeout(done, 1200));
  const picture = await window.webContents.capturePage();
  writeFileSync(
    join(docs, file),
    picture.resize({ width, height, quality: "best" }).toPNG(),
  );
  window.destroy();
}
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(async () => {
    for (const cover of covers) await draw(cover);
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
