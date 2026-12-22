// Without a choice, Opensky works on the screen with the window in use. A choice
// lasts until quit. Keep it separate from saved preferences: the same display ID
// on another day can mean a different screen.
const missing = "Choose a screen in Settings → More.";
class WorkScreen {
  constructor(screen, { x11 = false } = {}) {
    this.screen = screen;
    this.x11 = x11;
  }
  get automatic() {
    return this.id == null;
  }
  all() {
    return this.screen.getAllDisplays?.() ?? [];
  }
  options() {
    const displays = this.all();
    if (displays.length < 2 && this.automatic) return [];
    const main = this.screen.getPrimaryDisplay().id;
    return [
      { id: "auto", selected: this.automatic },
      ...displays
        .filter((d) => this.unique(d.id, displays))
        .map(({ id, label, bounds }) => ({
          id,
          main: id === main,
          label,
          width: bounds.width,
          height: bounds.height,
          selected: !this.disconnected && id === this.id,
        }))
        .sort((a, b) => Number(b.main) - Number(a.main)),
    ];
  }
  // X11 builds an ID from the display's maker and model. It can be too long for
  // JavaScript to hold exactly, but it's still the same number each time.
  unique(id, displays = this.all()) {
    if (!Number.isInteger(id) || id === -1 || id === -10) return;
    const matches = displays.filter((d) => d.id === id);
    if (matches.length === 1) return matches[0];
  }
  choose(id) {
    if (!this.options().some((d) => d.id === id)) throw Error(missing);
    this.id = id !== "auto" && this.all().length > 1 ? id : undefined;
    this.followed = undefined;
    this.disconnected = false;
  }
  // Work on this display from now on, unless the person chose one. Returns
  // whether that's another screen than before.
  follow(id) {
    if (!this.automatic || !this.unique(id) || id === this.display().id)
      return false;
    this.followed = id;
    return true;
  }
  removed(id) {
    // Even if the OS reuses the ID, don't share a replacement unasked.
    if (!this.automatic && this.id === id) this.disconnected = true;
    if (this.followed === id) this.followed = undefined;
  }
  display() {
    if (this.automatic)
      return this.unique(this.followed) ?? this.screen.getPrimaryDisplay();
    const found = this.unique(this.id);
    if (!found || this.disconnected) throw Error(missing);
    return found;
  }
  // `number` asks Windows for the number of a display.
  source(sources, number) {
    const display = this.display();
    const displays = this.all();
    // The other screens can be missing from the list, so ask which one it is.
    if (sources.length === 1 && !sources[0].display_id && displays.length > 1)
      return null;
    if (this.x11) {
      const found = sources.filter((s) => x11Source(s, display.id));
      const alike = displays.filter((d) =>
        found.some((s) => x11Source(s, d.id)),
      );
      if (
        found.length === 1 &&
        alike.length === 1 &&
        alike[0].id === display.id
      )
        return found[0];
    }
    return primarySource(
      sources,
      display.id,
      number && (() => number(display)),
    );
  }
}

// Electron 45's X11 desktop capturer stores the EDID display ID in a
// uint32_t map. The screen API returns the full 56-bit ID as a Number.
// Rebuild it from the source's low bits so both round the same way.
function x11Source(source, id) {
  if (
    !Number.isInteger(id) ||
    id < 2 ** 40 ||
    id > 2 ** 56 ||
    typeof source.display_id !== "string" ||
    !/^screen:\d+:0$/.test(source.id) ||
    !/^[1-9]\d{0,9}$/.test(source.display_id)
  )
    return false;
  const low = Number(source.display_id);
  return low <= 0xffffffff && id - (id % 2 ** 32) + low === id;
}

// Electron names the display of each screen, except on Windows when it
// captures without DirectX. There `screen:<number>:0` carries the number
// Windows gives the display, and `number()` asks Windows for this one's.
function primarySource(sources, id, number) {
  const only = (list) => (list.length === 1 ? list[0] : null);
  const named = sources.filter((s) => s.display_id === String(id));
  if (named.length) return only(named);
  if (sources.length <= 1) return sources[0]?.display_id ? null : only(sources);
  if (!number || sources.some((s) => s.display_id)) return null;
  const main = number();
  if (!Number.isSafeInteger(main)) return null;
  return only(sources.filter((s) => s.id.startsWith(`screen:${main}:`)));
}

// Finding the screens can take a second. Speaking or asking for something else
// in that time must not withdraw the share. Only Stop does.
function createShare(find) {
  let session = 0;
  return {
    end: () => session++,
    async answer(callback) {
      const mine = session;
      let video = null;
      try {
        const found = await find();
        if (mine === session) video = found;
      } catch {}
      // Electron accepts one answer and throws if the window is gone.
      try {
        callback(video ? { video } : null);
      } catch {}
    },
  };
}

module.exports = { createShare, primarySource, WorkScreen };
