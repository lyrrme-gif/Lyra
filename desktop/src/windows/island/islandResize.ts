/** IslandResize: hold Ctrl and turn the mouse wheel over the island to change its size (the same value as Settings > Look > Size).
 *  Wheel up = bigger, wheel down = smaller. Only while the island is "focused": the pointer is on it and it is showing (small or open).
 *  An OPEN island folds to the small pill on the first notch; every notch shows the size on the notch (resize glyph + "Size 100%" + bar, the volume pop-up's look).
 *  Ctrl + wheel over the island never reaches the page (WebView2 would zoom it), and never reaches a tab's own wheel handler
 *  (the Music volume, the Timer ...), so a resize never also changes a slider.
 *  The island window is non-activating (it only takes keyboard focus on Chat / Watch / Browser), so "focused" is the pointer on the island,
 *  not the OS window focus. REQUIRE_WINDOW_FOCUS = true asks for the OS focus as well (then it only works on those tabs). */
import type { Island } from "./island";
import { State, writeExtras } from "../../shared/core/state";
import { inIslandPreview } from "../../shared/core/previewProtocol";
import { traceLimited } from "../../shared/core/trace";
import { UploadSeq } from "../../shared/upload/sequence";

/** false = focused means "the pointer is on the island". true = the island window must also have the OS keyboard focus. */
const REQUIRE_WINDOW_FOCUS = false;
/** Size change of one wheel notch (a mouse notch is 100 px of deltaY): 0.02 = 2 %. The whole range 80 % - 120 % is 20 notches. */
const STEP_PER_NOTCH = 0.02;
/** The same limits as the Size slider in Settings and as IslandGeometry.userScale(). */
const SCALE_MIN = 0.8;
const SCALE_MAX = 1.2;
/** Glyph of the size indicator on the notch (two diagonal arrows, 22 px like the volume / brightness icons). */
const SIZE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M10 20H4v-6"/><path d="M20 4l-7 7"/><path d="M4 20l7-7"/></svg>';

export class IslandResize {
  constructor(private readonly i: Island) {}

  /** True while the island counts as focused: showing, the pointer on it, nothing else (tab wheel, a file drop) owning the mouse. */
  private focused(): boolean {
    const i = this.i;
    if (State.mode === "hidden" || i.collapsed || !i.wasInIsland || i.wheelUp || UploadSeq.isActive) return false;
    return !REQUIRE_WINDOW_FOCUS || document.hasFocus();
  }

  /** Listens on the island and on the tab dock (the dock is part of the island but sits outside its box). Not in the Settings preview. */
  wire() {
    if (inIslandPreview()) return;
    for (const el of [this.i.islandEl, this.i.tabDock.el]) {
      // Capture + not passive: runs before every tab's own wheel handler, and may cancel the page zoom.
      el.addEventListener("wheel", this.onWheel, { passive: false, capture: true });
    }
  }

  private onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();                          // Ctrl + wheel is the browser's page zoom: never over the island
    if (!this.focused()) return;
    e.stopPropagation();                         // and not a tab's own wheel (volume slider, day strip ...)
    State.lastActivity = performance.now();      // using it counts as activity: the open island does not fold under the pointer

    // deltaMode 0 = pixels (a mouse notch is 100), 1 = lines, 2 = pages
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
    if (dy === 0) return;
    const notches = Math.max(-3, Math.min(3, -dy / 100));   // wheel up (negative deltaY) = bigger; a fast flick moves at most 3 notches

    // An OPEN island folds to the small pill first (SIZE-ONE, 2026-11-30): the size is then judged and shown on the pill, and the
    // floor is the small island's (0.8), not the open tab's. collapse() sets the mode synchronously, so scaleNow() / scaleFloor() below are the pill's.
    if (State.mode === "expanded") this.i.collapse("Ctrl + wheel size");

    const geo = this.i.geometry;
    const now = geo.scaleNow();                                           // the scale the island is drawn at (Size, limited by the tab's floor)
    const next = Math.round(Math.min(SCALE_MAX, Math.max(geo.scaleFloor(), now + notches * STEP_PER_NOTCH)) * 1000) / 1000;

    // The stored value is the Size (islandScale) itself: one setting, no Open size any more.
    if (Math.abs(next - now) >= 0.0005) {
      State.extras = writeExtras({ islandScale: next });                  // Settings follows through the storage event
      traceLimited("island", 150, "size", `Ctrl + wheel: island size ${Math.round(now * 100)}% -> ${Math.round(next * 100)}%`);
    }
    // The size indicator on the notch: a resize glyph, "Size 100%" and the bar filled from 80 % (empty) to 120 % (full). Shown on every notch of the wheel,
    // also at the limit (the bar then sits at the end), and it goes away by itself after the HUD time (showHud's timer).
    this.i.showHud(SIZE_ICON, `Size ${Math.round(next * 100)}%`, (next - SCALE_MIN) / (SCALE_MAX - SCALE_MIN));
    if (Math.abs(next - now) >= 0.0005) this.i.animateGeometry(next < now, true);
    this.i.dirty = true;
    this.i.ensureRunning();
  };
}
