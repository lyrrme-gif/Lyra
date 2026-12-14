// Bring in the state (the remembered mode and look) and the Mode and Look types from state.ts.
import { state, type Mode, type Look } from "./state";

// The smallest width or height we accept in setSize, in pixels. Smaller than this is not a useful island.
const MIN_SIZE = 10;

// How long the island stays closed and untouched before it shrinks to the mini pill, in milliseconds. 3 minutes for now (it becomes a setting, see SETTINGS.md).
let idleDelayMs = 3 * 60 * 1000;

// The browser's number for the waiting idle timer, so we can cancel it. undefined = no timer is waiting.
let idleTimer: number | undefined;

// How long the OPEN island stays open by itself before it closes, in milliseconds. 0 = never (only a click closes it). Set by the "Close automatically after" setting (setAutoClose below).
let autoCloseMs = 0;

// The browser's number for the waiting auto-close timer, so we can cancel it. undefined = no timer is waiting.
let closeTimer: number | undefined;

// What the island becomes when the idle time is over: "mini" (the tiny pill) or "hidden" (slid away). Set by the "Idle look" setting (setIdleLook below).
let idleLook: "mini" | "hidden" = "mini";

// How long the cursor must rest on the top edge of the screen (in the middle) to bring a hidden island back, in milliseconds.
let wakeDwellMs = 600;

// The browser's number for the waiting wake timer, so we can cancel it. undefined = no timer is waiting.
let wakeTimer: number | undefined;

// A size in pixels: how wide, how tall, how round the bottom corners are, and how big the shoulders are (how far the flat top flares out on each side).
type Size = { width: number; height: number; radius: number; shoulder: number };

// The island's box. It is filled in initNotch. Before that it is null (= not ready yet).
let island: HTMLElement | null = null;

// The size of the pop-up that is on the island right now (a volume bar, a notification ...), or null when there is none. activities.ts writes it with setActivitySize. While it is not null, a closed, mini or hidden island takes this size instead of its own.
let activitySize: { width: number; height: number } | null = null;

// The width the CLOSED pill must have to hold what is on it (clock, date, battery, weather), in pixels, or null = not known yet (then the start width from style.css is used). idle.ts writes it with setClosedAutoWidth.
let closedAutoWidth: number | null = null;

// The path of the black shape picture (see index.html). It is filled in initNotch. Before that it is null.
let shape: SVGPathElement | null = null;

// Read a size variable from style.css (for example "--notch-w") and turn its text ("200px") into a number (200).
function cssPx(name: string): number {
  // Ask the browser for the final value of the variable on the page root, then cut the "px" off.
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
}

// Work out the size the island must have in a mode, from the CSS variables. This is the ONE place that knows how a mode becomes a size, so any size from setSize works.
function sizeOf(mode: Mode): Size {
  // A pop-up is showing and the island is not open: the island takes the pop-up's size, whatever small mode it is in (closed, mini or hidden). The corners are half of the smaller side (a pill) and the shoulders are the closed ones.
  if (activitySize && mode !== "open") {
    // The pop-up's width and height.
    const { width, height } = activitySize;
    // Give back the pop-up's size with pill corners.
    return { width, height, radius: Math.min(width, height) / 2, shoulder: cssPx("--notch-shoulder") };
  }
  // The open island: its own width, height and corner variables.
  if (mode === "open") {
    // The open width (plus the extra width a tab asked for, 0 normally) and the open height.
    const width = cssPx("--notch-open-w") + cssPx("--notch-open-extra");
    // The open height plus the extra height a tab asked for (0 normally).
    const height = cssPx("--notch-open-h") + cssPx("--notch-open-extra-h");
    // The corner from the variable, but never bigger than half of the width or half of the height (that would be more round than a circle can be).
    return { width, height, radius: Math.min(cssPx("--notch-open-r"), width / 2, height / 2), shoulder: cssPx("--notch-open-shoulder") };
  }
  // The mini pill: its own width and height variables. A hidden island keeps this same small size while it is away.
  if (mode === "mini" || mode === "hidden") {
    // The mini width and height.
    const miniWidth = cssPx("--notch-mini-w");
    const miniHeight = cssPx("--notch-mini-h");
    // The corner is half of the smaller side, so the ends are half circles (a small pill).
    return { width: miniWidth, height: miniHeight, radius: Math.min(miniWidth, miniHeight) / 2, shoulder: cssPx("--notch-mini-shoulder") };
  }
  // The closed pill: its width (the width its content needs when idle.ts has measured it, else the start width) and its height.
  const width = closedAutoWidth ?? cssPx("--notch-w");
  const height = cssPx("--notch-h");
  // The closed corner is half of the smaller side, so the short ends are half circles (a pill).
  return { width, height, radius: Math.min(width, height) / 2, shoulder: cssPx("--notch-shoulder") };
}

