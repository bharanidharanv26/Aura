// Reads the buttons of the window in front through Windows UI Automation.
// It runs in its own process, because a single app that doesn't answer can block
// it for good. Font requests also carry a foreground handle and optional size.
//
// Releases contain it already built and signed, so nothing is compiled on
// people's computers. Build it with "npm run windows-helper".
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

[assembly: AssemblyTitle("Aura screen controls")]
[assembly: AssemblyProduct("Aura")]
[assembly: AssemblyVersion("1.0.0.0")]

public sealed class ControlInfo {
  public string id, role, name;
  public double x, y, width, height;
  public bool? state;

  public bool Same(ControlInfo other) {
    return other != null && id == other.id && role == other.role && name == other.name &&
      x == other.x && y == other.y && width == other.width && height == other.height &&
      state == other.state;
  }
}

public sealed class Place {
  public string id;
  public double x, y, width, height;

  public static Place From(Rect box) {
    return box.IsEmpty || box.Width < 1 || box.Height < 1 ? null :
      new Place { x = box.X, y = box.Y, width = box.Width, height = box.Height };
  }
}

public sealed class FocusInfo {
  public string window;
  public Place frame, field, outer, visible;
}

public sealed class ActiveWindow {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out WindowRect rect);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(
    IntPtr window, int attribute, out WindowRect rect, int size);
  struct WindowRect {
    public int left, top, right, bottom;
    public Place Box() {
      return new Place { x = left, y = top, width = right - left, height = bottom - top };
    }
  }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, int flags);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pixel point);
  struct Pixel { public int x, y; }

  public string window;
  public List<ControlInfo> controls = new List<ControlInfo>();
  public bool truncated;
  public bool pointerOnly;
  readonly IntPtr handle;
  readonly Pixel? anchor;
  readonly int owner, self;
  readonly AutomationElement root;
  readonly CacheRequest cache = new CacheRequest();
  readonly TreeWalker walker = TreeWalker.ControlViewWalker;
  readonly Stopwatch timer = Stopwatch.StartNew();
  int remaining = 512;
  AutomationElement target;

  static string Identity(AutomationElement element, string prefix) {
    int[] id = element.GetRuntimeId();
    if (id == null || id.Length == 0) throw new InvalidOperationException();
    using (var sha = SHA256.Create()) {
      var bytes = Encoding.UTF8.GetBytes(prefix + ":" + String.Join(".", id));
      return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }
  }

  public ActiveWindow(int self) : this(self, null) {}

  public static bool Foreground(string expected) {
    return GetForegroundWindow().ToString() == expected;
  }

  public ActiveWindow(int self, int x, int y) : this(self, new Pixel { x = x, y = y }) {}

  ActiveWindow(int self, Pixel? point) {
    this.self = self;
    // PER_MONITOR_AWARE_V2 keeps the native hit test in UIA physical pixels.
    if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero)
      throw new InvalidOperationException();
    anchor = point;
    handle = point.HasValue ? GetAncestor(WindowFromPoint(point.Value), 2) : GetForegroundWindow();
    GetWindowThreadProcessId(handle, out owner);
    if (self <= 0 || owner == self || owner <= 0 || !Active()) throw new InvalidOperationException();
    root = AutomationElement.FromHandle(handle);
    if (root.Current.ProcessId == self || root.Current.IsPassword || root.Current.IsOffscreen)
      throw new InvalidOperationException();
    using (var app = Process.GetProcessById(owner))
      window = Identity(root, owner + ":" + app.StartTime.Ticks + ":" + handle);
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.ProcessIdProperty);
    cache.Add(AutomationElement.IsPasswordProperty);
    cache.Add(AutomationElement.IsOffscreenProperty);
    cache.Add(AutomationElement.IsEnabledProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsTogglePatternAvailableProperty);
  }

  public bool Active() {
    int pid;
    var front = GetForegroundWindow();
    bool visible = anchor.HasValue ?
      front != IntPtr.Zero && front != handle && GetAncestor(WindowFromPoint(anchor.Value), 2) == handle :
      front == handle;
    return handle != IntPtr.Zero && visible &&
      GetWindowThreadProcessId(handle, out pid) != 0 && pid == owner &&
      IsWindowVisible(handle) && IsWindowEnabled(handle) && !IsIconic(handle);
  }

  // Which control gets the keys. Only an opaque ID and a place. Its name, kind
  // and text are never asked for.
  public static FocusInfo Focus(int self) {
    var view = new ActiveWindow(self);
    var info = new FocusInfo {
      window = view.window, frame = Place.From(view.root.Current.BoundingRectangle)
    };
    try {
      var element = AutomationElement.FocusedElement;
      if (element != null && element.Current.ProcessId != self && element.Current.HasKeyboardFocus &&
          !Automation.Compare(element, view.root)) {
        var field = Place.From(element.Current.BoundingRectangle);
        if (field != null) {
          field.id = Identity(element, view.window);
          info.field = field;
        }
      }
    } catch (Exception) {
      info.field = null;
    }
    // GetWindowRect includes invisible resize borders on maximized windows.
    // DWM reports the visible frame in the same physical screen coordinates.
    WindowRect outer, visible;
    if (IsZoomed(view.handle) && GetWindowRect(view.handle, out outer) &&
        DwmGetWindowAttribute(view.handle, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */,
          out visible, Marshal.SizeOf(typeof(WindowRect))) == 0) {
      info.outer = outer.Box();
      info.visible = visible.Box();
    }
    return view.Active() ? info : null;
  }

  bool Allowed(AutomationElement element) {
    var info = element.Cached;
    var type = info.ControlType;
    return info.ProcessId > 0 && info.ProcessId != self && info.IsEnabled && !info.IsPassword && !info.IsOffscreen &&
      type != ControlType.Edit && type != ControlType.ComboBox && type != ControlType.Spinner &&
      type != ControlType.Window;
  }

  static string Role(ControlType type) {
    if (type == ControlType.Button) return "button";
    if (type == ControlType.Hyperlink) return "link";
    if (type == ControlType.CheckBox) return "checkbox";
    if (type == ControlType.TabItem) return "tab";
    if (type == ControlType.RadioButton) return "radio";
    if (type == ControlType.MenuItem) return "menuitem";
    return null;
  }

  AutomationElement Hit(int x, int y, AutomationElement expected = null) {
    var hwnd = WindowFromPoint(new Pixel { x = x, y = y });
    if (hwnd == IntPtr.Zero || GetAncestor(hwnd, 2 /* GA_ROOT */) != handle) return null;
    var element = AutomationElement.FromPoint(new Point(x, y));
    // A button's caption or icon can be the deepest element at its center.
    for (int i = 0; i < 4 && element != null; i++) {
      if (expected != null && Automation.Compare(element, expected)) return element;
      var type = element.Current.ControlType;
      if (type != ControlType.Text && type != ControlType.Image) return element;
      element = walker.GetParent(element);
    }
    return null;
  }

  // Ignore UIA defaults. A missing pattern must never look like "off".
  static bool? State(AutomationElement element, string role) {
    if (role == "checkbox" || role == "switch") {
      var value = element.GetCurrentPropertyValue(TogglePattern.ToggleStateProperty, true);
      if (value is ToggleState) {
        if ((ToggleState)value == ToggleState.On) return true;
        if ((ToggleState)value == ToggleState.Off) return false;
      }
    } else if (role == "radio" || role == "tab") {
      return element.GetCurrentPropertyValue(SelectionItemPattern.IsSelectedProperty, true) as bool?;
    } else if (role == "menuitem") {
      var value = element.GetCurrentPropertyValue(ExpandCollapsePattern.ExpandCollapseStateProperty, true);
      if (value is ExpandCollapseState) {
        if ((ExpandCollapseState)value == ExpandCollapseState.Expanded) return true;
        if ((ExpandCollapseState)value == ExpandCollapseState.Collapsed) return false;
      }
    }
    return null;
  }

  ControlInfo Read(AutomationElement element) {
    var info = element.Cached;
    string role = Role(info.ControlType);
    var box = info.BoundingRectangle;
    if (role == null || box.IsEmpty || box.Width < 1 || box.Height < 1) return null;
    int x = checked((int)Math.Floor(box.X + box.Width / 2));
    int y = checked((int)Math.Floor(box.Y + box.Height / 2));
    var hit = Hit(x, y, element);
    if (hit == null || !Automation.Compare(element, hit)) return null;
    if (role == "button" && (bool)element.GetCachedPropertyValue(AutomationElement.IsTogglePatternAvailableProperty))
      role = "switch";
    // Never cache Name across the tree or inspect text/value patterns.
    string name = element.Current.Name;
    if (String.IsNullOrWhiteSpace(name) || name.Length > 96) return null;
    return new ControlInfo {
      id = Identity(element, info.ProcessId.ToString()), role = role, name = name,
      state = State(element, role),
      x = box.X, y = box.Y, width = box.Width, height = box.Height
    };
  }

  bool Done(bool named) {
    // A local name lookup must finish the walk to establish uniqueness.
    // Keep the ordinary model map small even on a busy desktop.
    if (remaining <= 0 || timer.ElapsedMilliseconds >= (named ? 3000 : 600) ||
        (!named && controls.Count >= 96))
      truncated = true;
    return truncated;
  }

  public void Walk(bool named) { Visit(root, 0, named); }

  // Separate from Walk: editable controls and values never enter a model map.
  AutomationElement font;
  int oldSize;
  Rect fontBox;
  void FindFont(AutomationElement parent, int depth) {
    var node = walker.GetFirstChild(parent, cache);
    while (node != null) {
      if (depth >= 32 || --remaining < 0 || timer.ElapsedMilliseconds > 1000)
        throw new InvalidOperationException();
      var c = node.Cached;
      if (c.ProcessId == owner && c.IsEnabled && !c.IsPassword && !c.IsOffscreen) {
        if (c.ControlType == ControlType.Edit || c.ControlType == ControlType.ComboBox ||
            c.ControlType == ControlType.Spinner) {
          if (String.Equals(node.Current.Name.Trim().TrimEnd(':'), "Font size", StringComparison.OrdinalIgnoreCase)) {
            if (font != null) throw new InvalidOperationException();
            font = node;
          }
        } else if (c.ControlType != ControlType.Window) FindFont(node, depth + 1);
      }
      node = walker.GetNextSibling(node, cache);
    }
  }

  ValuePattern FontPattern() {
    object pattern;
    var c = font.Current;
    if (c.IsPassword || !c.IsEnabled || c.IsOffscreen || c.ProcessId != owner ||
        !String.Equals(c.Name.Trim().TrimEnd(':'), "Font size", StringComparison.OrdinalIgnoreCase) ||
        !font.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) throw new InvalidOperationException();
    var value = (ValuePattern)pattern;
    if (value.Current.IsReadOnly || fontBox != c.BoundingRectangle ||
        fontBox.IsEmpty || fontBox.Width < 1 || fontBox.Height < 1) throw new InvalidOperationException();
    var hit = Hit(checked((int)Math.Floor(fontBox.X + fontBox.Width / 2)),
                  checked((int)Math.Floor(fontBox.Y + fontBox.Height / 2)), font);
    for (int i = 0; i < 4 && hit != null; i++) {
      if (Automation.Compare(hit, font)) return value;
      hit = walker.GetParent(hit);
    }
    throw new InvalidOperationException();
  }

  public object Font(string expected) {
    if (handle.ToString() != expected || !Active()) throw new InvalidOperationException();
    FindFont(root, 0);
    if (font == null) return null;
    fontBox = font.Current.BoundingRectangle;
    var text = FontPattern().Current.Value;
    if (!Int32.TryParse(text, out oldSize) || oldSize.ToString() != text ||
        oldSize < 1 || oldSize > 200 || !Active()) throw new InvalidOperationException();
    return new { window, id = Identity(font, window), pid = owner, value = oldSize,
      x = fontBox.X, y = fontBox.Y, width = fontBox.Width, height = fontBox.Height };
  }

  public bool SetFont(int size) {
    if (font == null || size < 1 || size > 200 || size == oldSize) return false;
    var pattern = FontPattern();
    if (pattern.Current.Value != oldSize.ToString() || !Active()) return false;
    pattern.SetValue(size.ToString());
    return true;
  }

  // This path never exposes the search box, other rows or the current track
  // through the general control map. Only the Store package may receive input.
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
  static extern int GetPackageFamilyName(IntPtr process, ref int length, StringBuilder name);
  [DllImport("oleacc.dll")]
  static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint id, ref Guid iid,
    [MarshalAs(UnmanagedType.Interface)] out object result);

  AutomationElement search;
  string oldQuery;
  Rect musicBox;

  AutomationElement Unique(AutomationElement parent, ControlType type, string name) {
    if (parent == null) return null;
    var matches = parent.FindAll(TreeScope.Descendants, new AndCondition(
      new PropertyCondition(AutomationElement.ControlTypeProperty, type),
      new PropertyCondition(AutomationElement.NameProperty, name, PropertyConditionFlags.IgnoreCase)));
    if (matches.Count > 1) throw new InvalidOperationException();
    if (matches.Count == 0) return null;
    var found = matches[0];
    var info = found.Current;
    return info.ProcessId == owner && info.IsEnabled && !info.IsPassword && !info.IsOffscreen ?
      found : null;
  }

  bool MusicHit(AutomationElement element) {
    var info = element.Current;
    if (info.ProcessId != owner || info.IsOffscreen || info.IsPassword || !info.IsEnabled ||
        info.BoundingRectangle != musicBox || musicBox.IsEmpty || musicBox.Width < 1 || musicBox.Height < 1)
      return false;
    var hit = Hit((int)(musicBox.X + musicBox.Width / 2), (int)(musicBox.Y + musicBox.Height / 2), element);
    for (int i = 0; i < 4 && hit != null; i++) {
      if (Automation.Compare(hit, element)) return Active();
      hit = walker.GetParent(hit);
    }
    return false;
  }

  ValuePattern Query() {
    var box = Unique(root, ControlType.ComboBox, "What do you want to play?");
    if (box == null || !Automation.Compare(box, search)) throw new InvalidOperationException();
    var value = (ValuePattern)box.GetCurrentPattern(ValuePattern.Pattern);
    if (value.Current.IsReadOnly) throw new InvalidOperationException();
    return value;
  }

  // The Home screen shows suggestions instead of full results. Only the
  // search phrase itself has a title link and no buttons in its row.
  AutomationElement Results(string title) {
    if (Unique(root, ControlType.DataGrid, "Search results") != null) return search;
    var parent = walker.GetParent(search);
    var list = parent.FindFirst(TreeScope.Descendants,
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.List));
    if (list == null || list.Current.IsOffscreen || list.Current.ProcessId != owner) return null;
    var rows = list.FindAll(TreeScope.Descendants, new AndCondition(
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataItem),
      new PropertyCondition(AutomationElement.NameProperty, title, PropertyConditionFlags.IgnoreCase)));
    AutomationElement phrase = null;
    foreach (AutomationElement row in rows) {
      if (walker.GetParent(row).Current.ControlType != ControlType.DataGrid ||
          row.FindFirst(TreeScope.Descendants, new PropertyCondition(
            AutomationElement.ControlTypeProperty, ControlType.Button)) != null) continue;
      var link = Unique(row, ControlType.Hyperlink, title);
      if (link == null) continue;
      if (phrase != null) throw new InvalidOperationException();
      phrase = link;
    }
    return phrase;
  }

  // Spotify also shows albums, playlists and a generic top-result Play button.
  // Require a unique exact song row, including the song-specific options cell.
  AutomationElement Song(string title) {
    var grid = Unique(root, ControlType.DataGrid, "Search results");
    if (grid == null) return null;
    var rows = grid.FindAll(TreeScope.Children, new AndCondition(
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataItem),
      new PropertyCondition(AutomationElement.NameProperty, title, PropertyConditionFlags.IgnoreCase)));
    AutomationElement song = null;
    foreach (AutomationElement row in rows) {
      bool isSong = false;
      foreach (AutomationElement cell in row.FindAll(TreeScope.Descendants,
          new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataItem))) {
        if (cell.Current.Name.StartsWith("Song More options for " + title + " ",
            StringComparison.OrdinalIgnoreCase)) isSong = true;
      }
      if (!isSong) continue;
      if (song != null) throw new InvalidOperationException();
      song = row;
    }
    if (Unique(song, ControlType.Hyperlink, title) == null) return null;
    return Unique(song, ControlType.Button, "Play " + title);
  }

  bool Playing(string title) {
    var bar = Unique(root, ControlType.Group, "Now playing bar");
    var controls = Unique(bar, ControlType.Group, "Player controls");
    return Unique(controls, ControlType.Button, "Pause") != null &&
      Unique(bar, ControlType.Hyperlink, title) != null && Active();
  }

  public object Music(string title, string stage) {
    if (stage != "spotifySearch" && stage != "spotifyResults" && stage != "spotifyPlay") return null;
    if (String.IsNullOrWhiteSpace(title) || title.Length > 80 || !Active()) return null;
    using (var app = Process.GetProcessById(owner)) {
      int length = 128;
      var family = new StringBuilder(length);
      if (GetPackageFamilyName(app.Handle, ref length, family) != 0 ||
          family.ToString() != "SpotifyAB.SpotifyMusic_zpdnekdrzrea0" ||
          !String.Equals(app.ProcessName, "Spotify", StringComparison.OrdinalIgnoreCase)) return null;
    }
    // Chromium can defer building its accessibility tree until the first client.
    Guid iid = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71");
    object client;
    AccessibleObjectFromWindow(handle, 0xfffffffc, ref iid, out client);
    do {
      if (!Active()) return null;
      search = Unique(root, ControlType.ComboBox, "What do you want to play?");
      if (search != null) {
        oldQuery = Query().Current.Value;
        if (stage == "spotifySearch") target = search;
        else if (!String.Equals(oldQuery, title, StringComparison.OrdinalIgnoreCase)) return null;
        else if (stage == "spotifyResults") target = Results(title);
        else target = Song(title);
        if (target != null) break;
      }
      System.Threading.Thread.Sleep(130);
    } while (timer.ElapsedMilliseconds < 4200);
    if (target == null) return null;
    musicBox = target.Current.BoundingRectangle;
    // Chromium may initially hit-test the document while it resolves a
    // descendant. Wait only for this exact element at its original location.
    for (int i = 0; !MusicHit(target); i++) {
      if (i >= 4 || !Active() || target.Current.BoundingRectangle != musicBox) return null;
      System.Threading.Thread.Sleep(80);
    }
    return new { window, x = musicBox.X, y = musicBox.Y, width = musicBox.Width, height = musicBox.Height };
  }

  public bool StartMusic(string title, string stage) {
    if (!Active() || Query().Current.Value != oldQuery) return false;
    if (stage == "spotifySearch") {
      bool same = String.Equals(oldQuery, title, StringComparison.OrdinalIgnoreCase);
      if (same && Results(title) != null) return true;
      if (!MusicHit(search)) return false;
      search.SetFocus();
      var query = Query();
      if (!search.Current.HasKeyboardFocus || query.Current.Value != oldQuery || !MusicHit(search)) return false;
      if (same) return true;
      query.SetValue(title);
    } else if (stage == "spotifyResults") {
      var result = Results(title);
      if (result == null || !Automation.Compare(result, target)) return false;
      if (Automation.Compare(result, search)) return true;
      var open = (InvokePattern)result.GetCurrentPattern(InvokePattern.Pattern);
      if (Query().Current.Value != oldQuery || !MusicHit(result)) return false;
      open.Invoke();
      return true;
    } else {
      if (Playing(title)) return true;
      var button = Song(title);
      if (button == null || !Automation.Compare(button, target)) return false;
      var invoke = (InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern);
      if (Query().Current.Value != oldQuery || !MusicHit(button)) return false;
      invoke.Invoke();
    }
    // Only read while Spotify updates. Never issue the input a second time.
    var wait = Stopwatch.StartNew();
    do {
      System.Threading.Thread.Sleep(120);
      if (!Active()) return false;
      if (stage == "spotifyPlay" ? Playing(title) : Query().Current.Value == title) return true;
    } while (wait.ElapsedMilliseconds < 3500);
    return false;
  }

  void Visit(AutomationElement parent, int depth, bool named) {
    if (Done(named) || (!named && depth >= 32)) return;
    var node = walker.GetFirstChild(parent, cache);
    if (depth >= 32 && node != null) { truncated = true; return; }
    while (node != null && !Done(named)) {
      remaining--;
      if (Allowed(node)) {
        var row = Read(node);
        if (row != null) controls.Add(row);
        Visit(node, depth + 1, named);
      }
      if (Done(named)) return;
      node = walker.GetNextSibling(node, cache);
    }
  }

  public void Probe(int x, int y) {
    var hit = Hit(x, y);
    if (hit == null) return;
    var node = hit.GetUpdatedCache(cache);
    var ancestor = node;
    for (int depth = 0; depth < 32 && ancestor != null; depth++) {
      if (!Allowed(ancestor)) return;
      ancestor = walker.GetParent(ancestor, cache);
      if (ancestor != null && Automation.Compare(ancestor, root)) {
        var row = Read(node);
        if (row == null) return;
        // A visible button may have no InvokePattern. Keep its identity for
        // read-only checks, but never arm an invocation for that button.
        object pattern;
        pointerOnly = row.role == "button" &&
          !node.TryGetCurrentPattern(InvokePattern.Pattern, out pattern);
        if (!pointerOnly) target = node;
        controls.Add(row);
        return;
      }
    }
  }

  public bool Press() {
    object pattern;
    if (target == null || controls.Count != 1 || controls[0].role != "button" ||
        !target.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return false;
    var current = target.GetUpdatedCache(cache);
    if (!Allowed(current) || !controls[0].Same(Read(current)) ||
        !current.Current.IsEnabled || !Active()) return false;
    ((InvokePattern)pattern).Invoke();
    return true;
  }
}

