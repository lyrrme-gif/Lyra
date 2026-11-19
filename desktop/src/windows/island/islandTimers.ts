/** IslandTimers — collaborator extracted from island.ts (Tidy 3, slice 7).
 *  Timers, reminders and the recording clock: the live timer state from the backend (`onTimers`), the compact timer chip (`syncTimerChip`),
 *  the quiet timer / music light (`syncAmbientFx`), calendar reminders (`checkReminders`), and the red recording pill's state
 *  (`onRecord`, `onCallRecord`, `syncRecordingFromBackend`).
 *  The state fields (`timerChip`, `timerTicker`, `timerSeen`, `timerTickSec`, `lastAlarmAt`, `recordingSince`, `screenSince`, `callSince`,
 *  `recordTicker`, `screenPausedMs`, `ambientKey`) stay on the Island: other files read them.
 *  Behaviour is unchanged. island.ts keeps one-line public delegates for every method other code calls. */
import type { Island } from "./island";
import { State } from "../../shared/core/state";
import { Sound } from "../../shared/core/sound";
import { dueNow } from "../../shared/core/calendarStore";
import { BACKEND_URL } from "../../shared/lyra/backend";
import type { FxKind } from "../../shared/activityFx/activityFx";
import { setTimerItems } from "./tabs/timer/timer";
import { getTimers, pickPrimary, valueMs, type TimersPayload } from "./timerChip";
import { LIVE_REC_CLOCK } from "./islandConstants";

export class IslandTimers {
  constructor(private readonly i: Island) {}

  // ── Timers ──────────────────────────────────────────────────────────────────

  /** Live timer state from the backend. The chip owns its own 250ms countdown. */
  onTimers(p: TimersPayload) {
    const i = this.i;
    if (!State.activityOn("timer")) p = { ...p, items: [] };
    setTimerItems(p);
    // A countdown that just ran out (not one the user cancelled): a small fanfare and a burst of light.
    const nowMs = Date.now();
    const seen = new Map<string, { kind: string; state: string; end: number | null }>();
    for (const it of p.items) seen.set(String(it.id), { kind: it.kind, state: it.state, end: it.end_ms ?? null });
    let finished = false;
    for (const [id, prev] of i.timerSeen) {
      const cur = seen.get(id);
      if (prev.kind !== "stopwatch" && prev.state === "running" && prev.end != null && Math.abs(nowMs - prev.end) < 4000 && (!cur || cur.state !== "running")) finished = true;
    }
    i.timerSeen = seen;
    if (finished && State.activityOn("timer") && !State.paused) {
      Sound.activity("timerDone");
      if (State.mode !== "expanded") i.fx.show("success", { color: "#ff9f0a", originX: 26, act: "timer" });
    }
    const had = i.timerChip.active();
    i.timerChip.setItems(p);
    const has = i.timerChip.active();
    i.tabDock.sync();

    if (has && i.timerTicker == null) {
      i.timerTicker = window.setInterval(() => { i.timerChip.tick(); i.paintSecondary(); this.timerCountdownTick(); this.syncAmbientFx(); }, 250);
    } else if (!has && i.timerTicker != null) {
      window.clearInterval(i.timerTicker);
      i.timerTicker = null;
    }

    if (has && !had) {
      // A timer just started: open Lyra on the Timer experience, unless the user
      // is busy in another expanded view.
      const busy = State.mode === "expanded" && State.view !== "overview" && State.view !== "timer";
      if (!busy) {
        i.fsm.forceHome("timer started");
        i.setView("timer");
      }
    }

    if (has !== had) {
      i.fsm.keepCompact = i.keepNotch();
      if (has && i.fsm.state === "hidden" && !i.fsm.dodging) {   // dodging: the notch comes back by itself when the pointer leaves (fsm.endDodge)
        i.fsm.forcePetit();
      } else if (!has && !i.keepNotch() && State.mode === "compact" && !i.wasInIsland) {
        if (i.toastOn || i.toastQueue.length) i.toastRevealed = true;
        else i.fsm.forceHidden();
      }
    }
    i.dirty = true;
    i.ensureRunning();
  }

  /** Calendar reminders that just came due surface as a notification. */
  checkReminders() {
    const i = this.i;
    for (const it of dueNow()) {
      i.lastAlarmAt = Date.now();
      Sound.alarm();
      i.onNotify({
        app: "reminder", kind: "reminder", sender: it.title,
        text: `${it.time}${it.repeat === "daily" ? " · every day" : ""}`, ts: Date.now(), durationMs: 8000,
      });
    }
  }

  // ── Recording (the red pill) ───────────────────────────────────────────────

  /** The backend says a screen recording started / stopped (core: ui_bridge "record" event, or the boot check). */
  onRecord(recording: boolean, startedAt?: number, pausedMs?: number | null) {
    const i = this.i;
    i.screenSince = recording ? (startedAt && startedAt > 0 ? startedAt : Date.now()) : null;
    i.screenPausedMs = recording && pausedMs != null ? pausedMs : null;
    this.applyRecording();
  }

  /** Recorded time shown on the red pill, in ms: frozen while only the screen recording is paused. */
  recElapsedMs(): number {
    const i = this.i;
    if (i.screenPausedMs !== null && i.callSince === null) return i.screenPausedMs;
    return Date.now() - (i.recordingSince as number);
  }

  recPaused(): boolean {
    return this.i.screenPausedMs !== null && this.i.callSince === null;
  }