// Turn a size into the drawing commands of the attached notch shape. The shape is drawn left and right of x = 0 (the middle line of the window) and starts at y = 0 (the top of the island). Every size gives the SAME list of commands with other numbers, which is what lets the browser glide from one shape to another.
function attachedPath(size: Size): string {
  // Half of the body width: how far the straight sides are from the middle line.
  const half = size.width / 2;
  // The shoulder size (called s to keep the commands short).
  const s = size.shoulder;
  // The bottom corner radius, but never so big that the straight side would have to run upwards (it must fit under the shoulder).
  const r = Math.min(size.radius, size.height - s);
  // The commands, in this order: M = start at the top-left tip of the left shoulder. H = straight line right along the flat top to the right tip. A = a quarter circle (the right shoulder) curving in and down to the body side. V = straight down the right side. A = the bottom-right rounded corner. H = straight left along the bottom. A = the bottom-left rounded corner. V = straight up the left side. A = the left shoulder, curving out and up back to the start. Z = close the shape.
  return `M${-half - s},0 H${half + s} A${s} ${s} 0 0 0 ${half},${s} V${size.height - r} A${r} ${r} 0 0 1 ${half - r},${size.height} H${-half + r} A${r} ${r} 0 0 1 ${-half},${size.height - r} V${s} A${s} ${s} 0 0 0 ${-half - s},0 Z`;
}

// Turn a size into the drawing commands of the FLOATING pill: a plain rounded rectangle, all four corners round, no shoulders. It is drawn left and right of x = 0 like the attached one, and every size gives the SAME list of commands with other numbers, so it glides between sizes too.
function floatingPath(size: Size): string {
  // Half of the width: how far the straight sides are from the middle line.
  const half = size.width / 2;
  // The corner radius, never bigger than half of the width or half of the height (more round than a circle is impossible).
  const r = Math.min(size.radius, half, size.height / 2);
  // The commands: M = start at the end of the top-left corner. H = straight right along the top. A = top-right corner (a quarter circle). V = straight down the right side. A = bottom-right corner. H = straight left along the bottom. A = bottom-left corner. V = straight up the left side. A = top-left corner back to the start. Z = close the shape.
  return `M${-half + r},0 H${half - r} A${r} ${r} 0 0 1 ${half},${r} V${size.height - r} A${r} ${r} 0 0 1 ${half - r},${size.height} H${-half + r} A${r} ${r} 0 0 1 ${-half},${size.height - r} V${r} A${r} ${r} 0 0 1 ${-half + r},0 Z`;
}

// Pick the drawing commands for the current look: the notch with shoulders when attached, the plain rounded pill when floating.
function shapeFor(size: Size): string {
  // Floating = the pill, anything else (attached) = the notch with shoulders.
  return state.look === "floating" ? floatingPath(size) : attachedPath(size);
}

// Write the size of a mode onto the island. The CSS rule "transition" in style.css makes the browser glide to it by itself, along the speed curve.
function moveTo(mode: Mode): void {
  // If initNotch has not run yet there is nothing to move, so stop here.
  if (!island) return;
  // The size we want.
  const size = sizeOf(mode);
  // Write the three numbers. The browser animates from the old size to these.
  island.style.width = `${size.width}px`;
  island.style.height = `${size.height}px`;
  // Attached: round only the two bottom corners (the top stays flat, the shoulders come from the shape). Floating: round all four corners. Order: top-left, top-right, bottom-right, bottom-left.
  const top = state.look === "floating" ? size.radius : 0;
  // Write the four corners.
  island.style.borderRadius = `${top}px ${top}px ${size.radius}px ${size.radius}px`;
  // Write the shape's drawing commands. The CSS "transition: d" in style.css makes the black shape glide to them, together with the box above.
  // Tell the CSS how tall the island is now, so a hidden island knows how far to slide up (it leaves a thin line showing).
  document.documentElement.style.setProperty("--notch-cur-h", size.height + "px");
  shape?.style.setProperty("d", `path("${shapeFor(size)}")`);
}

