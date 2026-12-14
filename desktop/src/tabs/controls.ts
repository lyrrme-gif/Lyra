// controls.ts: the Controls tab. Two tall sliders on the left (brightness, volume: drag up and down), six tiles (Wi-Fi, Bluetooth, Night light, Focus, Mute and a read-only "Plugged in" battery tile) and a three-way power mode bar at the bottom (Battery / Balanced / Performance). Every control is a real Windows switch: the Rust side (controls.rs) reads everything with "controls_get" and flips one thing with "controls_set". A control the PC does not have (no Wi-Fi card, no screen brightness) is greyed out.

// Bring in the Tab type.
import type { Tab } from "./tabs";
// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";
// listen = hear the messages Rust sends by itself (volume-changed and brightness-changed come from volume.rs / brightness.rs).
import { listen } from "@tauri-apps/api/event";

// Everything controls.rs sends. A null means "this PC has no such thing".
type Controls = {
  brightness: number | null;
  volume: number;
  muted: boolean;
  wifi: boolean | null;
  bluetooth: boolean | null;
  night_light: boolean | null;
  focus: boolean;
  power_mode: number | null;
  plugged: boolean;
  charging: boolean;
  battery: number | null;
};

// The switches that are tiles, and the "kind" name controls.rs knows each by.
type TileKind = "wifi" | "bluetooth" | "nightLight" | "focus" | "mute";

// Small icons (20 x 20 grid, drawn in the text colour with round line ends).
const ICONS = {
  sun: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10 2.6v2M10 15.4v2M2.6 10h2M15.4 10h2M4.8 4.8l1.4 1.4M13.8 13.8l1.4 1.4M4.8 15.2l1.4-1.4M13.8 6.2l1.4-1.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  speaker: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 8h2.8l4-3.4v10.8l-4-3.4H3.4z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M13.2 7.6a3.6 3.6 0 0 1 0 4.8M15.6 5.4a6.8 6.8 0 0 1 0 9.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  muted: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.4 8h2.8l4-3.4v10.8l-4-3.4H3.4z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M13.4 7.8l4 4.4M17.4 7.8l-4 4.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  wifi: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.6 7.6a10.4 10.4 0 0 1 14.8 0M5.2 10.4a6.6 6.6 0 0 1 9.6 0M7.8 13.1a2.9 2.9 0 0 1 4.4 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="10" cy="15.6" r="1.2" fill="currentColor"/></svg>`,
  bluetooth: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.6 6.4l8.4 7-4 3.4V3.2l4 3.4-8.4 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  night: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 13.6h14M5.4 10.6a4.6 4.6 0 0 1 9.2 0M10 3.4v2M4.2 5.6l1.3 1.3M15.8 5.6l-1.3 1.3M6 16.6h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  focus: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.6 12.4A6.4 6.4 0 0 1 7.6 4.4a6.4 6.4 0 1 0 8 8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  plug: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 2.8v4M13 2.8v4M5.2 6.8h9.6v2.6a4.8 4.8 0 0 1-9.6 0zM10 14.2v3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  battery: `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.8" y="6" width="12.6" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M17.4 8.6v2.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="4.8" y="8" width="6" height="4" rx="0.8" fill="currentColor"/></svg>`,
};

// The names and icons of the tiles, in the order they appear.
const TILES: { kind: TileKind; name: string }[] = [
  { kind: "wifi", name: "Wi-Fi" },
  { kind: "bluetooth", name: "Bluetooth" },
  { kind: "nightLight", name: "Night light" },
  { kind: "focus", name: "Focus" },
  { kind: "mute", name: "Mute" },
];

// The page and the parts we change later (found once, in build()).
let page: HTMLElement;
// The two sliders, found by their kind.
const sliders = new Map<string, HTMLElement>();
// The tiles, found by their kind.
const tiles = new Map<TileKind, HTMLButtonElement>();
// The "Plugged in" tile, and the power mode bar with its three buttons.
let battTile: HTMLElement;
let powerBar: HTMLElement;
let powerButtons: HTMLButtonElement[] = [];

// The last state we know (null until Rust has answered once).
let state: Controls | null = null;
// Is the tab on screen?
let active = false;
// The timer that asks Rust again every 2 seconds while the tab is on screen (0 = off).
let poller = 0;
// The slider being dragged right now (so nothing else moves it), or empty.
let dragging = "";
// A slider does not take values from Rust until this time (milliseconds), so the number the hand just set does not jump back.
const holdUntil: Record<string, number> = {};
// Short messages shown on a tile instead of its state ("Failed"), by tile kind.
const notes = new Map<TileKind, string>();

