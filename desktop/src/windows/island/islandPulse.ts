/** IslandPulse — collaborator extracted from island.ts (Tidy 3, slice 3).
 *  The "added" pulse: the compact notch reacting to something Lyra added by voice (to-do green, calendar / reminder red, timer orange),
 *  a found song, "Playing <song>", game mode on / off. In an open tab it is a banner strip instead (tabStrip.ts).
 *  The state fields (pulseOn, pulseKey, pulseBanner, pulseTimer ...) stay on the Island, other collaborators read them.
 *  Behaviour is unchanged. island.ts keeps private delegates `showPulse / playPulse / endPulse` so its call sites did not change. */
import type { Island } from "./island";
import { State } from "../../shared/core/state";
import { Sound } from "../../shared/core/sound";
import { trace } from "../../shared/core/trace";
import { artColor, describePulse, type PulseInfo } from "./pulse";

/** How long the normal "added" pulse stays up. */
export const PULSE_MS = 3200;
/** A found song stays up a bit longer than the normal pulse: long enough to read it and reach for the Spotify button
 *  (was 11 s: too long, claude 2026-11-28). While the pointer is on the notch the timer is pushed back 1.2 s at a time (armPulseTimer), so a person about to click never loses it. */
export const SONG_MS = 6000;
/** "Playing <song>" banner after a Spotify card was tapped. */
export const PLAY_MS = 5500;

export class IslandPulse {
  constructor(private readonly i: Island) {}

  showPulse(view: string, text: string, kind: string, status: "ok" | "fail", retries = 0) {
    // The volume HUD owns the notch for a moment: wait for it (a couple of tries at most).
    if (this.i.volumeHudOn && retries < 4) {
      window.setTimeout(() => this.showPulse(view, text, kind, status, retries + 1), 1000);
      return;
    }
    this.playPulse(describePulse(view, kind, status, text), view, status === "fail" ? PULSE_MS + 700 : PULSE_MS, status);
  }

  playPulse(info: PulseInfo, view: string, ms: number, status: "ok" | "fail", retries = 0) {
    const i = this.i;
    if (i.volumeHudOn && retries < 4) {
      window.setTimeout(() => this.playPulse(info, view, ms, status, retries + 1), 1000);
      return;
    }
    // The open island shows the banner as a strip on top of the tab (tabStrip.ts). While Lyra's own strip is up it waits (10 s at most).
    if (State.mode === "expanded" && !i.canStrip()) {
      if (retries < 10) window.setTimeout(() => this.playPulse(info, view, ms, status, retries + 1), 1000);
      return;
    }
    const key = `${view}|${info.kind}|${info.kind === "song" ? info.title : ""}`;
    const banner = State.mode === "expanded";
    trace("island", `'added' pulse: ${info.kind} on the compact notch (island ${State.mode})`);

    // Same kind again while it is up: bump the counter and flash again instead of stacking.
    if (i.pulseOn && i.pulseKey === key) {
      i.pulseCount++;
      i.pulse.bump(info, ms, i.pulseCount);
      this.armPulseTimer(ms);
      if (info.kind !== "song") Sound.play(status === "fail" ? "error" : "pop");
      return;
    }

    if (i.pulseOffTimer != null) { window.clearTimeout(i.pulseOffTimer); i.pulseOffTimer = null; }
    i.suspendToast();                                      // a notification waits its turn, it comes back after
    if (!banner && State.mode === "hidden") {
      i.pulseRevealed = !i.fsm.keepCompact;
      i.fsm.reveal();
    }
    i.pulseOn = true;
    i.syncGameHud(false);   // the stats pill steps aside for the announcement at once
    i.pulseView = view;
    i.pulseKey = key;
    i.pulseCompact = !!info.compact;
    i.pulseUrl = info.url || "";
    i.pulseBanner = banner;
    i.pulseCount = 1;
    if (banner) i.syncTabStrip();                          // open tab: the island grows by the strip for it
    const el = i.islandEl;
    this.setPulseColor(info.rgb);
    i.pulse.el.classList.toggle("banner", banner);
    el.classList.remove("pulse-off", "hovering");
    el.classList.toggle("pulse-fail", status === "fail" && !banner);
    // Restart the island's own glow animation even when a previous pulse is still showing.
    el.classList.remove("pulse-on");
    if (!banner) { void el.offsetWidth; el.classList.add("pulse-on"); }
    i.pulse.play(info, ms, 1);
    if (info.kind === "song" && info.art) {
      // The whole notch takes the colour of the album cover as soon as it can be read.
      void artColor(info.art).then((rgb) => { if (rgb && i.pulseOn && i.pulseKey === key) this.setPulseColor(rgb); });
    }
    if (info.kind !== "song") Sound.play(status === "fail" ? "error" : "pop");   // a song brings its own sound (recognition "found" / music)
    this.armPulseTimer(ms);
    if (!banner) i.animateGeometry(false);                 // springs wide: the overshoot is the "bounce"
    i.dirty = true;
    i.ensureRunning();
  }

  private setPulseColor(rgb: string) {
    this.i.islandEl.style.setProperty("--pl-rgb", rgb);
    this.i.islandEl.querySelector<HTMLElement>("#island-aura")?.style.setProperty("--pl-rgb", rgb);
    this.i.pulse.recolor(rgb);
  }

  private armPulseTimer(ms: number) {
    const i = this.i;
    if (i.pulseTimer != null) window.clearTimeout(i.pulseTimer);
    i.pulseTimer = window.setTimeout(() => {
      i.pulseTimer = null;
      // Do not pull it away from under the cursor: the person may be about to click it.
      if (i.wasInIsland && !i.pulseBanner && State.mode !== "expanded") this.armPulseTimer(1200);
      else {
        this.endPulse(false);   // a banner is a strip on top of the tab: the tab was never covered, so the island stays open (it used to close after a song on the Recognition tab)
      }
    }, ms);
  }

  /** `now`: the island is opening (or the pulse was clicked), so no slow fade-out. */
  endPulse(now: boolean) {
    const i = this.i;
    if (!i.pulseOn) return;
    if (i.pulseTimer != null) window.clearTimeout(i.pulseTimer);
    i.pulseTimer = null;
    i.pulseOn = false;
    i.syncGameHud(false);   // the stats pill comes back with the notch settling
    i.pulseKey = "";
    i.pulseCount = 0;
    i.pulse.stop();
    const el = i.islandEl;
    const wasBanner = i.pulseBanner;
    i.pulseBanner = false;
    if (wasBanner) i.syncTabStrip();                       // open tab: the strip goes and the island shrinks back
    el.classList.remove("pulse-on", "pulse-fail");
    if (!now && !wasBanner) {
      el.classList.add("pulse-off");                       // the glow fades out
      i.pulseOffTimer = window.setTimeout(() => { i.pulseOffTimer = null; el.classList.remove("pulse-off"); }, 520);
    } else {
      el.classList.remove("pulse-off");
    }
    if (State.mode === "compact") {
      if (i.wasInIsland) el.classList.add("hovering");     // the pointer is still on it: back to "open me?"
      i.animateGeometry(!i.wasInIsland);
    }
    i.dirty = true;
    i.ensureRunning();
    if (i.toastQueue.length) window.setTimeout(() => i.pumpToast(), 320);
    if (i.pulseRevealed && !now) {
      i.pulseRevealed = false;
      if (!i.wasInIsland && State.mode === "compact" && !i.toastQueue.length) i.fsm.forceHidden();
    } else if (now) {
      i.pulseRevealed = false;
    }
  }
}