// The ONE function that makes the screen match a mode. Nothing else is allowed to change how the island looks.
function applyMode(mode: Mode): void {
  // If initNotch has not run yet there is no island, so stop here.
  if (!island) return;
  // Write the mode into the box's "data-mode" attribute. The size does not use it, but it is handy for CSS later (for example to show the tab content only when open).
  island.dataset.mode = mode;
  // Write the look on the page root as "data-look". style.css reads it to set the gap from the top (0 when attached, the normal gap when floating).
  document.documentElement.dataset.look = state.look;
  // Write whether the island is hidden on the page root as "data-hidden". style.css reads it to slide the island up out of the screen. A pop-up brings a hidden island back for as long as it shows, so it counts as not hidden then.
  document.documentElement.dataset.hidden = String(mode === "hidden" && !activitySize);
  // Leaving the hidden mode ends the peek too.
  if (mode !== "hidden") document.documentElement.dataset.peek = "false";
  // Start gliding to this mode's size.
  moveTo(mode);
}

// Is the cursor on the open island (or on the dock under it)? Used so the auto-close never closes it under the cursor.
function cursorOnIsland(): boolean {
  // The island box and the dock under it each answer ":hover" (true while the cursor is on them or on something inside them).
  return Boolean(island?.matches(":hover") || document.querySelector("#dock")?.matches(":hover"));
}

// (Re)start the auto-close timer. First cancel the old one. Then, only if the island is OPEN, the setting is not 0 and the cursor is off the island, wait autoCloseMs and close it.
function restartCloseTimer(): void {
  // Cancel the timer that is waiting (if none is waiting this does nothing).
  window.clearTimeout(closeTimer);
  // Forget the old timer number.
  closeTimer = undefined;
  // Only an open island closes by itself, and only when the setting is on (not 0).
  if (state.mode !== "open" || autoCloseMs <= 0) return;
  // While the cursor is on the island the count does not run; it starts when the cursor leaves (the mouseleave listener in initNotch calls this function again).
  if (cursorOnIsland()) return;
  closeTimer = window.setTimeout(() => {
    // The timer is spent.
    closeTimer = undefined;
    // Someone may have closed it meanwhile.
    if (state.mode !== "open") return;
    // The cursor came back, or something in the island is being typed in (a text box has the focus): do not close, count again from now.
    const active = document.activeElement as HTMLElement | null;
    const typing = Boolean(active && island?.contains(active) && active.matches("input, textarea, select, [contenteditable]"));
    if (cursorOnIsland() || typing) {
      restartCloseTimer();
      return;
    }
    // Close it, exactly like a click would.
    setMode("closed");
  }, autoCloseMs);
}

// (Re)start the idle timer. First cancel the old one. Then, only if the island is closed, wait idleDelayMs and shrink to mini. In open or mini mode no timer runs.
function restartIdleTimer(): void {
  // Cancel the timer that is waiting (if none is waiting this does nothing).
  window.clearTimeout(idleTimer);
  // Forget the old timer number.
  idleTimer = undefined;
  // Only a closed island can become idle, so in any other mode stop here.
  if (state.mode !== "closed") return;
  // After the delay, shrink to the mini pill or slide away, depending on the Idle look setting.
  idleTimer = window.setTimeout(() => setMode(idleLook), idleDelayMs);
}

// Change the remembered mode AND update the screen, always together, so the two can never disagree.
function setMode(mode: Mode): void {
  // First update the memory.
  state.mode = mode;
  // Then update the screen from the memory.
  applyMode(state.mode);
  // Every mode change restarts the idle timer (it only really runs while closed).
  restartIdleTimer();
  // An island that just opened starts counting towards its auto-close (if the setting is on); any other mode cancels it.
  restartCloseTimer();
  // Tell activities.ts that the mode changed: an open island has no room for pop-ups, so it hides them, and shows them again when the island closes.
  window.dispatchEvent(new Event("notch-mode-changed"));
}

