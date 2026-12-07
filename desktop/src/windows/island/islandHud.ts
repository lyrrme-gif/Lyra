/** IslandHud — collaborator extracted from island.ts */
import type { Island } from "./island";

import { Sound } from "../../shared/core/sound";
import { State } from "../../shared/core/state";
import { clear, h } from "../../shared/views/dom";
import { VOLUME_HUD_MS } from "./islandConstants";
import { volumeIconSvg, batteryIconSvg } from "./islandIcons";
import { traceLimited } from "../../shared/core/trace";

/** Headphones glyph of the Bluetooth connect pop-up (the charge is the green ring on its right, see showHud's `ring`). */
const BT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 12a7 7 0 0 1 14 0v3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><rect x="3" y="12.5" width="4" height="7" rx="1.6" fill="currentColor"/><rect x="17" y="12.5" width="4" height="7" rx="1.6" fill="currentColor"/></svg>';

export class IslandHud {
  constructor(private readonly i: Island) {}

  /** The label of the no-bar pop-up on screen ("" = a bar HUD): when it changes the pill width changes, see showHud. */
  private hudWidthKey = "";

  /** performance.now() until which the speaker-volume pop-ups stay quiet: connecting / disconnecting a Bluetooth device switches the
   *  audio output, Windows reports a "volume change" and the "Speakers" pill used to replace the device pop-up (and its battery ring). */
  private btQuietUntil = 0;

  /** True while the open island shows the Sounds (volume mixer) tab. */
  private onSoundsTab(): boolean {
    return State.mode === "expanded" && State.view === "volume";
  }

  showHudForced(iconHtml: string, label: string, durationMs?: number, spotifyUrl = "", subtitle = "", activityKind = "") {
    traceLimited(`hudf-${label}`, 1500, "hud", `activity card on the notch: '${label.slice(0, 40)}' kind=${activityKind || (subtitle ? "rich" : "simple")}${durationMs ? ` for ${durationMs}ms` : ""}`);
    this.i.suspendToast();
    this.i.activitySpotifyUrl = spotifyUrl;
    this.i.volumeHud.classList.toggle("recognition-result", !!spotifyUrl);
    this.i.volumeSpotify.classList.toggle("on", !!spotifyUrl);
    // Only touch the icon when it actually changed: re-creating it on every progress
    // tick is what made the spinner restart before it could finish a turn.
    if (this.i.volumeIcon.dataset.sig !== iconHtml) {
      this.i.volumeIcon.innerHTML = iconHtml;
      this.i.volumeIcon.dataset.sig = iconHtml;
    }
    this.i.volumeLabel.textContent = label;
    this.i.volumeSubtitle.textContent = subtitle || "";
    this.i.volumeHud.dataset.activityKind = activityKind || (subtitle ? "rich" : "simple");
    if (activityKind === "download") {
      // A download is a secondary activity when another compact activity is
      // already owning the island (Spotify, timer, app launch, voice, etc.).
      // In that case keep the primary activity visible and reduce the download
      // HUD to a small right-side progress circle.
      // The compact notch can only spare the little right-side circle when
      // another activity already owns it. In an expanded island there is room
      // for the complete download title/subtitle, even if Spotify is playing.
      const secondary =
        this.i.compactOrDodging() && !this.i.dlMain && (
          this.i.isSpotifyMediaActive() ||
          this.i.timerChip.active() ||
          this.i.appLaunchHudOn ||
          this.i.lyraListening ||
          this.i.lyraSpeaking
        );
      this.i.volumeHud.dataset.downloadCompact = secondary ? "1" : "0";
    } else {
      delete this.i.volumeHud.dataset.downloadPhase;
      delete this.i.volumeHud.dataset.downloadCompact;
    }
    this.i.volumeHud.classList.add("nobar", "activity");
    this.i.volumeFill.style.width = "0%";
    this.i.volumeThumb.style.left = "0%";

    const wasOn = this.i.volumeHudOn;
    if (State.mode === "hidden") {
      this.i.volumeRevealed = !this.i.fsm.keepCompact;
      this.i.fsm.reveal();
    }
    this.i.volumeHudOn = true;
    // Speaker HUD owns the compact notch while it is visible. Hide the Spotify
    // compact layer immediately so it cannot bleed through the volume slider.
    this.i.syncGameHud(false);   // game mode's stats pill steps aside at once (it used to overlap the HUD for up to a second)
    this.i.syncSpotifyCompact();
    this.i.volumeHud.style.removeProperty("opacity");
    this.i.volumeHud.classList.add("on");
    this.i.syncTabStrip();   // open tab: downloads, found songs, failures ... are the strip on top of it (tabStrip.ts)
    if (activityKind === "download") this.i.startDownloadSpinner();
    if (!wasOn) {
      this.i.animateGeometry(false);
    }
    this.i.dirty = true;
    this.i.ensureRunning();

    // Downloads own the HUD for the whole transfer. Repeated progress events keep
    // it alive, and the completion/failure event is the only thing that releases it.
    const holdForDownload = activityKind === "download" && !["success", "fail"].includes((this.i.volumeHud.dataset.downloadPhase || "").toLowerCase());
    const ms = holdForDownload ? 0 : (durationMs && durationMs > 0 ? durationMs : VOLUME_HUD_MS);
    if (this.i.volumeTimer != null) window.clearTimeout(this.i.volumeTimer);
    this.i.volumeTimer = null;
    if (ms > 0) this.i.volumeTimer = window.setTimeout(() => {
      this.i.volumeHud.classList.remove("activity");
      this.i.volumeHud.removeAttribute("data-activity-kind");
      this.i.volumeSubtitle.textContent = "";
      this.i.endVolumeHud();
    }, ms);
  }


