// Corner shapes follow the system, as in Aura's other windows.
if (!/Mac/.test(navigator.platform))
  document.documentElement.classList.add("win");
if (navigator.platform.startsWith("Win"))
  document.documentElement.classList.add("windows");
// The full-screen window can be a fraction of a DIP wider than the monitor.
// Position its marks from the native pixel offset when supplied.
function overlayPoint({ x, y }, pixel) {
  if (pixel)
    return { x: pixel.x / devicePixelRatio, y: pixel.y / devicePixelRatio };
  return { x: (x * innerWidth) / 1000, y: (y * innerHeight) / 1000 };
}
const place = (el, left, top, width, height) =>
  Object.assign(el.style, {
    left: left + "px",
    top: top + "px",
    width: width + "px",
    height: height + "px",
  });
function add(action) {
  const el = document.createElement("div");
  el.className = "mark " + action;
  document.body.append(el);
  return el;
}
// A box stands a little outside its target, but never off the screen.
function drawBox(el, x, y, w, h) {
  const edge = 4;
  const left = Math.max(edge, x - 10);
  const top = Math.max(edge, y - 10);
  const right = Math.min(innerWidth - edge, x + w + 10);
  const bottom = Math.min(innerHeight - edge, y + h + 10);
  place(el, left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}
function drawLine(el, x, y, w, h, arrow) {
  const x1 = Math.max(0, -w),
    y1 = Math.max(0, -h),
    x2 = x1 + w,
    y2 = y1 + h;
  place(el, x - x1, y - y1, Math.max(1, Math.abs(w)), Math.max(1, Math.abs(h)));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.innerHTML = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  if (arrow) {
    const tip = document.createElementNS(svg.namespaceURI, "path");
    const size = Math.min(14, Math.hypot(w, h) / 3);
    tip.setAttribute("d", "M-1 -.6 L0 0 L-1 .6");
    tip.setAttribute(
      "transform",
      `translate(${x2} ${y2}) rotate(${(Math.atan2(h, w) * 180) / Math.PI}) scale(${size})`,
    );
    tip.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(tip);
  }
  el.append(svg);
}
// Aura's own pointer. The tip is the exact place. It
// glides there from where it last was, and dips as it presses.
let peak;
function movePointer(step, pixel) {
  const { x, y } = overlayPoint(step, pixel);
  const at = `translate(${x}px, ${y}px)`;
  if (!peak?.isConnected) {
    peak = document.createElement("div");
    peak.innerHTML =
      '<svg viewBox="12 20 102 80"><path d="M18 87 65 29q4-5 7 1l37 57-38-24z"/></svg>';
    peak.className = "pointer";
    document.body.append(peak);
    // The first time, it comes up from a little below.
    peak.style.transform = at + " translate(40px, 60px)";
    void peak.offsetWidth;
  }
  peak.className = step.slow ? "pointer slow" : "pointer";
  peak.style.transform = at;
}
function tapPointer() {
  if (!peak) return;
  peak.classList.remove("tap");
  void peak.offsetWidth;
  peak.classList.add("tap");
}
sky.on("clear", () => document.body.replaceChildren());
sky.on("mark", (s, pixel) => {
  if (s.action === "pointer") return movePointer(s, pixel);
  if (s.action === "tap") return tapPointer();
  if (s.action === "numbers") {
    document.body.replaceChildren();
    for (const [i, { x, y }] of s.points.entries()) {
      const badge = add("number");
      badge.style.left = x + "px";
      badge.style.top = y + "px";
      badge.textContent = String(i + 1);
    }
    return;
  }
  if (s.action === "label" && s.tracking) document.body.replaceChildren();
  const el = add(s.action);
  const { x, y } = overlayPoint(s, pixel);
  if (s.action === "label") {
    place(el, x, y, 0, 0);
    return placeLabel(el, s, x, y);
  }
  const w = ((s.w || 0) * innerWidth) / 1000;
  const h = ((s.h || 0) * innerHeight) / 1000;
  if (s.action === "line") drawLine(el, x, y, w, h, s.shape === "arrow");
  else {
    drawBox(el, x, y, w, h);
    if (s.shape === "circle") el.classList.add("circle");
  }
  if (s.text) placeCaption(el, s.text);
});