// Give the island the size of a pop-up (width and height in pixels), or null when no pop-up is showing any more. Only activities.ts calls this. A closed, mini or hidden island glides to the pop-up's size, and a hidden island slides back in while the pop-up is up.
export function setActivitySize(size: { width: number; height: number } | null): void {
  // Refuse sizes that make no sense (not a number, infinite, or too small), with a clear message.
  if (size && (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width < MIN_SIZE || size.height < MIN_SIZE)) {
    // Stop with an error that tells exactly what was wrong.
    throw new Error(`setActivitySize needs a width and a height of at least ${MIN_SIZE}px, got ${size.width} x ${size.height}`);
  }
  // Remember the pop-up's size (or null = none).
  activitySize = size;
  // Write the island again: it glides to the pop-up's size (or back to its mode's own size).
  applyMode(state.mode);
}

// Is a pop-up (music, recording ...) showing on the island right now? A mini or hidden island with one looks like the normal island, so islandVisibility.ts must treat it as on screen (task 109).
export function popupShowing(): boolean {
  // activitySize is only set while a pop-up is up.
  return activitySize !== null;
}

// Flip the island: if it is closed make it open, otherwise make it closed.
function toggle(): void {
  // A mini or hidden island that is showing a pop-up (a music pill ...) is visible, so a click on it opens the island at once (task 32), without waiting for the hover / top edge wake-up.
  if ((state.mode === "mini" || state.mode === "hidden") && activitySize) {
    // Open the island.
    setMode("open");
    // Done.
    return;
  }
  // A mini or hidden island with no pop-up does not react to clicks (only the hover / top edge wake-up brings it back), so do nothing.
  if (state.mode === "mini" || state.mode === "hidden") return;
  // Choose the opposite mode and set it.
  setMode(state.mode === "closed" ? "open" : "closed");
}

// Open the island because a file is being dragged over it (src/dropOpen.ts). Any resting look (closed, mini, hidden) opens: dragging a file over the pill is a clear wish. Does nothing when it is already open.
export function openForDrop(): void {
  // Already open: nothing to do.
  if (state.mode === "open") return;
  // Open it.
  setMode("open");
}

// Open the island because a shortcut pill asked for it (src/shortcuts.ts). Same move as the drag open: any resting look opens, an open island stays as it is.
export function openIsland(): void {
  // Already open: nothing to do.
  if (state.mode === "open") return;
  // Open it.
  setMode("open");
}

// Close the island again after a drag that left without dropping (src/dropOpen.ts).
export function closeForDrop(): void {
  // Only an open island can be closed.
  if (state.mode === "open") setMode("closed");
}

// Give the island a custom size. mode says WHICH size to change: "open" (the big one) or "closed" (the small one). Example: setSize("open", 600, 240).
export function setSize(mode: Mode, width: number, height: number): void {
  // Refuse sizes that make no sense (not a number, infinite, or too small), with a clear message in the console.
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < MIN_SIZE || height < MIN_SIZE) {
    // Stop with an error that tells exactly what was wrong.
    throw new Error(`setSize needs a width and a height of at least ${MIN_SIZE}px, got ${width} x ${height}`);
  }
  // Which two CSS variables hold this mode's size: the open ones, the mini ones, or the closed ones.
  const [widthName, heightName] = mode === "open" ? ["--notch-open-w", "--notch-open-h"] : mode === "mini" ? ["--notch-mini-w", "--notch-mini-h"] : ["--notch-w", "--notch-h"];
  // Write the new numbers on the page root. style.css stays the home of the START sizes, this only changes them while the page runs.
  document.documentElement.style.setProperty(widthName, `${width}px`);
  document.documentElement.style.setProperty(heightName, `${height}px`);
  // Write the size again. If the island is in the mode that changed, it glides to the new size (even in the middle of another movement). If not, nothing visible happens now.
  applyMode(state.mode);
}

// Give the CLOSED pill the width its content needs (idle.ts measures it: clock, date, battery, weather), or null to go back to the start width. The pill glides to the new width. Only idle.ts calls this.
export function setClosedAutoWidth(width: number | null): void {
  // Refuse widths that make no sense (not a number, infinite, or too small), with a clear message.
  if (width !== null && (!Number.isFinite(width) || width < MIN_SIZE)) throw new Error(`setClosedAutoWidth needs a width of at least ${MIN_SIZE}px or null, got ${width}`);
  // Nothing changed: do nothing (so no needless glide).
  if (width === closedAutoWidth) return;
  // Remember it.
  closedAutoWidth = width;
  // Write the size again: a closed island glides to the new width, any other mode just remembers it for later.
  applyMode(state.mode);
}

