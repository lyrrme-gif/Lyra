// volume.ts: the VOLUME POP-UP. When the speaker volume or the mute switch changes, the island grows a little and shows a simple speaker icon, a thin line that fills with the level, and the number. Nothing animates except the line. It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends (here "volume-changed" from volume.rs).
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings (on / off, how long) each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while the volume pop-up shows, in pixels. Wide enough for the icon, the line and the number.
const POPUP_SIZE = { width: 272, height: 46 };

// An event older than this (in milliseconds) is thrown away: it would show an out-of-date volume (for example after the PC woke from sleep).
const STALE_MS = 8000;

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "volume-popup";
// Its content, on a 24 x 24 grid: the speaker body, two sound waves and a cross for mute (style.css shows the waves or the cross). Then the line (a track with a fill inside) and the number.
box.innerHTML = `
  <svg id="volume-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path class="speaker" d="M3.4 9.6h2.9l5.1-4.1v13l-5.1-4.1H3.4z" />
    <path class="wave" d="M15.4 9.2a4.2 4.2 0 0 1 0 5.6" />
    <path class="wave" d="M18.4 6.4a8.2 8.2 0 0 1 0 11.2" />
    <path class="cross" d="M15 9.6l5.4 4.8M20.4 9.6L15 14.4" />
  </svg>
  <div class="line" id="volume-line"><div class="line-fill" id="volume-fill"></div></div>
  <span id="volume-number"></span>
`;

// The bright part of the line (its width shows the volume).
const fill = box.querySelector<HTMLElement>("#volume-fill")!;
// The number next to the line.
const number = box.querySelector<HTMLElement>("#volume-number")!;

// Tell the manager about this pop-up. priority 10: the user just did this with their hands, so it should show at once. waits: false = if something stronger takes the island, the volume line is dropped (it would be out of date later). ms: the default time on screen; showVolume replaces it with the setting every time.
registerActivity({ id: "volume", priority: 10, waits: false, ms: 1500, element: box, size: () => POPUP_SIZE });

// Show the pop-up for a volume level (0 to 1). "at" is when the change happened (milliseconds since 1970); it defaults to now, which is what the console test uses.
export function showVolume(level: number, muted: boolean, at: number = Date.now()): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("volumeEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - at > STALE_MS) return;
  // A muted speaker shows an empty line (Windows keeps the real volume).
  const shown = muted ? 0 : Math.min(1, Math.max(0, level));
  // The width of the line's bright part, as a percent of the whole line.
  fill.style.width = `${shown * 100}%`;
  // The number: rounded percent, or the word "mute".
  number.textContent = muted ? "mute" : String(Math.round(shown * 100));
  // Tell style.css whether the speaker is muted (it swaps the waves for a cross).
  box.dataset.muted = String(muted);
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("volume", Number(getSetting("volumeSeconds")) * 1000);
}

// Start listening to the Rust side. main.ts calls this once.
export function initVolume(): void {
  // Rust sends "volume-changed" with level, muted and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is simply no speaker there.
  listen<{ level: number; muted: boolean; at: number }>("volume-changed", (event) => showVolume(event.payload.level, event.payload.muted, event.payload.at)).catch(() => {});
}