  /** System speaker volume changed (keys, slider, mixer): show it in the notch. */
  onVolume(level: number, muted: boolean) {
    if (!State.activityOn("volume")) return;
    if (this.onSoundsTab() || performance.now() < this.btQuietUntil) return;   // the Sounds tab has its own sliders: no volume strip / glow / sound on top of it
    const shown = muted ? 0 : Math.max(0, Math.min(1, level));
    this.i.showHud(volumeIconSvg(level, muted), muted ? "Muted" : "Speakers", shown, () => {
      this.i.sfx("volume", { level: shown, muted });
    });
  }

  /** Display brightness changed (keys / slider): same Apple-style HUD with a sun. */
  onBrightness(percent: number, ts?: number) {
    if (!State.activityOn("brightness")) return;
    if (ts && Date.now() - ts > 8000) return;
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    const sun = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3L7 7M17 17l1.7 1.7M5.3 18.7L7 17M17 7l1.7-1.7"/></g></svg>';
    this.i.showHud(sun, "Brightness", p / 100, () => {
      this.i.sfx("brightness", { level: p / 100 });
    });
  }

  /** One app's own volume changed (Volume Mixer, Settings slider). Deliberately shows NOTHING: the notch HUD is only for the PC volume ("Speakers", see onVolume). (Amine 2, 2026-11-23; the old per-app "Spotify 81%" pill is removed.) */
  onAppVolume(_s: { app: string; level: number; muted: boolean; ts?: number }) {
    return;
  }

  /** Battery / charging pop-up: same HUD as the volume, with the charge as the bar. */
  onStatus(s: { text: string; percent: number; charging: boolean; ts?: number }) {
    if (s.ts && Date.now() - s.ts > 8000) return; // a buffered replay, not news
    const pct = Math.max(0, Math.min(100, Math.round(s.percent)));
    this.i.showHud(batteryIconSvg(pct, s.charging), `${s.text} ${pct}%`, pct / 100);
  }