// Change how tall the CLOSED pill is (the "Closed height" setting). The width is automatic, so only the height is written. The pill glides to the new height.
export function setClosedHeight(height: number): void {
  // Refuse numbers that make no sense (not a number, infinite, or too small), with a clear message.
  if (!Number.isFinite(height) || height < MIN_SIZE) throw new Error(`setClosedHeight needs at least ${MIN_SIZE}px, got ${height}`);
  // Write the height on the page root (the closed size reads it).
  document.documentElement.style.setProperty("--notch-h", `${height}px`);
  // Write the size again so a closed island glides to it.
  applyMode(state.mode);
}

// Make the OPEN island wider (or normal again) by some extra pixels, on top of the open width setting. Only the Home tab uses it: when it holds many widgets it asks for more width. Example: setOpenExtraWidth(96) = 96 pixels wider, setOpenExtraWidth(0) = the normal width. The island glides to the new width.
export function setOpenExtraWidth(extra: number): void {
  // Refuse numbers that make no sense (not a number, infinite, or below 0), with a clear message.
  if (!Number.isFinite(extra) || extra < 0) throw new Error(`setOpenExtraWidth needs 0 or more pixels, got ${extra}`);
  // Write the extra width on the page root. sizeOf (above) adds it to the open width, and tabs.css adds it to the width of the tab area.
  document.documentElement.style.setProperty("--notch-open-extra", `${extra}px`);
  // Write the size again: if the island is open it glides to the new width, otherwise nothing visible happens now (the next opening uses it).
  applyMode(state.mode);
}

// Make the OPEN island taller (or normal again) by some extra pixels, on top of the open height. Like setOpenExtraWidth, but for the height. Example: setOpenExtraHeight(70) = 70 pixels taller, setOpenExtraHeight(0) = the normal height. The island glides to the new height.
export function setOpenExtraHeight(extra: number): void {
  // Refuse numbers that make no sense (not a number, infinite, or below 0), with a clear message.
  if (!Number.isFinite(extra) || extra < 0) throw new Error(`setOpenExtraHeight needs 0 or more pixels, got ${extra}`);
  // Write the extra height on the page root. sizeOf adds it to the open height, and tabs.css adds it to the height of the tab area and moves the dock down.
  document.documentElement.style.setProperty("--notch-open-extra-h", `${extra}px`);
  // Write the size again: if the island is open it glides to the new height.
  applyMode(state.mode);
}

// Change how round the bottom corners of the OPEN island are. Example: setOpenRadius(40). sizeOf still keeps it from getting rounder than half the open size.
export function setOpenRadius(radius: number): void {
  // Refuse numbers that make no sense (not a number, infinite, or below 0), with a clear message.
  if (!Number.isFinite(radius) || radius < 0) throw new Error(`setOpenRadius needs 0 or more pixels, got ${radius}`);
  // Write the new roundness on the page root, in the variable sizeOf reads for the open island.
  document.documentElement.style.setProperty("--notch-open-r", `${radius}px`);
  // Write the size again: if the island is open it glides to the new roundness, otherwise nothing visible happens now.
  applyMode(state.mode);
}

// Change the gap between the top edge of the screen and the island, used only by the FLOATING look. Example: setFloatingGap(20). The attached look keeps 0 (style.css).
export function setFloatingGap(gap: number): void {
  // Refuse numbers that make no sense (not a number, infinite, or below 0), with a clear message.
  if (!Number.isFinite(gap) || gap < 0) throw new Error(`setFloatingGap needs 0 or more pixels, got ${gap}`);
  // Write the new gap into the floating-gap variable on the page root. style.css copies it into the used gap only when the look is floating.
  document.documentElement.style.setProperty("--notch-float-gap", `${gap}px`);
  // The gap does not glide, so clickthrough.ts would not notice the island moved: tell it to report the new rectangle to Rust.
  window.dispatchEvent(new Event("notch-reshaped"));
}