  /** The Notetaker started / stopped recording a call (found by polling /p7/notetaker/status). */
  onCallRecord(recording: boolean, startedAt?: number) {
    this.i.callSince = recording ? (startedAt && startedAt > 0 ? startedAt : Date.now()) : null;
    this.applyRecording();
  }

  private applyRecording() {
    const i = this.i;
    const was = i.recordingSince !== null;
    const starts = [i.screenSince, i.callSince].filter((v): v is number => v !== null);
    i.recordingSince = starts.length ? Math.min(...starts) : null;
    const recording = i.recordingSince !== null;
    const ticking = LIVE_REC_CLOCK && recording && !this.recPaused();       // a paused clock does not move: no timer, no repaints
    if (ticking && i.recordTicker == null) {
      i.recordTicker = window.setInterval(() => i.paintSecondary(), 1000);   // keeps the clock moving (a seconds clock needs no more)
    } else if (!ticking && i.recordTicker != null) {
      window.clearInterval(i.recordTicker);
      i.recordTicker = null;
    }
    if (was !== recording) {
      i.fsm.keepCompact = i.keepNotch();
      i.dirty = true;
      i.ensureRunning();
    }
    i.paintSecondary();
  }

  /** Matches the red pill to the backend's real state: at boot, then at most every 30 s, so a missed "stopped" event
   *  (ffmpeg crashed …) can never leave it stuck on, and a Notetaker call recording shows up too. */
  syncRecordingFromBackend(): Promise<unknown> {
    const i = this.i;
    const get = (path: string) => fetch(`${BACKEND_URL}${path}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const screen = get("/record/status").then((d: { recording?: boolean; paused?: boolean; seconds?: number } | null) => {
      if (!d) return;                                         // backend not reachable: leave things as they are
      const rec = !!d.recording;
      const paused = rec && !!d.paused;
      if (rec !== (i.screenSince !== null) || paused !== (i.screenPausedMs !== null)) {
        this.onRecord(rec, rec ? Date.now() - (d.seconds ?? 0) * 1000 : 0, paused ? (d.seconds ?? 0) * 1000 : null);
      }
    });
    const call = get("/p7/notetaker/status").then((d: { recorder?: { recording?: boolean; elapsed?: number } } | null) => {
      if (!d || !d.recorder) return;
      const rec = !!d.recorder.recording;
      if (rec !== (i.callSince !== null)) this.onCallRecord(rec, rec ? Date.now() - (d.recorder.elapsed ?? 0) * 1000 : 0);
    });
    return Promise.all([screen, call]);
  }

  // ── Timer chip ─────────────────────────────────────────────────────────────

  private timerCountdownTick() {
    const i = this.i;
    if (State.mode !== "compact" || !i.timerChip.el.classList.contains("show")) { i.timerTickSec = -1; return; }
    const it = pickPrimary(getTimers().items, Date.now());
    if (!it || it.kind === "stopwatch" || it.state !== "running") { i.timerTickSec = -1; return; }
    const left = valueMs(it, Date.now());
    if (left <= 0 || left > 3000) { i.timerTickSec = -1; return; }
    const sec = Math.ceil(left / 1000);
    if (sec !== i.timerTickSec) { i.timerTickSec = sec; Sound.activity("timerTick"); }
  }

  /** The two kinds of light that stay on all the time (a running timer, music): quiet, never in the way of a notification. */
  syncAmbientFx() {
    const i = this.i;
    const k = i.fx.kind();
    if (k !== null && k !== "timer" && k !== "music") return;
    const timerOn = i.timerChip.el.classList.contains("show");
    const musicOn = !timerOn && i.isSpotifyCompactActive() && !i.toastOn && !i.pulseOn && !i.lyraListening && !i.lyraSpeaking;
    const want: FxKind | null = timerOn ? "timer" : musicOn ? "music" : null;
    const urgent = timerOn && i.timerChip.el.classList.contains("urgent");
    // Honour Settings → Live Activities → Glow for this activity. When glow is off, hide the light.
    const glow = !!want && State.glowOn(want === "timer" ? "timer" : "music");
    const key = want && glow ? `${want}${urgent ? "!" : ""}` : want ? `${want}~` : "";
    if (key === i.ambientKey) return;
    i.ambientKey = key;
    if (!want || !glow) { if (k === "timer" || k === "music" || k === null) i.fx.hide(); return; }
    const color = urgent ? "#ff453a" : want === "timer" ? (i.timerChip.el.style.getPropertyValue("--timer-accent") || undefined) : undefined;
    i.fx.show(want, { color });
  }

  /** Shows the live timer only in the compact notch, alongside/replacing music EQ. */
  syncTimerChip() {
    const i = this.i;
    // A timer can keep running while Lyra speaks, but its compact countdown must
    // wait until speech is completely finished so it never competes with the
    // voice wave. The same rule applies while the listening HUD owns the notch.
    const show =
      State.mode === "compact" &&
      !i.volumeHudOn &&
      !i.gameHudOn &&
      !i.lyraSpeaking &&
      !i.lyraListening &&
      !i.lyraThinking &&
      i.timerChip.active() &&
      i.activities.main() === "timer";
    i.timerChip.el.classList.toggle("show", show);
    i.islandEl.classList.toggle("timer-on", show);
    this.syncAmbientFx();
    // The timer owns the main island here, so it always has room for its label.
    i.timerChip.el.classList.toggle("with-music", false);
    if (show) i.timerChip.tick();
  }
}