  /** Bluetooth audio device connected / disconnected. Battery known on connect: battery icon + "<name> <pct>%" + the charge bar (like the laptop battery pop-up). Unknown / disconnect: headphones icon + text, no bar. */
  onBluetooth(s: { text: string; name?: string; connected?: boolean; battery?: number | null; update?: boolean; ts?: number }) {
    if (!State.activityOn("devices")) return;
    if (s.ts && Date.now() - s.ts > 8000) return;
    const gone = s.connected === false || /disconnect|removed|lost|unplug/i.test(s.text);
    const known = !gone && s.battery != null && Number.isFinite(s.battery);
    // The charge arrived a moment after the pop-up: only fill the bar into the pop-up that is still on screen (no second sound / light).
    if (s.update) {
      if (!known || !this.i.volumeHudOn) return;
      const name = (s.name || s.text || "Bluetooth").trim();
      if (!this.i.volumeLabel.textContent?.startsWith(name)) return;   // another pop-up (volume ...) took the notch meanwhile
      const pct = Math.max(0, Math.min(100, Math.round(s.battery as number)));
      this.i.showHud(BT_ICON, this.i.volumeLabel.textContent || `${name} connected`, null, undefined, pct);
      this.holdHud(2400);   // the ring has just appeared: let it be seen
      return;
    }
    this.btQuietUntil = performance.now() + 4000;   // the output switch that comes with it must not put the "Speakers" pill over this one
    const cue = () => {
      Sound.activity(gone ? "disconnect" : "connect");
    };
    if (known) {
      const pct = Math.max(0, Math.min(100, Math.round(s.battery as number)));
      const name = (s.name || s.text || "Bluetooth").trim();
      this.i.showHud(BT_ICON, s.text || `${name} connected`, null, cue, pct);
      return;
    }
    const icon =
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 12a7 7 0 0 1 14 0v3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><rect x="3" y="12.5" width="4" height="7" rx="1.6" fill="currentColor"/><rect x="17" y="12.5" width="4" height="7" rx="1.6" fill="currentColor"/></svg>';
    this.i.showHud(icon, s.text, null, cue);
    if (!gone) this.holdHud(4500);   // no charge yet: keep the pop-up up until the ring can be filled in (the late `update` message)
  }

  /** Keep the pop-up that is on screen for `ms` from now (showHud's own timer is 1.6 s). */
  private holdHud(ms: number) {
    if (!this.i.volumeHudOn) return;
    if (this.i.volumeTimer != null) window.clearTimeout(this.i.volumeTimer);
    this.i.volumeTimer = window.setTimeout(() => this.i.endVolumeHud(), ms);
  }