// Change the look (attached or floating). The shape and the gap change at once (no glide between two different shapes), and the island stays in its mode. This is the TEMPORARY switch of Phase 6 (key L in main.ts, or notch.setLook("floating") in the console).
export function setLook(look: Look): void {
  // Remember the new look.
  state.look = look;
  // Switch the glide OFF for a moment (style.css has a rule for this class), so the shape, the corners and the gap all change at the same instant instead of the shape flipping half way through a glide.
  document.documentElement.classList.add("no-glide");
  // Redraw the island in the new look, in the mode it is in now.
  applyMode(state.mode);
  // Force the browser to work out the new look NOW, while the glide is still off. Reading offsetHeight makes it do that.
  void document.documentElement.offsetHeight;
  // Switch the glide back on. The new look is already in place, so nothing glides.
  document.documentElement.classList.remove("no-glide");
  // Tell clickthrough.ts that the island changed place or shape (a switch does not glide, so it would not notice by itself) and it must report the new rectangle to Rust.
  window.dispatchEvent(new Event("notch-reshaped"));
}

// Switch to the other look: attached becomes floating and floating becomes attached.
export function toggleLook(): void {
  // Choose the opposite look and set it.
  setLook(state.look === "attached" ? "floating" : "attached");
}

// Change how long the island waits (closed and untouched) before it shrinks to the mini pill. Example: setIdleDelay(5000) = 5 seconds, good for testing.
export function setIdleDelay(ms: number): void {
  // Refuse numbers that make no sense (not a number, infinite, or under 100 ms), with a clear message.
  if (!Number.isFinite(ms) || ms < 100) throw new Error(`setIdleDelay needs at least 100 milliseconds, got ${ms}`);
  // Remember the new delay.
  idleDelayMs = ms;
  // Start counting again with the new delay.
  restartIdleTimer();
}

// Change how long the OPEN island stays open before it closes by itself, in milliseconds. 0 = never (only a click closes it). Example: setAutoClose(5000) = 5 seconds. Set by the "Close automatically after" setting.
export function setAutoClose(ms: number): void {
  // Refuse numbers that make no sense (not a number, infinite or negative), with a clear message.
  if (!Number.isFinite(ms) || ms < 0) throw new Error(`setAutoClose needs 0 or more milliseconds, got ${ms}`);
  // Remember the new time.
  autoCloseMs = ms;
  // Start counting again with it (or stop counting when it is 0).
  restartCloseTimer();
}

// ISLAND VISIBILITY (task 106). "Away" = the island is slid fully up out of the screen and takes no clicks. Two different reasons can send it away, so they are two flags: desktopAway = the setting is "Desktop only" and an app is in front; touchAway = the cursor touched the island inside an app ("Hide when touched"). islandVisibility.ts sets both.
let desktopAway = false;
let touchAway = false;
// The third reason (task 112): an app fills the whole screen. The island hides like a touch-hide, leaving the thin line.
let fullAway = false;

// Write the combined answer on the page root as "data-away" (style.css slides the island up for "true"), and tell clickthrough.ts so it stops reporting the island's place.
function applyAway(): void {
  // The full slide-out ("away") is only for the "Desktop only" reason.
  const away = desktopAway;
  // A touch-hide looks EXACTLY like the Hidden idle look (thin line left, no fade), so it gets its own flag "data-touched" that style.css treats like data-hidden.
  const touched = touchAway || fullAway; // full screen uses the same hidden look: the thin line stays
  // Nothing changed: do nothing.
  if (document.documentElement.dataset.away === String(away) && document.documentElement.dataset.touched === String(touched)) return;
  // Write both for style.css.
  document.documentElement.dataset.away = String(away);
  document.documentElement.dataset.touched = String(touched);
  // An open island cannot stay open while the desktop-only rule has sent it away: close it first (the slide-up then starts from the small size).
  if (desktopAway && state.mode === "open") setMode("closed");
  // The island moves without a normal size change, so tell clickthrough.ts to report the new place to Rust.
  window.dispatchEvent(new Event("notch-reshaped"));
}

// Turn the "Desktop only" reason on or off. true = an app is in front and the setting says desktop only.
export function setDesktopAway(away: boolean): void {
  // Remember it.
  desktopAway = away;
  // Update the screen.
  applyAway();
}

