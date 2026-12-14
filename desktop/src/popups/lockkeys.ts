// lockkeys.ts: the LOCK KEYS POP-UP. When Caps Lock is pressed, the island grows a little and shows a padlock (closed = on, open = off), the name of the key and the word "On" or "Off". It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.

// Bring in listen: it lets this page hear the messages the Rust side sends (here "lockkey-changed" from lockkeys.rs).
import { listen } from "@tauri-apps/api/event";
// invoke = call a Rust command (here: start the unlock watcher).
import { invoke } from "@tauri-apps/api/core";
// Bring in the activity manager: registerActivity tells it this pop-up exists, showActivity asks it to show the pop-up.
import { registerActivity, showActivity } from "../activities";
// Bring in getSetting: the pop-up reads its settings (on / off, how long) each time it is needed, so a change in the settings window works at once.
import { getSetting } from "../settingsStore";

// The size of the island while the lock key pop-up shows, in pixels. The same as the other pop-ups, so the island does not change size when you switch between them.
const POPUP_SIZE = { width: 272, height: 46 };

// An event older than this (in milliseconds) is thrown away: it would announce a key press that is long over.
const STALE_MS = 8000;

// The name shown on the pop-up.
const KEY_NAME = "Caps Lock";

// The box of this pop-up. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "lockkeys-popup";
// Its content, on a 24 x 24 grid: a padlock (the body, a closed shackle and an open shackle; style.css shows only one of the two shackles), then the key name, then the word On or Off.
box.innerHTML = `
  <svg id="lockkeys-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5.5 11h13v9.5h-13z" />
    <path class="closed" d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
    <path class="open" d="M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2" />
  </svg>
  <span id="lockkeys-name"></span>
  <span id="lockkeys-state"></span>
`;

// The name of the key.
const name = box.querySelector<HTMLElement>("#lockkeys-name")!;
// The word "On" or "Off".
const state = box.querySelector<HTMLElement>("#lockkeys-state")!;

// Tell the manager about this pop-up. priority 10: the user just pressed it with their hand, so it should show at once. waits: false = if something stronger takes the island, this news is dropped (it would be out of date later). ms: the default time on screen; showLockKey replaces it with the setting every time.
registerActivity({ id: "lockkeys", priority: 10, waits: false, ms: 1500, element: box, size: () => POPUP_SIZE });

// Show the pop-up for a Caps Lock press. "at" is when it happened (milliseconds since 1970); it defaults to now, which is what the console test uses.
export function showLockKey(on: boolean, at: number = Date.now()): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("lockKeysEnabled") === "off") return;
  // Drop events that are too old.
  if (Date.now() - at > STALE_MS) return;
  // The key's name.
  name.textContent = KEY_NAME;
  // The word that says what the key is now.
  state.textContent = on ? "On" : "Off";
  // Tell style.css whether the key is on (it picks the closed or open padlock, and dims the sign when off).
  box.dataset.on = String(on);
  // How long it stays on screen: the setting is in seconds, the manager wants milliseconds.
  showActivity("lockkeys", Number(getSetting("lockKeysSeconds")) * 1000);
}

// Show the "Unlocked" pop-up (task 101, step 5c): the screen was just unlocked. It reuses this box with an OPEN padlock (data-on false) and the word "Unlocked", so it needs no extra look.
export function showUnlocked(): void {
  // The setting "off" means: never show this pop-up.
  if (getSetting("lockKeysUnlocked") === "off") return;
  // The words: the name slot says "Unlocked", the state slot stays empty.
  name.textContent = "Unlocked";
  state.textContent = "";
  // An open padlock (style.css shows the open shackle when data-on is false).
  box.dataset.on = "false";
  // Show it for the same time as the Caps Lock pop-up.
  showActivity("lockkeys", Number(getSetting("lockKeysSeconds")) * 1000);
}

// Start listening to the Rust side. main.ts calls this once.
export function initLockKeys(): void {
  // Ask Rust to start watching for an unlock (it starts only once). The ".catch" keeps a plain browser tab from showing an error.
  invoke("lockscreen_watch_unlock").catch(() => {});
  // Rust sends "screen-unlocked" when the screen is unlocked.
  listen("screen-unlocked", () => showUnlocked()).catch(() => {});
  // Rust sends "lockkey-changed" with on and at. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is simply no hook there.
  listen<{ on: boolean; at: number }>("lockkey-changed", (event) => showLockKey(event.payload.on, event.payload.at)).catch(() => {});
}
