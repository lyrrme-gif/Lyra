/** IslandPointer — collaborator extracted from island.ts (Tidy 3, slice 5).
 *  The cursor: `onCursor` (hover, "is the pointer on the notch", the drop sequence cursor), the pointer dodge (the notch steps aside when the
 *  pointer touches it, comes back when it is held there or leaves) and the wake gesture (rest on the top edge to call the hidden island).
 *  The state fields (wasInIsland, dodgeZone, dodgeTimer, dodgeArmed, dodgeLeftAt, wakeDwellStart ...) stay on the Island, other code reads them.
 *  Behaviour is unchanged. The code text is kept as it was (`this.fsm...` through a getter) because engine/tests/desktop/test_autohide.py
 *  pins the tunables (DODGE_*, AUTOHIDE_DWELL_MS, WAKE_*) and the entry points by reading island.ts + islandPointer.ts. */
import type { Island } from "./island";
import { Bridge } from "../../shared/core/bridge";
import { State, readExtras } from "../../shared/core/state";
import { UploadSeq } from "../../shared/upload/sequence";
import { carry as mochiCarry } from "../../shared/mascot/carry";

/** Same margins as the Rust hit test (src-tauri/src/island.rs). Kept tight so the
 * area around the notch stays clickable (tabs, window buttons, links). */
const HIT_MARGIN = 6;
/** Slightly more forgiving once the full panel is open. */
const PANEL_MARGIN = 12;

/** Wake zone while hidden: only the middle of the top edge, not the full width. */
const WAKE_HALF_W = 160;
/** Pointer must be this close to the very top pixel row to count as touching the edge. */
const WAKE_EDGE_Y = 3;
/** Double-touch: second touch must come within this long after leaving the edge. */
/** Dwell: how long the pointer has to rest on the edge. */
const WAKE_DWELL_MS = 350;
/** Auto-hidden: how long the pointer rests at the top-centre before the notch comes back. */
const AUTOHIDE_DWELL_MS = 450;
/** Dodge (any Auto-hide mode): the pointer touching the compact notch makes it step aside so what is behind it can be clicked.
 *  Holding the pointer there this long brings it back. Set DODGE_ENABLED to false to turn the whole thing off. */
const DODGE_ENABLED = true;
const DODGE_HOLD_MS = 1500;
/** After the pointer has left the notch, it must stay away this long before the notch may dodge again (touching it again sooner does nothing). */
const DODGE_REARM_MS = 500;

export class IslandPointer {
  constructor(private readonly i: Island) {}

  private get fsm() { return this.i.fsm; }

  /** Last time a bare cursor event restarted the frame loop (10 / s is plenty). */
  private lastCursorKick = 0;

  /**
   * Takes the cursor from the page's own mouse events instead of Rust's poll.
   * Used where the OS has no global cursor position (Wayland): the events only
   * fire while the pointer is over the island, so leaving the window is
   * reported as a cursor far away, which is what the poll would have said.
   */
  followPageCursor() {
    window.addEventListener("mousemove", (e) => this.onCursor(e.clientX, e.clientY));
    window.addEventListener("mouseout", (e) => {
      if (e.relatedTarget == null) this.onCursor(-10_000, -10_000);
    });
  }

  /** Cursor in window-logical coordinates. */
  onCursor(x: number, y: number) {
    const i = this.i;
    State.mouse = { x, y };
    const rect = i.islandRect();
    State.mouseInIsland = { x: x - rect.x, y: y - rect.y };

    // Windows sends no cursor position with an OLE drag, so the drop sequence is
    // fed from the Win32 cursor poll instead — it runs throughout the drag.
    if (UploadSeq.isActive && !UploadSeq.dropped) {
      UploadSeq.updateCursor(State.mouseInIsland.x, State.mouseInIsland.y);
    }

    // While hidden, the window is the native wake strip. Rust keeps emitting the
    // cursor so we can recognise a deliberate "call Lyra" gesture instead of
    // waking on every hover (which stole clicks on tabs / window buttons).
    const margin = State.mode === "expanded" ? PANEL_MARGIN : HIT_MARGIN;
    let collapsedWake = false;
    // Dodge: the pointer left the spot where the notch stepped aside -> it comes back (or stays away under auto-hide).
    if (this.fsm.dodging && !this.inDodgeZone(x, y)) { this.clearDodgeTimer(); this.fsm.endDodge(); }
    if (i.collapsed && State.mode === "hidden" && !this.fsm.dodging) {
      collapsedWake = this.wakeGesture(x, y);
    } else {
      this.resetWakeGesture();
    }

    const inIsland = collapsedWake || (
      x >= rect.x - margin && x <= rect.x + rect.w + margin &&
      y >= rect.y - margin && y <= rect.y + rect.h + margin
    );

    if (collapsedWake && State.mode === "hidden") {
      this.fsm.peek(); // no-op unless auto-hide is on
      i.homeCollapseAt = null;
      i.collapsed = false;
      void Bridge.setCollapsed(false);
    }

    // Re-arm the dodge only after the pointer has been away from the notch (and the spot where it was) for DODGE_REARM_MS.
    // Touching it again sooner does nothing, so grazing it while moving around does not make it vanish again.
    const nowMs = performance.now();
    if (!i.dodgeArmed && i.dodgeLeftAt && nowMs - i.dodgeLeftAt >= DODGE_REARM_MS) i.dodgeArmed = true;
    if (!inIsland && !this.inDodgeZone(x, y)) { if (!i.dodgeLeftAt) i.dodgeLeftAt = nowMs; }
    else i.dodgeLeftAt = 0;
    if (inIsland && !i.wasInIsland) {
      if (!this.tryDodge(rect)) this.fsm.mouseEntered();
    }
    if (!inIsland && i.wasInIsland) {
      this.fsm.mouseLeft();
    }
    const hoverChanged = inIsland !== i.wasInIsland;
    i.wasInIsland = inIsland;
    // Discord pill: its quick buttons and its extra width follow the cursor REALLY being on the pill (the real box, no 6 px margin), not the looser inIsland.
    if (i.discordHudOn && State.mode === "compact") {
      const b = i.islandEl.getBoundingClientRect();
      const hot = x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
      if (i.discordPill.setHot(hot)) i.animateGeometry(!hot);
    } else {
      i.discordPill.setHot(false);
    }
    if (State.mode === "compact") {
      if (hoverChanged || (inIsland && !i.pulseOn && !i.islandEl.classList.contains("hovering"))) i.syncHover(inIsland);
      if (inIsland) i.invite.track(State.mouseInIsland.x, State.mouseInIsland.y, rect.w, rect.h);
    } else if (hoverChanged || i.islandEl.classList.contains("hovering")) {
      i.islandEl.classList.remove("hovering");
    }

    // A bare cursor event changes nothing on screen: only run the frame loop when hover really changed,
    // or while the island is open / mid-drop.
    if (hoverChanged || UploadSeq.isActive) i.ensureRunning();
    else if (inIsland || State.mode === "expanded") {
      // Pointer moving inside the island: 100+ events/s used to restart the frame loop each time. 10/s is plenty.
      const now = performance.now();
      if (now - this.lastCursorKick >= 100) { this.lastCursorKick = now; i.ensureRunning(); }
    }
  }