// Turn the "full screen" reason on or off.
export function setFullAway(away: boolean): void {
  // Remember it.
  fullAway = away;
  // Update the screen.
  applyAway();
}

// Turn the "touched inside an app" reason on or off. true = the cursor touched the island and it hides.
export function setTouchAway(away: boolean): void {
  // Remember it.
  touchAway = away;
  // Update the screen.
  applyAway();
}

// (Exported for islandVisibility.ts, task 110.)
// Wake the island up: if it is the mini pill or hidden, go back to the closed (idle-full) island. In any other mode nothing happens.
export function wake(): void {
  // Only the mini pill or a hidden island can be woken, so in any other mode stop here.
  if (state.mode !== "mini" && state.mode !== "hidden") return;
  // Go back to closed. setMode also restarts the idle timer, so the island can shrink again later.
  setMode("closed");
}

// Choose what the island becomes after the idle time: "mini" or "hidden". If it is already idle (mini or hidden) it switches to the other one at once.
export function setIdleLook(look: "mini" | "hidden"): void {
  // Remember the choice for the next idle time.
  idleLook = look;
  // If the island is idle right now, show the new choice at once (a closed or open island just uses it later).
  if (state.mode === "mini" || state.mode === "hidden") setMode(look);
}

// Change how long the cursor must rest on the top edge to bring a hidden island out, in milliseconds. Example: setWakeDwell(1500). Set by the "Hold time" setting.
export function setWakeDwell(ms: number): void {
  // Never below 50 ms, so a cursor just passing by does not count as resting.
  wakeDwellMs = Math.max(50, ms);
}

// Called by main.ts with true when the cursor touches the middle of the top edge of the screen and false when it leaves. A cursor that RESTS there for WAKE_DWELL_MS brings a hidden island back.
export function setEdgeTouch(touching: boolean): void {
  // A hidden island shows a bit more of itself (data-peek, read by style.css) while the cursor touches the top edge, like asking "want me out?".
  // In full screen the island is tucked away (data-touched) whatever its mode: it counts as hidden here (task 115).
  const tucked = document.documentElement.dataset.fullscreen === "true" && document.documentElement.dataset.touched === "true";
  // The line grows while the cursor touches the top edge.
  document.documentElement.dataset.peek = String(touching && (state.mode === "hidden" || tucked));
  // Cancel any wake timer that is waiting (a new touch or a leave starts the count again).
  window.clearTimeout(wakeTimer);
  // Forget the old timer number.
  wakeTimer = undefined;
  // Only a touch on a hidden or tucked island starts the count.
  if (!touching || (state.mode !== "hidden" && !tucked)) return;
  // After the rest time, bring it out.
  wakeTimer = window.setTimeout(() => {
    // Tell islandVisibility.ts that the person asked for the island on purpose.
    window.dispatchEvent(new Event("notch-woken-by-edge"));
    // Wake a hidden or mini island (does nothing otherwise).
    wake();
  }, wakeDwellMs);
}

// How many normal clicks the island box has seen so far. The safety nets compare this number before and after a tap.
let clicks = 0;

// Rust calls this (through the message "island-tap") when it saw a mouse press on the island that the page may never have received, because the window was still letting clicks fall through at that moment. We wait a moment: if the normal click did arrive, it did the work already; if not, and the island is closed, we open it.
export function islandTapFromRust(): void {
  // Remember the click count right now.
  const before = clicks;
  // Wait a little, a late normal click would arrive in this time.
  window.setTimeout(() => {
    // The normal click came: it already did the work, so stop.
    if (clicks !== before) return;
    // No click came and a tap may open the island (closed, or mini / hidden with a pop-up on it): open it.
    if (tapCanOpen()) toggle();
  }, 80);
}

// Can a tap open the island right now? Yes when it is closed, or when it is mini / hidden but a pop-up is visible on it (task 32).
function tapCanOpen(): boolean {
  // Closed island: yes.
  if (state.mode === "closed") return true;
  // Mini or hidden island: only while a pop-up shows.
  return (state.mode === "mini" || state.mode === "hidden") && activitySize !== null;
}