// Send one control change to Rust. Only the NEWEST value of a kind is kept while a call is still running (a drag makes many), so the calls never pile up.
const sending: Record<string, boolean> = {};
const waiting: Record<string, number | undefined> = {};
function send(kind: string, value: number, onError?: (text: string) => void): void {
  // Remember the newest value.
  waiting[kind] = value;
  // A call for this kind is already running: it will pick up the newest value when it ends.
  if (sending[kind]) return;
  // Mark this kind busy.
  sending[kind] = true;
  // Send values until none is waiting.
  void (async () => {
    while (waiting[kind] !== undefined) {
      // Take the waiting value.
      const next = waiting[kind] as number;
      waiting[kind] = undefined;
      try {
        // Ask Rust to do it.
        await invoke("controls_set", { kind, value: next });
      } catch (reason) {
        // Tell the caller (a tile shows "Failed").
        onError?.(String(reason));
      }
    }
    // Free again.
    sending[kind] = false;
  })();
}

// Ask Rust for everything and paint it.
async function refresh(): Promise<void> {
  try {
    // Read all controls.
    const fresh = await invoke<Controls>("controls_get");
    // Keep the slider values the hand just set (or is setting).
    if (state) {
      const now = performance.now();
      if (dragging === "brightness" || (holdUntil.brightness ?? 0) > now) fresh.brightness = state.brightness;
      if (dragging === "volume" || (holdUntil.volume ?? 0) > now) fresh.volume = state.volume;
    }
    // Remember and draw.
    state = fresh;
    paint();
  } catch {
    // In a plain browser (no Rust) or when Windows does not answer: keep what is on screen.
  }
}

// Show a short message on a tile for two seconds.
function note(kind: TileKind, text: string): void {
  notes.set(kind, text);
  paint();
  window.setTimeout(() => {
    notes.delete(kind);
    paint();
  }, 2000);
}

// The words under a tile's name, from the state.
function tileState(kind: TileKind, current: Controls): string {
  // A message on top of everything else.
  const message = notes.get(kind);
  if (message) return message;
  // The radios and the night light can be missing on this PC.
  if (kind === "wifi") return current.wifi === null ? "Not available" : current.wifi ? "On" : "Off";
  if (kind === "bluetooth") return current.bluetooth === null ? "Not available" : current.bluetooth ? "On" : "Off";
  if (kind === "nightLight") return current.night_light === null ? "Not available" : current.night_light ? "On" : "Off";
  if (kind === "focus") return current.focus ? "On" : "Off";
  // Mute: say what the speaker does.
  return current.muted ? "Muted" : "Sound on";
}

// Is this tile "on" (drawn white)?
function tileOn(kind: TileKind, current: Controls): boolean {
  if (kind === "wifi") return current.wifi === true;
  if (kind === "bluetooth") return current.bluetooth === true;
  if (kind === "nightLight") return current.night_light === true;
  if (kind === "focus") return current.focus;
  return current.muted;
}

// Put one slider's number and fill on screen. "value" is 0 to 100, null = not available on this PC.
function paintSlider(kind: string, value: number | null): void {
  const slider = sliders.get(kind);
  if (!slider) return;
  // Greyed out when the PC has no such control.
  slider.dataset.off = value === null ? "true" : "false";
  // The fill height (a CSS variable) and the number on top.
  slider.style.setProperty("--v", `${value ?? 0}%`);
  const pct = slider.querySelector<HTMLElement>(".ct-pct");
  if (pct) pct.textContent = value === null ? "--" : String(value);
}

