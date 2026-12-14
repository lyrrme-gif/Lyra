// islandVisibility.ts: the setting "Island visibility" (task 106). It decides when the island is on screen at all.
// 1) "Desktop only": inside an app the island hides like the Hidden idle look (thin line, rest on the top edge to bring it out), and it is shown while the desktop is in front.
// 2) "Always shown" + "Hide when touched inside an app": inside an app the island slides away when the cursor reaches it, so you can click what is behind it. If the cursor STAYS on that spot for the hold time, the island comes back out. If the cursor leaves the spot, it comes back at once.
// Rust (foreground.rs) says whether the desktop or an app is in front. notch.ts does the sliding (setDesktopAway / setTouchAway).

// invoke = call a Rust command; listen = hear a message from Rust.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
// The settings: read now and hear about changes.
import { getSetting, onSettingChange } from "./settingsStore";
// The island's state (closed, open ...).
import { state } from "./state";
// The two switches that slide the island away.
import { setTouchAway, popupShowing, wake, setFullAway, closeForDrop } from "./notch";

// True while the desktop (or the taskbar) is in front. It starts true, like foreground.rs, so the island is shown until we know better.
let onDesktop = true;
// The newest cursor place Rust sent ([x, y]). null = none yet. Kept so a cursor that is RESTING can be checked again when the front window flips (task 108).
let lastCursor: [number, number] | null = null;
// Where the island was (CSS pixels from the top-left of the window) when the cursor touched it. null = the island is not hidden by a touch.
let touchRect: { left: number; top: number; right: number; bottom: number } | null = null;
// The waiting "bring it back" timer (undefined = none is waiting).
let holdTimer: number | undefined;
// true after the island came back because the cursor was HELD on it: it must not hide again until the cursor has left that spot once.
let waitForLeave = false;

// true while the left mouse button is held down anywhere on the screen (main.rs tells us). Something is being dragged then, so the island must not run away (task 110).
let buttonDown = false;
// The island's mode the last time it changed, to notice "was open, now closed" (task 110).
let previousMode = state.mode;

// FULL SCREEN (task 111). true while an app fills the whole screen (Rust says so).
let fullscreen = false;
// true while the island is out in full screen because the cursor was held on its spot.
let fullOut = false;
// The waiting "come out" or "go back" timer of full screen (undefined = none).
let fullTimer: number | undefined;

// Must the island be tucked away (thin line, top edge brings it out) right now? Used for full screen and for "Desktop only".
function fullRule(): boolean {
  // "Desktop only": tucked whenever an app is in front.
  if (options().desktopOnly) return !onDesktop;
  // Otherwise: tucked in full screen, when that switch is on.
  return fullscreen && getSetting("islandFullscreenHide") !== "off";
}

// Stop the full screen timer.
function cancelFull(): void {
  // Cancel it (does nothing when none is waiting).
  window.clearTimeout(fullTimer);
  // Forget its number.
  fullTimer = undefined;
}

// In full screen the island is away unless it was held out or it is open.
function fullApply(): void {
  // Slide it away or bring it back.
  setFullAway(!fullOut && state.mode !== "open");
}

// Is the cursor still on the island that is out in full screen? The top edge zone that woke it (160 pixels each side of the middle, see main.rs) and the pills count too.
function onIsland(x: number, y: number): boolean {
  // The island's place.
  const box = shapeRect();
  // Half of its width, but never less than the wake zone.
  const inZone = box !== null && y <= box.bottom && Math.abs(x - window.innerWidth / 2) <= Math.max((box.right - box.left) / 2, 160);
  // Or on a pill beside it.
  return inZone || Array.from(document.querySelectorAll('.side-pill, #side-layer [data-show="true"]')).some((pill) => within(pill.getBoundingClientRect(), x, y));
}

// The cursor moved while the full screen rule is in charge. Coming out is the top edge's job (notch.ts); here we only send it back.
function fullMoved(x: number, y: number): void {
  // Tucked away already, open, or still on it: nothing to send back.
  if (!fullOut || state.mode === "open" || onIsland(x, y)) return cancelFull();
  // Already counting.
  if (fullTimer !== undefined) return;
  // Go back a short moment after leaving, so a wobble does not count.
  fullTimer = window.setTimeout(() => {
    // The timer is spent.
    fullTimer = undefined;
    // Tuck it away.
    fullOut = false;
    fullApply();
  }, 600);
}

