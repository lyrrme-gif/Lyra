// clickthrough.ts: tells the Rust side where the island is, so Rust can let clicks pass through every other part of the transparent window (Phase 8).

// "invoke" calls a command (a Rust function) by its name. It comes from the Tauri package we installed with npm.
import { invoke } from "@tauri-apps/api/core";

// How many frames in a row the island must stay the same before we stop watching it (the island has landed).
const STILL_FRAMES = 5;

// The last rectangle we sent, as text, so we never send the same one twice. Empty = nothing sent yet.
let lastSent = "";

// The same for the dock rectangle: the last one we sent, as text, so we never send it twice.
let lastDockSent = "";

// Send the island's rectangle to Rust, but only if it changed. Returns true if something new was sent.
function report(island: HTMLElement): boolean {
  // Ask the browser where the island is right now: distances in CSS pixels from the top-left corner of the window. We measure the black SHAPE (it is wider than the island box, because of the shoulders), so clicks on the shoulders count as "on the island". If the shape is not there, we measure the island box itself. While the island is AWAY (task 106, slid out of the screen) it takes no clicks at all, so we report an empty rectangle.
  const box = document.documentElement.dataset.away === "true" || document.documentElement.dataset.touched === "true" ? { left: 0, top: 0, width: 0, height: 0 } : (document.querySelector("#notch-shape path") ?? island).getBoundingClientRect();
  // Turn the four numbers into one short text, so comparing with the last one is easy.
  const text = `${box.left},${box.top},${box.width},${box.height}`;
  // Same as last time: nothing to tell Rust, so stop here.
  if (text === lastSent) return false;
  // Remember it as the newest one.
  lastSent = text;
  // Call the Rust command "set_island_rect" with the four numbers. The names must match the ones in main.rs. We ignore errors (the catch) so a missing Rust side never breaks the island.
  invoke("set_island_rect", { x: box.left, y: box.top, width: box.width, height: box.height }).catch(() => {});
  // Tell the caller that the island has moved.
  return true;
}

// Send the dock's rectangle to Rust, but only if it changed. The dock only takes clicks while the island is open, so in any other mode we report an empty rectangle (0 x 0). Returns true if something new was sent.
function reportDock(island: HTMLElement): boolean {
  // Find the dock box. If this page has none, there is nothing to report.
  const dock = document.querySelector<HTMLElement>("#dock");
  // No dock: nothing was sent.
  if (!dock) return false;
  // Open island and dock not switched off: ask the browser where the dock is right now (CSS pixels from the top-left of the window, including its small slide and growth). Any other case (island not open, or the dock is off in the settings: tabs.ts writes data-dock="off" on the page's top element): an empty rectangle, so the dock takes no clicks.
  const box = island.dataset.mode === "open" && (document.documentElement.dataset.dock !== "off" || document.documentElement.dataset.homeEdit === "on") ? dock.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
  // Turn the four numbers into one short text, so comparing with the last one is easy.
  const text = `${box.left},${box.top},${box.width},${box.height}`;
  // Same as last time: nothing to tell Rust.
  if (text === lastDockSent) return false;
  // Remember it as the newest one.
  lastDockSent = text;
  // Call the Rust command "set_dock_rect" (see main.rs) with the four numbers. Errors are ignored, like for the island.
  invoke("set_dock_rect", { x: box.left, y: box.top, width: box.width, height: box.height }).catch(() => {});
  // Tell the caller that the dock has moved.
  return true;
}

// Start reporting the island's place to Rust. main.ts calls this once, with the island's box.
export function initClickThrough(island: HTMLElement): void {
  // Outside the desktop window (for example in a normal browser tab) there is no Rust to talk to, so do nothing at all.
  if (!("__TAURI_INTERNALS__" in window)) return;

  // True while the watching loop below is running, so we never start two of them.
  let watching = false;

  // Watch the island frame by frame while it glides, and stop when it has stayed still for a few frames.
  const watch = (): void => {
    // Already watching: do not start a second loop.
    if (watching) return;
    // Mark that the loop is running.
    watching = true;
    // How many frames in a row the island has not moved.
    let still = 0;
    // One step of the loop: runs once per screen frame.
    const step = (): void => {
      // Report both rectangles (both calls are always made).
      const islandMoved = report(island);
      const dockMoved = reportDock(island);
      // If the island or the dock moved, start counting again from 0, otherwise count one more still frame.
      still = islandMoved || dockMoved ? 0 : still + 1;
      // Enough still frames: the island has landed, so stop the loop (no work while nothing moves).
      if (still >= STILL_FRAMES) {
        // Mark that the loop is not running any more.
        watching = false;
        // Leave the function without asking for another frame.
        return;
      }
      // Not landed yet: run this step again on the next frame.
      requestAnimationFrame(step);
    };
    // Run the first step on the next frame.
    requestAnimationFrame(step);
  };

  // Send the starting rectangle right away, so the island takes clicks from the first moment.
  report(island);
  // The dock too (empty at the start, because the island starts closed).
  reportDock(island);
  // Whenever a size change (a glide) starts, watch the island until it lands.
  island.addEventListener("transitionrun", watch);
  // Also watch when the window itself changes size, in case the island is moved by the layout.
  window.addEventListener("resize", watch);
  // Also watch when notch.ts says the look changed (attached / floating): that switch does not glide, so no "transitionrun" would tell us.
  window.addEventListener("notch-reshaped", watch);
  // Also watch when the dock slides or grows in or out (its own transitions).
  document.querySelector("#dock")?.addEventListener("transitionrun", watch);
  // Also watch when the island changes mode (open / closed ...), because that decides whether the dock takes clicks.
  window.addEventListener("notch-mode-changed", watch);
}
