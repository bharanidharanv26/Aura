-- Copy the lines you want into ~/.config/hypr/bindings.lua.
-- Change the chords if your keymap already uses them.
o.bind("SUPER + ALT + A", "Open Aura", "aura")
o.bind("SUPER + ALT + SHIFT + ESCAPE", "Stop Aura", "aura --stop")

hl.window_rule({
    name = "aura-bar",
    match = { title = "^Aura$" },
    float = true,
    pin = true,
    move = { "monitor_w * 0.5 - window_w * 0.5", 40 },
})
hl.window_rule({
    name = "aura-annotations",
    match = { title = "^Aura Overlay$" },
    float = true,
    no_focus = true,
    no_initial_focus = true,
    move = { 0, 0 },
    size = { "monitor_w", "monitor_h" },
})
