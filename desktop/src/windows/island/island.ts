// The island: DOM shell, sizing animation, Mochi placement, mouse handling.
// Mirrors IslandRootView.swift + IslandWindowController.swift.

import { Tracked, clamp } from "../../shared/core/anim";
import { Bridge, IS_TAURI, onDragDrop, onEvent } from "../../shared/core/bridge";
import { FileDropFx } from "../../shared/core/fileDropFx";
import {
  NOTCH_W, PANEL_H, PANEL_W,
  ROUNDED_CORNER, VIEW_LAYOUTS, chatPromptHeight,
  type IslandMode, type IslandViewName,
} from "../../shared/core/layout";
import { Sound } from "../../shared/core/sound";
import { carry as mochiCarry } from "../../shared/mascot/carry";
import { State, readExtras, writeExtras } from "../../shared/core/state";
import type { SearchResult } from "../../shared/core/state";
import { inIslandPreview } from "../../shared/core/previewProtocol";
import { themeForCover, cachedTheme } from "./tabs/music/musicTheme";
import { switchMusicTheme, themeSwitchBusy } from "./tabs/music/musicSwitchFx";
import { USC, UploadSeq } from "../../shared/upload/sequence";
import { buildTabDock, buildViews, type ViewActions, type ViewHost } from "./views/views";
import { h } from "../../shared/views/dom";
import { IslandStateMachine } from "./fsm";
import { setTimerItems } from "./tabs/timer/timer";
import { buildTimerChip, getTimers, pickPrimary, valueMs, type TimerChip, type TimersPayload } from "./timerChip";
import { ActivityManager } from "../../shared/core/activities";
import { setNowPlaying, spotifyPlaying } from "../../shared/core/nowPlaying";
import { emitMusic } from "../../shared/mascot/dock";
import { requestWatch, watchHoldsOpen, parseYouTubeId } from "./tabs/watch/watch";
import { browserHoldsOpen, openBrowserAt, openBrowserSkin } from "./tabs/browser/browser";
import { volumeHoldsOpen } from "./tabs/volume/volume";
import { dueNow } from "../../shared/core/calendarStore";
import { asFxKind, fxAdded } from "./views/addedFx";
import { appsDictationResult } from "./tabs/apps/apps";

import { isEco } from "../../shared/core/eco";
import { buildToast, type NotifyEvent, type Toast } from "./toast";
import { buildFx, glowEnabled, type Fx, type FxKind } from "../../shared/activityFx/activityFx";
import { buildPulse, artColor, describeMode, describePulse, describeSong, type Pulse, type PulseInfo } from "./pulse";
import { buildInvite, type Invite } from "./invite";
import { currentPosition, isSpotifySource, type SpotifyState } from "../../shared/spotify/model";
import { LyricsLine, type CurrentLine } from "./tabs/music/lyricsLine";
import { timedSpans, type TimedWord, type WordSpan } from "./tabs/music/lyricsFill";
/** Widest the lyrics-only pill gets (the Mochi slot adds 40 on top; the window is 1200 wide, so 760 x Size 150% = 1140 still fits). Longer lines wrap onto 2-3 rows. */
const LYRIC_PILL_MAX_W = 720;
/** A word lights up this long before its sung start (its fade-in takes a moment). */
const LYRIC_WORD_LEAD_MS = 40;
import { LyraStatus, type LyraStatusKind } from "./lyraStatus";
import "./tabStrip";   // side effect: injects the in-tab strip's CSS (a type-only import would be dropped by the compiler)
import type { TabStripKind } from "./tabStrip";
import { GameHud } from "./gameHud";
import { openableFor } from "../../shared/core/destinations";
import { trace } from "../../shared/core/trace";
import { BACKEND_URL } from "../../shared/lyra/backend";
import { tourSignal } from "../../shared/core/tour";
import { visiblePoll } from "../../shared/core/visiblePoll";
import { isReallyVisible } from "../../shared/core/visibility";
import { PEEK_SIZES } from "../../shared/core/layout";

import { LIVE_REC_CLOCK, VOLUME_HUD_MS, TOAST_MS, TOAST_STALE_MS, TOAST_MAX_WAIT_MS, fmtClock, type SecSlot } from "./islandConstants";
import { DEFAULT_CONTEXT, autoHidden, normalizeAutoHide, watchContext, type AutoHideContext } from "../../shared/core/autohide";
import { dlMiddleEllipsis, dlTileHtml } from "./downloadUi";
import { activityIconSvg, spotifyIconSvg } from "./islandIcons";
import { cleanCard } from "./islandSearch";
import { IslandDownloads } from "./islandDownloads";
import { IslandHud } from "./islandHud";
import { IslandToasts } from "./islandToasts";
import { IslandGeometry } from "./islandGeometry";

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

/** The three views the drop sequence owns; leaving them stops the engine. */
const UPLOAD_VIEWS: ReadonlySet<IslandViewName> = new Set(["upload", "uploading", "choose"]);

/** Seconds between the drop and the moment the progress bar starts filling. */
const PRE_PROGRESS = USC.T_PROG_START - USC.T_DROP;

const modeOrder = (m: IslandMode) => (m === "hidden" ? 0 : m === "compact" ? 1 : 2);

// ── Download card helpers ─────────────────────────────────────────────────────

/** Shorten in the middle so the extension (the useful part) stays visible. */


/** Pure white, Apple-style progress glyph: ring + bold arrow (check when done). */

/** One of the two small islands beside the main one. */

export class Island {
  readonly fsm = new IslandStateMachine();
  /** Collaborators (split from island.ts). */
  readonly downloads: IslandDownloads;
  readonly hud: IslandHud;
  readonly toasts: IslandToasts;
  readonly geometry: IslandGeometry;

  root: HTMLElement;
  islandEl!: HTMLElement;
  clipEl!: HTMLElement;
  contentEl!: HTMLElement;
  viewsEl!: HTMLElement;
  countdown!: HTMLElement;
  wakeStrip!: HTMLElement;
  spotifyCompact!: HTMLElement;
  spotifyArt!: HTMLImageElement;
  spotifyArtWrap!: HTMLButtonElement;
  spotifySpBadge!: HTMLElement;
  spotifyTitle!: HTMLElement;
  spotifyArtist!: HTMLElement;
  spotifyEq!: HTMLElement;
  volumeHud!: HTMLElement;
  volumeIcon!: HTMLElement;
  volumeLabel!: HTMLElement;
  volumeSubtitle!: HTMLElement;
  volumePct!: HTMLElement;
  lastDlSuccessAt = -1e9;
  dlWatchdog: number | null = null;
  /** Latest download update that arrived while the island was expanded (replayed on collapse). */
  pendingDownload: { s: any; at: number } | null = null;
  volumeDlBar!: HTMLElement;
  volumeFill!: HTMLElement;
  volumeThumb!: HTMLElement;
  volumeSpotify!: HTMLElement;
  activitySpotifyUrl = "";
  privacyDots!: HTMLElement;
  modeLight!: HTMLElement;   // glowing bar under the notch while game mode is on
  gameOn = false;
  /** Game mode's slim stats pill (gameHud.ts) is showing on the compact notch. */
  gameHudOn = false;
  readonly gameHud = new GameHud(() => this.syncGameHud());
  timerChip!: TimerChip;
  timerTicker: number | null = null;
  downloadSpinnerRaf: number | null = null;
  toast!: Toast;
  /** The light show around the notch (activityFx.ts): edge light, shockwaves, sparks. Same layer the Settings previews use. */
  fx!: Fx;
  fxAt = 0;
  sfxAt = 0;
  lastAlarmAt = 0;
  timerSeen = new Map<string, { kind: string; state: string; end: number | null }>();
  timerTickSec = -1;
  /** "Added" pulse on the compact notch (to-do green, calendar / reminder red, timer orange); see pulse.ts. */
  pulse!: Pulse;
  invite!: Invite;
  pulseOn = false;
  pulseView = "";
  pulseKey = "";
  pulseCompact = false;
  pulseUrl = "";
  /** The island is open: the pulse drops in as a floating banner over the tab instead of resizing the notch. */
  pulseBanner = false;
  pulseCount = 0;
  pulseTimer: number | null = null;
  pulseOffTimer: number | null = null;
  /** The pulse woke the island from hidden, so it puts it back to sleep when it ends. */
  pulseRevealed = false;
  lastHoverSound = 0;

  tabDock!: ViewHost;
  /** Clean island: true while the tab bar is showing (just switched tabs, or the pointer is over the island / the bar). */
  /** The tab wheel window is up (it lives in its own window: src/wheel, src-tauri/src/wheel.rs). */
  wheelUp = false;
  views!: Map<IslandViewName, ViewHost>;

  width = new Tracked(NOTCH_W);
  height = new Tracked(0);
  radius = new Tracked(ROUNDED_CORNER);


  running = false;
  lastFrame = 0;
  dirty = true;

  // Rust starts the window at full size so the launch greeting has room.
  collapsed = false;
  /** launch() has run: the notch may be raised straight away by a settings change. */
  launched = false;
  collapseTimer: number | null = null;
  /** The tall native panel (Chat / search results) is released only AFTER the island has finished shrinking. */
  chatPanelTimer: number | null = null;
  chatPanelWanted = false;
  /** What Rust last said about the desktop / apps / screen share (Settings → Island → Auto-hide). */
  autoCtx: AutoHideContext = DEFAULT_CONTEXT;
  wasInIsland = false;
  /** Dodge state (see fsm.dodge): where the notch was (relative to the screen centre, the window origin changes when it collapses). */
  dodgeZone: { dx: number; hw: number; top: number; bottom: number } | null = null;
  dodgeTimer: number | null = null;
  /** False after the notch came back under a held pointer, until the pointer has left it (no dodge-again loop). */
  dodgeArmed = true;
  /** When the pointer left the notch and its dodge zone (0 = it is on it). The dodge re-arms DODGE_REARM_MS later. */
  dodgeLeftAt = 0;
  // Wake hold state (hidden island only).
  wakeDwellStart = 0;
  /** Last shapes handed to Rust for the click-through test. */
  pushedKey: number[] = [];
  // ── Activities: main island + secondary islands ──────────────────────────
  activities = new ActivityManager();
  /** Up to two small islands beside the main one: left and right. Each side has its own element. */
  slots: Record<"left" | "right", SecSlot> = {
    left: { el: null as unknown as HTMLElement, id: null, shown: false, w: 0, key: "" },
    right: { el: null as unknown as HTMLElement, id: null, shown: false, w: 0, key: "" },
  };
  /** A screen recording is running (since this wall-clock time), reported by the backend. */
  recordingSince: number | null = null;
  /** The two things that can be recording: the screen (Record tab) and a call (Notetaker). recordingSince is the earlier of the two. */
  screenSince: number | null = null;
  callSince: number | null = null;
  recordTicker: number | null = null;
  static readonly LIVE_REC_CLOCK = LIVE_REC_CLOCK;
  static fmtClock = fmtClock;
  /** Set while the SCREEN recording is paused: the clock shows this many ms, frozen (the backend does not count pauses). */
  screenPausedMs: number | null = null;
  promoting = false;
  /** A download shown as its own floating island while something else owns the notch. */
  dlSec: { phase: string; pct: number | null } = { phase: "", pct: null };
  dlSecTimer: number | null = null;
  dlLast: Parameters<Island["onActivity"]>[0] | null = null;
  dlSecDoneSound = false;
  /** The user clicked the download island: it owns the notch and the other activity is the small one. */
  dlMain = false;
  srcIcons = new Map<string, string>();
  srcIconAt = 0;
  /** Clipboard was opened by an incoming file drag (and closes again afterwards). */
  dragOpenedClipboard = false;
  /** A file drag is currently over the page (browser drag events: what Windows delivers, see wireHtmlFileDrag). */
  htmlDragLive = false;
  htmlDragTimer = 0;
  homeCollapseAt: number | null = null;

  // Bot hover → love (IslandWindowController.botHoverIn)

  lastSyncedView: IslandViewName | null = null;
  /** Was the island open at the previous syncDom()? A tab "leave" slide only makes sense when it was (see syncDom). */
  private lastSyncedExpanded = false;
  viewTransitionTimer: number | null = null;
  viewTransitionSeq = 0;
  /** Views that were told `setActive(true)` and haven't been told it ended. */
  activeViews = new Set<IslandViewName>();
  /** View to open when the compact notch is clicked. Normally the home view,
   * but the Spotify notch should jump straight into Music. */
  pendingCompactClickView: IslandViewName | null = null;
  searchResultOpen = false;

  // Spotify compact mode lives inside the same notch as Mochi.
  spotifyState: SpotifyState | null = null;
  /** Synced lyrics for the notch (LRCLIB via the backend's /lyrics). */
  lyrics = new LyricsLine();
  /** When the last spotify-state arrived: the page advances the position from there. */
  spotifyReceivedAt = 0;
  /** What the second notch line currently shows (artist or a lyric). */
  artistShown: string | null = null;
  /** "lyrics": Spotify + synced lyrics, the pill shows only the current line. "intro": same, but before the first line (the song name).
   *  null: no lyrics / not Spotify, so the pill keeps its normal title + artist look. */
  lyricMode: "lyrics" | "intro" | null = null;
  private lyricCtx: CanvasRenderingContext2D | null = null;
  lyricTimer: number | null = null;
  /** Word by word (see paintLyricWords): the word spans of the shown line, their sung windows, how many are lit, which line, the fast timer. */
  private lyricWordEls: HTMLElement[] = [];
  private lyricSpans: WordSpan[] = [];
  private lyricOn = 0;
  private lyricLineKey = "";
  private lyricHasWords = false;
  private lyricWordTimer: number | null = null;
  private lyricWords: TimedWord[] | null = null;
  /** Settings > Live Activities > Now Playing > "Lyrics on the small island": "grow" (words appear, island grows) or "ghost" (whole line dim, words light up). */
  private lyricWordMode: "grow" | "ghost" = "grow";
  spotifyArtUrl: string | null = null;
  lyraSpeaking = false;
  /** True while Lyra is actively listening; this owns the compact notch exclusively. */
  lyraListening = false;
  /** Tracks the thinking phase so the island can stay available while Lyra responds. */
  lyraThinking = false;
  /**
   * A command typed in the Chat tab: the island folds to the small notch (Mochi + "Thinking", then the voice wave) and
   * comes back to the Chat tab once Lyra is done. `typedHold` bridges the moment before the backend says "thinking".
   */
  typedTurn = false;
  typedHold = false;
  typedSpoke = false;
  typedGraceMs = 2600;
  typedReturnTimer = 0;
  typedHoldTimer = 0;
  /**
   * True while Lyra's turn (listening / thinking / speaking) is shown as a strip at the TOP of the open tab: the island grows by the strip
   * (islandGeometry.ts VOICE_ROOM), the tab stays under it, and both go when her turn is over. Worked out from the live state on
   * purpose (not latched when she starts listening), so it also holds when the tab opens DURING her turn ("translate hello", "open music").
   */
  get voiceInTab(): boolean { return this.lyraStatusKind !== null && this.tabCanHoldVoice(); }
  /** Every open tab carries Lyra's voice strip (Recognition / Shazam, Camera, Record, Watch, Browser, an open search card ... : no exceptions, user's words). */
  tabCanHoldVoice(): boolean { return State.mode === "expanded"; }   // public: client.ts must not fold a tab when she starts speaking (it never does now)
  /** True only while onWheelPick opens the Browser: the wheel's Search menu has just chosen the skin (see setView). */
  private browserSkinPicked = false;
  /** Chat tab left alone (nothing typed, nothing moved) for CHAT_IDLE_MS: the island goes back to its small state. */
  static readonly CHAT_IDLE_MS = 8_000;
  chatIdleTimer: number | null = null;
  /** Lyra's turn drawn in the notch: Mochi on the left + "Listening" / "Thinking" / the white voice wave (lyraStatus.ts). */
  readonly lyraStatus = new LyraStatus();
  lyraStatusKind: LyraStatusKind | null = null;
  /**
   * Which live activity (besides Lyra's voice) is drawn as a strip at the TOP of the open tab: the island grows by TAB_STRIP_ROOM, the tab sits
   * under it, and the island shrinks back when the activity is over (tabStrip.ts). "" = none. Worked out from the live state by wantedStrip().
   */
  tabStripKind: TabStripKind = "";
  get stripInTab(): boolean { return this.tabStripKind !== "" && State.mode === "expanded"; }
  /** Can a live activity take the strip right now? EVERY open tab can carry it (Music, Recognition, Record, Camera, Watch, Browser, an open search card ...: no exceptions,
   *  user's words); only Lyra's own strip goes first. (tabCanHoldVoice() is for HER strip only and keeps its list.) */
  canStrip(): boolean { return State.mode === "expanded" && this.lyraStatusKind === null; }
  private wantedStrip(): TabStripKind {
    if (!this.canStrip()) return "";                      // Lyra's strip wins; every other open tab carries the strip
    // The HUD wins over a notification, as it does on the compact notch (the notification waits in the queue and comes back after).
    if (this.volumeHudOn) return "hud";
    // An "added" / "song found" banner (pulse.ts) is the strip too; the HUD above is shown over it for a moment, the banner comes back after.
    if (this.pulseBanner) return "pulse";
    return this.toastOn ? "toast" : "";
  }
  private resumeDownloadTimer = 0;
  /** A download report that arrived while Lyra's strip was up (see onActivity): show it as the strip now that hers is gone. Reports older than 20 s are dropped. */
  private resumePendingDownload(): void {
    const pend = this.pendingDownload;
    if (!pend || this.resumeDownloadTimer) return;
    if (performance.now() - pend.at > 20_000) { this.pendingDownload = null; return; }
    this.resumeDownloadTimer = window.setTimeout(() => {
      this.resumeDownloadTimer = 0;
      if (State.mode === "expanded" && this.canStrip() && this.pendingDownload === pend) this.onActivity({ ...pend.s, ts: Date.now() });
    }, 450);
  }
  /** Re-decide the strip. Called whenever the mode, the tab, Lyra's state or a toast changes. Safe to call any time. */
  syncTabStrip(): void {
    if (this.pendingDownload && State.mode === "expanded" && this.canStrip()) this.resumePendingDownload();   // a download that waited for Lyra's strip
    const kind = this.wantedStrip();
    if (kind === this.tabStripKind) return;
    const was = this.tabStripKind;
    this.tabStripKind = kind;
    this.islandEl.classList.toggle("activity-tab", kind !== "");
    if (kind) this.islandEl.dataset.strip = kind; else delete this.islandEl.dataset.strip;
    // A toast that lost its strip (Lyra started to talk, or the island closed) goes back to the queue and comes back later.
    if (was === "toast" && kind !== "toast" && this.toastOn && State.mode === "expanded") {
      this.suspendToast();
      window.setTimeout(() => this.pumpToast(), 600);
    }
    // Same for the HUD (volume, brightness, battery, Bluetooth): without its strip it would cover the whole tab, so it ends.
    if (was === "hud" && kind !== "hud" && this.volumeHudOn && State.mode === "expanded") this.endVolumeHud();
    // A pulse banner that lost its strip (Lyra started to talk) ends. (While the HUD takes the strip for a moment it only hides, see tabStrip.ts.)
    if (was === "pulse" && kind !== "pulse" && kind !== "hud" && this.pulseBanner && State.mode === "expanded") this.endPulse(true);
    // The island grows by the strip / shrinks back (same as Lyra's strip, see applyLyraStatus). The taller tabs need the tall native window meanwhile.
    if ((was === "") !== (kind === "")) {
      if (State.mode === "expanded") this.chatPanel(this.wantsTall(State.mode, State.view));
      this.animateGeometry(kind === "");
    }
    // The activity is over and the tab is still open: it gets a full auto-close delay again (the pointer is usually elsewhere by now).
    if (kind === "" && was !== "" && State.mode === "expanded" && !this.wasInIsland) this.fsm.activity();
    this.dirty = true;
    this.ensureRunning();
  }
  /** Dictation (hold Left Alt): listening -> processing (the accurate text is being made) -> done (it was pasted). */
  dictActive = false;
  dictProcessing = false;
  dictLinger = false;
  dictApp = "";
  dictLingerTimer = 0;
  /** Circle to ask (hold Ctrl and circle something): "drawing" while you circle, "looking" while she looks and explains. */
  circleState: "" | "drawing" | "looking" = "";

