// sidepills.ts: the SIDE PILLS. The island shows ONE main activity at a time. Every other running activity that has a small form is shown as a SIDE PILL: a small black pill that sits beside the main pill (the first one on the right, the second on the left, the third on the right again, and so on, as many as there are). Clicking a side pill makes that activity the main one (activities.ts does the switching, this file only draws the pills and tells who was clicked). The pills follow the island while it glides to a new size, and tell the Rust side where they are, so clicks on them are not lost.

// "invoke" calls a Rust function by its name; "listen" waits for a message from Rust.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// What activities.ts gives us for ONE side pill: which activity it is, the small box with its content, and how wide the pill must be.
// height: a taller pill than the usual one (optional). tap: gets the click place (page pixels); it returns true when it handled the click itself (e.g. a mute button), false = the click makes this activity the main one (optional).
export type SidePill = { id: string; element: HTMLElement; width: number; height?: number; tap?: (x: number, y: number) => boolean };

// How tall every side pill is, in pixels.
export const SIDE_HEIGHT = 26;
// The empty space between the main pill and a side pill, in pixels.
const GAP = 8;
// How many frames in a row nothing may move before we stop watching the island (it has landed).
const STILL_FRAMES = 5;

// The layer that holds all side pills (made in initSidePills).
let layer: HTMLElement | null = null;
// The pill boxes that exist now, by the activity's name.
const boxes = new Map<string, HTMLElement>();
// What a click on a pill does when the activity wants its own action (by the activity's name). No entry = the click makes it the main pill.
const taps = new Map<string, (x: number, y: number) => boolean>();
// The order the pills have now: [right one, left one].
let order: string[] = [];
// What to do when a pill is clicked (activities.ts gives us this function).
let onPick: (id: string) => void = () => {};
// When a pill was last clicked (performance.now), so a "side-tap" from Rust is not counted twice.
let lastClickAt = -1000;
// The last rectangle we sent to Rust, as text, so we never send the same one twice.
let lastSent = "";
// True while the watching loop runs, so we never start two.
let watching = false;
// The two SHORTCUT groups (src/shortcuts.ts): small pills with round icon buttons. The left one sits beyond the last left side pill, the right one beyond the last right side pill. null = none. A group counts only while its data-show is "true".
let shortcutLeft: HTMLElement | null = null;
let shortcutRight: HTMLElement | null = null;

// Find the black shape of the island (it is wider than the island box, because of the shoulders). We measure it to know where the main pill is right now.
function shapeRect(): DOMRect | null {
  // Look it up by its place in index.html.
  const path = document.querySelector("#notch-shape path");
  // Not there (the page is still starting): nothing to measure.
  return path ? path.getBoundingClientRect() : null;
}