// TEMPORARY (task 109): the last thing written to the touch log, so the same reason is not written again and again.
let lastNote = "";

// TEMPORARY (task 109): write one line to the touch log when the reason changes. Remove when the late hide is fixed.
function note(reason: string, details = ""): void {
  // Same reason as the line before: nothing new to say.
  if (reason === lastNote) return;
  // Remember it.
  lastNote = reason;
  // Rust adds the line to %TEMP%\islet-touch.log. An error is ignored.
  invoke("touch_log", { line: `${new Date().toISOString()} ${reason} ${details}` }).catch(() => {});
}

// Read the three settings in one go, with safe fallbacks.
function options(): { desktopOnly: boolean; appHide: boolean; holdMs: number } {
  // "desktop" = the island shows only on the desktop.
  const desktopOnly = getSetting("islandVisibility") === "desktop";
  // "on" = hide when touched inside an app (only used with "Always shown").
  const appHide = getSetting("islandAppHide") === "on";
  // The hold time in seconds, turned into milliseconds (never below 100 ms).
  const holdMs = Math.max(100, Number(getSetting("islandHoldSeconds") ?? 0.6) * 1000);
  // Give the three answers back.
  return { desktopOnly, appHide, holdMs };
}

// Where the island SETTLES, as four edges, worked out from the size notch.ts asked for. The picture on screen may still be sliding or growing, so we do not measure it (tasks 108 and 110). null when there is no island yet.
function shapeRect(): { left: number; top: number; right: number; bottom: number } | null {
  // The island box; notch.ts writes its final width and height on it at once.
  const island = document.getElementById("notch");
  // The final width and height.
  const width = parseFloat(island?.style.width ?? "");
  const height = parseFloat(island?.style.height ?? "");
  // Not there yet: no answer.
  if (!width || !height) return null;
  // The page's size variables.
  const root = getComputedStyle(document.documentElement);
  // The empty space above the island (0 when attached).
  const gap = parseFloat(root.getPropertyValue("--notch-gap")) || 0;
  // The shoulders of the attached look stick out on both sides.
  const shoulder = state.look === "floating" ? 0 : parseFloat(root.getPropertyValue("--notch-shoulder")) || 0;
  // Half of the full width.
  const half = width / 2 + shoulder;
  // The island is always in the middle of the window.
  return { left: window.innerWidth / 2 - half, top: gap, right: window.innerWidth / 2 + half, bottom: gap + height };
}

