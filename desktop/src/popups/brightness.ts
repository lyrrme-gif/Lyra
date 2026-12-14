// brightness.ts: the BRIGHTNESS POP-UP. When the screen brightness changes, the island grows a little and shows a simple sun icon, a thin line that fills with the level, and the number. Nothing animates except the line. It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends (here "brightness-changed" from brightness.rs).
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings (on / off, how long) each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while the brightness pop-up shows, in pixels. The same as the volume pop-up, so the island does not change size when you switch between the two.
const POPUP_SIZE = { width: 272, height: 46 };

// An event older than this (in milliseconds) is thrown away: it would show an out-of-date brightness (for example after the PC woke from sleep).
const STALE_MS = 8000;

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "brightness-popup";
// Its content, on a 24 x 24 grid: a sun (a circle in the middle and 8 short rays around it), then the line (a track with a fill inside) and the number.
box.innerHTML = `
  <svg id="brightness-icon" viewBox="0 0 24 24" aria-hidden="true">
    <circle class="sun" cx="12" cy="12" r="4.4" />
    <path d="M12 2.6v2.4M12 19v2.4M2.6 12H5M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7" />
  </svg>
  <div class="line" id="brightness-line"><div class="line-fill" id="brightness-fill"></div></div>
  <span id="brightness-number"></span>
`;

// The bright part of the line (its width shows the brightness).
const fill = box.querySelector<HTMLElement>("#brightness-fill")!;
// The number next to the line.
const number = box.querySelector<HTMLElement>("#brightness-number")!;

// Tell the manager about this pop-up. priority 10: the user just did this with their hands, so it should show at once (same as volume). waits: false = if something stronger takes the island, the brightness line is dropped (it would be out of date later). ms: the default time on screen; showBrightness replaces it with the setting every time.
registerActivity({ id: "brightness", priority: 10, waits: false, ms: 1500, element: box, size: () => POPUP_SIZE });

// Show the pop-up for a brightness level (0 to 1). "at" is when the change happened (milliseconds since 1970); it defaults to now, which is what the console test uses.
export function showBrightness(level: number, at: number = Date.now()): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("brightnessEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - at > STALE_MS) return;
  // The level kept between 0 and 1.
  const clean = Math.min(1, Math.max(0, level));
  // The width of the line's bright part, as a percent of the whole line.
  fill.style.width = `${clean * 100}%`;
  // The number: rounded percent.
  number.textContent = String(Math.round(clean * 100));
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("brightness", Number(getSetting("brightnessSeconds")) * 1000);
}

// Start listening to the Rust side. main.ts calls this once.
export function initBrightness(): void {
  // Rust sends "brightness-changed" with level and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is simply no screen to watch there.
  listen<{ level: number; at: number }>("brightness-changed", (event) => showBrightness(event.payload.level, event.payload.at)).catch(() => {});
}