// Put every pill where it belongs, next to the main pill, and tell Rust where they are. Returns true if something moved.
function layout(): boolean {
  // The main pill's place right now.
  const rect = shapeRect();
  // No island yet: nothing to do.
  if (!rect) return false;
  // The text that describes where everything is now (for the "did anything move" test).
  let text = `${rect.left},${rect.top},${rect.width},${rect.height}`;
  // The pills that are really shown (not the ones that are fading out).
  const shown: HTMLElement[] = [];
  // Where the next pill on each side starts: the right ones line up outward from the main pill's right edge, the left ones from its left edge (so any number of pills fits).
  let rightEdge = rect.right;
  let leftEdge = rect.left;
  // Go through the order: index 0 = first right, index 1 = first left, index 2 = second right, and so on (right, left, right, left ...).
  order.forEach((id, index) => {
    // The pill's box.
    const box = boxes.get(id);
    // A pill without a box cannot be placed.
    if (!box) return;
    // Its width and height (written when it was set; the height is the usual one when the activity asked for none).
    const width = parseFloat(box.dataset.w ?? "0");
    const height = parseFloat(box.dataset.h ?? String(SIDE_HEIGHT));
    // Even index = right side, odd index = left side. A right pill starts after the last right pill's edge; a left pill ends before the last left pill's edge.
    const onRight = index % 2 === 0;
    const left = onRight ? rightEdge + GAP : leftEdge - GAP - width;
    // The next pill on this side goes beyond this one.
    if (onRight) rightEdge = left + width;
    else leftEdge = left;
    // Centre it up and down on the main pill.
    const top = rect.top + (rect.height - height) / 2;
    // Write the place (left and top, not a transform, so the edges stay sharp).
    box.style.left = `${left.toFixed(2)}px`;
    box.style.top = `${top.toFixed(2)}px`;
    // Remember where it is, for the text and for Rust.
    text += `|${left.toFixed(1)},${top.toFixed(1)},${width},${height}`;
    // It counts as shown.
    shown.push(box);
  });
  // The shortcut groups go beyond the last side pill on their side (or right beside the main pill when there are no side pills).
  for (const group of [shortcutRight, shortcutLeft]) {
    // No group, or it is not shown now: skip it.
    if (!group || group.dataset.show !== "true") continue;
    // Its size (written by shortcuts.ts).
    const width = parseFloat(group.dataset.w ?? "0");
    const height = parseFloat(group.dataset.h ?? String(SIDE_HEIGHT));
    // The right group starts after the right edge so far, the left group ends before the left edge so far.
    const onRight = group === shortcutRight;
    const left = onRight ? rightEdge + GAP : leftEdge - GAP - width;
    const top = rect.top + (rect.height - height) / 2;
    group.style.left = `${left.toFixed(2)}px`;
    group.style.top = `${top.toFixed(2)}px`;
    text += `|s${left.toFixed(1)},${top.toFixed(1)},${width},${height}`;
    shown.push(group);
  }
  // The click area for Rust: one rectangle around all shown pills, or an empty one when there are none (or the island is hidden at the top edge).
  // (A touch-hide, task 107, counts as hidden too: the pills are see-through then and must not take clicks.)
  const hidden = document.documentElement.dataset.hidden === "true" || document.documentElement.dataset.touched === "true" || document.documentElement.dataset.away === "true";
  let area = { x: 0, y: 0, width: 0, height: 0 };
  if (shown.length > 0 && !hidden) {
    // The outer edges of all shown pills.
    const rects = shown.map((box) => box.getBoundingClientRect());
    const x1 = Math.min(...rects.map((r) => r.left));
    const y1 = Math.min(...rects.map((r) => r.top));
    const x2 = Math.max(...rects.map((r) => r.right));
    const y2 = Math.max(...rects.map((r) => r.bottom));
    // Everything between the pills too (the main pill is there anyway).
    area = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }
  // Add the click area to the text, so a change of it counts as movement.
  text += `#${area.x},${area.y},${area.width},${area.height}`;
  // Nothing moved since the last time: stop here.
  if (text === lastSent) return false;
  // Remember it.
  lastSent = text;
  // Tell Rust (only in the desktop window; a normal browser has no Rust, and errors are ignored on purpose).
  if ("__TAURI_INTERNALS__" in window) invoke("set_side_rect", area).catch(() => {});
  // Something moved.
  return true;
}

// Watch the island frame by frame while it glides and keep the pills next to it. Stops when nothing moved for a few frames.
function watch(): void {
  // Already watching: do not start a second loop.
  if (watching) return;
  // Mark that the loop runs.
  watching = true;
  // How many frames in a row nothing moved.
  let still = 0;
  // One step of the loop (once per screen frame).
  const step = (): void => {
    // Place the pills; count the still frames.
    still = layout() ? 0 : still + 1;
    // Landed: stop the loop (no work while nothing moves).
    if (still >= STILL_FRAMES) {
      watching = false;
      return;
    }
    // Not landed yet: again on the next frame.
    requestAnimationFrame(step);
  };
  // Start with the next frame.
  requestAnimationFrame(step);
}

// Make a new pill box for an activity.
function makeBox(pill: SidePill): HTMLElement {
  // A box (a div, so the content can be anything).
  const box = document.createElement("div");
  // Its class, so style.css can style it.
  box.className = "side-pill";
  // Remember whose it is.
  box.dataset.id = pill.id;
  // The content the activity made.
  box.append(pill.element);
  // A click on the pill: tell activities.ts which activity was chosen.
  box.addEventListener("click", (event) => {
    // Remember when, so the Rust "side-tap" does not do it twice.
    lastClickAt = performance.now();
    // The activity may handle the click itself (a mute button); if it does not, tell the manager.
    if (!taps.get(pill.id)?.(event.clientX, event.clientY)) onPick(pill.id);
  });
  // Put it in the layer.
  layer?.append(box);
  // Give back the box.
  return box;
}