  /** Caps Lock / Num Lock / Scroll Lock switched on or off: icon + "Caps Lock On", no bar. Off = the same icon with a strike through it. */
  onLockKey(s: { key: string; on: boolean }) {
    const names: Record<string, string> = { caps: "Caps Lock", num: "Num Lock", scroll: "Scroll Lock" };
    const glyphs: Record<string, string> = {
      caps: '<path d="M12 3.8 4.8 11.6h4.2v4.2h6v-4.2h4.2L12 3.8z"/><path d="M9 20h6"/>',
      num: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M10.4 9.6 12.6 8v8"/>',
      scroll: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8v8M9.2 13.2 12 16l2.8-2.8"/>',
    };
    const name = names[s.key];
    if (!name) return;
    const strike = s.on ? "" : '<path d="M4.5 19.5 19.5 4.5" stroke-width="2.4"/>';
    const icon = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyphs[s.key]}${strike}</svg>`;
    this.i.showHud(icon, `${name} ${s.on ? "On" : "Off"}`, null);
  }

  /** Microphone in use: small privacy dot beside the notch. */
  onPrivacy(mic: boolean) {
    clear(this.i.privacyDots);
    if (mic) this.i.privacyDots.append(h("i", { class: "mic", title: "Microphone in use" }));
    this.i.privacyDots.classList.toggle("on", mic);
  }


  /** The green charge ring at the right end of a no-bar pop-up (Bluetooth device connected). null = no ring. Same drawing as the tab header's battery. */
  private ringPct = -1;
  private paintRing(pct: number | null) {
    const wrap = this.i.volumeRing;
    this.i.volumeHud.classList.toggle("has-ring", pct != null);
    if (pct == null) { this.ringPct = -1; return; }
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    if (p === this.ringPct) return;
    this.ringPct = p;
    wrap.dataset.level = p <= 10 ? "crit" : p <= 20 ? "low" : "ok";
    wrap.dataset.full = p >= 100 ? "1" : "0";
    wrap.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' +
      '<circle class="vr-t" cx="12" cy="12" r="10" fill="none" stroke-width="2.6"/>' +
      `<circle class="vr-g" cx="12" cy="12" r="10" fill="none" stroke-width="2.6" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${100 - p}" transform="rotate(-90 12 12)" style="opacity:${p > 0 ? 1 : 0}"/></svg>` +
      `<span class="vr-n">${p}</span>`;
  }

  /** Shared by the volume and battery pop-ups: icon + label + bar in the compact notch. */
  showHud(iconHtml: string, label: string, fill: number | null, cue?: () => void, ring: number | null = null) {
    // An open tab shows the HUD as a strip on top of it (island.ts syncTabStrip / tabStrip.ts), on EVERY tab: Music, Volume, Controls, Camera, Record ...
    // (user: "no exceptions"). Only while Lyra's own strip is up does it wait: it is skipped, as before.
    if (State.mode === "expanded" && !this.i.canStrip()) {
      traceLimited(`hud-skip-${label}`, 3000, "hud", `HUD '${label.slice(0, 30)}' NOT shown because Lyra's strip is up`);
      return;
    }
    traceLimited(`hud-${label}`, 1000, "hud", `HUD shown on the compact notch: '${label.slice(0, 30)}'${fill != null ? ` (${Math.round(fill * 100)}%)` : ""}`);

    this.i.suspendToast(); // the HUD wins; the notification comes back after it
    cue?.();             // its sound and its light (only now that it is really being shown)
    this.i.volumeIcon.innerHTML = iconHtml;
    this.i.volumeLabel.textContent = label;
    this.i.volumeHud.classList.toggle("nobar", fill == null);
    this.paintRing(ring);
    this.i.volumeFill.style.width = `${(fill ?? 0) * 100}%`;
    this.i.volumeThumb.style.left = `${(fill ?? 0) * 100}%`;

    const wasOn = this.i.volumeHudOn;
    if (State.mode === "hidden") {
      // Wake the compact notch for the HUD, and remember to put it back to sleep.
      this.i.volumeRevealed = !this.i.fsm.keepCompact;
      this.i.fsm.reveal();
    }
    this.i.volumeHudOn = true;
    this.i.syncGameHud(false);   // game mode's stats pill steps aside at once (it used to overlap the volume bar for up to a second)
    this.i.volumeHud.style.removeProperty("opacity");
    this.i.volumeHud.classList.add("on");
    this.i.syncTabStrip();   // open tab: the island grows by the strip for it
    // A no-bar pop-up is exactly as wide as its label (islandGeometry.ts sizeBase): when the text changes while it is already showing
    // (Caps Lock On -> Off, bar HUD -> no-bar HUD) the pill must follow, not only when it first appears.
    const widthKey = fill == null ? label + (ring != null ? "|ring" : "") : "";
    const widthChanged = widthKey !== this.hudWidthKey;
    this.hudWidthKey = widthKey;
    if (!wasOn || widthChanged) {
      this.i.animateGeometry(false);
    }
    this.i.dirty = true;
    this.i.ensureRunning();

    if (this.i.volumeTimer != null) window.clearTimeout(this.i.volumeTimer);
    this.i.volumeTimer = window.setTimeout(() => this.i.endVolumeHud(), VOLUME_HUD_MS);
  }

  endVolumeHud() {
    this.i.volumeTimer = null;
    if (this.i.dlWatchdog != null) { window.clearTimeout(this.i.dlWatchdog); this.i.dlWatchdog = null; }
    const endedKind = this.i.volumeHud.dataset.activityKind || "";
    // the card's own timer (showHudForced) clears data-activity-kind before it calls this, so the launch card is also known by its phase
    const launchEnded = endedKind === "app_launch" || this.i.volumeHud.dataset.launchPhase != null;
    this.i.stopDownloadSpinner();
    this.i.volumeHudOn = false;
    this.i.appLaunchHudOn = false;
    delete this.i.volumeHud.dataset.launchPhase;

    // A download reuses the volume HUD, so merely removing `on` is not enough:
    // the old activity class/data could leave the spinner painted/animated after
    // the transfer has already ended. Tear the download presentation down
    // completely before Spotify/other activities are re-synced.
    if (endedKind === "download") {
      const ring = this.i.volumeHud.querySelector<SVGElement>(".download-spinner-ring");
      if (ring) {
        ring.style.animation = "none";
        ring.style.strokeDashoffset = "0";
      }
      this.i.volumeHud.classList.remove("activity");
      delete this.i.volumeHud.dataset.activityKind;
      delete this.i.volumeHud.dataset.downloadPhase;
      delete this.i.volumeHud.dataset.downloadCompact;
      if (this.i.dlMain) { this.i.dlMain = false; this.i.activities.set("download", false); }
      this.i.volumeIcon.innerHTML = "";
      delete this.i.volumeIcon.dataset.sig;
      this.i.volumeLabel.textContent = "";
      this.i.volumeSubtitle.textContent = "";
      this.i.volumePct.textContent = "";
      this.i.volumeHud.removeAttribute("title");
      (this.i.volumeDlBar.firstElementChild as HTMLElement | null)?.style.setProperty("width", "0");
      // Hide immediately; do not wait for a geometry/frame update.
      this.i.volumeHud.style.opacity = "0";
    } else {
      this.i.volumeHud.classList.remove("activity");
      this.i.volumeHud.removeAttribute("data-activity-kind");
      delete this.i.volumeHud.dataset.downloadPhase;
      delete this.i.volumeHud.dataset.downloadCompact;
      if (launchEnded) {
        // claude 2026-12-01 (APP-LAUNCH-CARD): the launch card borrowed the download bar, the tint and the tooltip: give them back, and forget the
        // tile html so the next launch (even of the same app) builds it again and its pop-in plays.
        this.i.volumeHud.style.removeProperty("--lc-tint");
        this.i.volumeHud.removeAttribute("title");
        this.i.volumeDlBar.classList.remove("indeterminate");
        (this.i.volumeDlBar.firstElementChild as HTMLElement | null)?.style.setProperty("width", "0");
        delete this.i.volumeIcon.dataset.sig;
      }
    }
    this.i.volumeHud.classList.remove("on", "recognition-result");
    this.i.volumeHud.style.opacity = "0";
    this.i.volumeSpotify.classList.remove("on");
    this.i.activitySpotifyUrl = "";
    this.i.syncGameHud(false);   // the stats pill comes back together with the island shrinking, not up to a second later
    this.i.syncTabStrip();       // open tab: the strip goes and the island shrinks back
    this.i.animateGeometry(true);
    this.i.dirty = true;
    this.i.ensureRunning();
    // The HUD was the only reason the notch was up: let it go again.
    if (this.i.volumeRevealed) {
      this.i.volumeRevealed = false;
      if (!this.i.wasInIsland && State.mode === "compact" && !this.i.toastQueue.length) this.i.fsm.forceHidden();
    }
    // Re-read what is really alive and redraw the small islands, so nothing left over from this HUD (a download that
    // is no longer there, a second music pill) stays on the notch.
    this.i.refreshActivities();
    this.i.paintSecondary();
    this.i.syncSpotifyCompact();
    this.i.pumpToast();
  }

  sfx(name: Parameters<typeof Sound.activity>[0], o: Parameters<typeof Sound.activity>[1] = {}) {
    const now = performance.now();
    if ((name === "volume" || name === "brightness") && now - this.i.sfxAt < 85) return;
    this.i.sfxAt = now;
    Sound.activity(name, o);
  }


}
