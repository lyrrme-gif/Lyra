/** IslandVoice — collaborator extracted from island.ts (Tidy 3, slice 8).
 *  Lyra's turn on the island: listening, thinking, speaking, dictation and Circle-to-ask phases, the typed command from the Chat tab
 *  (fold to the small notch, come back when she is done) and the one place that decides what the notch shows for her turn
 *  (`syncLyraStatus` -> `applyLyraStatus`, which also grows / shrinks the island for her strip at the top of an open tab).
 *  The state fields (`lyraSpeaking`, `lyraListening`, `lyraThinking`, `typed*`, `lyraStatusKind`, `lyraStatusQueued`, `dict*`, `circleState`)
 *  stay on the Island: other files read them (fsm.activityLive, islandGeometry, lyraStatus CSS hooks, client.ts).
 *  Behaviour is unchanged. island.ts keeps one-line public delegates for every method other code calls. */
import type { Island } from "./island";
import { State } from "../../shared/core/state";
import { Sound } from "../../shared/core/sound";
import { trace } from "../../shared/core/trace";
import type { LyraStatusKind } from "./lyraStatus";

export class IslandVoice {
  constructor(private readonly i: Island) {}

  /** Track the thinking phase for island behavior without showing an island indicator. */
  setThinking(on: boolean) {
    const i = this.i;
    if (on === i.lyraThinking) return; // state polling repeats itself: stay idempotent
    i.lyraThinking = on;
    if (on && i.typedHold) { i.typedHold = false; window.clearTimeout(i.typedHoldTimer); }   // the backend took over from the bridge
    trace("lyra", `thinking ${on ? "STARTED" : "ended"} (island ${State.mode}/${State.view})`);
    i.fsm.keepCompact = on || i.lyraListening || i.lyraSpeaking || i.keepNotch();
    if (on) {
      try { if (State.mode === "hidden") i.fsm.forcePetit("Lyra thinking"); } catch { /* */ }
      i.syncTimerChip();
    } else {
      i.syncKeepCompact();
      i.syncTimerChip();
    }
    if (i.spotifyState) i.syncSpotifyCompact();
    this.syncLyraStatus();
    i.dirty = true;
    i.ensureRunning();
  }

  // ── Typed command: small notch while Lyra works, then back to the Chat tab ────────────────────────────

  /** A command was typed in the Chat tab: fold to the small notch and show Thinking right away. */
  onTypedCommand() {
    const i = this.i;
    if (State.mode !== "expanded" || State.view !== "prompt" || i.searchResultOpen) return;   // a deck on screen stays as it is
    i.typedTurn = true;
    i.typedSpoke = false;
    i.typedGraceMs = 2600;
    i.typedHold = true;
    window.clearTimeout(i.typedReturnTimer);
    window.clearTimeout(i.typedHoldTimer);
    // If the backend never says "thinking" (offline, or a command that answers instantly) the bridge must not hang.
    i.typedHoldTimer = window.setTimeout(() => {
      i.typedHold = false;
      this.syncLyraStatus();
    }, 6_000);
    // The Chat tab STAYS open (user 2026-11-28): Lyra's strip (Mochi + Thinking, then the voice wave) shows at the TOP of the tab like on every tab
    // (voiceInTab: the island grows by the strip and shrinks back), so there is no fold to the notch and nothing to return to.
    this.syncLyraStatus();
  }

  /** client.ts: Lyra's answer arrived. A Mochi sound is not spoken, so there is no voice to wait for. */
  onTypedReply(mochi: boolean) {
    const i = this.i;
    if (!i.typedTurn) return;
    const bridged = i.typedHold;
    i.typedHold = false;
    window.clearTimeout(i.typedHoldTimer);
    if (mochi) i.typedGraceMs = 600;
    if (bridged) this.syncLyraStatus();   // the reply beat the backend's "thinking": let go of the bridge now
  }

  /** Stop the typed turn. `redraw`: the notch should drop its Thinking right away (e.g. the backend is unreachable). */
  endTypedTurn(redraw: boolean) {
    const i = this.i;
    if (!i.typedTurn && !i.typedHold) return;
    i.typedTurn = false;
    i.typedHold = false;
    i.typedSpoke = false;
    window.clearTimeout(i.typedReturnTimer);
    window.clearTimeout(i.typedHoldTimer);
    if (redraw) {
      i.syncKeepCompact();
      this.syncLyraStatus();
      this.returnToChat();
    }
  }

  /** Called whenever the notch's status changes: once Lyra is completely done, the Chat tab comes back. */
  private syncTypedReturn(kind: LyraStatusKind | null) {
    const i = this.i;
    if (!i.typedTurn) return;
    window.clearTimeout(i.typedReturnTimer);
    if (kind !== null) return;   // thinking / speaking: still her turn
    // After the voice has finished there is nothing left to wait for; before it, give the voice time to start.
    const wait = i.typedSpoke ? 450 : i.typedGraceMs;
    i.typedReturnTimer = window.setTimeout(() => {
      if (!i.typedTurn || i.lyraStatusKind !== null) return;
      i.typedTurn = false;
      i.typedSpoke = false;
      i.syncKeepCompact();
      if (i.appLaunchHudOn) return;   // LAUNCH-CARD-BLOB: the app-launch card owns the notch, no swell back to the Chat tab under it
      this.returnToChat();
    }, wait);
  }