  private resetWakeGesture() {
    this.i.wakeDwellStart = 0;
  }

  /** The pointer just touched the compact notch: step aside so what is behind it can be clicked (see fsm.dodge). */
  private tryDodge(rect: { x: number; y: number; w: number; h: number }): boolean {
    const i = this.i;
    if (!DODGE_ENABLED || !readExtras().pointerDodge || !i.dodgeArmed) return false;   // Settings > Look > Pointer dodge
    if (State.mode !== "compact" || this.fsm.state !== "petit") return false;
    if (i.autoCtx.desktop) return false;                        // on the desktop (no app window focused) there is nothing behind the notch to click: no dodge, in both Auto-hide modes
    if (UploadSeq.isActive || mochiCarry.active) return false;   // a file is being dropped on it / the Mochi is being carried
    if (this.fsm.activityLive()) return false;                  // a volume bar, toast or Lyra's turn is on the notch: it is meant to be seen
    if (i.discordHudOn) return false;                           // the Discord voice pill has its own buttons and opens the call view on a click: it must never step aside under the pointer (user video 2026-11-30: the dodge made the click do nothing)
    if (!this.fsm.dodge()) return false;
    i.dodgeArmed = false;
    const cx = window.innerWidth / 2;
    i.dodgeZone = { dx: rect.x + rect.w / 2 - cx, hw: rect.w / 2 + HIT_MARGIN, top: rect.y - HIT_MARGIN, bottom: rect.y + rect.h + HIT_MARGIN };
    this.clearDodgeTimer();
    i.dodgeTimer = window.setTimeout(() => this.dodgeHold(), DODGE_HOLD_MS);
    return true;
  }

  private inDodgeZone(x: number, y: number): boolean {
    const z = this.i.dodgeZone;
    if (!z) return false;
    return Math.abs(x - window.innerWidth / 2 - z.dx) <= z.hw && y >= z.top && y <= z.bottom;
  }

  private clearDodgeTimer() {
    const i = this.i;
    if (i.dodgeTimer != null) { window.clearTimeout(i.dodgeTimer); i.dodgeTimer = null; }
  }

  /** The pointer has been held where the notch was: it comes back (a timer, so a perfectly still pointer works too). */
  private dodgeHold() {
    const i = this.i;
    i.dodgeTimer = null;
    if (!this.fsm.dodging) return;
    if (!this.inDodgeZone(State.mouse.x, State.mouse.y)) { this.fsm.endDodge(); return; }
    i.dodgeArmed = false;   // it returns under the pointer: no new dodge until the pointer has left it
    if (this.fsm.state === "hidden") {
      this.fsm.peek();
      i.homeCollapseAt = null;
      if (i.collapsed) { i.collapsed = false; void Bridge.setCollapsed(false); }
    } else {
      this.fsm.endDodge();
    }
  }

  /**
   * Decides whether the pointer is "calling" the hidden island: rest on the top edge for WAKE_DWELL_MS
   * (AUTOHIDE_DWELL_MS while auto-hidden).
   * Only the centre of the top edge counts, so tabs and window buttons in the
   * corners never trigger it.
   */
  wakeGesture(x: number, y: number): boolean {
    const dwellMs = this.fsm.suppressed ? AUTOHIDE_DWELL_MS : WAKE_DWELL_MS;
    // The collapsed window spans the whole display, so the centre is its own midpoint.
    const cx = window.innerWidth / 2;
    const inCentre = Math.abs(x - cx) <= WAKE_HALF_W;

    const onEdge = inCentre && y >= -HIT_MARGIN && y <= WAKE_EDGE_Y;
    const now = performance.now();

    if (!onEdge) { this.i.wakeDwellStart = 0; return false; }
    if (this.i.wakeDwellStart === 0) this.i.wakeDwellStart = now;
    return now - this.i.wakeDwellStart >= dwellMs;
  }
}