// Reads one request per line from Aura and answers on its own output. It has
// no window, opens no files and no connections, and ends with its input.
public static class Helper {
  static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 1 << 20 };
  static StreamWriter writer;

  static void Send(object value) { writer.WriteLine(json.Serialize(value)); }

  static object Get(IDictionary<string, object> request, string key) {
    object value;
    return request.TryGetValue(key, out value) ? value : null;
  }
  static int Number(IDictionary<string, object> request, string key) {
    object value = Get(request, key);
    return value is int ? (int)value : 0;
  }
  static bool Flag(IDictionary<string, object> request, string key) {
    object value = Get(request, key);
    return value is bool && (bool)value;
  }

  [MTAThread]
  public static int Main() {
    writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
    var reader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    try {
      string line = reader.ReadLine();
      if (line == null) return 0;
      var request = json.Deserialize<Dictionary<string, object>>(line);
      return Flag(request, "follow") ? Follow(reader, line) : Once(reader, request);
    } catch (Exception) {
      // The reason could quote another app, so only say that it failed.
      return 1;
    }
  }

  // Starting takes a moment, so this one stays and answers until its input
  // closes. It only reads, and looks again every time.
  static int Follow(TextReader reader, string line) {
    for (; line != null; line = reader.ReadLine()) {
      var request = json.Deserialize<Dictionary<string, object>>(line);
      int self = Number(request, "self");
      var window = Get(request, "window") as string;
      var reply = new Dictionary<string, object> { { "id", Get(request, "id") }, { "focus", null } };
      try {
        if (Flag(request, "named") && self != 0) {
          // Never cache a previous walk. Only the process is reused.
          var view = new ActiveWindow(self);
          view.Walk(true);
          if (view.Active()) reply["view"] = view;
        } else if (window != null) {
          var view = new ActiveWindow(self);
          if (view.window == window) {
            view.Probe(Number(request, "x"), Number(request, "y"));
            if (view.Active()) reply["view"] = view;
          }
        } else if (self != 0) reply["focus"] = ActiveWindow.Focus(self);
      } catch (Exception) {
        // An app that can't be read right now is unknown.
      }
      Send(reply);
    }
    return 0;
  }

  static int Once(TextReader reader, IDictionary<string, object> request) {
    // Starting took until here. From now on the app is being asked.
    Send("ready");
    int self = Number(request, "self");
    var at = Get(request, "at") as IDictionary<string, object>;
    var window = Get(request, "window") as string;
    var font = Get(request, "font") as string;
    var spotify = Get(request, "spotify") as string;
    if (spotify != null && (font != null || at != null || window != null || !ActiveWindow.Foreground(spotify))) return 1;
    if (font != null && (at != null || window != null || !ActiveWindow.Foreground(font))) return 1;
    var view = at == null ? new ActiveWindow(self) :
      new ActiveWindow(self, Number(at, "x"), Number(at, "y"));
    if (spotify != null) {
      if (!ActiveWindow.Foreground(spotify) || !view.Active()) return 1;
      var title = Get(request, "title") as string;
      var stage = Get(request, "stage") as string;
      var target = view.Music(title, stage);
      Send(target);
      if (target != null && reader.ReadLine() == "invoke") Send(view.StartMusic(title, stage));
      return 0;
    }
    if (font != null) {
      var field = view.Font(font);
      Send(field);
      int size = Number(request, "size");
      if (field != null && size != 0 && reader.ReadLine() == "invoke") Send(view.SetFont(size));
      return 0;
    }
    if (window == null) view.Walk(Flag(request, "named"));
    else if (window != view.window) return 1;
    else view.Probe(Number(request, "x"), Number(request, "y"));
    if (!view.Active()) return 1;
    Send(view);
    if (Flag(request, "press") && reader.ReadLine() == "invoke") Send(view.Press());
    return 0;
  }
}