// Draw everything from the state.
function paint(): void {
  // Nothing to draw before the first answer.
  if (!state) return;
  const current = state;
  // The sliders; the volume icon turns into the muted one when muted.
  paintSlider("brightness", current.brightness);
  paintSlider("volume", current.volume);
  const volumeIcon = sliders.get("volume")?.querySelector<HTMLElement>(".ct-ico");
  if (volumeIcon) volumeIcon.innerHTML = current.muted ? ICONS.muted : ICONS.speaker;
  // The tiles.
  for (const [kind, button] of tiles) {
    // On or off look.
    button.dataset.on = String(tileOn(kind, current));
    // Greyed out when missing.
    const missing = (kind === "wifi" && current.wifi === null) || (kind === "bluetooth" && current.bluetooth === null) || (kind === "nightLight" && current.night_light === null);
    button.disabled = missing;
    // The state text.
    const small = button.querySelector("small");
    if (small) small.textContent = tileState(kind, current);
    // The mute tile shows the muted speaker while muted and the normal speaker otherwise.
    if (kind === "mute") {
      const round = button.querySelector<HTMLElement>(".ct-round");
      if (round) round.innerHTML = current.muted ? ICONS.muted : ICONS.speaker;
    }
  }
  // The battery tile: the first line says where the power comes from, the second the percent.
  const first = battTile.querySelector("b");
  const second = battTile.querySelector("small");
  if (first) first.textContent = current.plugged ? "Plugged in" : "On battery";
  if (second) second.textContent = current.battery === null ? "No battery" : `${current.charging ? "Charging " : ""}${current.battery}%`;
  const round = battTile.querySelector<HTMLElement>(".ct-round");
  if (round) round.innerHTML = current.plugged ? ICONS.plug : ICONS.battery;
  battTile.dataset.on = String(current.plugged);
  // The power mode bar: the active button is white; the whole bar is greyed out when Windows does not answer.
  powerBar.dataset.off = String(current.power_mode === null);
  powerButtons.forEach((button, index) => {
    button.dataset.on = String(current.power_mode === index);
  });
}

// The value (0 to 100) for a pointer height on a slider: the bottom edge is 0, the top edge is 100.
function valueAt(slider: HTMLElement, clientY: number): number {
  const box = slider.getBoundingClientRect();
  return Math.round(Math.min(100, Math.max(0, ((box.bottom - clientY) / box.height) * 100)));
}

// Make one slider react to the pointer (mouse or pen): press and drag.
function wireSlider(slider: HTMLElement, kind: "brightness" | "volume"): void {
  // The newest value set by the hand: brightness never goes under 1 (a black screen is hard to bring back).
  const apply = (clientY: number) => {
    if (!state) return;
    let value = valueAt(slider, clientY);
    if (kind === "brightness") value = Math.max(1, value);
    // Draw at once (no waiting for Rust) and hold Rust's own answers for a moment.
    if (kind === "brightness") state.brightness = value;
    else {
      state.volume = value;
      // Dragging the volume up from muted un-mutes it, like Windows does.
      if (state.muted && value > 0) {
        state.muted = false;
        send("mute", 0);
      }
    }
    holdUntil[kind] = performance.now() + 900;
    paint();
    // Send it to Windows.
    send(kind, value);
  };
  slider.addEventListener("pointerdown", (event) => {
    // Only the main button.
    if (event.button !== 0 || slider.dataset.off === "true") return;
    // Keep getting the pointer even when it leaves the slider.
    slider.setPointerCapture(event.pointerId);
    dragging = kind;
    // No smooth glide of the fill while the hand moves it.
    page.dataset.drag = "true";
    apply(event.clientY);
  });
  slider.addEventListener("pointermove", (event) => {
    if (dragging === kind) apply(event.clientY);
  });
  // End of the drag (let go or the pointer was taken away).
  const stop = () => {
    if (dragging !== kind) return;
    dragging = "";
    delete page.dataset.drag;
    // The drag is over: let Rust's own value win again after a moment.
    holdUntil[kind] = performance.now() + 700;
  };
  slider.addEventListener("pointerup", stop);
  slider.addEventListener("pointercancel", stop);
}

// Flip one tile.
function flip(kind: TileKind): void {
  if (!state) return;
  const current = state;
  // The new value (the opposite of now), drawn at once.
  const next = !tileOn(kind, current);
  if (kind === "wifi") current.wifi = next;
  else if (kind === "bluetooth") current.bluetooth = next;
  else if (kind === "nightLight") current.night_light = next;
  else if (kind === "focus") current.focus = next;
  else current.muted = next;
  paint();
  // Tell Windows; a failure shows "Failed" and the real state comes back from Rust.
  send(kind, next ? 1 : 0, () => {
    note(kind, "Failed");
    void refresh();
  });
  // Ask again soon (radios need a moment to really switch) and once more a bit later.
  window.setTimeout(() => void refresh(), 700);
  window.setTimeout(() => void refresh(), 2200);
}