// The ONE function activities.ts calls to say which side pills should exist now (in order: first = right side, second = left side). An empty list removes them all.
export function setSidePills(pills: SidePill[]): void {
  // Not started yet: ignore.
  if (!layer) return;
  // The names that should exist now.
  const wanted = new Set(pills.map((pill) => pill.id));
  // Pills that are no longer wanted fade out and are removed after the fade.
  for (const [id, box] of [...boxes]) {
    if (wanted.has(id)) continue;
    // Forget it at once (so a new pill with this name gets a new box).
    boxes.delete(id);
    taps.delete(id);
    // Fade out.
    box.classList.remove("in");
    // Give the activity its content back (it may become a side pill again later), then remove the empty box after the fade.
    window.setTimeout(() => box.remove(), 260);
  }
  // Make or update the wanted pills.
  for (const pill of pills) {
    // The box that exists, or a new one.
    let box = boxes.get(pill.id);
    if (!box) {
      // New: make it, then let it fade in on the next frame (so the fade can start).
      box = makeBox(pill);
      boxes.set(pill.id, box);
      const fresh = box;
      requestAnimationFrame(() => fresh.classList.add("in"));
    }
    // Its width (also written as a style, so the pill really has that width).
    box.dataset.w = String(pill.width);
    box.style.width = `${pill.width}px`;
    // Its height: the usual one unless the activity asked for a taller pill (an inline style wins over the 26 px in style.css).
    const height = pill.height ?? SIDE_HEIGHT;
    box.dataset.h = String(height);
    box.style.height = `${height}px`;
    // Its own click action (or none).
    if (pill.tap) taps.set(pill.id, pill.tap);
    else taps.delete(pill.id);
  }
  // The new order.
  order = pills.map((pill) => pill.id);
  // Place them now and keep them placed while the island glides.
  layout();
  watch();
}

// Give the layer the two shortcut groups (src/shortcuts.ts calls this once). They are put in the same layer, so they follow the island while it glides.
export function setShortcutBoxes(left: HTMLElement | null, right: HTMLElement | null): void {
  // Remember them and put them into the layer.
  shortcutLeft = left;
  shortcutRight = right;
  if (left) layer?.append(left);
  if (right) layer?.append(right);
}

// Place everything again now (shortcuts.ts calls this after it shows or hides a group, or changes its size).
export function refreshSidePills(): void {
  layout();
  watch();
}

// Start the side pills: make the layer, listen for the island moving, and for taps that Rust saw. activities.ts calls this once and gives the function that switches the main activity.
export function initSidePills(pick: (id: string) => void): void {
  // The function to call on a click.
  onPick = pick;
  // The layer: one box over the whole window that takes no clicks itself (only the pills do).
  layer = document.createElement("div");
  layer.id = "side-layer";
  // It lives inside #app, next to the island.
  (document.querySelector("#app") ?? document.body).append(layer);
  // Watch the island whenever it starts a glide, changes mode or look, or the window changes size.
  document.querySelector("#notch")?.addEventListener("transitionrun", watch);
  window.addEventListener("notch-mode-changed", watch);
  window.addEventListener("notch-reshaped", watch);
  window.addEventListener("resize", watch);
  // Rust says "side-tap" when a press on a side pill did not reach the page (the window was still ignoring clicks). The payload is the cursor place in page pixels.
  if ("__TAURI_INTERNALS__" in window) {
    listen<[number, number]>("side-tap", (event) => {
      // The page's own click arrived a moment ago: nothing to do.
      if (performance.now() - lastClickAt < 300) return;
      // The place of the tap.
      const [x, y] = event.payload;
      // Find the pill under that place.
      for (const [id, box] of boxes) {
        const r = box.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          // Treat it as a click (the pill's own action when it has one).
          lastClickAt = performance.now();
          if (!taps.get(id)?.(x, y)) onPick(id);
          return;
        }
      }
    }).catch(() => {});
  }
}
