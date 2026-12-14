// bluetooth.ts: the BLUETOOTH POP-UP. When a paired Bluetooth device connects or disconnects, the island grows a little and shows the Bluetooth sign, the device's name and the word "Connected" or "Disconnected". No battery, on purpose. It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends (here "bluetooth-changed" from bluetooth.rs).
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings (on / off, how long) each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while the Bluetooth pop-up shows, in pixels. The same as the volume and brightness pop-ups, so the island does not change size when you switch between them.
const POPUP_SIZE = { width: 272, height: 46 };

// An event older than this (in milliseconds) is thrown away: it would announce something that is long over (for example after the PC woke from sleep).
const STALE_MS = 8000;

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "bluetooth-popup";
// Its content, on a 24 x 24 grid: the Bluetooth sign (one line that folds into two arrowheads), then the device name, then the word that says what happened.
box.innerHTML = `
  <svg id="bluetooth-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9" />
  </svg>
  <span id="bluetooth-name"></span>
  <span id="bluetooth-state"></span>
`;

// The device's name.
const name = box.querySelector<HTMLElement>("#bluetooth-name")!;
// The word "Connected" or "Disconnected".
const state = box.querySelector<HTMLElement>("#bluetooth-state")!;

// Tell the manager about this pop-up. priority 10: it is a thing that just happened right now, like the volume. waits: false = if something stronger takes the island, this news is dropped (it would be out of date later). ms: the default time on screen; showBluetooth replaces it with the setting every time.
registerActivity({ id: "bluetooth", priority: 10, waits: false, ms: 2500, element: box, size: () => POPUP_SIZE });

// Show the pop-up for one device. "at" is when it happened (milliseconds since 1970); it defaults to now, which is what the console test uses.
export function showBluetooth(deviceName: string, connected: boolean, at: number = Date.now()): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("bluetoothEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - at > STALE_MS) return;
  // A device without a name still gets a pop-up, with a plain word.
  name.textContent = deviceName.trim() === "" ? "Bluetooth device" : deviceName;
  // The word that says what happened.
  state.textContent = connected ? "Connected" : "Disconnected";
  // Tell style.css whether the device is connected (it dims the sign and makes the word soft red when it is not).
  box.dataset.connected = String(connected);
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("bluetooth", Number(getSetting("bluetoothSeconds")) * 1000);
}

// Start listening to the Rust side. main.ts calls this once.
export function initBluetooth(): void {
  // Rust sends "bluetooth-changed" with name, connected and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is simply no Bluetooth there.
  listen<{ name: string; connected: boolean; at: number }>("bluetooth-changed", (event) => showBluetooth(event.payload.name, event.payload.connected, event.payload.at)).catch(() => {});
}