  /** An app / folder launch card took the notch (island.ts onActivity app_launch): the typed command is finished, so there is no Chat tab to come back to.
   *  Unlike endTypedTurn(false) it also lets go of the "Thinking" bridge and redraws the status (the card can arrive before the reply). */
  dropTypedReturn() {
    const i = this.i;
    if (!i.typedTurn && !i.typedHold) return;
    const bridged = i.typedHold;
    i.typedTurn = false;
    i.typedHold = false;
    i.typedSpoke = false;
    window.clearTimeout(i.typedReturnTimer);
    window.clearTimeout(i.typedHoldTimer);
    if (bridged) this.syncLyraStatus();
  }

  /** Back to the empty Chat tab, but only if the island is still the small notch (you may have opened something else). */
  private returnToChat() {
    const i = this.i;
    if (State.mode !== "compact") return;
    i.pendingCompactClickView = "prompt";
    i.fsm.forceHome("typed command finished");
  }

  /**
   * One owner for the compact notch while Lyra has a turn: listening, then thinking, then speaking.
   * The notch shows her face (the Mochi, on the left) with "Listening" / "Thinking" / the white wave.
   */
  private syncLyraStatus() {
    const i = this.i;
    // applyState() calls setListening / setSpeaking / setThinking one after the other: decide once they have all run,
    // so listening -> thinking never passes through an empty notch (and the Mochi is not rebuilt in between).
    if (i.lyraStatusQueued) return;
    i.lyraStatusQueued = true;
    queueMicrotask(() => { i.lyraStatusQueued = false; this.applyLyraStatus(); });
  }

  private applyLyraStatus() {
    const i = this.i;
    const kind: LyraStatusKind | null = i.lyraListening ? "listening" : i.lyraSpeaking ? "speaking"
      : (i.lyraThinking || i.typedHold || i.dictProcessing || i.circleState === "looking") ? "thinking"
      : i.dictLinger ? "done" : i.circleState === "drawing" ? "circle" : null;
    const was = i.lyraStatusKind;
    i.lyraStatusKind = kind;
    // A turn inside an open tab: the strip shows at the TOP of the tab (lyraStatus.ts CSS) and the island is taller by VOICE_ROOM.
    // Both go when her turn is over (animateGeometry below shrinks the island back to the normal tab size).
    i.islandEl.classList.toggle("lyra-voice-tab", i.voiceInTab);
    i.syncTabStrip();   // her strip takes over from an activity strip (same height, no jump); the toast waits in the queue
    i.islandEl.classList.toggle("lyra-status", kind !== null);
    i.islandEl.classList.toggle("lyra-thinking", i.lyraThinking);
    i.lyraStatus.setDictation(kind !== null && (i.dictActive || i.dictProcessing || i.dictLinger), i.dictApp);
    i.lyraStatus.setCircle(i.circleState !== "");
    i.lyraStatus.set(kind);
    i.syncGameHud(false);   // the stats pill gives the notch to Lyra's turn at once (and takes it back when she is done)
    // The notch swells a little when her turn starts and settles when it ends (not between her own phases).
    if ((was === null) !== (kind === null)) {
      // The taller tabs need the tall native window while the strip is there (islandGeometry.voiceNeedsTall); it is let go after the shrink.
      if (State.mode === "expanded") i.chatPanel(i.wantsTall(State.mode, State.view));
      i.animateGeometry(kind === null);
    }
    this.syncTypedReturn(kind);
    // Her turn is over and the tab is still open: it gets a full auto-close delay again (the pointer is usually elsewhere by now).
    if (kind === null && was !== null && State.mode === "expanded" && !i.wasInIsland) i.fsm.activity();
    // Her turn is over: a notification that waited for the open tab comes out now.
    if (kind === null && was !== null && State.mode === "expanded") window.setTimeout(() => i.pumpToast(), 450);
  }

  /** The words you are saying, as you say them (backend "live_text"); `final` is the accurate text that replaces the guess. */
  onLiveText(text: string, final: boolean, source: string) {
    this.i.lyraStatus.setLive(text, final);
    // Dictation: the accurate text is pasted right after this, so the notch keeps it on screen for a moment.
    if (final && source === "dictation" && text.trim()) this.startDictLinger();
  }

  /** Dictation phases from the backend ("dictation_pill"): listening, processing, done, cancelled, idle. */
  onDictationPill(state: string, app: string) {
    const i = this.i;
    if (state === "listening") { i.dictActive = true; i.dictProcessing = false; i.dictLinger = false; i.dictApp = app; }
    else if (state === "processing") { i.dictActive = false; i.dictProcessing = true; }
    else if (state === "done") { i.dictActive = false; i.dictProcessing = false; this.startDictLinger(); return; }
    else { i.dictActive = false; i.dictProcessing = false; i.dictLinger = false; window.clearTimeout(i.dictLingerTimer); }   // cancelled / idle
    this.syncLyraStatus();
  }

