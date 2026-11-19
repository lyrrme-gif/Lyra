/** IslandWheel — collaborator extracted from island.ts (Tidy 3, slice 6).
 *  The tab wheel: the island asks Rust to show it (right-click on the open island, the held shortcut, a voice command), then goes to the tab
 *  that was picked (`onWheelPick`) or notes that it went away without a choice (`onWheelClosed`).
 *  The state fields `wheelUp` and `browserSkinPicked` stay on the Island (setView reads `browserSkinPicked`, the debug flags read `wheelUp`).
 *  Behaviour is unchanged. island.ts keeps one-line public delegates for every method other code calls. */
import type { Island } from "./island";
import { Bridge } from "../../shared/core/bridge";
import { State } from "../../shared/core/state";
import { Sound } from "../../shared/core/sound";
import { trace } from "../../shared/core/trace";
import { tourSignal } from "../../shared/core/tour";
import { openBrowserSkin } from "./tabs/browser/browser";

// ── Tab wheel ───────────────────────────────────────────────────────────────
// The wheel is its own transparent window, shown by Rust at the cursor or in the middle of the
// screen, so it does not need the island to be open. The island only asks for it and then goes
// to the tab that was picked.
export class IslandWheel {
  constructor(private readonly i: Island) {}

  /** Shows the wheel. `hold` = opened by the held shortcut: letting go opens the tab you point at. */
  openWheel(atCursor: boolean, hold = false) {
    const i = this.i;
    if (State.paused || i.wheelUp) return;
    if (State.extras.navStyle === "scroller") {
      trace("wheel", "tab wheel ignored: switched off while the scroller is the navigation (Settings > Island)");
      return;
    }
    i.wheelUp = true;
    trace("wheel", `tab wheel opened (${hold ? "keyboard shortcut" : atCursor ? "right-click" : "by voice"})`);
    tourSignal("wheel-open", hold ? "shortcut" : atCursor ? "rightclick" : "voice");
    void Bridge.wheelOpen(atCursor, {
      views: State.tabs().map((d) => d.view),
      current: State.view === "empty" ? "overview" : State.view,
      hold,
      theme: State.theme,
    });
  }

  closeWheel() {
    const i = this.i;
    if (!i.wheelUp) return;
    i.wheelUp = false;
    void Bridge.wheelClose();
  }

  toggleWheel(atCursor: boolean) {
    if (this.i.wheelUp) this.closeWheel();
    else this.openWheel(atCursor);
  }

  /** The wheel window chose a tab (Rust has already hidden it). The Search menu sends "browser" (the plain Browser) or
   *  "browser:<skin>" (tiktok, instagram, youtube): the part after the colon is the skin. */
  onWheelPick(pick: string) {
    const i = this.i;
    i.wheelUp = false;
    const [view, skin = ""] = pick.split(":");
    if (view === "settings") {            // not an island tab: the wheel's Settings icon opens the Settings window
      trace("wheel", "wheel pick: 'settings' -> opening the Settings window");
      Sound.play("blip");
      void Bridge.openSettingsWindow();
      return;
    }
    trace("wheel", `wheel pick: '${view}'${State.tabFor(view) ? "" : "  (ignored: unknown or switched-off tab)"}`);
    const dest = State.tabFor(view);
    if (!dest || !State.viewAllowed(dest.view)) return;
    Sound.play("blip");
    tourSignal("wheel-pick", dest.view);
    i.fsm.forceHome(`wheel ${dest.view}`);
    if (dest.view === "browser") openBrowserSkin(skin);   // BEFORE the tab opens: it sets the card size and, if the skin changed, closes the old page
    i.browserSkinPicked = true;
    try { i.setView(dest.view); } finally { i.browserSkinPicked = false; }
  }

  /** The wheel window went away without a choice (Esc, a click outside it). */
  onWheelClosed() {
    this.i.wheelUp = false;
    trace("wheel", "wheel closed without a choice");
  }

  /** The global shortcut (hold Ctrl+CapsLock) and the voice command, from the backend. */
  onWheel(action: string) {
    const i = this.i;
    switch (action) {
      case "open":                       // shortcut pressed: the wheel appears at the cursor; a second press closes it
        if (i.wheelUp) this.closeWheel();
        else this.openWheel(true, true);
        break;
      case "stay": if (i.wheelUp) void Bridge.wheelCmd("stay"); break;       // it was only tapped: stay up
      case "commit": if (i.wheelUp) void Bridge.wheelCmd("commit"); break;   // it was held and let go
      case "show": this.openWheel(false); break;                                // by voice: middle of the screen
      case "close": this.closeWheel(); break;
    }
  }
}