  /** Volume HUD: shown in the compact notch for a moment after the speaker volume changes. */
  volumeHudOn = false;
  /** True while an explicit app-open notification owns the compact notch. */
  appLaunchHudOn = false;
  volumeTimer: number | null = null;
  /** The HUD woke the island from hidden, so it puts it back to sleep when it ends. */
  volumeRevealed = false;

  /** Notification toast (Discord / WhatsApp / Telegram / calls / reminders), one at a time. */
  toastOn = false;
  toastCurrent: NotifyEvent | null = null;
  toastQueue: NotifyEvent[] = [];
  toastTimer: number | null = null;
  /** The toast woke the island from hidden, so it puts it back to sleep when it ends. */
  toastRevealed = false;

  /** Drop sequence bookkeeping: last tick played, and whether the ✓ has fired. */
  uploadTens = 0;
  uploadDone = false;

  constructor(root: HTMLElement) {
    this.downloads = new IslandDownloads(this);
    this.hud = new IslandHud(this);
    this.toasts = new IslandToasts(this);
    this.geometry = new IslandGeometry(this);
    this.root = root;
    this.build();
    this.wireFsm();
    this.wireInput();
    State.subscribe(() => {
      this.dirty = true;
      this.ensureRunning();
      const key = `${State.chatVisible().length}:${State.searchResult?.title ?? ""}`;
      if (key !== this.lastChatKey) { this.lastChatKey = key; this.armChatAutoClose(); }
      if (this.chatIdleTimer == null) this.armChatIdle();   // the Chat tab just opened (a timer already running is never pushed back here)
    });
    // Any interaction inside the island restarts the countdown.
    for (const ev of ["pointermove", "pointerdown", "keydown", "wheel"]) {
      this.islandEl.addEventListener(ev, () => { if (this.chatCloseTimer != null) this.armChatAutoClose(); }, { passive: true });
    }
    this.islandEl.addEventListener("pointerleave", () => this.armChatAutoClose());
    // Chat tab idle limit. Capture phase: the chat box stops its own keydown from bubbling.
    for (const ev of ["pointermove", "pointerdown", "keydown", "wheel", "input", "focusin"]) {
      this.islandEl.addEventListener(ev, () => this.armChatIdle(), { passive: true, capture: true });
    }
    this.islandEl.addEventListener("pointerleave", () => this.armChatIdle());
    // A command typed in the Chat tab (chat.ts) / the backend could not be reached (client.ts).
    window.addEventListener("lyra:chat-typed", () => this.onTypedCommand());
    window.addEventListener("lyra:typed-failed", () => this.endTypedTurn(true));
    // Settings window writes theme/position to the same localStorage keys.
    // storage events fire across Tauri webviews that share origin.
    window.addEventListener("storage", (e) => {
      if (e.key === "lyra-island-theme" || e.key === "lyra-island-position" || e.key === "lyra-ui-extras") {
        const extrasBefore = JSON.stringify(State.extras);
        State.reloadAppearance();
        // The Settings preview ignores a switch that changes nothing it shows (the Extra tabs): no re-measure, no motion, nothing.
        if (inIslandPreview() && e.key === "lyra-ui-extras" && JSON.stringify(State.extras) === extrasBefore) return;
        this.animateGeometry(false);
        if (e.key === "lyra-ui-extras") {
          this.syncSpotifyCompact();
          // Glow / activity toggles from Settings must apply at once (ambient + active FX).
          this.ambientKey = "";
          this.syncAmbientFx();
          const k = this.fx.kind();
          if (k && !glowEnabled(k)) this.fx.hide();
        }
      }
    });
    // Fallback poll in case storage events do not cross webviews.
    // Rate follows what the island is doing: full speed expanded, slow while compact/idle, very slow hidden.
    // Eco Mode further slows the fallbacks (event-driven path still reacts instantly).
    const every = (fast: number, compact: number, hidden: number, fn: () => void): void => {
      const loop = (): void => {
        if (isReallyVisible()) { try { fn(); } catch { /* keep the loop alive */ } }
        let ms = State.mode === "expanded" ? fast : State.mode === "compact" ? compact : hidden;
        if (isEco()) ms = Math.max(ms * 2, State.mode === "expanded" ? 600 : 2000);
        window.setTimeout(loop, ms);
      };
      window.setTimeout(loop, fast);
    };
    // Storage events (above) already apply Settings changes at once; this is only the safety net, so it can be slow.
    every(1000, 1500, 3000, () => {
      const before = `${State.theme}|${State.islandPosition}|${State.extras.islandScale}|${State.extras.openScale}`;
      State.reloadAppearance();
      if (`${State.theme}|${State.islandPosition}|${State.extras.islandScale}|${State.extras.openScale}` !== before) {
        this.animateGeometry(false);
      }
    });
    // Safety net: the clickable shapes are re-measured regularly, whatever happened in between.
    every(300, 1000, 2000, () => this.pushHitShapes());
    // Reminders are time-based, not visual: they keep their own steady clock (created once, not per timer).
    window.setInterval(() => this.checkReminders(), 15000);
  }

  // ── DOM ─────────────────────────────────────────────────────────────────────