// A browser "click" only happens when the press and the release land on the SAME element (or the browser finds a shared parent). With a tiny wobble of the mouse, or a press on the shoulder (outside the island box), the click can be lost and the closed pill does not open. This safety net watches the raw press and release instead, and opens the pill when the normal click did not.
function initTapFallback(el: HTMLElement): void {
  // Count every normal click on the island box.
  el.addEventListener("click", () => clicks++);
  // The press we are following: where it started and when, and the click count at that moment. null = no press that counts is going on.
  let press: { x: number; y: number; time: number; clicks: number } | null = null;
  // The biggest wobble (in pixels) between press and release that still counts as a tap and not as a drag.
  const MAX_WOBBLE = 12;
  // The longest press (in milliseconds) that still counts as a tap.
  const MAX_TAP_MS = 600;
  // A press on the page: decide if it could be a tap on the CLOSED island.
  window.addEventListener(
    "pointerdown",
    (event) => {
      // Forget any old press first.
      press = null;
      // Only the left mouse button (or a touch) counts, and only while a tap can open the island (closed, or mini / hidden with a pop-up on it).
      if (event.button !== 0 || !tapCanOpen()) return;
      // Where the island's black shape is right now (it includes the shoulders). If the shape is missing, use the island box.
      const box = (shape ?? el).getBoundingClientRect();
      // Was the press inside that rectangle? If not, it is not ours.
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      // Not on the island: nothing to follow.
      if (!inside) return;
      // Something you press or type in keeps its own behaviour, so leave it alone.
      if ((event.target as HTMLElement).closest?.("button, input, select, textarea, a, [data-keep-open]")) return;
      // Remember this press.
      press = { x: event.clientX, y: event.clientY, time: performance.now(), clicks };
    },
    // "true" = listen before the other handlers, so a handler that stops the event cannot hide it from us.
    true,
  );
  // The release: check if it finishes a tap and if the normal click did its work.
  window.addEventListener(
    "pointerup",
    (event) => {
      // Take the press we followed and clear it, so one press is used only once.
      const start = press;
      press = null;
      // No press that counts: stop.
      if (!start) return;
      // Too much movement or too long: it was a drag or a hold, not a tap.
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MAX_WOBBLE || performance.now() - start.time > MAX_TAP_MS) return;
      // Wait a moment: the normal click (if it comes) arrives right after the release. If it did not come and the island is still closed, open it ourselves.
      window.setTimeout(() => {
        // The normal click came (the count went up), so it already did the work: stop.
        if (clicks !== start.clicks) return;
        // Open it now if a tap may (toggle opens a closed island, or a mini / hidden one that shows a pop-up).
        if (tapCanOpen()) toggle();
      }, 60);
    },
    // Listen before the other handlers, same reason as above.
    true,
  );
}

// Get the island ready. main.ts calls this once, with the pill's box.
export function initNotch(el: HTMLElement): void {
  // Remember the box so the other functions can reach it.
  island = el;
  // Find and remember the path of the black shape picture, so moveTo can write its drawing commands.
  shape = document.querySelector<SVGPathElement>("#notch-shape path");
  // Show the starting mode (closed) on the screen right away.
  applyMode(state.mode);
  // The island starts closed, so start counting towards idle.
  restartIdleTimer();
  // Every click on the island flips it between closed and open.
  el.addEventListener("click", toggle);
  // Safety net for a click the browser loses (see initTapFallback below).
  initTapFallback(el);
  // When the cursor touches the island (hover, no click needed), a mini island wakes up.
  // (Only the MINI pill wakes by touch. A hidden island has its own rule: the cursor must rest on the top edge, so its thin line does not pop out the moment the cursor passes over it.)
  el.addEventListener("mouseenter", () => {
    if (state.mode === "mini") wake();
  });
  // Auto-close: the count stops while the cursor is on the island or its dock, and starts again when it leaves. (The dock may sit outside the island box, so it gets the same two listeners.)
  for (const part of [el, document.querySelector<HTMLElement>("#dock")]) {
    part?.addEventListener("mouseenter", () => {
      // Cursor on the island: stop counting.
      window.clearTimeout(closeTimer);
      closeTimer = undefined;
    });
    // Cursor left: count from now (a short pause lets the cursor cross from the island to its dock without a restart).
    part?.addEventListener("mouseleave", () => window.setTimeout(restartCloseTimer, 30));
  }
  // Typing inside the open island starts the count again (a to-do being written must not vanish).
  window.addEventListener("keydown", () => {
    if (state.mode === "open") restartCloseTimer();
  });
}