  /** Circle to ask phases from the backend ("circle_pill"): drawing, looking, idle. */
  onCirclePill(state: string) {
    const i = this.i;
    i.circleState = state === "drawing" || state === "looking" ? state : "";
    // A hidden (auto-hidden) island comes up for it, like it does when Lyra listens or thinks.
    if (i.circleState !== "") { try { if (State.mode === "hidden") i.fsm.forcePetit("Circle to ask"); } catch { /* */ } }
    this.syncLyraStatus();
  }

  private startDictLinger() {
    const i = this.i;
    i.dictLinger = true;
    i.dictProcessing = false;
    window.clearTimeout(i.dictLingerTimer);
    i.dictLingerTimer = window.setTimeout(() => { i.dictLinger = false; this.syncLyraStatus(); }, 1700);
    this.syncLyraStatus();
  }

  /** The loudness envelope of the sentence Lyra is saying (backend "wave" event): drives the white wave. */
  feedWave(levels: number[], hz: number, startMs: number) {
    this.i.lyraStatus.feedWave(levels, hz, startMs);
  }

  /** Lyra started / stopped listening: the listening HUD owns the compact notch exclusively. */
  setListening(on: boolean) {
    const i = this.i;
    const wasListening = i.lyraListening;
    i.lyraListening = on;
    if (on) {
      this.endTypedTurn(false);   // a typed turn in flight is replaced by the voice one
      // Voice while a tab is open: the tab STAYS. The island grows by a strip at the TOP for Lyra (Mochi, your words, the
      // wave) and shrinks back when she is done, so there is nothing to return to (see voiceInTab). Tabs that drive a device,
      // and an open search card, keep the old fold-to-the-notch behaviour.
    }
    if (on !== wasListening) trace("lyra", `listening ${on ? "STARTED" : "ended"} (island ${State.mode}/${State.view})`);
    if (on !== wasListening && State.activityOn("listening")) {
      if (on) Sound.activity("listenOn");
      else Sound.activity("listenOff");
    }
    i.fsm.keepCompact = on || i.lyraThinking || i.keepNotch();
    i.islandEl.classList.toggle("lyra-listening", on);
    if (on) {
      try {
        if (State.mode === "hidden") i.fsm.forcePetit("Lyra listening");
        else if (State.mode === "expanded" && !i.tabCanHoldVoice()) {
          // (never true now: every open tab keeps its tab and gets her strip on top, see tabCanHoldVoice)
          i.collapse("Lyra listening");
        }
      } catch { /* */ }
      // Listening owns the notch just like speaking does. The existing PTT
      // activity HUD is the sole visible "Listening…" indicator.
      i.syncTimerChip();
    }
    if (!on && wasListening && i.volumeHudOn) {
      // The listening HUD is temporary. As soon as Lyra leaves the listening
      // state, release it so thinking/speaking/Spotify can take over cleanly.
      i.endVolumeHud();
    }
    if (on) {
      // Listening must never share the notch with Spotify, Mochi, or another
      // compact presentation. The PTT activity event will fill the HUD with
      // the existing PTT activity HUD provides the actual "Listening…" label.
      i.dirty = true;
      i.ensureRunning();
    }
    i.syncSpotifyCompact();
    if (!on) i.syncKeepCompact();
    this.syncLyraStatus();
    i.dirty = true;
    i.ensureRunning();
  }

  /** Lyra started / stopped talking; keep the island available during speech. */
  setSpeaking(on: boolean) {
    const i = this.i;
    if (on !== i.lyraSpeaking) trace("lyra", `speaking ${on ? "STARTED" : "ended"} (island ${State.mode}/${State.view})`);
    i.lyraSpeaking = on;
    if (on && i.typedTurn) { i.typedSpoke = true; i.typedHold = false; window.clearTimeout(i.typedHoldTimer); }
    i.fsm.keepCompact = on || i.lyraListening || i.lyraThinking || i.keepNotch();
    // The caption window shows the speaking indicator. Keep other island tabs intact.
    i.islandEl.classList.toggle("lyra-speaking", on && (State.mode !== "expanded" || State.view === "prompt"));
    // While she talks, keep the small notch available and clear competing chrome.
    if (on) {
      try {
        if (State.mode === "hidden") i.fsm.forcePetit("Lyra speaking");
      } catch { /* */ }
      // Speaking owns the compact notch. Hide the timer chip and all right-side
      // mini bots until speech has completely finished.
      i.syncTimerChip();
    } else {
      // The timer may have been running underneath the speech. Reveal it only
      // after the speaking state has ended.
      i.syncTimerChip();
    }
    // While she talks the notch shows her (Mochi + white wave, see syncLyraStatus); the music pill comes back when she is done.
    if (i.spotifyState) i.syncSpotifyCompact();
    if (!on) { i.syncKeepCompact(); i.armChatAutoClose(); }
    this.syncLyraStatus();
    i.dirty = true;
    i.ensureRunning();
  }
}