  private build() {
    const actions: ViewActions = {
      setView: (v) => this.setView(v),
      collapse: () => this.collapse(),
      setFocus: (id) => {
        State.setFocus(id);
        Sound.play("blip");
      },
      openUrl: (url) => {
        if (url) void Bridge.openUrl(url);
      },
      toggleSound: () => {
        State.settings.soundEnabled = !State.settings.soundEnabled;
        Sound.setEnabled(State.settings.soundEnabled);
        void Bridge.saveSettings(State.settings);
        State.notify();
      },
      setVolume: (v) => {
        State.settings.soundVolume = v;
        Sound.setVolume(v);
        void Bridge.saveSettings(State.settings);
        State.notify();
      },
      setAutoClose: (s) => {
        State.settings.autoCloseInterval = s;
        this.applyAutoClose();
        void Bridge.saveSettings(State.settings);
        State.notify();
      },
      setTheme: (theme) => State.setTheme(theme),
      setIslandPosition: (position) => State.setIslandPosition(position),
      openSettingsWindow: () => void Bridge.openSettingsWindow(),
      setPeek: (on: boolean) => {
        if (State.peek === on) return;
        trace("island", `${State.view}: user switched to the ${on ? "SMALL peek card" : "FULL tab"}`);
        State.peek = on;
        State.lastActivity = performance.now();
        this.armAutoClose();
        this.animateGeometry(on);
        State.notify();
      },
      relayout: (shrinking: boolean) => this.animateGeometry(shrinking),
      blip: () => Sound.play("blip"),
    };

    this.wakeStrip = h("div", { id: "wake-strip" });
    this.countdown = h("div", { id: "countdown" });

    this.spotifyArt = h("img", { id: "spotify-compact-art", alt: "", draggable: "false" }) as HTMLImageElement;
    // Spotify badge on the cover (same mark as the full music tab); shown only when source is Spotify.
    const spIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    spIcon.setAttribute("viewBox", "0 0 24 24");
    spIcon.setAttribute("width", "100%");
    spIcon.setAttribute("height", "100%");
    spIcon.setAttribute("aria-hidden", "true");
    const spCircle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    spCircle.setAttribute("cx", "12");
    spCircle.setAttribute("cy", "12");
    spCircle.setAttribute("r", "12");
    spCircle.setAttribute("fill", "#1ED760");
    const spWaves = document.createElementNS("http://www.w3.org/2000/svg", "path");
    spWaves.setAttribute("fill", "none");
    spWaves.setAttribute("stroke", "#000");
    spWaves.setAttribute("stroke-width", "2.2");
    spWaves.setAttribute("stroke-linecap", "round");
    spWaves.setAttribute("d", "M7.5 15.2c2.8-1.2 6.2-1.2 9.2.2M6.6 12.1c3.5-1.6 7.9-1.6 11.6.3M5.8 8.9c4.1-1.9 9.3-1.9 13.6.4");
    spIcon.append(spCircle, spWaves);
    this.spotifySpBadge = h("span", { id: "spotify-compact-sp", "aria-hidden": "true" }, spIcon);
    this.spotifyArtWrap = h("button", {
      id: "spotify-compact-art-wrap",
      type: "button",
      title: "Toggle album colours",
      "aria-label": "Toggle album cover colours",
    }, this.spotifyArt, this.spotifySpBadge) as HTMLButtonElement;
    // Click the cover: toggle album-colour theming only — do not expand the island.
    this.spotifyArtWrap.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      switchMusicTheme(this.spotifyArtWrap, this.spotifyArtUrl || null, () => {
        const next = readExtras().musicTheme === "island" ? "music" : "island";
        writeExtras({ musicTheme: next });
        State.extras = readExtras();
        window.dispatchEvent(new CustomEvent("lyra:music-theme", { detail: next }));
        this.syncSpotifyCompact();
      }, { wipe: false });   // small pill: switch at once, no page-wide View Transition (it left the old colours up for ~1 s)
    });
    // Island expands on mousedown; keep the cover click from opening the full player.
    this.spotifyArtWrap.addEventListener("mousedown", (e) => {
      e.stopPropagation();
    });
    // Stay in sync when the full Music tab or peek player toggles album colours.
    window.addEventListener("lyra:music-theme", () => {
      this.playColorSwitchAnim();
      this.syncSpotifyCompact();
      this.paintSecondary();   // the small music island follows the album-colour switch too
    });
    this.spotifyTitle = h("div", { id: "spotify-compact-title" });
    this.spotifyArtist = h("div", { id: "spotify-compact-artist" });
    this.spotifyEq = h("div", { id: "spotify-compact-eq" }, h("i"), h("i"), h("i"), h("i"));
    const spotifyText = h("div", { id: "spotify-compact-text" }, this.spotifyTitle, this.spotifyArtist);
    this.spotifyCompact = h("div", { id: "spotify-compact" }, this.spotifyArtWrap, spotifyText, this.spotifyEq);

    this.volumeIcon = h("span", { id: "volume-hud-icon" });
    this.volumeLabel = h("span", { id: "volume-hud-label", text: "Speakers" });
    this.volumeSubtitle = h("span", { id: "volume-hud-subtitle" });
    this.volumeFill = h("div", { id: "volume-hud-fill" });
    this.volumeThumb = h("div", { id: "volume-hud-thumb" });
    const volumeTrack = h("div", { id: "volume-hud-track" }, this.volumeFill, this.volumeThumb);
    this.volumeSpotify = h("button", {
      id: "volume-hud-spotify",
      type: "button",
      title: "Open in Spotify",
      "aria-label": "Open recognized song in Spotify",
    }) as HTMLButtonElement;
    this.volumeSpotify.innerHTML = spotifyIconSvg(18);
    const volumeText = h("div", { id: "volume-hud-text" }, this.volumeLabel, this.volumeSubtitle);
    this.volumePct = h("span", { id: "volume-hud-pct" });
    this.volumeDlBar = h("div", { id: "volume-hud-dlbar" }, h("i"));
    this.volumeHud = h("div", { id: "volume-hud" }, this.volumeIcon, volumeText, this.volumePct, volumeTrack, this.volumeSpotify, this.volumeDlBar);
    this.volumeSpotify.addEventListener("mousedown", (e) => {
      e.stopPropagation();
      if (this.activitySpotifyUrl) void Bridge.openUrl(this.activitySpotifyUrl);
    });
    this.volumeSpotify.addEventListener("click", (e) => {
      e.stopPropagation();
    });
    this.privacyDots = h("div", { id: "privacy-dots" });
    this.modeLight = h("div", { id: "island-modelight", "aria-hidden": "true" });
    this.toast = buildToast();
    this.toast.onAnswer = () => this.clickToast();
    this.toast.onDecline = () => this.declineToast();
    this.pulse = buildPulse();
    this.pulse.el.addEventListener("mousedown", (e) => {
      if (!this.pulseBanner) return;                       // (the compact pulse is handled by the island's own click)
      e.stopPropagation();
      const url = this.pulseUrl;
      this.endPulse(false);
      if (url) void Bridge.openUrl(url);
      // (The banner is a strip on top of the tab now: nothing is covered, so the island stays open, also on the Recognition tab.)
    });
    for (const t of ["click", "mouseup"] as const) {
      this.pulse.el.addEventListener(t, (e) => { if (this.pulseBanner) e.stopPropagation(); });
    }
    this.invite = buildInvite();
    this.timerChip = buildTimerChip();

    this.tabDock = buildTabDock(actions);
    this.views = buildViews(actions, () => {
      // The Apps tab grows into a big chat when a conversation opens: the native window must be tall first.
      if (State.view === "apps") this.chatPanel(this.wantsTall(State.mode, State.view));
      this.animateGeometry(false);
    });
    this.viewsEl = h("div", { id: "views" });
    for (const v of this.views.values()) this.viewsEl.append(v.el);
    this.contentEl = h("div", { id: "content" }, this.viewsEl);

    this.clipEl = h(
      "div",
      { id: "island-clip" },
      this.contentEl,
    );
    this.islandEl = h(
      "div",
      { id: "island" },
      this.clipEl,
      this.countdown,
      this.spotifyCompact,
      this.timerChip.el,
      this.volumeHud,
      this.privacyDots,
      this.modeLight,
      this.gameHud.el,
      this.toast.el,
      this.lyraStatus.el,
      this.pulse.aura,
      this.pulse.el,
      ...this.invite.els,
    );
    this.fx = buildFx(this.islandEl);
    this.fx.onHide = () => { this.ambientKey = ""; this.syncAmbientFx(); };   // a one-shot ended: bring the quiet light back


    this.slots.right.el = h("div", { id: "island-secondary", class: "isl-sec", "data-side": "right" });
    this.slots.left.el = h("div", { id: "island-secondary-left", class: "isl-sec", "data-side": "left" });
    // The dock grows and shrinks as temporary tabs come and go: keep its hit shape exact.
    new ResizeObserver(() => { this.dirty = true; this.ensureRunning(); }).observe(this.tabDock.el);
    window.addEventListener("lyra-collapse", () => this.collapse("Closed"));
    // The Mochi became available / unavailable for the left slot of the activities (notchMochi.ts): the notch makes room or gives it back.
    window.addEventListener("lyra:mochi-slot", () => { if (State.mode === "compact") this.animateGeometry(false); });
    // A search card in the conversation was tapped: show that deck again.
    window.addEventListener("lyra:reopen-search", (e) => { const r = (e as CustomEvent<SearchResult>).detail; if (r) this.showSearchResult(r); });
    for (const side of ["left", "right"] as const) {
      this.slots[side].el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.slots[side].id === "record") {
          // The red pill opens the Record tab (stop button). Go through the FSM, like every other way of opening a tab,
          // so the auto-close timer is armed; calling expand() directly left the FSM in "petit" and the panel never closed.
          this.fsm.forceHome("record pill");
          this.setView("record");
          return;
        }
        this.promoteSecondary(side);
      });
    }
    this.root.append(this.wakeStrip, this.islandEl, this.tabDock.el, this.slots.left.el, this.slots.right.el);

    if (IS_TAURI) {
      void onEvent<SpotifyState>("spotify-state", (next) => {
        const wasActive = this.isSpotifyMediaActive();
        const prevS = this.spotifyState;
        this.spotifyState = next;
        if (!prevS || prevS.trackKey !== next.trackKey || prevS.status !== next.status || prevS.running !== next.running) {
          trace("music", `${next.source || "player"}: ${next.running ? next.status : "not running"}${next.title ? ` - "${String(next.title).slice(0, 40)}"` : ""}` +
            `${prevS && prevS.trackKey !== next.trackKey ? " (track changed)" : ""}; compact music pill ${this.isSpotifyCompactActive() ? "SHOWN" : "not shown"} (island ${State.mode})`);
        }
        this.spotifyReceivedAt = performance.now();
        setNowPlaying({ running: next.running, status: next.status, title: next.title, artist: next.artist, source: next.source || "" });
        emitMusic(spotifyPlaying());   // the floating Mochi + subtitles live in other windows
        this.lyrics.track(next, () => this.paintArtistLine());
        this.syncLyricTicker();
        if (!next.running) this.spotifyArtUrl = null;
        else if (next.artChanged) this.spotifyArtUrl = next.art;
        setNowPlaying({ artUrl: this.spotifyArtUrl });

        // Spotify owns the compact notch for the whole lifetime of a track.
        // This deliberately includes PAUSED: pausing should freeze the notch,
        // not hand it back to the Mochi/hover auto-hide system.
        this.fsm.keepCompact = this.keepNotch();
        if (this.fsm.keepCompact && !wasActive && this.fsm.state === "hidden" && !this.fsm.dodging) {
          this.fsm.forcePetit();
        } else if (!this.fsm.keepCompact && wasActive && !this.wasInIsland) {
          this.fsm.forceHidden();
        }

        this.syncSpotifyCompact();
        // At launch the notch can come up as the small idle circle before the first Spotify state
        // arrives (Spotify was already open). The size is only recomputed on mode changes, so it
        // stayed circle-sized with the cover squeezed inside: resize it now that music is known.
        if (State.mode === "compact" && wasActive !== this.isSpotifyMediaActive()) {
          this.animateGeometry(false);
          window.setTimeout(() => { if (State.mode === "compact") this.animateGeometry(false); }, 60);
        }
        this.dirty = true;
        this.ensureRunning();
      }).then(() => Bridge.musicView(true));
    }

    this.applyGeometry();
  }

  // ── FSM ─────────────────────────────────────────────────────────────────────

  private wireFsm() {
    this.applyAutoClose();
    this.fsm.petitToHiddenDelay = State.settings.compactAutoHideInterval;
    void watchContext((c) => { this.autoCtx = c; this.syncAutoHide(); });
    // Chat is an active workspace, not a transient notification. Keep it open while
    // the user is composing/reading, including the first empty Chat launch.
    this.fsm.activityLive = () => this.volumeHudOn || this.toastOn || this.pulseOn || this.lyraStatusKind !== null;
    this.fsm.holdOpen = () => State.lyricsOpen || State.view === "prompt" || State.view === "camera" || watchHoldsOpen() || browserHoldsOpen() || volumeHoldsOpen() || State.recognitionBusy || this.pulseBanner || mochiCarry.active || this.voiceInTab || this.stripInTab;   // mochiCarry: the Mochi is being dragged out of its tab; voiceInTab: Lyra is talking in this tab, so the auto-close timer must not fold it to the small pill under her
    this.fsm.onTransition = (from, to) => {
      // One line per open / close, with what caused it: lyra.log is where to look
      // when the island does something unexpected.
      void Bridge.log(`island: ${from} -> ${to} (${this.fsm.lastReason})`);
      trace("island", `FSM ${from} -> ${to}  because: ${this.fsm.lastReason}  | pointer ${this.wasInIsland ? "IS" : "is not"} on the island, pinned=${State.isPinned}, holdOpen=${this.fsm.holdOpen()}`);
      switch (to) {
        case "hidden":
          if (this.keepNotch() && !this.fsm.dodging) {
            // window to the wake strip while Spotify owns the notch.
            this.fsm.keepCompact = true;
            this.fsm.forcePetit();
          } else {
            this.setMode("hidden");
          }
          break;
        case "petit":
          if (from === "hidden") Sound.play("peek");
          this.setMode("compact");
          if (!this.wasInIsland) this.fsm.mouseLeft();
          break;
        case "home": {
          const view = this.pendingCompactClickView ?? State.defaultView();
          this.pendingCompactClickView = null;
          this.expand(view);
          if (!this.wasInIsland) this.fsm.mouseLeft();
          break;
        }
      }
      State.notify();
    };
  }

  launch() {
    // Screen-recording state is pushed by the backend; a Notetaker call is not, so this catches both a missed
    // event and a call that started elsewhere. Runs at boot, then at most once per 30 s, never while the window
    // is hidden (the timer is cleared, see core/visiblePoll.ts). Hovering the island asks again if 30 s have passed.
    const recPoll = visiblePoll(() => this.syncRecordingFromBackend(), { ms: 30_000, floorMs: 30_000 });
    this.islandEl.addEventListener("pointerenter", () => recPoll.poke(), { passive: true });
    this.launched = true;
    this.fsm.launch();
  }

  // ── Mode / view ─────────────────────────────────────────────────────────────

  setMode(mode: IslandMode) {
    const prev = State.mode;
    if (mode === prev) return;
    State.mode = mode;
    if (mode !== "expanded" && this.pulseBanner) this.endPulse(true);   // closed by hand: the banner goes with it
    if (mode === "expanded") State.openedAt = performance.now();
    // Opening the panel (e.g. a click on the notch while a HUD is up) ends the HUD at once;
    // otherwise it would stay stretched across the panel until its timer runs out.
    // A running DOWNLOAD is the exception: it stays and becomes the strip on top of the tab (tabStrip.ts), the transfer is not over.
    if (mode === "expanded" && this.volumeHudOn && this.volumeHud.dataset.activityKind !== "download") {
      if (this.volumeTimer != null) window.clearTimeout(this.volumeTimer);
      this.volumeRevealed = false; // the user opened the notch: it must not go back to sleep
      this.endVolumeHud();
    }
    // Recompute the download's secondary/primary presentation whenever the
    // notch changes mode. A download that started on Home must become a tiny
    // circle if Spotify is now owning the compact notch.
    if (this.volumeHudOn && this.volumeHud.dataset.activityKind === "download") {
      if (mode === "expanded") {
        this.volumeHud.dataset.downloadCompact = "0";   // in an open tab it is the full strip (never the little circle); syncDom() gives it the strip
      } else {
        const secondary = mode === "compact" && !this.dlMain && (
          this.isSpotifyMediaActive() || this.timerChip.active() ||
          this.appLaunchHudOn || this.lyraListening || this.lyraSpeaking
        );
        this.volumeHud.dataset.downloadCompact = secondary ? "1" : "0";
      }
    }
    if (mode !== "expanded" && this.pendingDownload) {
      const pend = this.pendingDownload;
      this.pendingDownload = null;
      if (performance.now() - pend.at < 20_000) {
        window.setTimeout(() => {
          if (State.mode !== "expanded") this.onActivity({ ...pend.s, ts: Date.now() });
        }, 450);
      }
    }
    // The Spotify compact content lives in this same notch, so re-evaluate it
    // whenever Lyra changes mode. This matters when Spotify is paused: its media
    // state may not emit another event just because the notch wakes up.
    this.syncSpotifyCompact();
    if (mode === "expanded") {
      Sound.play("open");
    }
    // Restore the normal native window first, then grow it for an expanded Chat.
    // updateWindowCollapsed() can call setCollapsed(false), which reapplies the
    // normal panel geometry. Doing Chat sizing before that call made the native
    // window shrink back and clip the expanded Chat/dock.
    const tallChat = this.wantsTall(mode, State.view);
    // A toast shows in the open panel too, as a small card at the top (see .in-panel).
    this.toast.el.classList.toggle("in-panel", mode === "expanded");
    // Notifications never show on the open island: a showing one goes back to the queue, and
    // the waiting ones come out again (if still fresh) once the island has closed.
    if (mode === "expanded") {
      this.endPulse(true); this.islandEl.classList.remove("hovering"); this.suspendToast();
      // The open island shows a notification as a strip on top of the tab (tabStrip.ts), once it has opened.
      window.setTimeout(() => this.pumpToast(), 450);
    }
    else if (prev === "expanded") window.setTimeout(() => this.pumpToast(), 350);
    if (prev === "expanded") {
      Sound.play("close");
      State.isPinned = false;
      void Bridge.focusWindow(false);
    }
    if (mode !== "expanded") {
      // Nothing can be seen of the sequence once the island is shut, and leaving
      // it running would keep the frame loop awake — the island must cost
      // nothing while hidden.
      UploadSeq.deactivate();
    }
    // Game mode's stats pill follows the island AT ONCE: it used to wait for its 1 s tick, so on a click the CPU / GPU numbers
    // stayed over the opening Music tab (and, on the way back, the pill came late). The size is animated just below.
    this.syncGameHud(false);
    this.updateWindowCollapsed();
    // Apply Chat's native height after collapsed-window restoration so it wins
    // over the normal 320px geometry.
    this.chatPanel(tallChat);
    if (mode !== "expanded" && this.searchResultOpen) {
      this.searchResultOpen = false;
      this.fsm.unlockSearch();
      State.searchResult = null;
      this.chatPanel(false);
    }
    this.animateGeometry(modeOrder(mode) < modeOrder(prev));
    if (mode === "expanded" && State.view === "prompt") {
      window.setTimeout(() => this.animateGeometry(false), 60);
    }
    State.notify();
    if (prev === "expanded") window.setTimeout(() => this.pumpToast(), 500);
  }

  /** True while the drop sequence owns the island body. */
  /** Navigating out of the drop flow ends the sequence, as on macOS. */
  private stopSequenceIfLeaving(view: IslandViewName) {
    if (UploadSeq.isActive && !UPLOAD_VIEWS.has(view)) UploadSeq.deactivate();
  }

  /**
   * Apple-style "close when you're done": every tab has its own idle time, counted
   * from the moment the pointer leaves (or from opening it by voice/shortcut when the
   * pointer was never there). The user's Auto-close setting is still the upper limit.
   */
  private applyAutoClose() {
    const base = State.settings.autoCloseInterval || 15;
    // Settings -> Island -> Auto-close scales every tab together: 15 s (the default) gives exactly the times below.
    const scale = base / 15;
    const perView: Partial<Record<IslandViewName, number>> = {
      volume: 8,        // Sounds: you are adjusting things, so it waits (it also never closes while a slider is used, volumeHoldsOpen)
      overview: 5,      // glance, then get out of the way
      clipboard: 6,     // copy and go
      music: 7,         // controls you may come back to
      recognition: 10,  // long enough to read the result and reach the Spotify button (never while listening)
      settings: 12,
      browser: 30,      // like watch: only counts on the empty start page (browserHoldsOpen keeps it open while a page is loaded)
      watch: 30,        // only counts on the empty "nothing to watch" screen (watchHoldsOpen keeps it open while a video is on, even paused)
      // The Chat tab has its own timer (armChatAutoClose); every other tab uses the 8 s below.
    };
    // Floor of 2 s: nothing may vanish so fast that it looks like a glitch.
    this.fsm.homeToPetitDelay = Math.max(2, (perView[State.view] ?? 8) * scale);
  }

  /** Start the idle countdown for a tab that was opened without the pointer on it. */
  private armAutoClose() {
    this.applyAutoClose();
    if (!this.wasInIsland) this.fsm.activity();
  }

  /** `onIsland`: show the island's own Chat view (used for search results) instead of the chat bar. */
  expand(view: IslandViewName, onIsland = false) {
    trace("island", `expand('${view}')${onIsland ? " [on island]" : ""} requested; island is ${State.mode}/${State.view}`);
    this.stopSequenceIfLeaving(view);
    // Every fresh open (or a switch to another tab) starts at the small peek size, never at the last full size.
    if (State.mode !== "expanded" || view !== State.view) State.peek = true;
    State.view = view;
    if (State.mode !== "expanded") this.setMode("expanded");
    else {
      this.animateGeometry(false);
      window.setTimeout(() => this.animateGeometry(false), 60);
    }
    this.armAutoClose();
    State.lastActivity = performance.now();
    this.homeCollapseAt = null;
    State.notify();
  }

  setView(view: IslandViewName) {
    // A tab the user switched off in Settings → Features can't be opened (voice, tray or events included).
    const asked = view;
    if (!State.viewAllowed(view)) view = "overview";
    // The Browser opens as the plain Browser unless the wheel's Search menu just picked a skin (TikTok ...): the dock, a tray
    // click or a voice command never bring a skin back by themselves.
    if (view === "browser" && State.view !== "browser" && !this.browserSkinPicked) openBrowserSkin("");
    trace("island", `setView('${asked}')${asked !== view ? ` -> BLOCKED (tab switched off in Settings -> Features), showing '${view}' instead` : ""}; island is ${State.mode}/${State.view}${State.mode !== "expanded" ? " (closed: it will be opened)" : ""}`);
    if (view !== State.view) State.peek = true;   // Music / Timer / Weather / Recognize always open small
    // Leaving Chat: just drop the results. Collapsing here fought the tab switch below
    // (island closed, reopened with the tall chat window still on = black island).
    if (this.searchResultOpen && view !== "prompt") this.dismissSearchResults(false);
    this.stopSequenceIfLeaving(view);
    if (State.mode !== "expanded") {
      this.fsm.forceHome();
      State.view = view;
      this.armAutoClose();
      this.animateGeometry(false);
      State.notify();
      return;
    }
    const grew = VIEW_LAYOUTS[view].height >= VIEW_LAYOUTS[State.view].height;
    State.view = view;
    this.armAutoClose();
    State.lastActivity = performance.now();
    // A download card on the compact notch ends when the view changes; in an open tab it is the strip and stays across tab changes.
    if (State.mode !== "expanded" && view !== "overview" && this.volumeHudOn && this.volumeHud.dataset.activityKind === "download") {
      this.endVolumeHud();
    }
    // Clipboard is the one tab that must accept native Windows Explorer drops.
    // Arm the native drop target before the user starts dragging; otherwise the
    // island's normal click-through layer can swallow the OLE drag.
    void Bridge.setDropTarget(view === "clipboard");
    // Switching away from Chat releases the tall native window (after the shrink, see chatPanel());
    // switching into one restores it after any collapsed-window resize. This happens BEFORE the island starts
    // growing, so a growing island never meets the edge of a window that has not grown yet.
    const tallChat = this.wantsTall(State.mode, view);
    this.updateWindowCollapsed();
    this.chatPanel(tallChat);
    this.animateGeometry(!grew);
    State.notify();
  }

  // ── Chat smart auto-close ──────────────────────────────────────────────────
  // After Lyra answers, the chat closes by itself once you stop using it:
  //   • plain answer          → closes ~10s after she finishes
  //   • answer with results   → stays ~30s so you can read / click a result
  // It never closes while you hover it, type in it, or while she is thinking,
  // listening or speaking, and every interaction restarts the countdown.
  // Pinned panels, Escape and click-outside behave exactly as before.
  static readonly CHAT_CLOSE_MS = 10_000;
  static readonly CHAT_CLOSE_RESULTS_MS = 30_000;
  chatCloseTimer: number | null = null;
  lastChatKey = "";

  chatBusy(): boolean {
    const input = this.islandEl.querySelector<HTMLInputElement>(".chat-input");
    const typing = !!input && (input.value.trim().length > 0);
    return (
      this.islandEl.matches(":hover") ||
      typing ||
      State.stateOverride === "thinking" ||
      this.lyraListening ||
      this.lyraSpeaking
    );
  }

  private armChatAutoClose() {
    if (this.chatCloseTimer != null) {
      window.clearTimeout(this.chatCloseTimer);
      this.chatCloseTimer = null;
    }
    if (State.mode !== "expanded" || State.view !== "prompt" || State.isPinned) return;
    if (State.chatVisible().length === 0) return; // resting composer: nothing to close
    const delay = this.searchResultOpen ? Island.CHAT_CLOSE_RESULTS_MS : Island.CHAT_CLOSE_MS;
    this.chatCloseTimer = window.setTimeout(() => {
      this.chatCloseTimer = null;
      if (State.mode !== "expanded" || State.view !== "prompt" || State.isPinned) return;
      if (this.chatBusy()) { this.armChatAutoClose(); return; } // still in use: look again later
      if (this.searchResultOpen) this.dismissSearchResults();
      else this.collapse("Chat finished");
    }, delay);
  }

  collapse(why = "collapse()") {
    trace("island", `collapse requested: ${why} (island is ${State.mode}/${State.view}, fsm=${this.fsm.state})`);
    // Closing an open panel must always close it, even if the state machine lost track of it
    // (it only reports a transition when its own state changes).
    if (State.mode === "expanded" && this.fsm.state !== "home") this.fsm.resync("home");
    void Bridge.setDropTarget(false);
    State.isPinned = false;
    this.fsm.pinned = false;
    // Drive the state machine rather than the mode: setting the mode behind its
    // back left it thinking the island was still open, and a click on the compact
    // island then did nothing — the island could never be reopened.
    this.fsm.forcePetit(why);
  }

  /** Alert from the hook server: open on this view. Pinned alerts never auto-close. */
  alert(view: IslandViewName) {
    this.fsm.pinned = State.isPinned;
    this.fsm.forceHome();
    this.expand(view);
  }

  /** Track the thinking phase for island behavior without showing an island indicator. */
  setThinking(on: boolean) {
    if (on === this.lyraThinking) return; // state polling repeats itself: stay idempotent
    this.lyraThinking = on;
    // Thinking has its own light: the Listening light carries on (follows the Listening activity's Glow switch).
    // Before, the only glow here was the quiet Now Playing one, so it vanished when Now Playing's glow was switched off.
    if (State.activityOn("listening")) {
      if (on) { if (this.fx.kind() !== "listening") this.fx.show("listening"); }
      else if (this.fx.kind() === "listening" && !this.lyraListening) this.fx.hide();
    }
    if (on && this.typedHold) { this.typedHold = false; window.clearTimeout(this.typedHoldTimer); }   // the backend took over from the bridge
    trace("lyra", `thinking ${on ? "STARTED" : "ended"} (island ${State.mode}/${State.view})`);
    this.fsm.keepCompact = on || this.lyraListening || this.lyraSpeaking || this.keepNotch();
    if (on) {
      try { if (State.mode === "hidden") this.fsm.forcePetit("Lyra thinking"); } catch { /* */ }
      this.syncTimerChip();
    } else {
      this.syncKeepCompact();
      this.syncTimerChip();
    }
    if (this.spotifyState) this.syncSpotifyCompact();
    this.syncLyraStatus();
    this.dirty = true;
    this.ensureRunning();
  }

  // ── Typed command: small notch while Lyra works, then back to the Chat tab ────────────────────────────

  /** A command was typed in the Chat tab: fold to the small notch and show Thinking right away. */
  private onTypedCommand() {
    if (State.mode !== "expanded" || State.view !== "prompt" || this.searchResultOpen) return;   // a deck on screen stays as it is
    this.typedTurn = true;
    this.typedSpoke = false;
    this.typedGraceMs = 2600;
    this.typedHold = true;
    window.clearTimeout(this.typedReturnTimer);
    window.clearTimeout(this.typedHoldTimer);
    // If the backend never says "thinking" (offline, or a command that answers instantly) the bridge must not hang.
    this.typedHoldTimer = window.setTimeout(() => {
      this.typedHold = false;
      this.syncLyraStatus();
    }, 6_000);
    this.fsm.keepCompact = true;
    this.collapse("Typed command");
    this.syncLyraStatus();
  }

  /** client.ts: Lyra's answer arrived. A Mochi sound is not spoken, so there is no voice to wait for. */
  onTypedReply(mochi: boolean) {
    if (!this.typedTurn) return;
    const bridged = this.typedHold;
    this.typedHold = false;
    window.clearTimeout(this.typedHoldTimer);
    if (mochi) this.typedGraceMs = 600;
    if (bridged) this.syncLyraStatus();   // the reply beat the backend's "thinking": let go of the bridge now
  }

  /** Stop the typed turn. `redraw`: the notch should drop its Thinking right away (e.g. the backend is unreachable). */
  private endTypedTurn(redraw: boolean) {
    if (!this.typedTurn && !this.typedHold) return;
    this.typedTurn = false;
    this.typedHold = false;
    this.typedSpoke = false;
    window.clearTimeout(this.typedReturnTimer);
    window.clearTimeout(this.typedHoldTimer);
    if (redraw) {
      this.syncKeepCompact();
      this.syncLyraStatus();
      this.returnToChat();
    }
  }

  /** Called whenever the notch's status changes: once Lyra is completely done, the Chat tab comes back. */
  private syncTypedReturn(kind: LyraStatusKind | null) {
    if (!this.typedTurn) return;
    window.clearTimeout(this.typedReturnTimer);
    if (kind !== null) return;   // thinking / speaking: still her turn
    // After the voice has finished there is nothing left to wait for; before it, give the voice time to start.
    const wait = this.typedSpoke ? 450 : this.typedGraceMs;
    this.typedReturnTimer = window.setTimeout(() => {
      if (!this.typedTurn || this.lyraStatusKind !== null) return;
      this.typedTurn = false;
      this.typedSpoke = false;
      this.syncKeepCompact();
      this.returnToChat();
    }, wait);
  }

  /** Back to the empty Chat tab, but only if the island is still the small notch (you may have opened something else). */
  private returnToChat() {
    if (State.mode !== "compact") return;
    this.pendingCompactClickView = "prompt";
    this.fsm.forceHome("typed command finished");
  }

  // ── Chat tab idle limit ─────────────────────────────────────────────────────────────────────────────

  /** (Re)start the idle countdown of the Chat tab. Nothing happening on it for CHAT_IDLE_MS folds the island to the small notch. */
  private armChatIdle() {
    if (this.chatIdleTimer != null) {
      window.clearTimeout(this.chatIdleTimer);
      this.chatIdleTimer = null;
    }
    if (State.mode !== "expanded" || State.view !== "prompt") return;
    this.chatIdleTimer = window.setTimeout(() => {
      this.chatIdleTimer = null;
      if (State.mode !== "expanded" || State.view !== "prompt") return;
      // Someone is (or is about to be) using it: look again later instead of closing.
      if (State.isPinned || this.searchResultOpen || State.searchResult || State.droppedFile || this.chatBusy()) { this.armChatIdle(); return; }
      this.collapse("Chat idle");
    }, Island.CHAT_IDLE_MS);
  }

  lyraStatusQueued = false;

  /**
   * One owner for the compact notch while Lyra has a turn: listening, then thinking, then speaking.
   * The notch shows her face (the Mochi, on the left) with "Listening" / "Thinking" / the white wave.
   */
  private syncLyraStatus() {
    // applyState() calls setListening / setSpeaking / setThinking one after the other: decide once they have all run,
    // so listening -> thinking never passes through an empty notch (and the Mochi is not rebuilt in between).
    if (this.lyraStatusQueued) return;
    this.lyraStatusQueued = true;
    queueMicrotask(() => { this.lyraStatusQueued = false; this.applyLyraStatus(); });
  }

  private applyLyraStatus() {
    const kind: LyraStatusKind | null = this.lyraListening ? "listening" : this.lyraSpeaking ? "speaking"
      : (this.lyraThinking || this.typedHold || this.dictProcessing || this.circleState === "looking") ? "thinking"
      : this.dictLinger ? "done" : this.circleState === "drawing" ? "circle" : null;
    const was = this.lyraStatusKind;
    this.lyraStatusKind = kind;
    // A turn inside an open tab: the strip shows at the TOP of the tab (lyraStatus.ts CSS) and the island is taller by VOICE_ROOM.
    // Both go when her turn is over (animateGeometry below shrinks the island back to the normal tab size).
    this.islandEl.classList.toggle("lyra-voice-tab", this.voiceInTab);
    this.syncTabStrip();   // her strip takes over from an activity strip (same height, no jump); the toast waits in the queue
    this.islandEl.classList.toggle("lyra-status", kind !== null);
    this.islandEl.classList.toggle("lyra-thinking", this.lyraThinking);
    this.lyraStatus.setDictation(kind !== null && (this.dictActive || this.dictProcessing || this.dictLinger), this.dictApp);
    this.lyraStatus.setCircle(this.circleState !== "");
    this.lyraStatus.set(kind);
    this.syncGameHud(false);   // the stats pill gives the notch to Lyra's turn at once (and takes it back when she is done)
    // The notch swells a little when her turn starts and settles when it ends (not between her own phases).
    if ((was === null) !== (kind === null)) {
      // The taller tabs need the tall native window while the strip is there (islandGeometry.voiceNeedsTall); it is let go after the shrink.
      if (State.mode === "expanded") this.chatPanel(this.wantsTall(State.mode, State.view));
      this.animateGeometry(kind === null);
    }
    this.syncTypedReturn(kind);
    // Her turn is over and the tab is still open: it gets a full auto-close delay again (the pointer is usually elsewhere by now).
    if (kind === null && was !== null && State.mode === "expanded" && !this.wasInIsland) this.fsm.activity();
    // Her turn is over: a notification that waited for the open tab comes out now.
    if (kind === null && was !== null && State.mode === "expanded") window.setTimeout(() => this.pumpToast(), 450);
  }

  /** The words you are saying, as you say them (backend "live_text"); `final` is the accurate text that replaces the guess. */
  onLiveText(text: string, final: boolean, source: string) {
    this.lyraStatus.setLive(text, final);
    // Dictation: the accurate text is pasted right after this, so the notch keeps it on screen for a moment.
    if (final && source === "dictation" && text.trim()) this.startDictLinger();
  }

  /** The finished words of a dictation started from the Apps chat bar: they go back into that chat box. */
  onDictationResult(text: string): void { appsDictationResult(text); }

  /** Dictation phases from the backend ("dictation_pill"): listening, processing, done, cancelled, idle. */
  onDictationPill(state: string, app: string) {
    if (state === "listening") { this.dictActive = true; this.dictProcessing = false; this.dictLinger = false; this.dictApp = app; }
    else if (state === "processing") { this.dictActive = false; this.dictProcessing = true; }
    else if (state === "done") { this.dictActive = false; this.dictProcessing = false; this.startDictLinger(); return; }
    else { this.dictActive = false; this.dictProcessing = false; this.dictLinger = false; window.clearTimeout(this.dictLingerTimer); }   // cancelled / idle
    this.syncLyraStatus();
  }

  /** Circle to ask phases from the backend ("circle_pill"): drawing, looking, idle. */
  onCirclePill(state: string) {
    this.circleState = state === "drawing" || state === "looking" ? state : "";
    // A hidden (auto-hidden) island comes up for it, like it does when Lyra listens or thinks.
    if (this.circleState !== "") { try { if (State.mode === "hidden") this.fsm.forcePetit("Circle to ask"); } catch { /* */ } }
    this.syncLyraStatus();
  }

  private startDictLinger() {
    this.dictLinger = true;
    this.dictProcessing = false;
    window.clearTimeout(this.dictLingerTimer);
    this.dictLingerTimer = window.setTimeout(() => { this.dictLinger = false; this.syncLyraStatus(); }, 1700);
    this.syncLyraStatus();
  }

  /** The loudness envelope of the sentence Lyra is saying (backend "wave" event): drives the white wave. */
  feedWave(levels: number[], hz: number, startMs: number) {
    this.lyraStatus.feedWave(levels, hz, startMs);
  }

  /** Lyra started / stopped listening: the listening HUD owns the compact notch exclusively. */
  setListening(on: boolean) {
    const wasListening = this.lyraListening;
    this.lyraListening = on;
    if (on) {
      this.endTypedTurn(false);   // a typed turn in flight is replaced by the voice one
      // Voice while a tab is open: the tab STAYS. The island grows by a strip at the TOP for Lyra (Mochi, your words, the
      // wave) and shrinks back when she is done, so there is nothing to return to (see voiceInTab). Tabs that drive a device,
      // and an open search card, keep the old fold-to-the-notch behaviour.
    }
    if (on !== wasListening) trace("lyra", `listening ${on ? "STARTED" : "ended"} (island ${State.mode}/${State.view})`);
    if (on !== wasListening && State.activityOn("listening")) {
      if (on) { this.fx.show("listening"); Sound.activity("listenOn"); }
      else { if (this.fx.kind() === "listening") this.fx.hide(); Sound.activity("listenOff"); }
    }
    this.fsm.keepCompact = on || this.lyraThinking || this.keepNotch();
    this.islandEl.classList.toggle("lyra-listening", on);
    if (on) {
      try {
        if (State.mode === "hidden") this.fsm.forcePetit("Lyra listening");
        else if (State.mode === "expanded" && !this.tabCanHoldVoice()) {
          // (never true now: every open tab keeps its tab and gets her strip on top, see tabCanHoldVoice)
          this.collapse("Lyra listening");
        }
      } catch { /* */ }
      // Listening owns the notch just like speaking does. The existing PTT
      // activity HUD is the sole visible "Listening…" indicator.
      this.syncTimerChip();
    }
    if (!on && wasListening && this.volumeHudOn) {
      // The listening HUD is temporary. As soon as Lyra leaves the listening
      // state, release it so thinking/speaking/Spotify can take over cleanly.
      this.endVolumeHud();
    }
    if (on) {
      // Listening must never share the notch with Spotify, Mochi, or another
      // compact presentation. The PTT activity event will fill the HUD with
      // the existing PTT activity HUD provides the actual "Listening…" label.
      this.dirty = true;
      this.ensureRunning();
    }
    this.syncSpotifyCompact();
    if (!on) this.syncKeepCompact();
    this.syncLyraStatus();
    this.dirty = true;
    this.ensureRunning();
  }

  /** Lyra started / stopped talking; keep the island available during speech. */
  setSpeaking(on: boolean) {
    if (on !== this.lyraSpeaking) trace("lyra", `speaking ${on ? "STARTED" : "ended"} (island ${State.mode}/${State.view})`);
    this.lyraSpeaking = on;
    if (on && this.typedTurn) { this.typedSpoke = true; this.typedHold = false; window.clearTimeout(this.typedHoldTimer); }
    this.fsm.keepCompact = on || this.lyraListening || this.lyraThinking || this.keepNotch();
    // The caption window shows the speaking indicator. Keep other island tabs intact.
    this.islandEl.classList.toggle("lyra-speaking", on && (State.mode !== "expanded" || State.view === "prompt"));
    // While she talks, keep the small notch available and clear competing chrome.
    if (on) {
      try {
        if (State.mode === "hidden") this.fsm.forcePetit("Lyra speaking");
      } catch { /* */ }
      // Speaking owns the compact notch. Hide the timer chip and all right-side
      // mini bots until speech has completely finished.
      this.syncTimerChip();
    } else {
      // The timer may have been running underneath the speech. Reveal it only
      // after the speaking state has ended.
      this.syncTimerChip();
    }
    // While she talks the notch shows her (Mochi + white wave, see syncLyraStatus); the music pill comes back when she is done.
    if (this.spotifyState) this.syncSpotifyCompact();
    if (!on) { this.syncKeepCompact(); this.armChatAutoClose(); }
    this.syncLyraStatus();
    this.dirty = true;
    this.ensureRunning();
  }

  reveal() {
    this.fsm.reveal();
  }

  /** An alert stopped waiting for an answer: let the island auto-close again. */
  dropPin() {
    this.fsm.pinned = false;
  }

  // ── Volume HUD ──────────────────────────────────────────────────────────────

  static readonly VOLUME_HUD_MS = VOLUME_HUD_MS;
  static readonly TOAST_MS = TOAST_MS;
  static readonly TOAST_STALE_MS = TOAST_STALE_MS;
  static readonly TOAST_MAX_WAIT_MS = TOAST_MAX_WAIT_MS;


  /** Generic activity cards (downloads, app launch, recognition listening, a song picked on the island). */
  onActivity(s: {
    kind: string;
    phase: string;
    title: string;
    subtitle?: string;
    app?: string;
    iconUrl?: string;
    url?: string;
    durationMs?: number;
    progress?: number;
    ts?: number;
  }) {
    if (s.ts && Date.now() - s.ts > 12_000) return;
    const title = (s.title || "").trim();
    if (!title) return;
    // While PTT is listening, the notch belongs exclusively to the listening
    // indicator. Ignore unrelated activity/Spotify-style HUDs until listening
    // ends, otherwise two presentations can briefly coexist.
    if (this.lyraListening && s.kind !== "ptt") return;
    // A song picked on the island is now playing: the same swelling banner as a recognised song
    // (cover left, name, Spotify icon right), then the normal music island comes back.
    if (s.kind === "song_play") {
      if (State.mode === "expanded") {
        State.view = State.defaultView();
        this.setMode("compact");
      }
      this.playPulse(describeSong({ title, artist: s.subtitle || "", artworkUrl: s.iconUrl || "", spotifyUrl: s.url || "spotify:" }), "", Island.PLAY_MS, "ok");
      Sound.activity("music");
      // Same light as a recognised song (rainbow rim, rings), following the Music glow switch.
      if (State.activityOn("music")) this.fx.show("found", { originX: 26, act: "music" });
      return;
    }
    const appKey = (s.app || "").toLowerCase().trim();
    if (s.kind === "download" && !State.activityOn("downloads")) return;
    const icon = activityIconSvg(s.kind, s.phase, appKey, title, s.iconUrl, s.progress);
    if (s.kind === "download") {
      // Downloads: on the compact notch the card / circle; in an OPEN tab (any tab) they are the strip on top of it (tabStrip.ts). While Lyra's own
      // strip is up they wait (pendingDownload) and come back once her turn is over (resumePendingDownload).
      const inTab = State.mode === "expanded";
      if (inTab && !this.canStrip()) {
        if (this.volumeHudOn && this.volumeHud.dataset.activityKind === "download") {
          this.endVolumeHud();
        }
        // Don't lose it: show the download as soon as the island shrinks again / her strip is gone.
        this.pendingDownload = s.phase === "fail" ? null : { s, at: performance.now() };
        return;
      }
      this.pendingDownload = null;
      if (!inTab) {
        // Another activity (timer, music) owns the notch: the download becomes its own island.
        this.refreshActivities();
        if (this.dlMain) this.dlLast = s;
        if (this.activities.main() && !this.dlMain && this.takeDownloadAsIsland(s)) return;
      }
      // The folder watcher and the browser watcher can both report the same download.
      if (s.phase === "success") {
        if (performance.now() - this.lastDlSuccessAt < 3500) return;
        this.lastDlSuccessAt = performance.now();
      }
      if (this.dlWatchdog != null) { window.clearTimeout(this.dlWatchdog); this.dlWatchdog = null; }
      const wasDl = this.volumeHudOn && this.volumeHud.dataset.activityKind === "download";
      this.volumeHud.dataset.downloadPhase = s.phase;
      const pctNum = Number.isFinite(s.progress) ? Math.max(0, Math.min(100, Number(s.progress))) : null;
      // Chromium's temporary "Unconfirmed 123456" name means nothing to a person.
      const dlName = /^unconfirmed\s+\d+/i.test(title) ? "Downloading a file" : title;
      this.showHudForced(dlTileHtml(s.phase, pctNum), dlMiddleEllipsis(dlName, 30), s.durationMs, "", s.subtitle, "download");
      this.volumeHud.title = dlName; // full file name on hover
      this.volumePct.textContent = s.phase === "success" ? "100%" : s.phase === "fail" ? "" : (pctNum != null ? `${Math.round(pctNum)}%` : "");
      const bar = this.volumeDlBar.firstElementChild as HTMLElement | null;
      if (bar) bar.style.width = s.phase === "success" ? "100%" : (pctNum != null ? `${pctNum}%` : "100%");
      this.volumeDlBar.classList.toggle("indeterminate", pctNum == null && s.phase !== "success");
      this.animateGeometry(false);
      if (s.phase !== "success" && s.phase !== "fail") {
        // Safety net: progress reports arrive every ~1.5s. If they stop (download cancelled,
        // browser closed, report lost) the card must not sit on the island forever.
        this.dlWatchdog = window.setTimeout(() => {
          this.dlWatchdog = null;
          if (this.volumeHudOn && this.volumeHud.dataset.activityKind === "download"
              && !["success", "fail"].includes(this.volumeHud.dataset.downloadPhase || "")) {
            delete this.volumeHud.dataset.downloadPhase;
            this.endVolumeHud();
          }
        }, 6500);
      }
      if (s.phase === "fail") {
        // A cancelled/interrupted download must disappear immediately. Do not
        // leave the old spinner parked on the island for the normal HUD timeout.
        delete this.volumeHud.dataset.downloadPhase;
        this.endVolumeHud();
        this.fx.show("fail");
        Sound.activity("downloadFail");
      } else if (s.phase === "success") {
        delete this.volumeHud.dataset.downloadPhase;
        this.fx.show("success", { originX: 26 });
        Sound.activity("downloadDone");
      } else if (!wasDl) {
        // the first progress report of a transfer: the island draws it in
        this.fx.show("download");
        Sound.activity("downloadStart");
      }
      return;
    }

    // Music recognition is intentionally ambient: when the user asks Lyra to
    // recognize music without opening the Recognition tab, never turn the
    // whole Island into a page. Show only the compact status pill.
    if (s.kind === "app_launch") {
      // App launches are compact Island notifications. If a full panel is
      // open, close it first so the app icon + "Opening …" is the thing the
      // user actually sees rather than a HUD floating over the page.
      if (State.mode === "expanded") {
        State.view = State.defaultView();
        this.setMode("compact");
      }
      this.appLaunchHudOn = true;
      this.showHudForced(icon, title, s.durationMs, "", s.subtitle, s.kind);
      this.fx.show("devices", { originX: 24 });
      Sound.activity("connect");
      return;
    }

    if (s.kind === "music_recognition") {
      if (State.view !== "recognition" && State.mode === "expanded") {
        State.view = State.defaultView();
        this.setMode("compact");
        this.showHudForced(icon, title, s.durationMs, "", s.subtitle, s.kind);
        this.recognitionCue();
      } else if (State.view === "recognition" && State.mode === "expanded") {
        // The dedicated Recognition page owns its own listening state. Do not
        // put a second activity HUD over the page (and do not hide Mochi).
        window.dispatchEvent(new CustomEvent("lyra:music-recognition-activity", { detail: s }));
      } else {
        this.showHudForced(icon, title, s.durationMs, "", s.subtitle);
        this.recognitionCue();
      }
      return;
    }
    this.showHudForced(icon, title, s.durationMs, "", s.subtitle);
  }

  /** Song recognition is listening: a prism of light round the notch until it has an answer. */
  private recognitionCue() {
    if (!State.activityOn("recognition") || this.fx.kind() === "recognition") return;
    this.fx.show("recognition");
    Sound.activity("listenOn");
  }

  onWebSearch(s: { query: string; provider: string; results: any[]; card?: any; related?: string[]; more?: any[]; moreTitle?: string; ts?: number }) {
    if (s.ts && Date.now() - s.ts > 20_000) return;
    const toItem = (r: any) => ({
      label: String(r?.title || "Result"),
      detail: String(r?.description || r?.content || r?.snippet || ""),
      url: String(r?.url || r?.href || "") || undefined,
      source: String(r?.source || "") || undefined,
      thumbnail: String(r?.thumbnail || "") || undefined,
      published: String(r?.published || "") || undefined,
      channel: String(r?.channel || "") || undefined,
      duration: String(r?.metadata?.duration || r?.duration || "") || undefined,
    });

    const result: SearchResult = {
      title: String(s.query || "Web search"),
      provider: String(s.provider || "") || undefined,
      related: (Array.isArray(s.related) ? s.related : []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 4),
      items: (Array.isArray(s.results) ? s.results : []).slice(0, 4).map(toItem),
      card: cleanCard(s.card),
      more: (Array.isArray(s.more) ? s.more : []).slice(0, 3).map(toItem),
      moreTitle: String(s.moreTitle || "").trim() || undefined,
    };
    if (!result.items.length && !result.card) return; // nothing to show: no empty panel
    this.showSearchResult(result);
    // The Chat tab keeps it in this session's conversation (a small card that reopens it).
    window.dispatchEvent(new CustomEvent("lyra:search-turn", { detail: result }));
  }

  /** Open the result deck on the island (a new search, or a tap on its card in the conversation). */
  showSearchResult(result: SearchResult) {
    this.endTypedTurn(false);   // the results open the Chat tab on their own
    State.searchResult = result;
    State.notify();

    this.searchResultOpen = true;
    this.fsm.lockSearch();
    this.fsm.pinned = false;
    // The panel is opened below without going through the state machine; if it still thought
    // the island was closed, nothing could ever close it again (black island, no dismiss).
    if (this.fsm.state !== "home") this.fsm.resync("home");
    // The rich-search presentation is the only time Chat gets a genuinely tall
    // native panel. Other tabs keep the normal 1200×320 window.
    this.chatPanel(true);
    this.expand("prompt", true); // the results themselves live on the island
  }

  /** Validate the knowledge card sent by the backend; anything malformed is ignored. */

  hasSearchResultsOpen(): boolean {
    return this.searchResultOpen;
  }

  dismissSearchResults(collapse = true) {
    if (!this.searchResultOpen) return;
    this.searchResultOpen = false;
    this.fsm.unlockSearch();
    State.searchResult = null;
    State.notify();
    this.chatPanel(false);
    void Bridge.log(`island: search dismissed (collapse=${collapse}, mode=${State.mode}, view=${State.view}, fsm=${this.fsm.state})`);
    if (collapse && State.mode === "expanded") this.collapse("Search dismissed");
  }

  onMusicRecognition(s: {
    ok: boolean;
    title: string;
    artist: string;
    album?: string;
    artworkUrl?: string;
    spotifyUrl?: string;
    youtubeUrl?: string;
    message?: string;
    source?: string;
    ts?: number;
  }) {
    if (s.ts && Date.now() - s.ts > 20_000) return;

    // Keep the Recognition history synchronized even when the Recognition tab
    // is not the active view. The history view will merge this with the backend
    // copy when opened, while the local event makes Ctrl+Win recognition
    // immediately visible in Previous recognitions.
    window.dispatchEvent(new CustomEvent("lyra:music-recognition-history", {
      detail: {
        ok: s.ok,
        title: s.title,
        artist: s.artist,
        album: s.album || "",
        artwork_url: s.artworkUrl || "",
        spotify_url: s.spotifyUrl || "",
        youtube_url: s.youtubeUrl || "",
        message: s.message || "",
        source: s.source || "",
        ts: s.ts || Date.now(),
      },
    }));

    // The answer: a harp run and a prism of light when it is found, a small shrug when it is not.
    if (State.activityOn("recognition")) {
      if (s.ok) {
        // The "found" light (rainbow rim + rings) is started further down, AFTER the Listening card has been removed:
        // endVolumeHud() hides any recognition / found light, so starting it here killed it a moment later.
        if (State.mode === "expanded" && this.fx.kind() === "recognition") this.fx.hide();
        Sound.activity("found");
      } else {
        if (this.fx.kind() === "recognition") this.fx.hide();
        Sound.activity("notFound");
      }
    }

    // The Recognition tab is the only place allowed to remain expanded.
    // Voice/agent recognition stays as a compact Island notification.
    if (State.view !== "recognition" && State.mode === "expanded") {
      State.view = State.defaultView();
      this.setMode("compact");
    }

    if (State.view === "recognition" && State.mode === "expanded") {
      // Let the expanded Recognition page render the result directly instead of
      // covering it with the compact HUD.
      // The Recognition view uses the backend's snake_case field names while
      // the Island controller uses camelCase. Normalize the event here so the
      // expanded card receives artwork + Spotify instead of silently dropping
      // both fields.
      window.dispatchEvent(new CustomEvent("lyra:music-recognition-result", {
        detail: {
          ok: s.ok,
          title: s.title,
          artist: s.artist,
          album: s.album || "",
          artwork_url: s.artworkUrl || "",
          spotify_url: s.spotifyUrl || "",
          youtube_url: s.youtubeUrl || "",
          message: s.message || "",
          source: s.source || "",
          ts: s.ts,
        },
      }));
      // The tab shows the result, and the song also drops in over it as a banner (cover, name, Spotify).
      if (s.ok) this.playPulse(describeSong(s), "", Island.SONG_MS, "ok");
      return;
    }

    if (!s.ok) {
      const msg = s.source === "capture"
        ? "Couldn't capture system audio"
        : (s.message || "No match found");
      this.showHudForced(
        '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M4 12h4l2-5 4 10 2-5h4"/></svg>',
        msg.slice(0, 42),
        3200,
      );
      return;
    }
    // Found it: the notch swells and shows the cover, the song and the Spotify button.
    if (State.mode !== "expanded") {
      const wasRevealed = this.volumeRevealed;
      if (this.volumeHudOn) {
        // Replace the "Listening…" card (it must not put the island back to sleep in between).
        if (this.volumeTimer != null) window.clearTimeout(this.volumeTimer);
        this.volumeRevealed = false;
        this.endVolumeHud();
      }
      this.playPulse(describeSong(s), "", Island.SONG_MS, "ok");
      if (wasRevealed) this.pulseRevealed = true;
      // Now that the Listening card is gone, play the found light on the swelling notch: rainbow rim, rings, sparks.
      if (State.activityOn("recognition")) this.fx.show("found", { originX: 26 });
      return;
    }
    const label = [s.title, s.artist].filter(Boolean).join(" — ").slice(0, 48) || "Track identified";
    let icon =
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M9 17.5V6.6l10-2v10.9a2.7 2.7 0 1 1-1.6-2.5V7.6L10.6 9v8.5A2.7 2.7 0 1 1 9 17.5z"/></svg>';
    if (s.artworkUrl) {
      icon = `<img src="${s.artworkUrl.replace(/"/g, "")}" width="22" height="22" style="border-radius:4px;object-fit:cover" alt=""/>`;
    }
    this.showHudForced(icon, label, 8000, s.spotifyUrl || "");
  }

  /** A file is being dragged over the island: closes the Clipboard tab again once the drag is over. */
  private closeDragOpenedClipboard(waits = 0) {
    if (!this.dragOpenedClipboard || State.fileDragOver || this.htmlDragLive) return;
    if (FileDropFx.busy && waits < 24) {   // bounded (6 s): a stuck save must not pin the island open
      window.setTimeout(() => this.closeDragOpenedClipboard(waits + 1), 250);
      return;
    }
    this.dragOpenedClipboard = false;
    if (State.view === "clipboard") this.collapse("drag finished");
  }

  /** A file is approaching: open the Clipboard tab right away so it can be dropped there. Idempotent. */
  private openClipboardForFileDrag() {
    if (State.paused) return;
    if (State.mode === "expanded" && State.view === "clipboard") return;
    if (this.dragOpenedClipboard) return;
    this.dragOpenedClipboard = State.mode !== "expanded";   // only close it again if the drag is what opened it
    this.fsm.forceHome("file drag");
    this.setView("clipboard");
  }

  /**
   * Browser drag events. On Windows the island window runs with Tauri's native file-drop hook off
   * (dragDropEnabled: false), so Explorer drags arrive as plain HTML5 events and onDragDrop() below
   * never fires. This is the same "open Clipboard for an incoming file" behaviour for that path;
   * the Clipboard tab's own listeners (views/clipboard.ts) then take the hover and the drop.
   */
  private wireHtmlFileDrag() {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
    const incoming = (e: DragEvent) => {
      if (!hasFiles(e) || State.paused) return;
      this.htmlDragLive = true;
      // dragleave is unreliable when the cursor leaves the window, so dragover keeps re-arming this.
      window.clearTimeout(this.htmlDragTimer);
      this.htmlDragTimer = window.setTimeout(() => {
        this.htmlDragLive = false;
        window.setTimeout(() => this.closeDragOpenedClipboard(), 350);
      }, 450);
      this.openClipboardForFileDrag();
    };
    window.addEventListener("dragenter", incoming);
    window.addEventListener("dragover", incoming);
    window.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      this.htmlDragLive = false;
      window.clearTimeout(this.htmlDragTimer);
      // Hold the tab open while Mochi eats the file and shows the result (closeDragOpenedClipboard waits for it).
      if (this.dragOpenedClipboard) window.setTimeout(() => this.closeDragOpenedClipboard(), 2200);
    });
  }

  private onDragDrop(e: { type: string; paths?: string[] }) {
    // Clipboard uses the same native Tauri drag/drop stream as the main Drop flow.
    // Keep it here so there is only one native listener and files reliably reach
    // the clipboard instead of being swallowed by the normal upload sequence.
    // A file approaching the island opens Clipboard right away: drop it to save it there.
    if (e.type === "enter" || e.type === "over") this.openClipboardForFileDrag();
    if (this.dragOpenedClipboard || (State.mode === "expanded" && State.view === "clipboard")) {
      if (State.paused) return;
      if (this.dragOpenedClipboard && (e.type === "leave" || e.type === "drop")) {
        const hold = e.type === "drop" ? 2200 : 350;
        window.setTimeout(() => this.closeDragOpenedClipboard(), hold);
      }
      if (e.type !== "over") void Bridge.log(`clipboard drag ${e.type} ${e.paths?.length ?? 0} file(s)`);
      switch (e.type) {
        case "enter":
        case "over":
          if (!State.fileDragOver) {
            State.fileDragOver = true;
            State.notify();
          }
          break;
        case "leave":
          if (State.fileDragOver) {
            State.fileDragOver = false;
            State.notify();
          }
          break;
        case "drop": {
          State.fileDragOver = false;
          const paths = Array.isArray(e.paths) ? e.paths.filter(Boolean) : [];
          if (paths.length) FileDropFx.start(paths.map((p) => ({ name: p.split(/[\\/]/).pop() || "file" })));   // Mochi eats first, then the hover is released
          State.notify();
          if (paths.length) void this.captureClipboardFiles(paths);
          else void Bridge.log("clipboard drop received with no file paths");
          break;
        }
      }
      return;
    }
    if (e.type !== "over") void Bridge.log(`drag ${e.type} ${e.paths?.length ?? 0} file(s)`);
    if (State.paused) return;
    switch (e.type) {
      case "enter":
      case "over": {
        if (State.fileDragOver) return;
        State.fileDragOver = true;
        // enterZone must run before the island expands, so the sequence is
        // already active by the time the view becomes `upload`.
        UploadSeq.enterZone(State.mouseInIsland.x, State.mouseInIsland.y);
        this.alert("upload");
        break;
      }
      case "leave": {
        if (!State.fileDragOver) return;
        State.fileDragOver = false;
        // The island deliberately stays open: the drag session is still alive.
        UploadSeq.exitZone();
        State.notify();
        break;
      }
      case "drop": {
        State.fileDragOver = false;
        const path = e.paths?.[0];
        if (!path) {
          this.setView(State.defaultView());
          return;
        }
        this.swallow(path);
        break;
      }
    }
  }

  /**
   * Mochi eats the file. Nothing here waits on the file system: the copy into
   * the inbox runs in the background and swaps the path in when it lands, so a
   * slow disk can never stall the animation — same as FileDropHandler on macOS.
   */
  private swallow(path: string) {
    const name = path.split(/[\\/]/).pop() || "file";
    State.droppedFile = { name, path };
    State.promptContext = { kind: "file", name, path };
    State.chatHistory = [];
    void Bridge.chatReset();

    UploadSeq.performDrop(State.uploadDuration);
    this.uploadTens = 0;
    this.uploadDone = false;

    Sound.play("approve");

    State.uploadProgress = 0;
    this.setView("uploading");
    this.ensureRunning();

    void Bridge.ingestFile(path)
      .then((file) => {
        State.droppedFile = { name: file.name, path: file.path };
        State.promptContext = { kind: "file", name: file.name, path: file.path };
        State.notify();
      })
      .catch((err) => {
        UploadSeq.deactivate();
        State.noteMessage = String(err).replace(/^Error:\s*/, "");
        this.setView("note");
        Sound.play("error");
        window.setTimeout(() => this.setView(State.defaultView()), 2400);
      });
  }

  /**
   * Sounds and view changes hung off the canvas timeline: a `tick` every 10 %,
   * the ✓ chime when the bar completes, then `choose` once Mochi has grown back.
   */
  private stepSequence() {
    const since = UploadSeq.sinceDrop();
    if (since == null) return;
    const dur = State.uploadDuration;
    const p = Math.max(0, Math.min(1, (since - PRE_PROGRESS) / dur));

    const tens = Math.floor(p * 10);
    if (tens > this.uploadTens && tens < 10) {
      this.uploadTens = tens;
      Sound.play("tick");
    }

    if (!this.uploadDone && since >= PRE_PROGRESS + dur) {
      this.uploadDone = true;
      Sound.play("approve");
    }
    // The extra second is the grow-back, after which the choose card is up.
    if (since >= PRE_PROGRESS + dur + 1 && State.view === "uploading") {
      this.setView("choose");
    }
  }

  // ── Geometry ────────────────────────────────────────────────────────────────

  /**
   * ATTACHED island only (the floating island is never touched): style.css pushes a tab's content 10px down so the
   * title is not swallowed by the clipped top edge. These tabs are sized for their content, so they get those 10px
   * back at the bottom, otherwise their last row ends up squashed against / under the rounded bottom corners.
   */
  private wireInput() {
    // The wake strip is the only thing the OS can hit while the island is hidden.
    // mouseenter + mousemove: if the cursor was already at the top when the
    // island retracted, mouseenter alone never fires again — mousemove still does.
    const wakeFromStrip = () => {
      Sound.resume();
    };
    // Right-click the open island: the tab wheel, at the cursor. Text fields keep their own right-click menu.
    this.islandEl.addEventListener("contextmenu", (e) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      if (State.mode === "expanded") this.toggleWheel(true);
    });
    this.wakeStrip.addEventListener("mouseenter", wakeFromStrip);
    this.wakeStrip.addEventListener("mousemove", wakeFromStrip);

    // The toast card inside the open panel: click opens the app it came from.
    this.toast.el.addEventListener("mousedown", (e) => {
      if (State.mode !== "expanded" || !this.toastOn) return;
      e.stopPropagation();
      this.clickToast();
    });

    this.islandEl.addEventListener("mousedown", () => {
      Sound.resume();
      State.lastActivity = performance.now();
      if (this.pulseOn && State.mode !== "expanded") {
        // The pulse is a shortcut to what was just added: a click opens that tab.
        const view = openableFor(this.pulseView)?.view;
        const url = this.pulseUrl;
        this.endPulse(true);
        if (url) { void Bridge.openUrl(url); return; }   // a found song: a click opens it in Spotify
        if (view && State.viewAllowed(view)) {
          trace("click", `'added' pulse clicked -> opens '${view}'`);
          this.wasInIsland = true;
          this.fsm.forceHome(`pulse ${view}`);
          this.setView(view);
          return;
        }
      }
      if (this.toastOn && State.mode !== "expanded") {
        trace("click", `notification toast clicked (${this.toastCurrent?.app ?? "?"}/${this.toastCurrent?.kind ?? "?"}) -> opens that app`);
        this.clickToast();
        return;
      }
      if (State.mode !== "expanded") {
        // The compact Spotify presentation is the same notch as Mochi. Clicking
        // it should open Lyra directly on Music; with no active track it keeps
        // the normal Home behaviour.
        const main = this.activities.main();
        // A plain island click expands the island on its overview. Only live
        // media and timers take the user straight to their dedicated page.
        this.pendingCompactClickView = main === "timer"
          ? "timer"
          : this.isSpotifyMediaActive()
            ? "music"
            : "overview";
        const fsmBefore = this.fsm.state;
        // The press itself proves the pointer is on the island. The native cursor feed can lag a moment
        // behind (the window has just taken focus), which made the panel look "left already" and start
        // its auto-close timer the instant it opened.
        this.wasInIsland = true;
        trace("click", `compact island clicked -> wants to open '${this.pendingCompactClickView}' ` +
          `(${this.pendingCompactClickView === "music" ? "a track is on the compact notch -> opens the Music card in its SMALL form" : this.pendingCompactClickView === "timer" ? "a timer owns the notch" : "nothing live on the notch -> Home overview"}; ` +
          `main activity=${main ?? "none"}, spotify=${this.isSpotifyMediaActive() ? this.spotifyState?.status : "off"}, fsm=${fsmBefore})`);
        this.fsm.click();
        if (this.fsm.state === fsmBefore) {
          trace("click", `!! the click was IGNORED: the state machine was '${fsmBefore}' (it only opens from 'petit'), so the island did NOT open`);
        }
        this.pendingCompactClickView = null;   // the transition above already used it; never leave a stale target behind
        return;
      }
    });

    // Rich search stays open until an explicit click dismisses it. Leaving the
    // island with the pointer must not collapse the result while the user reads.
    window.addEventListener("pointerdown", (e) => {
      if (!this.searchResultOpen || State.mode !== "expanded") return;
      const target = e.target as Node | null;
      if (target && (this.islandEl.contains(target) || this.tabDock.el.contains(target))) return; // the tab dock sits outside the island but is part of it
      this.dismissSearchResults();
    }, true);

    window.addEventListener("lyra:search-link-clicked", () => this.dismissSearchResults());
    // A YouTube video was picked: close the results quietly (no collapse) and open the Watch tab.
    // A video the Watch tab cannot play (its owner only allows YouTube itself): it plays in the Browser tab, on YouTube (views/watch.ts onBlocked).
    (window as unknown as { __lyraBrowseUrl?: boolean }).__lyraBrowseUrl = true;   // Bridge.openUrl sends every YouTube address here (shared/core/bridge.ts)
    window.addEventListener("lyra:browse-url", (e) => {
      if (State.paused) return;
      const url = String((e as CustomEvent<string>).detail || "");
      if (!url) return;
      this.dismissSearchResults(false);
      openBrowserAt(url);                       // BEFORE the tab opens (same order as onWheelPick): it sets the address and closes the old page
      this.browserSkinPicked = true;
      try { this.setView("browser"); } finally { this.browserSkinPicked = false; }
    });

    window.addEventListener("lyra:watch-video", () => {
      if (State.paused) return;
      this.dismissSearchResults(false);
      this.setView("watch");
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (this.lyraSpeaking || this.lyraStatusKind !== null)) {
        // Esc while Lyra talks or thinks: stop her and drop the answer (engine/core/turn_control.py).
        fetch(`${BACKEND_URL}/stop`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => undefined);
      }
      if (e.key === "Escape" && State.mode === "expanded" && !State.isPinned) this.collapse("Escape key");
      State.lastActivity = performance.now();
    });

    void onDragDrop((e) => this.onDragDrop(e));
    this.wireHtmlFileDrag();

    // Outside Tauri (plain browser) drive the cursor from DOM events so the
    // island can be inspected with `npm run dev`.
    if (!IS_TAURI) this.followPageCursor();
  }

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
    State.mouse = { x, y };
    const rect = this.islandRect();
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
    if (this.collapsed && State.mode === "hidden" && !this.fsm.dodging) {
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
      this.homeCollapseAt = null;
      this.collapsed = false;
      void Bridge.setCollapsed(false);
    }

    // Re-arm the dodge only after the pointer has been away from the notch (and the spot where it was) for DODGE_REARM_MS.
    // Touching it again sooner does nothing, so grazing it while moving around does not make it vanish again.
    const nowMs = performance.now();
    if (!this.dodgeArmed && this.dodgeLeftAt && nowMs - this.dodgeLeftAt >= DODGE_REARM_MS) this.dodgeArmed = true;
    if (!inIsland && !this.inDodgeZone(x, y)) { if (!this.dodgeLeftAt) this.dodgeLeftAt = nowMs; }
    else this.dodgeLeftAt = 0;
    if (inIsland && !this.wasInIsland) {
      if (!this.tryDodge(rect)) this.fsm.mouseEntered();
    }
    if (!inIsland && this.wasInIsland) {
      this.fsm.mouseLeft();
    }
    const hoverChanged = inIsland !== this.wasInIsland;
    this.wasInIsland = inIsland;
    if (State.mode === "compact") {
      if (hoverChanged || (inIsland && !this.pulseOn && !this.islandEl.classList.contains("hovering"))) this.syncHover(inIsland);
      if (inIsland) this.invite.track(State.mouseInIsland.x, State.mouseInIsland.y, rect.w, rect.h);
    } else if (hoverChanged || this.islandEl.classList.contains("hovering")) {
      this.islandEl.classList.remove("hovering");
    }

    // A bare cursor event changes nothing on screen: only run the frame loop when hover really changed,
    // or while the island is open / mid-drop.
    if (hoverChanged || UploadSeq.isActive) this.ensureRunning();
    else if (inIsland || State.mode === "expanded") {
      // Pointer moving inside the island: 100+ events/s used to restart the frame loop each time. 10/s is plenty.
      const now = performance.now();
      if (now - this.lastCursorKick >= 100) { this.lastCursorKick = now; this.ensureRunning(); }
    }
  }
  lastCursorKick = 0;

  private resetWakeGesture() {
    this.wakeDwellStart = 0;
  }

  /** The pointer just touched the compact notch: step aside so what is behind it can be clicked (see fsm.dodge). */
  private tryDodge(rect: { x: number; y: number; w: number; h: number }): boolean {
    if (!DODGE_ENABLED || !readExtras().pointerDodge || !this.dodgeArmed) return false;   // Settings > Look > Pointer dodge
    if (State.mode !== "compact" || this.fsm.state !== "petit") return false;
    if (UploadSeq.isActive || mochiCarry.active) return false;   // a file is being dropped on it / the Mochi is being carried
    if (this.fsm.activityLive()) return false;                  // a volume bar, toast or Lyra's turn is on the notch: it is meant to be seen
    if (!this.fsm.dodge()) return false;
    this.dodgeArmed = false;
    const cx = window.innerWidth / 2;
    this.dodgeZone = { dx: rect.x + rect.w / 2 - cx, hw: rect.w / 2 + HIT_MARGIN, top: rect.y - HIT_MARGIN, bottom: rect.y + rect.h + HIT_MARGIN };
    this.clearDodgeTimer();
    this.dodgeTimer = window.setTimeout(() => this.dodgeHold(), DODGE_HOLD_MS);
    return true;
  }

  private inDodgeZone(x: number, y: number): boolean {
    const z = this.dodgeZone;
    if (!z) return false;
    return Math.abs(x - window.innerWidth / 2 - z.dx) <= z.hw && y >= z.top && y <= z.bottom;
  }

  private clearDodgeTimer() {
    if (this.dodgeTimer != null) { window.clearTimeout(this.dodgeTimer); this.dodgeTimer = null; }
  }

  /** The pointer has been held where the notch was: it comes back (a timer, so a perfectly still pointer works too). */
  private dodgeHold() {
    this.dodgeTimer = null;
    if (!this.fsm.dodging) return;
    if (!this.inDodgeZone(State.mouse.x, State.mouse.y)) { this.fsm.endDodge(); return; }
    this.dodgeArmed = false;   // it returns under the pointer: no new dodge until the pointer has left it
    if (this.fsm.state === "hidden") {
      this.fsm.peek();
      this.homeCollapseAt = null;
      if (this.collapsed) { this.collapsed = false; void Bridge.setCollapsed(false); }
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

    if (!onEdge) { this.wakeDwellStart = 0; return false; }
    if (this.wakeDwellStart === 0) this.wakeDwellStart = now;
    return now - this.wakeDwellStart >= dwellMs;
  }






  // ── Frame loop ──────────────────────────────────────────────────────────────

  ensureRunning() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    requestAnimationFrame(this.frame);
  }

  frame = (nowMs: number) => {
    const dt = Math.min(0.05, (nowMs - this.lastFrame) / 1000);
    this.lastFrame = nowMs;

    const wasAnimating = this.width.animating || this.height.animating || this.radius.animating;
    this.width.step(dt, nowMs);
    this.height.step(dt, nowMs);
    this.radius.step(dt, nowMs);
    // Geometry writes style and measures layout: only when it can have changed.
    if (wasAnimating || this.dirty || UploadSeq.isActive || State.mode === "expanded") this.applyGeometry();

    if (this.dirty) {
      this.dirty = false;
      this.syncDom();
    }



    this.views.get(State.view)?.tick?.(nowMs);
    if (UploadSeq.isActive) this.stepSequence();
    this.updateCountdown(nowMs);

    // Nothing is drawn while the island is hidden, so nothing may keep the loop
    // alive either. This used to read `... || this.engine.busy || State.mode !==
    // "hidden"`, and engine.busy is permanently true for any state with a
    // looping animation — breathing, ratelimit sweat, sleeping z's, the search
    // sweep — so a hidden island went on burning frames in exactly the states it
    // spends most of its life in. Geometry still has to finish retracting.
    const settling =
      this.width.animating || this.height.animating || this.radius.animating;
    const busy = State.mode === "hidden"
      ? settling
      : settling || UploadSeq.isActive;

    if (busy) {
      requestAnimationFrame(this.frame);
    } else {
      this.running = false;
      Sound.idle();
    }
  };





  isSpotifyMediaActive(): boolean {
    if (!State.activityOn("music")) return false;
    const s = this.spotifyState;
    return !!s?.running && s.status !== "idle";
  }

  /** True when the download is only the small right-hand circle (another activity owns the notch). */
  isSpotifyCompactActive(): boolean {
    return State.mode === "compact" && !this.gameOn && this.isSpotifyMediaActive() && this.activities.main() !== "timer" && (!this.volumeHudOn || this.downloadIsSecondary()) && !this.appLaunchHudOn;
    // Not decided here: while Lyra listens / thinks / speaks, lyraStatus.ts draws over the notch and its CSS hides this
    // pill (#island.lyra-status), so the notch is never blank and never shows two things at once.
  }

  /** "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App" -> "WhatsApp"; plain names pass through. */
  sourceDisplayName(src: string, title: string): string {
    const raw = (src || "").trim();
    if (!raw) return (title || "").trim();
    if (raw.includes("!") || /^[0-9A-Za-z]{6,}\.[A-Za-z]/.test(raw)) {
      let n = raw.split("!")[0].split("_")[0];
      if (n.includes(".")) n = n.slice(n.indexOf(".") + 1);
      n = n.replace(/Desktop$/i, "");
      if (n) return n;
    }
    return raw.replace(/\.exe$/i, "");
  }

  /** Icon for the app that is making sound when the media has no artwork (WhatsApp, a browser...). */
  sourceIconFor(name: string): string {
    const key = (name || "").trim().toLowerCase();
    if (!key) return "";
    const hit = this.srcIcons.get(key);
    if (hit) return hit;
    if (performance.now() - this.srcIconAt > 5000) {
      this.srcIconAt = performance.now();
      void this.loadSourceIcons(name.trim());
    }
    // Until the real icon arrives (or if the app has none): a letter tile, never an empty gap.
    const letter = (name.trim().charAt(0) || "?").toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#33363c"/><text x="20" y="27.5" font-family="Segoe UI, Arial, sans-serif" font-size="21" font-weight="700" text-anchor="middle" fill="#fff">${letter.replace(/[<>&]/g, "")}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  private async loadSourceIcons(name: string) {
    const key = name.toLowerCase();
    const BASE = BACKEND_URL;
    try {
      // 1) the installed app of that name (also finds Microsoft Store apps)
      const r1 = await fetch(`${BASE}/app/icon?name=${encodeURIComponent(name)}`);
      if (r1.ok) {
        const d1 = await r1.json();
        if (d1?.icon) {
          this.srcIcons.set(key, d1.icon);
          this.syncSpotifyCompact();
          return;
        }
      }
      // 2) an app that is making sound right now
      const res = await fetch(`${BASE}/volume/apps`);
      if (!res.ok) return;
      const data = await res.json();
      const apps: Array<{ name?: string; exe?: string; icon?: string | null }> = Array.isArray(data.apps) ? data.apps : [];
      const stem = (e: string) => e.toLowerCase().replace(/\.exe$/, "");
      const app = apps.find((a) => {
        if (!a.icon) return false;
        const n = (a.name || "").toLowerCase();
        const e = stem(a.exe || "");
        return (n && (n.includes(key) || key.includes(n))) || (e && (e.includes(key) || key.includes(e)));
      });
      if (app?.icon) {
        this.srcIcons.set(key, app.icon);
        this.syncSpotifyCompact();
      }
    } catch { /* backend not reachable: keep the letter tile */ }
  }

  syncSpotifyCompact() {
    const s = this.spotifyState;
    const active = this.isSpotifyCompactActive();
    const downloadActive = this.volumeHudOn && this.volumeHud.dataset.activityKind === "download";
    this.spotifyCompact.classList.toggle("on", active);
    this.syncAmbientFx();
    this.spotifyCompact.classList.toggle("paused", active && s?.status === "paused");
    this.islandEl.classList.toggle("download-active", downloadActive);
    const spotifyOwnsRight = State.mode === "compact" && this.isSpotifyMediaActive();
    if (spotifyOwnsRight || this.timerChip.active() || this.volumeHudOn || this.appLaunchHudOn || this.lyraSpeaking || this.lyraListening) {
    }
    if (!s) return;
    const title = s.title || s.source || "Spotify";
    this.spotifyTitle.textContent = title;
    this.spotifyTitle.title = title;
    this.paintArtistLine();
    const artSrc = this.spotifyArtUrl || this.sourceIconFor(this.sourceDisplayName(s.source || "", title));
    if (artSrc) {
      if (this.spotifyArt.src !== artSrc) this.spotifyArt.src = artSrc;
      this.spotifyCompact.classList.add("has-art");
    } else {
      this.spotifyArt.removeAttribute("src");
      this.spotifyCompact.classList.remove("has-art");
    }
    // Spotify badge only when the media session is Spotify.
    const fromSpotify = isSpotifySource(s);
    this.spotifyCompact.classList.toggle("from-spotify", fromSpotify);
    // Follow album cover colours when Settings → music theme is "music" (toggle by clicking the art).
    // Game mode: the album colours are off everywhere (small islands, open island, glow) until game mode ends.
    const followCover = readExtras().musicTheme !== "island" && !this.gameOn;
    this.spotifyCompact.classList.toggle("cover-themed", followCover);
    // Also while another activity (the timer) owns the notch: the music colour is the island's colour, whoever is in front.
    const musicColoursNotch = State.mode === "compact" && !this.gameOn && this.isSpotifyMediaActive() && (!this.volumeHudOn || this.downloadIsSecondary()) && !this.appLaunchHudOn;
    this.islandEl.classList.toggle("cover-themed", followCover && musicColoursNotch);
    // The open island (every tab except Music, which has its own tint): black at the top, fading down into the cover colour
    // (styles/tokens.css, .music-fade). The small islands beside the notch wear the full colour (islandDownloads.ts tintSlot).
    this.islandEl.classList.toggle("music-fade", followCover && !!this.spotifyArtUrl && this.isSpotifyMediaActive() && State.mode === "expanded" && State.view !== "music");
    // Soft halo in the cover's colour round the compact island. Its own switch, independent of the light-show layers
    // (which stay off for Music): Settings -> Live Activities -> Glow for Music still turns it off. Eco removes shadows in CSS.
    if (followCover) this.islandEl.classList.toggle("music-glow", !!this.isSpotifyCompactActive() && State.glowOn("music"));
    this.spotifyArtWrap.title = followCover
      ? "Using album colours — click for island theme"
      : "Using island theme — click for album colours";
    const coverUrl = this.spotifyArtUrl;
    if (this.gameOn) {
      // Game mode: the island never wears the album colours or the music glow (the inline gradient too, not just the class).
      this.glowArtKey = "";
      this.clearCompactCoverTheme(false);
    } else if (followCover && coverUrl) {
      const cached = cachedTheme(coverUrl);
      if (cached) this.applyCompactCoverTheme(cached);
      else void themeForCover(coverUrl).then((t) => {
        if (t && !this.gameOn && this.spotifyArtUrl === coverUrl && readExtras().musicTheme !== "island") this.applyCompactCoverTheme(t);
      });
    } else {
      // Island theme on: the island keeps its own colours, but the glow still follows the album art (same glow as the colored island).
      const wantGlow = !followCover && !!coverUrl && !!this.isSpotifyCompactActive() && State.glowOn("music");
      const glowKey = wantGlow ? `${coverUrl!.length}:${coverUrl!.slice(-24)}` : "";
      const keepGlow = wantGlow && glowKey === this.glowArtKey && this.islandEl.classList.contains("music-glow");
      this.clearCompactCoverTheme(keepGlow);
      if (wantGlow && coverUrl && !keepGlow) {
        this.glowArtKey = glowKey;
        const paintGlow = (t: { vars: Record<string, string> }) => {
          if (this.gameOn || this.spotifyArtUrl !== coverUrl || readExtras().musicTheme !== "island") return;
          this.islandEl.style.setProperty("--cv-glow-rgb", t.vars["--cv-glow-rgb"]);
          this.islandEl.style.setProperty("--cv-light-rgb", t.vars["--cv-light-rgb"]);
          this.islandEl.classList.add("music-glow");
        };
        const cachedGlow = cachedTheme(coverUrl);
        if (cachedGlow) paintGlow(cachedGlow);
        else void themeForCover(coverUrl).then((t) => { if (t) paintGlow(t); });
      } else if (!wantGlow) {
        this.glowArtKey = "";
      }
    }
  }

  /** Brief crossfade when Settings changes the island theme. */
  private playThemeSwitchAnim() {
    const els = [this.islandEl, this.slots.left.el, this.slots.right.el, this.tabDock.el, this.spotifyCompact];
    for (const el of els) {
      if (!el) continue;
      el.classList.remove("theme-anim");
      void el.offsetWidth;
      el.classList.add("theme-anim");
    }
    window.setTimeout(() => {
      for (const el of els) el?.classList.remove("theme-anim");
    }, 560);
  }

  /** Brief crossfade when switching island theme ↔ album colours. */
  private playColorSwitchAnim() {
    if (themeSwitchBusy()) return;   // a cover click is already playing the flip + colour wipe (views/musicSwitchFx.ts)
    const els = [this.islandEl, this.spotifyCompact];
    for (const el of els) {
      el.classList.remove("color-anim");
      void el.offsetWidth;
      el.classList.add("color-anim");
    }
    window.setTimeout(() => {
      for (const el of els) el.classList.remove("color-anim");
    }, 560);
  }

  private applyCompactCoverTheme(t: { vars: Record<string, string>; bgA: string; bgB: string }) {
    const targets = [this.spotifyCompact, this.islandEl];
    const grad = `linear-gradient(135deg, rgb(${t.bgA}) 0%, rgb(${t.bgB}) 100%)`;
    for (const el of targets) {
      for (const [k, v] of Object.entries(t.vars)) el.style.setProperty(k, v);
      el.style.setProperty("--sc-bg-a", t.bgA);
      el.style.setProperty("--sc-bg-b", t.bgB);
      // Inline style beats every !important rule that forces the island theme in compact mode.
      el.style.setProperty("background", grad);
      el.style.setProperty("background-image", grad);
    }
    this.spotifyCompact.style.setProperty("border-color", "rgba(255,255,255,.10)");
    this.islandEl.style.setProperty("border-color", "rgba(255,255,255,.10)");
  }

  private glowArtKey = "";

  private clearCompactCoverTheme(keepGlow = false) {
    const targets = [this.spotifyCompact, this.islandEl];
    const keys = ["--cv-rgb", "--cv-light-rgb", "--cv-dark-rgb", "--cv-hi-rgb", "--cv-bg-a", "--cv-bg-b", "--cv-glow-rgb", "--cv-glow-a", "--sc-bg-a", "--sc-bg-b"];
    for (const el of targets) {
      for (const k of keys) {
        if (keepGlow && el === this.islandEl && (k === "--cv-glow-rgb" || k === "--cv-light-rgb")) continue;
        el.style.removeProperty(k);
      }
      el.style.removeProperty("background");
      el.style.removeProperty("background-image");
      el.style.removeProperty("border-color");
    }
    this.islandEl.classList.remove("cover-themed");
    if (!keepGlow) this.islandEl.classList.remove("music-glow");
    this.spotifyCompact.classList.remove("cover-themed");
  }

  currentLyricLine(): CurrentLine | null {
    const s = this.spotifyState;
    if (!s || s.status === "idle" || !s.trackKey) return null;
    const pos = currentPosition(s, this.spotifyReceivedAt, performance.now());
    return this.lyrics.at(s.trackKey, pos);
  }

  currentLyric(): string | null {
    return this.currentLyricLine()?.text ?? null;
  }

  /** Puts the lyric into the pill. With REAL word timing: one span per word (dim until sung, see paintLyricWords); else plain text. */
  private setLyricText(el: HTMLElement, text: string, words?: TimedWord[]): void {
    this.lyricWordEls = [];
    this.lyricSpans = [];
    this.lyricOn = 0;
    this.lyricWords = words ?? null;
    el.classList.toggle("lw-ghost", this.lyricWordMode === "ghost");
    if (!words) { el.textContent = text; return; }
    el.textContent = "";
    const frag = document.createDocumentFragment();
    for (const w of words) {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(w.text);
      const pre = m ? m[1] : "";
      const body = m ? m[2] : w.text;
      const post = m ? m[3] : "";
      if (pre) frag.append(" ");
      const sp = h("span", { class: "lw", text: body });
      frag.append(sp);
      if (post) frag.append(" ");
      this.lyricWordEls.push(sp);
    }
    el.append(frag);
    this.lyricSpans = timedSpans(words);
  }

  /** Lights the words of the shown line as they are sung (adds `.on`; CSS fades each one in). Writes only the words that changed. */
  private paintLyricWords(): void {
    const els = this.lyricWordEls;
    if (!els.length) return;
    const s = this.spotifyState;
    const pos = s ? currentPosition(s, this.spotifyReceivedAt, performance.now()) : null;
    if (pos == null) return;
    const sp = this.lyricSpans;
    let n = 0;
    while (n < sp.length && sp[n].start <= pos + LYRIC_WORD_LEAD_MS) n++;
    const old = this.lyricOn;
    if (n === old) return;
    for (let i = Math.min(n, old); i < Math.max(n, old); i++) els[i]?.classList.toggle("on", i < n);
    this.lyricOn = n;
    // Unsung words are not shown at all ("grow"), so the pill follows the words said so far and grows with each one.
    if (this.lyricWordMode !== "grow") return;
    this.measureLyric();
    if (State.mode === "compact") {
      const t = this.targetSize();
      this.animateGeometry(t.w * t.h < this.width.value * this.height.value);
    }
  }

  /** What the pill shows right now: the words sung so far (at least the first, so the pill never collapses), or the whole text. */
  private visibleLyricText(): string {
    const w = this.lyricWords;
    if (!w || this.lyricWordMode !== "grow") return this.artistShown ?? "";
    return w.slice(0, Math.max(1, this.lyricOn)).map((x) => x.text).join("").replace(/\s+/g, " ").trim();
  }

  /** The 250 ms lyric ticker is too slow for words: while a timed line is up and the song plays, repaint every 50 ms (Eco: 120 ms). */
  private syncLyricWordTimer(): void {
    const want = this.lyricWordEls.length > 0 && this.spotifyState?.status === "playing";
    if (want && this.lyricWordTimer == null) {
      this.lyricWordTimer = window.setInterval(() => {
        if (!isReallyVisible() || !this.isSpotifyCompactActive()) return;
        this.paintArtistLine();   // also picks up the next line the moment it starts
      }, isEco() ? 120 : 50);
    } else if (!want && this.lyricWordTimer != null) {
      window.clearInterval(this.lyricWordTimer);
      this.lyricWordTimer = null;
    }
  }

  private paintArtistLine() {
    const s = this.spotifyState;
    if (!s) { this.syncLyricWordTimer(); return; }
    const line = this.currentLyricLine();
    const lyric = line?.text ?? null;
    // Spotify with synced lyrics: only the lyric (white, bold) and the island follows its length. Before the first
    // line, only the song name (no artist). Anything else (YouTube, no lyrics found...) keeps title + artist.
    let mode: "lyrics" | "intro" | null = null;
    let text = s.artist || s.album || "";
    let words: TimedWord[] | undefined;   // real word timing of this line (undefined = show the line whole)
    const wmode = State.extras.lyricWords ?? "grow";   // Settings: "grow" | "ghost" | "off"
    this.lyricWordMode = wmode === "ghost" ? "ghost" : "grow";
    if (isSpotifySource(s) && s.trackKey && this.lyrics.has(s.trackKey)) {
      if (lyric != null) {
        mode = "lyrics"; text = lyric;
        words = wmode === "off" ? undefined : line?.words;
        if (words) {
          const joined = words.map((w) => w.text).join("").replace(/\s+/g, " ").trim();
          if (joined) text = joined; else words = undefined;   // measured text = what the spans show
        }
      }
      else if (s.title) { mode = "intro"; text = s.title; }
    }
    const lineKey = line ? `${s.trackKey}:${line.idx}:${wmode}` : "";
    const sameLine = text === this.artistShown && mode === this.lyricMode && lineKey === this.lyricLineKey;
    if (sameLine && !!words === this.lyricHasWords) { this.paintLyricWords(); this.syncLyricWordTimer(); return; }
    const modeChanged = mode !== this.lyricMode;
    this.artistShown = text;
    this.lyricMode = mode;
    this.lyricLineKey = lineKey;
    this.lyricHasWords = !!words;
    const el = this.spotifyArtist;
    this.setLyricText(el, text, words);
    el.title = text;
    el.classList.toggle("lyric", lyric != null);
    this.spotifyCompact.classList.toggle("lyric-only", mode !== null);
    this.spotifyCompact.classList.toggle("lyric-intro", mode === "intro");
    if ((lyric != null || mode === "intro") && !sameLine) {   // word timing arriving for the line already up must not replay the fade
      el.classList.remove("swap");
      void el.offsetWidth;
      el.classList.add("swap");
    }
    // The pill grows / shrinks with the text (and goes back to its normal width when lyrics mode ends).
    this.measureLyric();
    if ((mode !== null || modeChanged) && State.mode === "compact") {
      const t = this.targetSize();
      this.animateGeometry(t.w * t.h < this.width.value * this.height.value);
    }
    this.paintLyricWords();
    this.syncLyricWordTimer();
  }

  /** Size the lyrics-only pill needs for the text it shows now. Measured once per line (not per frame) and read by
   *  IslandGeometry.sizeBase(). A line that is too long for one row wraps onto 2-3 rows and the pill gets taller. */
  lyricBox: { w: number; h: number; lines: number } | null = null;

  private measureLyric(): void {
    this.lyricBox = null;
    const text = this.visibleLyricText();
    if (this.lyricMode === null || !text) { this.spotifyCompact.style.removeProperty("--lyric-lines"); return; }
    this.lyricCtx ??= document.createElement("canvas").getContext("2d");
    const ctx = this.lyricCtx;
    if (!ctx) return;
    ctx.font = `700 12.5px ${getComputedStyle(this.spotifyArtist).fontFamily || "sans-serif"}`;   // keep in sync with .lyric-only in style.css (= toast title)
    const CHROME = 100;   // 14+28+12 left, 12+20+14 right (no extra spare: the pill fits the line, see LYRIC_PILL_MIN_W in islandGeometry; the Mochi slot is added on top there)
    const room = LYRIC_PILL_MAX_W - CHROME;
    const full = Math.ceil(ctx.measureText(text).width * 1.06) + 4;   // a little extra: the real text renders slightly wider than the canvas measure
    let lines = 1;
    if (full > room) {
      let cur = "";
      for (const word of text.split(/\s+/)) {
        const next = cur ? `${cur} ${word}` : word;
        if (cur && ctx.measureText(next).width * 1.06 > room) { lines++; cur = word; } else cur = next;
      }
      lines = Math.min(3, lines);
    }
    this.spotifyCompact.style.setProperty("--lyric-lines", String(lines));
    this.lyricBox = {
      w: lines > 1 ? LYRIC_PILL_MAX_W : Math.min(LYRIC_PILL_MAX_W, full + CHROME),
      h: lines === 1 ? 0 : 20 + lines * 20,   // 0 = keep the normal pill height
      lines,
    };
  }

  private syncLyricTicker() {
    if (this.isSpotifyMediaActive() && isSpotifySource(this.spotifyState)) {   // only Spotify has lyrics to paint
      if (this.lyricTimer == null) {
        this.lyricTimer = window.setInterval(() => {
          if (this.isSpotifyCompactActive()) this.paintArtistLine();
        }, 250);
      }
    } else if (this.lyricTimer != null) {
      window.clearInterval(this.lyricTimer);
      this.lyricTimer = null;
    }
  }

  private updateCountdown(nowMs: number) {
    if (State.mode !== "expanded" || State.isPinned || State.lyricsOpen || this.homeCollapseAt == null) {
      this.countdown.style.width = "0px";
      return;
    }
    const autoClose = State.settings.autoCloseInterval;
    const windowS = Math.min(10, autoClose * 0.6);
    const remaining = (this.homeCollapseAt - nowMs) / 1000;
    this.countdown.style.width =
      remaining < windowS ? `${Math.max(0, clamp(remaining / windowS, 0, 1) * 160)}px` : "0px";
  }

  // ── DOM sync ────────────────────────────────────────────────────────────────

  private syncDom() {
    const expanded = State.mode === "expanded";

    this.contentEl.style.opacity = expanded ? "1" : "0";
    this.contentEl.style.pointerEvents = expanded ? "auto" : "none";
    this.islandEl.classList.toggle("recognition-open", expanded && State.view === "recognition");
    const prevTheme = this.islandEl.dataset.theme;
    this.islandEl.dataset.theme = State.theme;
    this.islandEl.dataset.compact = State.extras.compactStyle;
    this.slots.left.el.dataset.theme = State.theme;
    this.slots.right.el.dataset.theme = State.theme;
    if (prevTheme && prevTheme !== State.theme) this.playThemeSwitchAnim();
    // The resting chat pill styling must never outlive the Chat tab.
    if (State.view !== "prompt" || State.mode !== "expanded") this.islandEl.classList.remove("chat-small");
    // The island shell clips with overflow:hidden, which the browser can still scroll (e.g. when Chat's input is focused
    // inside its tall card). A leftover offset shifts every other tab's content up, so the shell never keeps one.
    for (const el of [this.clipEl, this.contentEl, this.viewsEl, this.islandEl]) {
      if (!el || !(el.scrollTop || el.scrollLeft)) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== "auto" && oy !== "scroll") { el.scrollTop = 0; el.scrollLeft = 0; }
    }
    this.tabDock.el.dataset.theme = State.theme;
    this.slots.left.el.dataset.compact = State.extras.compactStyle;
    this.slots.right.el.dataset.compact = State.extras.compactStyle;
    this.islandEl.dataset.position = State.islandPosition;
    this.islandEl.dataset.mode = State.mode;
    this.islandEl.dataset.view = State.view;
    this.islandEl.classList.toggle("search-results-open", this.searchResultOpen && expanded && State.view === "prompt");
    this.islandEl.classList.toggle("lyra-voice-tab", this.voiceInTab);   // keeps the strip right when the tab opens / closes DURING her turn
    this.syncTabStrip();                                                    // same for the live activities' strip (a toast waiting for an open tab)

    const viewChanged = this.lastSyncedView != null && this.lastSyncedView !== State.view;
    const previousView = this.lastSyncedView;
    // The island keeps State.view while it is the small notch. Opening it on ANOTHER tab (e.g. last used Record, now Music) is not a tab
    // change on screen: nothing was showing, so the old tab must not play its leave slide over the opening one (the Record card
    // flashed over the Music card in the video).
    const wasOpen = this.lastSyncedExpanded;
    this.lastSyncedExpanded = expanded;
    // Bumped only when a tab change really starts (just below). syncDom() runs many times a second: counting every call made the
    // cleanup timer bail out, so "is-entering" was never removed and the new tab stayed blurred until the island closed.
    let transitionSeq = this.viewTransitionSeq;

    this.tabDock.sync();

    // Cross-fade/slide the actual view content instead of hard-swapping it.
    // The island geometry is already spring-driven; this adds a small Apple-like
    // content transition on top without changing any view's layout or lifecycle.
    if (viewChanged && expanded && previousView && wasOpen) {
      transitionSeq = ++this.viewTransitionSeq;
      // Clear any stale transition classes first. This matters when the user
      // changes tabs quickly: an old Music view must never get a second frame
      // to paint over the destination tab.
      for (const view of this.views.values()) {
        view.el.classList.remove("is-entering", "is-leaving");
      }
      const outgoing = this.views.get(previousView)?.el;
      const incoming = this.views.get(State.view)?.el;
      // Direction-aware motion: moving right along the dock slides content in from the right.
      const ORDER = ["timer", "overview", "music", "prompt", "controls", "wallpaper", "stats", "volume", "recognition", "camera", "clipboard", "weather", "calendar", "todo", "translate", "record"];
      const a = ORDER.indexOf(previousView), b = ORDER.indexOf(State.view);
      this.islandEl.dataset.nav = a >= 0 && b >= 0 && b < a ? "back" : "fwd";
      outgoing?.classList.add("is-leaving");
      incoming?.classList.add("is-entering");
      this.tabDock.el.classList.add("switching");

      // Tab change motion: a plain slide + fade (only opacity and transform, on the GPU). No blur, no stretch: a blurred
      // filter on a whole tab made opening tabs lag. Cancelled on every new switch.
      const dir = this.islandEl.dataset.nav === "back" ? -1 : 1;
      for (const v of this.views.values()) v.el.getAnimations?.().forEach((a) => a.cancel());
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (!calm && incoming && typeof incoming.animate === "function") {
        outgoing?.animate([
          { opacity: 1, transform: "translate3d(0,0,0)" },
          { opacity: 0, transform: `translate3d(${-40 * dir}px,0,0)` },
        ], { duration: 200, easing: "cubic-bezier(.4,0,.9,.5)", fill: "forwards" });
        incoming.animate([
          { opacity: 0, transform: `translate3d(${48 * dir}px,0,0)` },
          { opacity: 1, transform: "translate3d(0,0,0)" },
        ], { duration: 360, delay: 40, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" });
      } else {
        requestAnimationFrame(() => {
          if (transitionSeq !== this.viewTransitionSeq) return;
          incoming?.classList.remove("is-entering");
        });
      }

      if (this.viewTransitionTimer != null) window.clearTimeout(this.viewTransitionTimer);
      this.viewTransitionTimer = window.setTimeout(() => {
        if (transitionSeq !== this.viewTransitionSeq) return;
        outgoing?.getAnimations?.().forEach((a) => a.cancel());
        outgoing?.classList.remove("is-leaving");
        incoming?.classList.remove("is-entering");
        this.tabDock.el.classList.remove("switching");
        this.viewTransitionTimer = null;
      }, 640);
    } else if (!expanded || (viewChanged && !wasOpen)) {
      for (const view of this.views.values()) view.el.classList.remove("is-entering", "is-leaving");
      this.tabDock.el.classList.remove("switching");
    }

    for (const [name, view] of this.views) {
      const on = name === State.view;
      view.el.classList.toggle("on", on);
      if (on) view.sync();
      // "On screen" = selected and the island open (it keeps State.view while collapsed).
      const active = on && expanded;
      if (view.setActive && active !== this.activeViews.has(name)) {
        if (active) this.activeViews.add(name);
        else this.activeViews.delete(name);
        view.setActive(active);
      }
    }

    // The chat is the only view with a text field, so it is the only time the
    // island is allowed to take keyboard focus.
    if (this.lastSyncedView !== State.view) {
      const wasChat = this.lastSyncedView === "prompt" || this.lastSyncedView === "watch" || this.lastSyncedView === "browser";
      this.lastSyncedView = State.view;
      if (State.view === "watch" || State.view === "browser") {
        // The Watch tab needs the keyboard for Space (play / pause) and Esc (close).
        void Bridge.focusWindow(true);
      } else if (State.view === "prompt") {
        // The island's Chat tab has the text field: give it the keyboard.
        void Bridge.focusWindow(true);
        window.setTimeout(() => this.views.get("prompt")?.focus?.(), 120);
      } else if (wasChat) {
        void Bridge.focusWindow(false);
      }
    }

    // Compact mini grid: keep the right-side mini bots out of the way whenever

    this.refreshActivities();
    this.syncSpotifyCompact();
    this.syncTimerChip();
    this.paintSecondary();
  }

  // ── Timers ──────────────────────────────────────────────────────────────────



  /** Live timer state from the backend. The chip owns its own 250ms countdown. */
  /** A YouTube video was picked by voice: always open the island Watch view (never the browser). */
  onYoutubeWatch(ev: { url: string; title?: string; channel?: string; thumbnail?: string }) {
    if (State.paused || !ev.url) return;
    // Always play on the island for engine/voice picks — never open the system browser.
    const id = parseYouTubeId(ev.url);
    if (id) {
      requestWatch({ id, title: ev.title, channel: ev.channel, thumbnail: ev.thumbnail });
      this.dismissSearchResults();
      return;
    }
    this.dismissSearchResults();
  }

  /** The engine wants a YouTube page ("open YouTube", a YouTube link ...): it opens in the island's YouTube tab (the Browser tab,
   *  which goes fullscreen by itself once a video plays), never in the system browser. */
  onYoutubeBrowse(url: string) {
    if (State.paused || !url) return;
    if (State.mode !== "expanded") this.fsm.forceHome("youtube tab");
    window.dispatchEvent(new CustomEvent("lyra:browse-url", { detail: url }));
  }
  onTodos(open: boolean) {
    window.dispatchEvent(new CustomEvent("lyra:todos-changed"));
    if (!open || State.paused) return;
    this.fsm.forceHome("to-do requested");
    this.setView("todo");
  }

  /** Game mode: a game is running, so Lyra's keyboard shortcuts are removed. The notch announces it (and how to wake her)
   *  with the pulse, then a small glowing bar under it stays as the reminder. */
  onGameMode(on: boolean, wake: string) {
    const changed = on !== this.gameOn;
    this.gameOn = on;
    this.modeLight.classList.toggle("on", on);
    this.islandEl.classList.toggle("mode-light-on", on);   // lets the bar paint just outside the compact island (pulse.css)
    this.islandEl.classList.toggle("game-mode", on);   // the Mochi (notchMochi.ts) takes its gaming mood from this
    if (on) this.gameHud.start(); else this.gameHud.stop();
    this.syncSpotifyCompact();   // game mode on / off: the music colours, glow and bar leave (or come back) at once
    this.paintSecondary();       // the small islands beside the notch drop (or get back) the album colour at once too
    this.syncGameHud();
    if (!changed || State.paused) return;
    // Open island: the person is already looking at it, the light is enough.
    if (State.mode === "expanded") return;
    this.playPulse(describeMode(on, wake), "", Island.PULSE_MS + 400, "ok");
  }

  /** The slim game-mode pill shows only on the resting notch with nothing else on it (an announcement, a notification,
   *  Lyra's own turn or the volume bar come first and it returns afterwards). Re-checked every second while a game runs. */
  syncGameHud(geometry = true) {
    const show = this.gameOn && !State.paused && State.mode === "compact" && this.lyraStatusKind === null
      && !this.volumeHudOn && !this.toastOn && !this.pulseOn && !this.appLaunchHudOn;
    if (show === this.gameHudOn) return;
    this.gameHudOn = show;
    this.gameHud.show(show);
    this.islandEl.classList.toggle("game-hud", show);
    this.syncSpotifyCompact();       // the music bar and the timer chip step aside while the pill is up
    this.syncTimerChip();
    if (geometry) this.animateGeometry(!show);   // setMode() animates the size itself, right after calling this with false
  }

  /** The backend changed the scheduled actions / routines; `open` also shows them (Calendar view). */
  onSchedule(open: boolean) {
    window.dispatchEvent(new CustomEvent("lyra:schedule-changed"));
    if (!open || State.paused) return;
    this.fsm.forceHome("schedule requested");
    this.setView("calendar");
  }

  /** Quick controls changed by voice ("turn off bluetooth"); `open` also shows the Controls tab. */
  onControls(open: boolean) {
    if (!open || State.paused) return;
    this.fsm.forceHome("controls requested");
    this.setView("controls");
  }

  /** "Open the wallpapers" by voice (or the wallpaper changed); `open` also shows the Wallpaper tab. */
  onWallpaper(open: boolean) {
    if (!open || State.paused) return;
    this.fsm.forceHome("wallpaper requested");
    this.setView("wallpaper");
  }

  // ── Tab wheel ───────────────────────────────────────────────────────────────
  // The wheel is its own transparent window, shown by Rust at the cursor or in the middle of the
  // screen, so it does not need the island to be open. The island only asks for it and then goes
  // to the tab that was picked.

  /** Shows the wheel. `hold` = opened by the held shortcut: letting go opens the tab you point at. */
  openWheel(atCursor: boolean, hold = false) {
    if (State.paused || this.wheelUp) return;
    if (State.extras.navStyle === "scroller") {
      trace("wheel", "tab wheel ignored: switched off while the scroller is the navigation (Settings > Island)");
      return;
    }
    this.wheelUp = true;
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
    if (!this.wheelUp) return;
    this.wheelUp = false;
    void Bridge.wheelClose();
  }

  toggleWheel(atCursor: boolean) {
    if (this.wheelUp) this.closeWheel();
    else this.openWheel(atCursor);
  }

  /** The wheel window chose a tab (Rust has already hidden it). The Search menu sends "browser" (the plain Browser) or
   *  "browser:<skin>" (tiktok, instagram, youtube): the part after the colon is the skin. */
  onWheelPick(pick: string) {
    this.wheelUp = false;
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
    this.fsm.forceHome(`wheel ${dest.view}`);
    if (dest.view === "browser") openBrowserSkin(skin);   // BEFORE the tab opens: it sets the card size and, if the skin changed, closes the old page
    this.browserSkinPicked = true;
    try { this.setView(dest.view); } finally { this.browserSkinPicked = false; }
  }

  /** The wheel window went away without a choice (Esc, a click outside it). */
  onWheelClosed() {
    this.wheelUp = false;
    trace("wheel", "wheel closed without a choice");
  }

  /** Lyra (voice or a backend feature) asks for a tab. */
  onOpenView(view: string) {
    const dest = openableFor(view);        // a tab, or a view that is not a tab any more (translate, volume, controls)
    trace("island", `Lyra (voice/backend) asked to open '${view}'${!dest ? " -> unknown tab, ignored" : State.paused ? " -> ignored, Lyra is paused" : !State.viewAllowed(dest.view) ? " -> ignored, tab switched off in Settings" : ""}`);
    if (!dest || State.paused || !State.viewAllowed(dest.view)) return;
    tourSignal("open-view", dest.view);
    this.fsm.forceHome(`open ${dest.view}`);
    this.setView(dest.view);
  }

  /** Lyra added something by voice (to-do, reminder, alarm, timer, event) - or could not: show that tab and
   *  play the matching animation in it (success = icon acts out the action; failure = red pill + shake). */
  onAdded(view: string, text: string, kind = "", status: "ok" | "fail" = "ok") {
    const dest = openableFor(view);
    trace("island", `Lyra ${status === "fail" ? "could not add" : "added"} something -> '${view}' (${kind || "default"})${!dest ? " (unknown tab, ignored)" : State.paused ? " (ignored, Lyra is paused)" : !State.viewAllowed(dest.view) ? " (ignored, tab switched off in Settings)" : ""}`);
    if (!dest || State.paused || !State.viewAllowed(dest.view)) return;
    // The island is closed (compact / hidden): do not throw a whole tab at the person, let the notch itself
    // react (colour flood, icon, sparks, rings). A click on it opens the tab.
    if (State.mode !== "expanded") {
      this.showPulse(dest.view, text, kind, status);
      return;
    }
    this.fsm.forceHome(`added ${dest.view}`);
    this.setView(dest.view);
    const host = this.views.get(dest.view);
    window.setTimeout(() => {
      fxAdded(host?.el, text, dest.view, { kind: asFxKind(kind), status, specific: true });   // after the tab has grown
      Sound.play(status === "fail" ? "error" : "pop");
    }, 300);
  }

  // ── "Added" pulse on the compact notch ─────────────────────────────────────

  static readonly PULSE_MS = 3200;
  /** A found song stays up longer: long enough to read it and reach for the Spotify button. */
  static readonly SONG_MS = 11000;
  static readonly PLAY_MS = 5500;   // "Playing <song>" banner after a Spotify card was tapped

  private showPulse(view: string, text: string, kind: string, status: "ok" | "fail", retries = 0) {
    // The volume HUD owns the notch for a moment: wait for it (a couple of tries at most).
    if (this.volumeHudOn && retries < 4) {
      window.setTimeout(() => this.showPulse(view, text, kind, status, retries + 1), 1000);
      return;
    }
    this.playPulse(describePulse(view, kind, status, text), view, status === "fail" ? Island.PULSE_MS + 700 : Island.PULSE_MS, status);
  }

  private playPulse(info: PulseInfo, view: string, ms: number, status: "ok" | "fail", retries = 0) {
    if (this.volumeHudOn && retries < 4) {
      window.setTimeout(() => this.playPulse(info, view, ms, status, retries + 1), 1000);
      return;
    }
    // The open island shows the banner as a strip on top of the tab (tabStrip.ts). While Lyra's own strip is up it waits (10 s at most).
    if (State.mode === "expanded" && !this.canStrip()) {
      if (retries < 10) window.setTimeout(() => this.playPulse(info, view, ms, status, retries + 1), 1000);
      return;
    }
    const key = `${view}|${info.kind}|${info.kind === "song" ? info.title : ""}`;
    const banner = State.mode === "expanded";
    trace("island", `'added' pulse: ${info.kind} on the compact notch (island ${State.mode})`);

    // Same kind again while it is up: bump the counter and flash again instead of stacking.
    if (this.pulseOn && this.pulseKey === key) {
      this.pulseCount++;
      this.pulse.bump(info, ms, this.pulseCount);
      this.armPulseTimer(ms);
      if (info.kind !== "song") Sound.play(status === "fail" ? "error" : "pop");
      return;
    }

    if (this.pulseOffTimer != null) { window.clearTimeout(this.pulseOffTimer); this.pulseOffTimer = null; }
    this.suspendToast();                                   // a notification waits its turn, it comes back after
    if (!banner && State.mode === "hidden") {
      this.pulseRevealed = !this.fsm.keepCompact;
      this.fsm.reveal();
    }
    this.pulseOn = true;
    this.syncGameHud(false);   // the stats pill steps aside for the announcement at once
    this.pulseView = view;
    this.pulseKey = key;
    this.pulseCompact = !!info.compact;
    this.pulseUrl = info.url || "";
    this.pulseBanner = banner;
    this.pulseCount = 1;
    if (banner) this.syncTabStrip();                       // open tab: the island grows by the strip for it
    const el = this.islandEl;
    this.setPulseColor(info.rgb);
    this.pulse.el.classList.toggle("banner", banner);
    el.classList.remove("pulse-off", "hovering");
    el.classList.toggle("pulse-fail", status === "fail" && !banner);
    // Restart the island's own glow animation even when a previous pulse is still showing.
    el.classList.remove("pulse-on");
    if (!banner) { void el.offsetWidth; el.classList.add("pulse-on"); }
    this.pulse.play(info, ms, 1);
    if (info.kind === "song" && info.art) {
      // The whole notch takes the colour of the album cover as soon as it can be read.
      void artColor(info.art).then((rgb) => { if (rgb && this.pulseOn && this.pulseKey === key) this.setPulseColor(rgb); });
    }
    if (info.kind !== "song") Sound.play(status === "fail" ? "error" : "pop");   // a song brings its own sound (recognition "found" / music)
    this.armPulseTimer(ms);
    if (!banner) this.animateGeometry(false);              // springs wide: the overshoot is the "bounce"
    this.dirty = true;
    this.ensureRunning();
  }

  private setPulseColor(rgb: string) {
    this.islandEl.style.setProperty("--pl-rgb", rgb);
    this.islandEl.querySelector<HTMLElement>("#island-aura")?.style.setProperty("--pl-rgb", rgb);
    this.pulse.recolor(rgb);
  }

  private armPulseTimer(ms: number) {
    if (this.pulseTimer != null) window.clearTimeout(this.pulseTimer);
    this.pulseTimer = window.setTimeout(() => {
      this.pulseTimer = null;
      // Do not pull it away from under the cursor: the person may be about to click it.
      if (this.wasInIsland && !this.pulseBanner && State.mode !== "expanded") this.armPulseTimer(1200);
      else {
        this.endPulse(false);   // a banner is a strip on top of the tab: the tab was never covered, so the island stays open (it used to close after a song on the Recognition tab)
      }
    }, ms);
  }

  /** `now`: the island is opening (or the pulse was clicked), so no slow fade-out. */
  private endPulse(now: boolean) {
    if (!this.pulseOn) return;
    if (this.pulseTimer != null) window.clearTimeout(this.pulseTimer);
    this.pulseTimer = null;
    this.pulseOn = false;
    this.syncGameHud(false);   // the stats pill comes back with the notch settling
    this.pulseKey = "";
    this.pulseCount = 0;
    this.pulse.stop();
    const el = this.islandEl;
    const wasBanner = this.pulseBanner;
    this.pulseBanner = false;
    if (wasBanner) this.syncTabStrip();                    // open tab: the strip goes and the island shrinks back
    el.classList.remove("pulse-on", "pulse-fail");
    if (!now && !wasBanner) {
      el.classList.add("pulse-off");                       // the glow fades out
      this.pulseOffTimer = window.setTimeout(() => { this.pulseOffTimer = null; el.classList.remove("pulse-off"); }, 520);
    } else {
      el.classList.remove("pulse-off");
    }
    if (State.mode === "compact") {
      if (this.wasInIsland) el.classList.add("hovering");  // the pointer is still on it: back to "open me?"
      this.animateGeometry(!this.wasInIsland);
    }
    this.dirty = true;
    this.ensureRunning();
    if (this.toastQueue.length) window.setTimeout(() => this.pumpToast(), 320);
    if (this.pulseRevealed && !now) {
      this.pulseRevealed = false;
      if (!this.wasInIsland && State.mode === "compact" && !this.toastQueue.length) this.fsm.forceHidden();
    } else if (now) {
      this.pulseRevealed = false;
    }
  }

  /** The pointer arrived on / left the compact notch: swell and invite, or settle back. */
  private syncHover(on: boolean) {
    this.islandEl.classList.toggle("hovering", on && !this.pulseOn);
    if (on && !this.pulseOn && !this.toastOn) {
      const t = performance.now();
      if (t - this.lastHoverSound > 900) { this.lastHoverSound = t; Sound.play("hover"); }
    }
    if (!this.pulseOn) this.animateGeometry(!on);
  }

  /** The global shortcut (hold Ctrl+CapsLock) and the voice command, from the backend. */
  onWheel(action: string) {
    switch (action) {
      case "open":                       // shortcut pressed: the wheel appears at the cursor; a second press closes it
        if (this.wheelUp) this.closeWheel();
        else this.openWheel(true, true);
        break;
      case "stay": if (this.wheelUp) void Bridge.wheelCmd("stay"); break;       // it was only tapped: stay up
      case "commit": if (this.wheelUp) void Bridge.wheelCmd("commit"); break;   // it was held and let go
      case "show": this.openWheel(false); break;                                // by voice: middle of the screen
      case "close": this.closeWheel(); break;
    }
  }

  /** "Show my stats" by voice: open the Stats tab. */
  onStats(open: boolean) {
    if (!open || State.paused) return;
    this.fsm.forceHome("stats requested");
    this.setView("stats");
  }

  onTimers(p: TimersPayload) {
    if (!State.activityOn("timer")) p = { ...p, items: [] };
    setTimerItems(p);
    // A countdown that just ran out (not one the user cancelled): a small fanfare and a burst of light.
    const nowMs = Date.now();
    const seen = new Map<string, { kind: string; state: string; end: number | null }>();
    for (const it of p.items) seen.set(String(it.id), { kind: it.kind, state: it.state, end: it.end_ms ?? null });
    let finished = false;
    for (const [id, prev] of this.timerSeen) {
      const cur = seen.get(id);
      if (prev.kind !== "stopwatch" && prev.state === "running" && prev.end != null && Math.abs(nowMs - prev.end) < 4000 && (!cur || cur.state !== "running")) finished = true;
    }
    this.timerSeen = seen;
    if (finished && State.activityOn("timer") && !State.paused) {
      Sound.activity("timerDone");
      if (State.mode !== "expanded") this.fx.show("success", { color: "#ff9f0a", originX: 26, act: "timer" });
    }
    const had = this.timerChip.active();
    this.timerChip.setItems(p);
    const has = this.timerChip.active();
    this.tabDock.sync();

    if (has && this.timerTicker == null) {
      this.timerTicker = window.setInterval(() => { this.timerChip.tick(); this.paintSecondary(); this.timerCountdownTick(); this.syncAmbientFx(); }, 250);
    } else if (!has && this.timerTicker != null) {
      window.clearInterval(this.timerTicker);
      this.timerTicker = null;
    }

    if (has && !had) {
      // A timer just started: open Lyra on the Timer experience, unless the user
      // is busy in another expanded view.
      const busy = State.mode === "expanded" && State.view !== "overview" && State.view !== "timer";
      if (!busy) {
        this.fsm.forceHome("timer started");
        this.setView("timer");
      }
    }

    if (has !== had) {
      this.fsm.keepCompact = this.keepNotch();
      if (has && this.fsm.state === "hidden" && !this.fsm.dodging) {   // dodging: the notch comes back by itself when the pointer leaves (fsm.endDodge)
        this.fsm.forcePetit();
      } else if (!has && !this.keepNotch() && State.mode === "compact" && !this.wasInIsland) {
        if (this.toastOn || this.toastQueue.length) this.toastRevealed = true;
        else this.fsm.forceHidden();
      }
    }
    this.dirty = true;
    this.ensureRunning();
  }

  /** Calendar reminders that just came due surface as a notification. */
  private checkReminders() {
    for (const it of dueNow()) {
      this.lastAlarmAt = Date.now();
      Sound.alarm();
      this.onNotify({
        app: "reminder", kind: "reminder", sender: it.title,
        text: `${it.time}${it.repeat === "daily" ? " · every day" : ""}`, ts: Date.now(), durationMs: 8000,
      });
    }
  }

  // ── Activities & secondary islands ──────────────────────────────────────────

  /** Feeds the ActivityManager the current state of every activity. */
  refreshActivities() {
    this.activities.set("music", this.isSpotifyMediaActive());
    this.activities.set("timer", this.timerChip.active());
    this.activities.set("record", this.recordingSince !== null);
    // Music, timer and record above are read from live state, so they can never get stuck. "download" is the only activity
    // that is set by events, so it is the only one that can outlive its owner (another HUD replaced the download card,
    // its end timer was cleared while it was being promoted ...). It then stayed "active" for ever: it kept the main slot,
    // pushed the music to a second pill next to the real one, and showed a "Done" pill that never left.
    // A download is only alive while something really owns it: its card is on, or its small-island end timer is pending
    // (or the click that promotes it is in flight). Anything else is a leftover: drop it.
    if (this.activities.isActive("download") && !this.promoting && this.dlSecTimer == null
        && !(this.volumeHudOn && this.volumeHud.dataset.activityKind === "download")) {
      this.activities.set("download", false);
      this.dlMain = false;
      this.dlLast = null;
    }
  }

  /** The backend says a screen recording started / stopped (core: ui_bridge "record" event, or the boot check). */
  onRecord(recording: boolean, startedAt?: number, pausedMs?: number | null) {
    this.screenSince = recording ? (startedAt && startedAt > 0 ? startedAt : Date.now()) : null;
    this.screenPausedMs = recording && pausedMs != null ? pausedMs : null;
    this.applyRecording();
  }

  /** Recorded time shown on the red pill, in ms: frozen while only the screen recording is paused. */
  recElapsedMs(): number {
    if (this.screenPausedMs !== null && this.callSince === null) return this.screenPausedMs;
    return Date.now() - (this.recordingSince as number);
  }

  recPaused(): boolean {
    return this.screenPausedMs !== null && this.callSince === null;
  }

  /** The Notetaker started / stopped recording a call (found by polling /p7/notetaker/status). */
  onCallRecord(recording: boolean, startedAt?: number) {
    this.callSince = recording ? (startedAt && startedAt > 0 ? startedAt : Date.now()) : null;
    this.applyRecording();
  }

  private applyRecording() {
    const was = this.recordingSince !== null;
    const starts = [this.screenSince, this.callSince].filter((v): v is number => v !== null);
    this.recordingSince = starts.length ? Math.min(...starts) : null;
    const recording = this.recordingSince !== null;
    const ticking = Island.LIVE_REC_CLOCK && recording && !this.recPaused();       // a paused clock does not move: no timer, no repaints
    if (ticking && this.recordTicker == null) {
      this.recordTicker = window.setInterval(() => this.paintSecondary(), 1000);   // keeps the clock moving (a seconds clock needs no more)
    } else if (!ticking && this.recordTicker != null) {
      window.clearInterval(this.recordTicker);
      this.recordTicker = null;
    }
    if (was !== recording) {
      this.fsm.keepCompact = this.keepNotch();
      this.dirty = true;
      this.ensureRunning();
    }
    this.paintSecondary();
  }

  /** Matches the red pill to the backend's real state: at boot, then at most every 30 s, so a missed "stopped" event
   *  (ffmpeg crashed …) can never leave it stuck on, and a Notetaker call recording shows up too. */
  syncRecordingFromBackend(): Promise<unknown> {
    const get = (path: string) => fetch(`${BACKEND_URL}${path}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const screen = get("/record/status").then((d: { recording?: boolean; paused?: boolean; seconds?: number } | null) => {
      if (!d) return;                                         // backend not reachable: leave things as they are
      const rec = !!d.recording;
      const paused = rec && !!d.paused;
      if (rec !== (this.screenSince !== null) || paused !== (this.screenPausedMs !== null)) {
        this.onRecord(rec, rec ? Date.now() - (d.seconds ?? 0) * 1000 : 0, paused ? (d.seconds ?? 0) * 1000 : null);
      }
    });
    const call = get("/p7/notetaker/status").then((d: { recorder?: { recording?: boolean; elapsed?: number } } | null) => {
      if (!d || !d.recorder) return;
      const rec = !!d.recorder.recording;
      if (rec !== (this.callSince !== null)) this.onCallRecord(rec, rec ? Date.now() - (d.recorder.elapsed ?? 0) * 1000 : 0);
    });
    return Promise.all([screen, call]);
  }

  /** Tracks a download for its floating island. Returns true when it is handled there. */
  private timerCountdownTick() {
    if (State.mode !== "compact" || !this.timerChip.el.classList.contains("show")) { this.timerTickSec = -1; return; }
    const it = pickPrimary(getTimers().items, Date.now());
    if (!it || it.kind === "stopwatch" || it.state !== "running") { this.timerTickSec = -1; return; }
    const left = valueMs(it, Date.now());
    if (left <= 0 || left > 3000) { this.timerTickSec = -1; return; }
    const sec = Math.ceil(left / 1000);
    if (sec !== this.timerTickSec) { this.timerTickSec = sec; Sound.activity("timerTick"); }
  }

  /** The two kinds of light that stay on all the time (a running timer, music): quiet, never in the way of a notification. */
  syncAmbientFx() {
    const k = this.fx.kind();
    if (k !== null && k !== "timer" && k !== "music") return;
    const timerOn = this.timerChip.el.classList.contains("show");
    const musicOn = !timerOn && this.isSpotifyCompactActive() && !this.toastOn && !this.pulseOn && !this.lyraListening && !this.lyraSpeaking;
    const want: FxKind | null = timerOn ? "timer" : musicOn ? "music" : null;
    const urgent = timerOn && this.timerChip.el.classList.contains("urgent");
    // Honour Settings → Live Activities → Glow for this activity. When glow is off, hide the light.
    const glow = !!want && State.glowOn(want === "timer" ? "timer" : "music");
    const key = want && glow ? `${want}${urgent ? "!" : ""}` : want ? `${want}~` : "";
    if (key === this.ambientKey) return;
    this.ambientKey = key;
    if (!want || !glow) { if (k === "timer" || k === "music" || k === null) this.fx.hide(); return; }
    const color = urgent ? "#ff453a" : want === "timer" ? (this.timerChip.el.style.getPropertyValue("--timer-accent") || undefined) : undefined;
    this.fx.show(want, { color });
  }
  ambientKey = "";

  /** Shows the live timer only in the compact notch, alongside/replacing music EQ. */
  syncTimerChip() {
    // A timer can keep running while Lyra speaks, but its compact countdown must
    // wait until speech is completely finished so it never competes with the
    // voice wave. The same rule applies while the listening HUD owns the notch.
    const show =
      State.mode === "compact" &&
      !this.volumeHudOn &&
      !this.gameHudOn &&
      !this.lyraSpeaking &&
      !this.lyraListening &&
      !this.lyraThinking &&
      this.timerChip.active() &&
      this.activities.main() === "timer";
    this.timerChip.el.classList.toggle("show", show);
    this.islandEl.classList.toggle("timer-on", show);
    this.syncAmbientFx();
    // The timer owns the main island here, so it always has room for its label.
    this.timerChip.el.classList.toggle("with-music", false);
    if (show) this.timerChip.tick();
  }

  /** Applies settings coming from Rust at boot. */
  /** One line saying what the island shows right now. Only for the trace log, never for logic. */
  traceSnapshot(): string {
    const p: string[] = [`mode=${State.mode}`, `tab=${State.view}`];
    if (State.mode === "expanded" && PEEK_SIZES[State.view]) p.push(State.peek ? "SMALL peek card" : "FULL tab");
    if (State.mode === "compact") {
      const what = this.volumeHudOn ? `HUD(${this.volumeLabel.textContent})`
        : this.toastOn ? "notification toast"
        : this.lyraListening ? "listening HUD"
        : this.lyraSpeaking ? "speaking"
        : this.isSpotifyCompactActive() ? `music pill${this.spotifyState?.status === "paused" ? " (paused)" : ""}`
        : this.timerChip.active() ? "timer chip"
        : "Mochi";
      p.push(`compact shows: ${what}`);
    }
    p.push(`fsm=${this.fsm.state}`, `size=${Math.round(this.width.value)}x${Math.round(this.height.value)}`);
    const flags: string[] = [];
    if (State.isPinned) flags.push("pinned");
    if (State.lyricsOpen) flags.push("lyrics open");
    if (this.searchResultOpen) flags.push("search results");
    if (this.wheelUp) flags.push("wheel up");
    if (this.lyraThinking) flags.push("thinking");
    if (State.recognitionBusy) flags.push("recognizing");
    if (State.paused) flags.push("PAUSED");
    if (this.fsm.suppressed) flags.push("auto-hide on");
    if (flags.length) p.push(flags.join(","));
    return p.join(" ");
  }

  applySettings() {
    Sound.setEnabled(State.settings.soundEnabled);
    Sound.setVolume(State.settings.soundVolume);
    this.applyAutoClose();
    this.fsm.petitToHiddenDelay = State.settings.compactAutoHideInterval;
    this.syncAutoHide();
    this.syncKeepCompact();
    State.notify();
  }

  /** Settings → Island → Auto-hide (or a screen share) decides whether the compact notch may be on screen. */
  private syncAutoHide() {
    const on = autoHidden(normalizeAutoHide(State.settings.islandAutoHide), this.autoCtx);
    if (on === this.fsm.suppressed) return;
    this.fsm.setSuppressed(on, on ? "auto-hide on" : "auto-hide off");
    this.syncKeepCompact();
    void Bridge.log(`island: auto-hide ${on ? "on" : "off"} (mode=${State.settings.islandAutoHide}, desktop=${this.autoCtx.desktop}, covering=${this.autoCtx.covering}, sharing=${this.autoCtx.sharing})`);
  }

  keepNotch(): boolean {
    // The compact notch always stays up; hiding is the Auto-hide setting's job (Settings → Island).
    return !this.fsm.suppressed;
  }

  /** Re-evaluates keepCompact after a settings change (and once at boot). */
  private syncKeepCompact() {
    const keep = this.keepNotch();
    this.fsm.keepCompact = keep;
    if (!this.launched) return; // boot: launch() brings the notch up with the greeting
    if (keep && this.fsm.state === "hidden" && !this.fsm.dodging) this.fsm.forcePetit();
    else if (!keep && this.fsm.state === "petit" && !this.wasInIsland) this.fsm.mouseLeft(); // arms the idle hide
  }

  get panelSize() {
    return { w: PANEL_W, h: PANEL_H };
  }

  get chatHeight() {
    return chatPromptHeight(State.chatVisible().length);
  }

  private async captureClipboardFiles(paths: string[]) {
    try {
      const r = await fetch(`${BACKEND_URL}/clipboard/capture-files`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths }),
      });
      const d = await r.json();
      void Bridge.log(`clipboard saved ${paths.length} file(s): ${d.ok ? "ok" : "failed"}`);
      FileDropFx.done(!!d.ok, d.ok ? undefined : "Couldn't save that");
      State.notify();
    } catch (err) {
      void Bridge.log(`clipboard file capture failed: ${String(err)}`);
      FileDropFx.done(false, "Lyra is unavailable");
    }
  }

  // ── Delegates to collaborators (keep public API stable) ───────────────
  stopDownloadSpinner() { return this.downloads.stopDownloadSpinner(); }
  startDownloadSpinner() { return this.downloads.startDownloadSpinner(); }
  paintDownloadSpinner(now: number) { return this.downloads.paintDownloadSpinner(now); }
  downloadIsSecondary() { return this.downloads.downloadIsSecondary(); }
  takeDownloadAsIsland(s: Parameters<Island["onActivity"]>[0]) { return this.downloads.takeDownloadAsIsland(s); }
  endDownloadIsland() { return this.downloads.endDownloadIsland(); }
  paintSecondary() { return this.downloads.paintSecondary(); }
  paintSlot(slot: SecSlot, sec: { id: string; side: "left" | "right" } | null, show: boolean, withRec: boolean) { return this.downloads.paintSlot(slot, sec, show, withRec); }
  secondaryRect(slot: SecSlot, side: "left" | "right", islandX: number, islandW: number, islandTop: number, islandH: number) { return this.downloads.secondaryRect(slot, side, islandX, islandW, islandTop, islandH); }
  promoteSecondary(side: "left" | "right") { return this.downloads.promoteSecondary(side); }
  showHudForced(iconHtml: string, label: string, durationMs?: number, spotifyUrl = "", subtitle = "", activityKind = "") { return this.hud.showHudForced(iconHtml, label, durationMs, spotifyUrl, subtitle, activityKind); }
  onVolume(level: number, muted: boolean) { return this.hud.onVolume(level, muted); }
  onBrightness(percent: number, ts?: number) { return this.hud.onBrightness(percent, ts); }
  onAppVolume(s: { app: string; level: number; muted: boolean; ts?: number }) { return this.hud.onAppVolume(s); }
  onStatus(s: { text: string; percent: number; charging: boolean; ts?: number }) { return this.hud.onStatus(s); }
  onBluetooth(s: { text: string; ts?: number }) { return this.hud.onBluetooth(s); }
  onPrivacy(mic: boolean) { return this.hud.onPrivacy(mic); }
  showHud(iconHtml: string, label: string, fill: number | null, cue?: Parameters<IslandHud["showHud"]>[3]) { return this.hud.showHud(iconHtml, label, fill, cue); }
  endVolumeHud() { return this.hud.endVolumeHud(); }
  sfx(name: Parameters<typeof Sound.activity>[0], o: Parameters<typeof Sound.activity>[1] = {}) { return this.hud.sfx(name, o); }
  hudFx(kind: FxKind, o: Parameters<Fx["show"]>[1] = {}) { return this.hud.hudFx(kind, o); }
  toastMs(ev: NotifyEvent | null) { return this.toasts.toastMs(ev); }
  onNotify(ev: NotifyEvent) { return this.toasts.onNotify(ev); }
  pumpToast() { return this.toasts.pumpToast(); }
  toastCue(ev: NotifyEvent) { return this.toasts.toastCue(ev); }
  toastCueEnd() { return this.toasts.toastCueEnd(); }
  armToastTimer(ms: number) { return this.toasts.armToastTimer(ms); }
  suspendToast() { return this.toasts.suspendToast(); }
  endToast() { return this.toasts.endToast(); }
  declineToast() { return this.toasts.declineToast(); }
  clickToast() { return this.toasts.clickToast(); }
  targetSize() { return this.geometry.targetSize(); }
  targetSizeBase() { return this.geometry.targetSizeBase(); }
  animateGeometry(shrinking: boolean) { return this.geometry.animateGeometry(shrinking); }
  applyGeometry() { return this.geometry.applyGeometry(); }
  pushHitShapes(fallback?: { x: number; y: number; w: number; h: number }) { return this.geometry.pushHitShapes(fallback); }
  islandRect() { return this.geometry.islandRect(); }
  wantsTall(mode: string, view: string) { return this.geometry.wantsTall(mode, view); }
  chatPanel(tall: boolean) { return this.geometry.chatPanel(tall); }
  updateWindowCollapsed() { return this.geometry.updateWindowCollapsed(); }

}
