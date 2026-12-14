// batterywidget.ts: the BATTERY WIDGET of the Home tab: one row for "This PC" and one row for every Bluetooth device that is connected right now and reports a battery (headphones, mouse, controller). Each row has the name, the percent and a bar. The PC's numbers come from the browser's Battery API (the same one the idle pill uses); the Bluetooth numbers come from Rust (btbattery.rs, command bluetooth_batteries). The look is in batterywidget.css.

// The two Tauri helpers: "invoke" calls a Rust command, "listen" hears a message from Rust.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
// The type every Home widget has.
import type { Widget } from "./widgets";

// What we read from the browser's battery object.
type Battery = EventTarget & { level: number; charging: boolean };
// One Bluetooth device as Rust sends it.
type Device = { name: string; percent: number };

// How many pixels one row needs (name line + bar), and the space between two rows. Used to know how many rows fit in the tile.
const ROW_HEIGHT = 30;
const ROW_GAP = 8;
// How often the Bluetooth numbers are read again while the widget is on screen (milliseconds). Headphones only report a new number now and then, so this is plenty.
const REFRESH_MS = 20000;

// The box (undefined until built).
let box: HTMLElement | undefined;
// The battery of this PC, once the browser handed it over (null = this PC has none or cannot say).
let battery: Battery | null = null;
// The connected Bluetooth devices with a battery number (empty = none, or we could not ask).
let devices: Device[] = [];
// The tile's height at the last size change (0 = it was hidden, for example on another tab).
let lastHeight = 0;

// Write a text safely into HTML (device names come from outside).
function esc(text: string): string {
  // Replace the four characters that could be taken for HTML.
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// One row as HTML: the name, the percent and the bar. "state" colours the bar (normal / charging / low).
function rowHtml(name: string, percent: number | null, state: string, note: string): string {
  // The percent text ("--" when unknown).
  const text = percent === null ? "--" : `${percent}%`;
  // The note under the row (only the big size shows it).
  const noteHtml = note ? `<div class="wbt-state">${esc(note)}</div>` : "";
  // The whole row.
  return `<div class="wbt-row" data-state="${state}"><div class="wbt-line"><span class="wbt-name">${esc(name)}</span><span class="wbt-pct">${text}</span></div><div class="wbt-bar"><b class="wbt-fill" style="width:${percent ?? 0}%"></b></div>${noteHtml}</div>`;
}

// Write everything into the box.
function paint(): void {
  // Not built yet.
  if (!box) return;
  // The PC's whole percent, or nothing known.
  const percent = battery ? Math.round(battery.level * 100) : null;
  // The PC's colour state: green while charging, red when low.
  const pcState = battery?.charging ? "charging" : percent !== null && percent <= 20 ? "low" : "normal";
  // The PC's note (shown in the big size when it is the only row).
  const pcNote = !battery ? "No battery info" : battery.charging ? (percent === 100 ? "Plugged in" : "Charging") : "On battery";
  // All rows we would like to show: the PC first, then every device.
  const rows: string[] = [rowHtml("This PC", percent, pcState, pcNote)];
  // One row per Bluetooth device (red when low, never "charging": Windows does not tell us).
  for (const device of devices) {
    rows.push(rowHtml(device.name, device.percent, device.percent <= 20 ? "low" : "normal", "Bluetooth"));
  }
  // How many rows fit in the tile's height (the tile has 8 pixels of room at the top and the bottom). At least one.
  const room = box.clientHeight - 16;
  const fit = room > 0 ? Math.max(1, Math.floor((room + ROW_GAP) / (ROW_HEIGHT + ROW_GAP))) : rows.length;
  // The look depends on how many rows are shown: one row = big numbers, several = compact.
  const shown = Math.min(rows.length, fit);
  box.dataset.count = String(shown);
  // Put the rows that fit into the box.
  box.innerHTML = rows.slice(0, shown).join("");
}

// Ask Rust for the connected Bluetooth devices and their batteries, then redraw.
function refreshDevices(): void {
  // Outside the desktop window (a plain browser) there is no Rust: only the PC row.
  if (!("__TAURI_INTERNALS__" in window)) return;
  // Call the Rust command; on any error keep what we had.
  invoke<Device[]>("bluetooth_batteries").then((found) => {
    // Remember the new list and redraw.
    devices = Array.isArray(found) ? found : [];
    paint();
  }).catch(() => {
    // Rust could not tell: leave the old list.
  });
}

// Ask the browser for the PC battery and follow its changes.
function watchPc(): void {
  const get = (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery;
  // No such thing here: the row says so.
  if (!get) return;
  get.call(navigator).then((found) => {
    battery = found;
    found.addEventListener("levelchange", paint);
    found.addEventListener("chargingchange", paint);
    paint();
  }).catch(() => {
    // Refused: keep "No battery info".
  });
}

// Start everything that keeps the widget up to date.
function start(element: HTMLElement): void {
  // The PC battery.
  watchPc();
  // The Bluetooth numbers, right now.
  refreshDevices();
  // And again every 20 seconds, but only while the widget can be seen (a hidden tab has no height).
  window.setInterval(() => {
    if (element.clientHeight > 0) refreshDevices();
  }, REFRESH_MS);
  // Redraw when the tile changes size (more or fewer rows fit); when it becomes visible again, read the devices at once.
  new ResizeObserver(() => {
    // The tile's height now.
    const height = element.clientHeight;
    // It was hidden and is shown again: read the devices.
    if (lastHeight === 0 && height > 0) refreshDevices();
    lastHeight = height;
    // Re-fit the rows.
    paint();
  }).observe(element);
  // A Bluetooth device connected or disconnected: ask again a moment later (the number arrives a little after the connection).
  if ("__TAURI_INTERNALS__" in window) {
    listen("bluetooth-changed", () => {
      // The devices change at once on a disconnect; on a connect the battery may come seconds later, so ask twice.
      window.setTimeout(refreshDevices, 1500);
      window.setTimeout(refreshDevices, 8000);
    }).catch(() => {
      // No Rust: nothing to hear.
    });
  }
}

// The widget.
export const batteryWidget: Widget = {
  // The name for the code (saved in the layout).
  id: "battery",
  // The name people read.
  label: "Battery",
  // Small = percent and bar, medium = with the name, big = more room.
  sizes: [
    { id: "small", cols: 1, rows: 1 },
    { id: "medium", cols: 2, rows: 1 },
    { id: "big", cols: 2, rows: 2 },
  ],
  // From one cell to 3 x 2 cells.
  limits: { minCols: 1, minRows: 1, maxCols: 3, maxRows: 2 },
  // Builds the box once.
  build: () => {
    box = document.createElement("div");
    box.className = "wbt";
    // The first picture: only the PC row (the rows are rebuilt by paint()).
    paint();
    // Start the watching (the observer redraws as soon as the box has a size).
    start(box);
    return box;
  },
};
