// wifi.ts: the WI-FI POP-UP. When the PC connects to a Wi-Fi network or loses it, the island grows a little and shows the Wi-Fi sign, the network's name and the word "Connected" or "Disconnected". It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up. The data comes from wifi.rs (Rust), event "wifi-state".

// Bring in listen: it lets this page hear the messages the Rust side sends (here "wifi-state" from wifi.rs).
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while the Wi-Fi pop-up shows, in pixels. The same as the volume, Bluetooth and power pop-ups, so the island does not change size when you switch between them.
const POPUP_SIZE = { width: 272, height: 46 };

// An event older than this (in milliseconds) is thrown away: it would announce something that is long over (for example after the PC woke from sleep).
const STALE_MS = 8000;

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so wifi.css can style it.
box.id = "wifi-popup";
// Its content, on a 24 x 24 grid: the Wi-Fi sign (a dot and three curved lines), then the network name, then the word that says what happened.
box.innerHTML = `
  <svg id="wifi-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M2.5 9.2a14 14 0 0 1 19 0" />
    <path d="M5.8 12.8a9.2 9.2 0 0 1 12.4 0" />
    <path d="M9 16.2a4.6 4.6 0 0 1 6 0" />
    <circle cx="12" cy="19.4" r="1.1" />
  </svg>
  <span id="wifi-name"></span>
  <span id="wifi-state"></span>
`;

// The network's name.
const nameEl = box.querySelector<HTMLElement>("#wifi-name")!;
// The word "Connected" or "Disconnected".
const stateEl = box.querySelector<HTMLElement>("#wifi-state")!;

// Tell the manager about this pop-up. priority 10: it is a thing that just happened right now, like Bluetooth. waits: false = if something stronger takes the island, this news is dropped (it would be out of date later). ms: the default time on screen; showWifi replaces it with the setting every time.
registerActivity({ id: "wifi", priority: 10, waits: false, ms: 2500, element: box, size: () => POPUP_SIZE });

// Show the pop-up. "at" is when it happened (milliseconds since 1970); it defaults to now, which is what the console test uses.
export function showWifi(networkName: string, connected: boolean, at: number = Date.now()): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("wifiPillEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - at > STALE_MS) return;
  // A network without a name still gets a pop-up, with a plain word.
  nameEl.textContent = networkName.trim() === "" ? "Wi-Fi" : networkName;
  // The word that says what happened.
  stateEl.textContent = connected ? "Connected" : "Disconnected";
  // Tell wifi.css whether we are connected (it makes the sign green when yes and soft red with a slash when not).
  box.dataset.connected = String(connected);
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("wifi", Number(getSetting("wifiSeconds")) * 1000);
}

// Start listening to the Rust side. main.ts calls this once.
export function initWifi(): void {
  // Rust sends "wifi-state" with connected, name and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is simply no Wi-Fi news there.
  listen<{ connected: boolean; name: string; at: number }>("wifi-state", (event) => showWifi(event.payload.name, event.payload.connected, event.payload.at)).catch(() => {});
}