// Is the point (x, y) inside these four edges?
function within(box: { left: number; top: number; right: number; bottom: number }, x: number, y: number): boolean {
  // All four sides must agree.
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

// Stop waiting for the hold time (if a timer is waiting).
function cancelHold(): void {
  // Cancel the timer (does nothing when none is waiting).
  window.clearTimeout(holdTimer);
  // Forget its number.
  holdTimer = undefined;
}

// Bring the island back after a touch-hide. "held" = true when it came back because the cursor stayed (then it must not hide again until the cursor leaves).
function showAgain(held: boolean): void {
  // TEMPORARY log: why the island comes back.
  note(held ? "SHOW after hold" : "SHOW cursor left or reset", `cursor=${lastCursor}`);
  // No more waiting.
  cancelHold();
  // Forget where it was hidden.
  touchRect = null;
  // Remember that the cursor must leave before the next hide (only after a hold).
  waitForLeave = held;
  // Slide the island back in.
  setTouchAway(false);
  // The cursor was held to get it back: an island that went idle (mini or hidden) meanwhile must really come out (task 110).
  if (held) wake();
}

// Work out everything again from the settings and the front window. Called when a setting changes and when the front window flips.
function refresh(): void {
  // The current settings.
  const { desktopOnly, appHide } = options();
  // Tell the other parts (edge docks) whether the full screen rule is on (task 112).
  document.documentElement.dataset.fullscreen = String(fullRule());
  // Full screen takes over from the touch-hide (task 111).
  if (fullRule()) {
    // Forget any touch-hide in progress.
    cancelHold();
    touchRect = null;
    waitForLeave = false;
    setTouchAway(false);
    fullApply();
    return;
  }
  // No full screen rule: forget its state, and show the island unless a touch hides it.
  cancelFull();
  fullOut = false;
  setFullAway(false);
  setTouchAway(touchRect !== null);
  // The touch-hide only works with "Always shown", inside an app, and when its own switch is on. Otherwise a hidden island must come back.
  if (touchRect && (desktopOnly || !appHide || onDesktop)) showAgain(false);
  // The same reset for the "must leave first" flag.
  if (desktopOnly || !appHide || onDesktop) waitForLeave = false;
}

// The cursor moved (Rust sends its place in CSS pixels, about as often as the mouse moves).
function cursorMoved(x: number, y: number): void {
  // The current settings.
  const { desktopOnly, appHide, holdMs } = options();
  // Full screen has its own rule.
  if (fullRule()) return fullMoved(x, y);
  // The touch-hide is not wanted right now (wrong setting, or the desktop is in front): nothing to do.
  if (desktopOnly || !appHide || onDesktop) {
    // TEMPORARY log: which of the three stopped it.
    note("skip setting or desktop", `desktopOnly=${desktopOnly} appHide=${appHide} onDesktop=${onDesktop}`);
    // Stop here.
    return;
  }
  // The island is already hidden by a touch: watch where the cursor is.
  if (touchRect) {
    // Is the cursor still on the spot where the island was?
    // (The island may have grown meanwhile, for example a mini pill that woke up: its new place counts too, so it does not flicker.)
    const now = shapeRect();
    // On the old place or the new one.
    const inside = within(touchRect, x, y) || (now !== null && within(now, x, y));
    // It left: the island comes back at once.
    if (!inside) showAgain(false);
    // Done for this move.
    return;
  }
  // The island is shown. An open island is in use, and a hidden-idle island with no pop-up is already a thin line. A hidden-idle island that shows a pop-up (recording, music) looks like a normal island, so it hides by touch too (task 109).
  if (state.mode === "open" || (state.mode === "hidden" && !popupShowing())) {
    // TEMPORARY log: the mode that stopped it.
    note(`skip mode ${state.mode}`);
    // Stop here.
    return;
  }
  // Where the island is right now.
  const box = shapeRect();
  // No shape yet: nothing to touch.
  if (!box) {
    // TEMPORARY log: no shape found.
    note("skip no shape");
    // Stop here.
    return;
  }
  // Is the cursor on the island?
  const inside = within(box, x, y);
  // The cursor is off the island: it may hide again next time (the "must leave first" rule is over).
  if (!inside) {
    // TEMPORARY log: the cursor is judged to be off the island.
    note("outside", `cursor=${x},${y} box=${box.left},${box.top},${box.right},${box.bottom}`);
    waitForLeave = false;
    return;
  }
  // The island just came back by a hold and the cursor has not left yet: leave it shown.
  if (waitForLeave) {
    // TEMPORARY log: waiting for the cursor to leave first.
    note("skip waitForLeave");
    // Stop here.
    return;
  }
  // A drag is going on (a file on its way to the island, for example): stay.
  if (buttonDown) return;
  // TEMPORARY log: the hide starts.
  note("HIDE", `cursor=${x},${y}`);
  // Touched: remember where the island is, slide it away and start counting the hold time.
  touchRect = box;
  setTouchAway(true);
  // If the cursor stays on that spot this long, the island comes back out (a move out of the spot cancels it in the lines above).
  holdTimer = window.setTimeout(() => showAgain(true), holdMs);
}

// Start everything. main.ts calls this once.
export function initIslandVisibility(): void {
  // Outside the desktop window (a plain browser tab) there is no Rust to ask, so do nothing at all.
  if (!("__TAURI_INTERNALS__" in window)) return;
  // TEMPORARY log: the page itself felt the cursor arrive on the island (to compare with what the check above decided).
  document.getElementById("notch")?.addEventListener("mouseenter", (event) => note("mouseenter", `page=${event.clientX},${event.clientY} rust=${lastCursor} onDesktop=${onDesktop} mode=${state.mode} touched=${touchRect !== null}`));
  // Ask Rust once who is in front right now, so we do not wait for the first message. An error is ignored (we keep "desktop").
  invoke<boolean>("foreground_desktop").then((value) => {
    // Remember the answer and update the island.
    onDesktop = value;
    refresh();
  }).catch(() => {});
  // Ask once if an app is in full screen already.
  invoke<boolean>("foreground_fullscreen").then((value) => {
    fullscreen = value;
    refresh();
  }).catch(() => {});
  // Full screen started or ended.
  listen<boolean>("foreground-fullscreen", (event) => {
    // Nothing new.
    if (event.payload === fullscreen) return;
    // Remember it and start from "hidden".
    fullscreen = event.payload;
    fullOut = false;
    cancelFull();
    // An island left open must not stay on top of the video or game.
    if (fullRule()) closeForDrop();
    refresh();
  }).catch(() => {});
  // Rust sends "foreground-desktop" (true / false) whenever the front window flips between the desktop and an app.
  listen<boolean>("foreground-desktop", (event) => {
    // Remember the new answer.
    onDesktop = event.payload;
    // "Desktop only" and you just went into an app: start tucked, and close an open island (task 118).
    if (options().desktopOnly && !onDesktop) {
      cancelFull();
      fullOut = false;
      closeForDrop();
    }
    // Update the island.
    refresh();
    // The cursor may be resting on the island's spot while you switch into an app: no new "cursor-pos" comes then, so check its last place now (task 108).
    if (lastCursor) cursorMoved(lastCursor[0], lastCursor[1]);
  }).catch(() => {});
  // Rust says when the left mouse button goes down or up.
  listen<boolean>("mouse-button", (event) => {
    // Remember it.
    buttonDown = event.payload;
  }).catch(() => {});
  // The top edge woke a hidden island: leave it out until the cursor has left it once.
  window.addEventListener("notch-woken-by-edge", () => {
    // Same rule as after a hold.
    waitForLeave = true;
    // In full screen: bring the tucked island out (task 115).
    if (fullRule()) {
      cancelFull();
      fullOut = true;
      fullApply();
    }
  });
  // Rust sends the cursor place as [x, y].
  listen<[number, number]>("cursor-pos", (event) => {
    // Remember the place for the re-check above.
    lastCursor = event.payload;
    // React to the move.
    cursorMoved(event.payload[0], event.payload[1]);
  }).catch(() => {});
  // A change of one of our three settings: work everything out again.
  onSettingChange((id) => {
    // Only our own settings matter.
    if (id === "islandVisibility" || id === "islandAppHide" || id === "islandHoldSeconds" || id === "islandFullscreenHide") refresh();
  });
  // The island opened by itself (a shortcut, a drag) while hidden by a touch: bring it back, an open island must be visible.
  window.addEventListener("notch-mode-changed", () => {
    // Open and hidden by a touch: show it again.
    if (state.mode === "open" && touchRect) showAgain(false);
    // The person just closed the island: it must not run away under the same cursor.
    if (previousMode === "open" && state.mode === "closed") waitForLeave = true;
    // Full screen: an open island shows; a just closed one stays only while the cursor is still on it.
    if (fullRule() && previousMode !== state.mode) {
      cancelFull();
      if (previousMode === "open") {
        const box = shapeRect();
        fullOut = box !== null && lastCursor !== null && within(box, lastCursor[0], lastCursor[1]);
      }
      fullApply();
    }
    // Full screen, out, and the idle time passed (mini or hidden). Cursor still on it: keep it out. Cursor gone: tuck it away.
    if (fullRule() && fullOut && (state.mode === "mini" || state.mode === "hidden")) {
      if (lastCursor && onIsland(lastCursor[0], lastCursor[1])) window.setTimeout(wake, 0);
      else {
        cancelFull();
        fullOut = false;
        fullApply();
      }
    }
    // Remember the mode for next time.
    previousMode = state.mode;
  });
  // Use the saved settings right away.
  refresh();
}