// The Controls tab.
export const controlsTab: Tab = {
  id: "controls",
  label: "Controls",
  // The icon: two sliders (lines with a round knob each).
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h14M3 14h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="7" cy="6" r="2.3" fill="currentColor"/><circle cx="13" cy="14" r="2.3" fill="currentColor"/></svg>`,
  build: () => {
    page = document.createElement("div");
    page.className = "ct";
    // The tiles' markup, made from the list above.
    const tileHtml = TILES.map((tile) => `<button class="ct-tile" type="button" data-kind="${tile.kind}"><span class="ct-round"></span><span class="ct-txt"><b>${tile.name}</b><small>--</small></span></button>`).join("");
    page.innerHTML = `
      <div class="ct-sliders">
        <div class="ct-slider" data-kind="brightness" data-off="true" aria-label="Brightness"><span class="ct-pct">--</span><div class="ct-fill"></div><i class="ct-ico"></i></div>
        <div class="ct-slider" data-kind="volume" data-off="true" aria-label="Volume"><span class="ct-pct">--</span><div class="ct-fill"></div><i class="ct-ico"></i></div>
      </div>
      <div class="ct-main">
        <div class="ct-tiles">
          ${tileHtml}
          <div class="ct-tile ct-static" data-on="false"><span class="ct-round"></span><span class="ct-txt"><b>Plugged in</b><small>--</small></span></div>
        </div>
        <div class="ct-power" role="group" aria-label="Power mode">
          <button type="button" data-mode="0">Battery</button>
          <button type="button" data-mode="1">Balanced</button>
          <button type="button" data-mode="2">Performance</button>
        </div>
      </div>`;
    // Find the parts, and put the icons in.
    page.querySelectorAll<HTMLElement>(".ct-slider").forEach((slider) => {
      const kind = slider.dataset.kind as "brightness" | "volume";
      sliders.set(kind, slider);
      const icon = slider.querySelector<HTMLElement>(".ct-ico");
      if (icon) icon.innerHTML = kind === "brightness" ? ICONS.sun : ICONS.speaker;
      wireSlider(slider, kind);
    });
    page.querySelectorAll<HTMLButtonElement>("button.ct-tile").forEach((button) => {
      const kind = button.dataset.kind as TileKind;
      tiles.set(kind, button);
      const round = button.querySelector<HTMLElement>(".ct-round");
      if (round) round.innerHTML = { wifi: ICONS.wifi, bluetooth: ICONS.bluetooth, nightLight: ICONS.night, focus: ICONS.focus, mute: ICONS.muted }[kind];
      button.addEventListener("click", () => flip(kind));
    });
    battTile = page.querySelector<HTMLElement>(".ct-static")!;
    powerBar = page.querySelector<HTMLElement>(".ct-power")!;
    powerButtons = Array.from(powerBar.querySelectorAll<HTMLButtonElement>("button"));
    // A power mode button: draw the new mode at once, tell Windows, read again soon.
    powerButtons.forEach((button, index) => {
      button.addEventListener("click", () => {
        if (!state || state.power_mode === null) return;
        state.power_mode = index;
        paint();
        send("powerMode", index, () => void refresh());
        window.setTimeout(() => void refresh(), 700);
      });
    });
    // Volume and brightness changes made somewhere else (keyboard keys, Windows' own panel) move our sliders too.
    void listen<{ level: number; muted: boolean }>("volume-changed", (event) => {
      if (!state || dragging === "volume" || (holdUntil.volume ?? 0) > performance.now()) return;
      state.volume = Math.round(event.payload.level * 100);
      state.muted = event.payload.muted;
      paint();
    }).catch(() => {});
    void listen<{ level: number }>("brightness-changed", (event) => {
      if (!state || dragging === "brightness" || (holdUntil.brightness ?? 0) > performance.now()) return;
      state.brightness = Math.round(event.payload.level * 100);
      paint();
    }).catch(() => {});
    return page;
  },
  setActive: (on) => {
    active = on;
    // Always stop the old timer first.
    window.clearInterval(poller);
    poller = 0;
    if (on) {
      // Read at once, then every 2 seconds (the radios, night light, focus, power mode and battery have no event; this costs nothing while the tab is hidden because the timer is off then).
      void refresh();
      poller = window.setInterval(() => {
        if (active && !dragging) void refresh();
      }, 2000);
    }
  },
};
