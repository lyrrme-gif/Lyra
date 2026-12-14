// The island: DOM shell, sizing animation, Mochi placement, mouse handling.
// Mirrors IslandRootView.swift + IslandWindowController.swift.

import { Tracked, clamp } from "../../shared/core/anim";
import { Bridge, IS_TAURI, onDragDrop, onEvent } from "../../shared/core/bridge";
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
import { switchMusicTheme } from "./tabs/music/musicSwitchFx";
import { morphBegin, morphEnd } from "./tabs/music/musicMorph";
import { headerMorphBegin, headerMorphEnd } from "./tabs/tabHeaderMorph";
import { mochiFlightBegin, mochiFlightEnd } from "./tabs/mochiFlight";
import { idleHeaderMorphBegin, idleHeaderMorphEnd, idleHeaderCloseBegin, idleHeaderCloseEnd } from "./tabs/idleHeaderMorph";
import { setBadgeIconProvider } from "./tabs/music/musicBadge";   // ETU 2026-11-27 (Music upgrade phase 1, 3d)
import { USC, UploadSeq } from "../../shared/upload/sequence";
import { buildTabDock, buildViews, type ViewActions, type ViewHost } from "./views/views";
import { tabSlideDirection } from "./views/dock";
import { TAB_FX_ON, playTabSwitch, playTabZoom, playTabClose, tabCloseActive, cancelTabClose } from "./tabSwitchFx";
import { h } from "../../shared/views/dom";
import { IslandStateMachine } from "./fsm";
import { buildTimerChip, type TimerChip, type TimersPayload } from "./timerChip";
import { ActivityManager } from "../../shared/core/activities";
import { setNowPlaying, spotifyPlaying } from "../../shared/core/nowPlaying";
import { emitMusic } from "../../shared/mascot/dock";
import { requestWatch, watchHoldsOpen, parseYouTubeId } from "./tabs/watch/watch";
import { browserHoldsOpen, openBrowserAt, openBrowserSkin } from "./tabs/browser/browser";
import { volumeHoldsOpen } from "./tabs/volume/volume";
import { asFxKind, fxAdded } from "./views/addedFx";
import { appsDictationResult } from "./tabs/apps/apps";

import { isEco } from "../../shared/core/eco";
import { inPreview } from "../../shared/core/tauriGuard";
import { startGlass, stopGlass } from "./glass/glassCanvas";
import { buildToast, type NotifyEvent, type Toast } from "./toast";
import { buildPulse, describeMode, describeSong, type Pulse, type PulseInfo } from "./pulse";
import { buildInvite, type Invite } from "./invite";
import type { SpotifyState } from "../../shared/spotify/model";
import { SpotifyFeed } from "../../shared/spotify/feed";
import { LyricsLine, type CurrentLine } from "./tabs/music/lyricsLine";
import { LyraStatus, type LyraStatusKind } from "./lyraStatus";
import "./tabStrip";   // side effect: injects the in-tab strip's CSS (a type-only import would be dropped by the compiler)
import { STRIP_LEAVE_MS, type TabStripKind } from "./tabStrip";
import { GameHud } from "./gameHud";
import { DiscordPill, type DiscordSnap } from "./discord/discordPill";
import { setDiscordSnapshot, discordSize } from "./tabs/discord/discord";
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
import { launchName, launchTileHtml, launchTint } from "./launchUi";
import { activityIconSvg, spotifyIconSvg } from "./islandIcons";
import { cleanCard } from "./islandSearch";
import { IslandDownloads } from "./islandDownloads";
import { IslandHud } from "./islandHud";
import { IslandToasts, discordControl } from "./islandToasts";
import { IslandGeometry } from "./islandGeometry";
import { IslandLyrics } from "./islandLyrics";
import { IslandCompactMusic } from "./islandCompactMusic";
import { IslandPulse, PULSE_MS, SONG_MS, PLAY_MS } from "./islandPulse";
import { IslandDrop } from "./islandDrop";
import { IslandPointer } from "./islandPointer";
import { IslandWheel } from "./islandWheel";
import { IslandTimers } from "./islandTimers";
import { IslandVoice } from "./islandVoice";
import { IslandResize } from "./islandResize";

/** The three views the drop sequence owns; leaving them stops the engine. */
const UPLOAD_VIEWS: ReadonlySet<IslandViewName> = new Set(["upload", "uploading", "choose"]);

/** Seconds between the drop and the moment the progress bar starts filling. */
const PRE_PROGRESS = USC.T_PROG_START - USC.T_DROP;

const modeOrder = (m: IslandMode) => (m === "hidden" ? 0 : m === "compact" ? 1 : 2);

// â”€â”€ Download card helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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
  volumeRing!: HTMLElement;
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
  /** The Discord voice pill (discord/discordPill.ts) is showing on the compact notch. */
  discordHudOn = false;
  /** Height the expanded Discord tab was last sized for (onDiscord re-runs the island's size when the call needs another row). */
  private discordTabH = 0;
  readonly discordPill = new DiscordPill();
  timerChip!: TimerChip;
  timerTicker: number | null = null;
  downloadSpinnerRaf: number | null = null;
  toast!: Toast;
  sfxAt = 0;
  private recCueAt = 0;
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
  /** What Rust last said about the desktop / apps / screen share (Settings â†’ Island â†’ Auto-hide). */
  autoCtx: AutoHideContext = DEFAULT_CONTEXT;
  wasInIsland = false;
  /** Dodge state (see fsm.dodge): where the notch was (relative to the screen centre, the window origin changes when it collapses). */
  dodgeZone: { dx: number; hw: number; top: number; bottom: number } | null = null;
  dodgeTimer: number | null = null;
  /** False after the notch came back under a held pointer, until the pointer has left it (no dodge-again loop). */
  dodgeArmed = true;
  /** When the pointer left the notch and its dodge zone (0 = it is on it). The dodge re-arms DODGE_REARM_MS later. */
  dodgeLeftAt = 0;
  /** The notch went hidden because of the pointer dodge (set in onTransition), and the matching flag for its way back: the return grows with the eased curve, not the bouncy spring (no overshoot of a few px), and idleClock.ts shows the clock / ring without its delay. */
  hiddenByDodge = false;
  dodgeReturn = false;
  // Wake hold state (hidden island only).
  wakeDwellStart = 0;
  /** Last shapes handed to Rust for the click-through test. */
  pushedKey: number[] = [];
  // â”€â”€ Activities: main island + secondary islands â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
  /** Clipboard was opened by an incoming file drag (and closes again afterwards). */
  dragOpenedClipboard = false;
  /** A file drag is currently over the page (browser drag events: what Windows delivers, see wireHtmlFileDrag). */
  htmlDragLive = false;
  htmlDragTimer = 0;
  homeCollapseAt: number | null = null;

  // Bot hover â†’ love (IslandWindowController.botHoverIn)

  lastSyncedView: IslandViewName | null = null;
  /** amine 2: size of the open tab area (#views) taken in setView() BEFORE a tab change, so syncDom() can freeze the leaving tab at its old size. */
  private leaveBox: { w: number; h: number; t: number } | null = null;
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
  /** The approval card (a terminal command waiting for OK / Deny, see onApproval) is open on the Chat tab. */
  approvalOpen = false;
  /** The live terminal card (a command running / just finished, see onTerminalRun) is open on the Chat tab. */
  terminalRunOpen = false;
  private trTimer = 0;
  private trDismissedId = "";
  // Spotify compact mode lives inside the same notch as Mochi.
  spotifyState: SpotifyState | null = null;
  /** Synced lyrics for the notch (LRCLIB via the backend's /lyrics). */
  lyrics = new LyricsLine();
  /** When the last spotify-state arrived: the page advances the position from there. */
  spotifyReceivedAt = 0;
  /** Lyrics on the small island: all the state lives in IslandLyrics (islandLyrics.ts); islandGeometry.ts reads these two. */
  readonly lyricPill: IslandLyrics;
  get lyricMode(): "lyrics" | "intro" | null { return this.lyricPill.lyricMode; }
  get lyricBox(): { w: number; h: number; lines: number } | null { return this.lyricPill.lyricBox; }
  /** The small media pill: title / artwork / album colours + glow of the compact island (islandCompactMusic.ts). */
  readonly compactMusic: IslandCompactMusic;
  /** The "added" pulse logic (islandPulse.ts); the pulse* state fields below stay on the Island. */
  readonly pulseCtl: IslandPulse;
  /** Files dragged onto the island: Clipboard for an incoming file, "Mochi eats it", save to Clipboard (islandDrop.ts); the drag / upload state fields stay on the Island. */
  readonly dropCtl: IslandDrop;
  /** The cursor, the pointer dodge and the wake gesture (islandPointer.ts); the dodge / wake state fields below stay on the Island. */
  readonly pointerCtl: IslandPointer;
  /** The tab wheel (islandWheel.ts); `wheelUp` and `browserSkinPicked` stay on the Island. */
  readonly wheelCtl: IslandWheel;
  /** Timers, reminders, the recording clock and the timer chip (islandTimers.ts); the timer* / recording* state fields stay on the Island. */
  readonly timersCtl: IslandTimers;
  /** Lyra's turn: listening / thinking / speaking / dictation / typed command (islandVoice.ts); the lyra* / typed* / dict* state fields stay on the Island. */
  readonly voiceCtl: IslandVoice;
  /** Ctrl + mouse wheel over the island changes its size (islandResize.ts). */
  readonly resizeCtl: IslandResize;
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
  browserSkinPicked = false;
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
  /** Pending "strip is over" visuals (see syncTabStrip): the strip fades first, then the tab slides up and the island shrinks. */
  private stripLeaveTimer = 0;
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
    // LEAVING a strip (recording 2026-11-22: "Speakers" + slider sat over the cover / play buttons for ~5 frames): the strip keeps its layout
    // (class + data-strip) while it fades out (tabStrip.ts, 90 ms); only THEN the tab slides back up and the island shrinks. A new strip
    // arriving meanwhile cancels the pending leave (the island is still tall, nothing to undo).
    if (this.stripLeaveTimer) { window.clearTimeout(this.stripLeaveTimer); this.stripLeaveTimer = 0; }
    const leaving = kind === "" && was !== "" && State.mode === "expanded" && this.lyraStatusKind === null;
    if (leaving) {
      this.stripLeaveTimer = window.setTimeout(() => {
        this.stripLeaveTimer = 0;
        if (this.tabStripKind !== "") return;
        this.islandEl.classList.remove("activity-tab");
        delete this.islandEl.dataset.strip;
        if (State.mode === "expanded") this.chatPanel(this.wantsTall(State.mode, State.view));
        this.animateGeometry(true);
        this.dirty = true;
        this.ensureRunning();
      }, STRIP_LEAVE_MS);
    } else {
      this.islandEl.classList.toggle("activity-tab", kind !== "");
      if (kind) this.islandEl.dataset.strip = kind; else delete this.islandEl.dataset.strip;
    }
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
    if (!leaving && (was === "") !== (kind === "")) {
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

  /** Drop sequence bookkeeping: last tick played, and whether the âœ“ has fired. */
  uploadTens = 0;
  uploadDone = false;

  constructor(root: HTMLElement) {
    this.downloads = new IslandDownloads(this);
    this.hud = new IslandHud(this);
    this.toasts = new IslandToasts(this);
    this.geometry = new IslandGeometry(this);
    this.lyricPill = new IslandLyrics(this);
    this.compactMusic = new IslandCompactMusic(this);
    setBadgeIconProvider((src, title) => this.compactMusic.sourceIconFor(this.compactMusic.sourceDisplayName(src, title)));   // ETU: badge = the playing app's icon (musicBadge.ts)
    this.pulseCtl = new IslandPulse(this);
    this.dropCtl = new IslandDrop(this);
    this.pointerCtl = new IslandPointer(this);
    this.wheelCtl = new IslandWheel(this);
    this.timersCtl = new IslandTimers(this);
    this.voiceCtl = new IslandVoice(this);
    this.resizeCtl = new IslandResize(this);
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
    window.addEventListener("lyra:chat-typed", () => this.voiceCtl.onTypedCommand());
    window.addEventListener("lyra:typed-failed", () => this.voiceCtl.endTypedTurn(true));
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
    window.setInterval(() => this.timersCtl.checkReminders(), 15000);
  }

  // â”€â”€ DOM â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** Lyrr: what the island-wide tab bar (tabBottomBar.ts) needs from the island. */
  tabBarHooks() {
    return {
      setView: (v: string) => this.setView(v as IslandViewName),
      relayout: () => this.animateGeometry(true),
      blip: () => Sound.play("blip"),
      openSettings: () => void Bridge.openSettingsWindow(),
    };
  }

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
        // Music morph (tabs/music/musicMorph.ts): measure the old stage's cover / name / artist / wave / buttons now, syncDom() slides the new stage's own parts from there.
        if (State.mode === "expanded" && (State.view === "recognition" || State.view === "record" || State.view === "weather")) morphBegin(on ? "full" : "peek", State.view);   // Shazam + Record + Weather: the small card <-> the big tab use the same engine with their own parts
        State.peek = on;
        State.lastActivity = performance.now();
        this.armAutoClose();
        // Chill: the full tab is Home-sized now (258 px): the tall native window must be asked for BEFORE the island grows into it (released again after the shrink back to the small card).
        this.chatPanel(this.wantsTall(State.mode, State.view));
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
    // Click the cover: toggle album-colour theming only â€” do not expand the island.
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
    // Stay in sync when the full Music tab toggles album colours.
    window.addEventListener("lyra:music-theme", () => {
      this.compactMusic.playColorSwitchAnim();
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
    this.volumeRing = h("span", { id: "volume-hud-ring" });   // the green charge ring on the right of a no-bar pop-up (Bluetooth device connected): filled by islandHud.showHud
    this.volumeDlBar = h("div", { id: "volume-hud-dlbar" }, h("i"));
    this.volumeHud = h("div", { id: "volume-hud" }, this.volumeIcon, volumeText, this.volumePct, volumeTrack, this.volumeSpotify, this.volumeDlBar, this.volumeRing);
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
    this.prewarmViews();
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
      this.discordPill.el,
      this.toast.el,
      this.lyraStatus.el,
      this.pulse.aura,
      this.pulse.el,
      ...this.invite.els,
    );


    this.slots.right.el = h("div", { id: "island-secondary", class: "isl-sec", "data-side": "right" });
    this.slots.left.el = h("div", { id: "island-secondary-left", class: "isl-sec", "data-side": "left" });
    // The dock grows and shrinks as temporary tabs come and go: keep its hit shape exact.
    new ResizeObserver(() => { this.dirty = true; this.ensureRunning(); }).observe(this.tabDock.el);
    window.addEventListener("lyra-collapse", () => this.collapse("Closed"));
    // The X on the search results (chat.ts): back to the Chat tab, not the small pill.
    window.addEventListener("lyra:search-back", () => this.backToChat());
    // The approval card was answered from its buttons / keys (chat.ts): the card goes and the island folds (the engine's `approval_done` does the same, whichever comes first).
    window.addEventListener("lyra:approval-done", (e) => this.dismissApproval(String((e as CustomEvent).detail || "")));
    // The live terminal card's Close button / Esc (chat.ts).
    window.addEventListener("lyra:terminal-close", (e) => this.dismissTerminalRun(String((e as CustomEvent).detail || "")));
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
        if (this.slots[side].id === "discord") {
          // In a call the Discord satellite opens the expanded call view (same as a click on the Discord pill); it has no main form to be promoted to.
          // Only unread messages (the badge): the click opens Discord itself, which also clears the count.
          if (this.discordPill.badgeOnly) { discordControl("open"); return; }
          this.fsm.forceHome("discord pill");
          this.setView("discord");
          return;
        }
        // claude 2026-12-06 (SIDE-PILLS): while the island is OPEN a side pill is not promoted to main (the open island is the main one): it opens its own tab. Restore = delete this block.
        if (State.mode === "expanded") {
          const id = this.slots[side].id;
          if (id === "music" || id === "timer" || id === "clipboard") this.setView(id);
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
        SpotifyFeed.seed(next);   // the Music tab opens with this track at once instead of "Looking for Spotifyâ€¦" (see feed.ts seed)
        if (!prevS || prevS.trackKey !== next.trackKey || prevS.status !== next.status || prevS.running !== next.running) {
          trace("music", `${next.source || "player"}: ${next.running ? next.status : "not running"}${next.title ? ` - "${String(next.title).slice(0, 40)}"` : ""}` +
            `${prevS && prevS.trackKey !== next.trackKey ? " (track changed)" : ""}; compact music pill ${this.isSpotifyCompactActive() ? "SHOWN" : "not shown"} (island ${State.mode})`);
        }
        this.spotifyReceivedAt = performance.now();
        setNowPlaying({ running: next.running, status: next.status, title: next.title, artist: next.artist, source: next.source || "", canToggle: next.canToggle !== false, canNext: next.canNext !== false, canPrev: next.canPrev !== false });   // ETU: the small card hides the buttons the session cannot do (peek.ts)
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

    // First paint (MOCHI-BEFORE-ISLAND): the tab content and the dock under the island are drawn at their CSS defaults until the first syncDom(),
    // which only runs on a mode change (fsm.launch() from "hidden" fires none), so the Mochi tab (a grey blob) and the 3-icon dock flashed at start.
    // Start in the same state syncDom() gives a hidden island.
    this.contentEl.style.opacity = "0";
    this.contentEl.style.pointerEvents = "none";
    this.tabDock.el.style.opacity = "0";
    this.tabDock.el.style.pointerEvents = "none";
    this.islandEl.dataset.mode = State.mode;
    this.islandEl.dataset.view = State.view;

    this.applyGeometry();
  }

  // â”€â”€ FSM â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  private wireFsm() {
    this.applyAutoClose();
    this.fsm.petitToHiddenDelay = State.settings.compactAutoHideInterval;
    void watchContext((c) => { this.autoCtx = c; this.syncAutoHide(); });
    // A dodge ended while auto-hide keeps the notch away: no mode change follows, so what the dodge kept alive (see compactOrDodging)
    // is switched off here. Without auto-hide the notch simply comes back (a transition -> setMode).
    this.fsm.onDodgeEnd = () => { this.syncGameHud(false); this.syncSpotifyCompact(); this.syncTimerChip(); };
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
          this.hiddenByDodge = this.fsm.dodging;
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
          this.dodgeReturn = from === "hidden" && this.hiddenByDodge;
          this.islandEl.classList.toggle("dodge-return", this.dodgeReturn);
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

  // â”€â”€ Mode / view â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** A backend activity (app launch, a played song, music recognition) turns the OPEN island into the compact notch.
   *  The state machine must follow: with the screen compact but fsm.state still "home", a click (needs "petit"), the chat
   *  shortcut (forceHome: same state = no transition) and the pointer dodge all did nothing, and every mouse move re-armed the
   *  auto-close timer, so the island looked frozen after "open discord" (found 2026-12-01 with _scratch/launchcheck.mjs). */
  private collapseOpenIsland(why: string) {
    State.view = State.defaultView();
    if (this.fsm.state === "home") {
      this.fsm.forcePetit(why);                       // the normal way back: onTransition("petit") sets the compact mode (or hides it under auto-hide)
      if (State.mode === "expanded") this.setMode("compact");
    } else {
      this.setMode("compact");
      this.fsm.resync("petit");                       // the machine was already out of step: line it up with the screen
    }
  }

  setMode(mode: IslandMode) {
    const prev = State.mode;
    if (mode === prev) return;
    // Idle pill -> tab header morph (tabs/idleHeaderMorph.ts): measure the resting pill's time + battery ring now (the DOM still shows the pill), syncDom() flies the opened tab's header parts from there.
    if (mode === "expanded") idleHeaderMorphBegin();
    // The way back (claude 2026-12-01): open tab -> resting pill. Measures the tab's header clock + (Mochi tab) its Mochi now; the pill's own parts fly from there in syncDom().
    if (mode === "compact" && prev === "expanded") idleHeaderCloseBegin();
    // Music morph (tabs/music/musicMorph.ts), claude 2026-11-28: the small music pill <-> the Music tab (small player / big player). Measure the old stage's cover / wave / lyric now;
    // syncDom() slides the new stage's own parts from there. Does nothing if the new view is not Music (musicMorph.ts stageNow).
    if (mode === "expanded" && prev === "compact" && this.isSpotifyCompactActive()) morphBegin("pill");
    else if (mode === "compact" && prev === "expanded" && State.view === "music") morphBegin("full", "music", true);   // true = closing to the pill: clone the parts that leave (musicMorph.ts)
    // claude 2026-12-06 (TAB-CLOSE-WOW): every other open tab funnels into the pill when it closes (tabSwitchFx.ts playTabClose); opening cancels a close that is still held.
    if (mode === "expanded") cancelTabClose();
    else if (mode === "compact" && prev === "expanded" && State.view !== "music") { const root = this.views.get(State.view)?.el ?? null; if (root) playTabClose({ parts: this.tabFadeTargets(root), root, host: this.clipEl }); }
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
        const secondary = (mode === "compact" || (mode === "hidden" && this.fsm.dodging)) && !this.dlMain && (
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
      // it running would keep the frame loop awake â€” the island must cost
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
    // The island left the open state (Esc / close / auto-hide): the card goes with it. The question itself stays pending in the engine
    // (a typed or spoken yes / no still answers it).
    if (mode !== "expanded" && this.approvalOpen) {
      this.approvalOpen = false;
      State.approval = null;
      this.fsm.unlockSearch();
    }
    // Same for the live terminal card; its later updates (same id) must not reopen it.
    if (mode !== "expanded" && this.terminalRunOpen) {
      window.clearTimeout(this.trTimer);
      this.terminalRunOpen = false;
      this.trDismissedId = State.terminalRun?.id ?? "";
      State.terminalRun = null;
      if (!this.searchResultOpen && !this.approvalOpen) this.fsm.unlockSearch();
    }
    this.animateGeometry(modeOrder(mode) < modeOrder(prev) || (prev === "hidden" && mode === "compact" && this.dodgeReturn));
    if (this.dodgeReturn) { this.dodgeReturn = false; window.setTimeout(() => this.islandEl.classList.remove("dodge-return"), 700); }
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
    // Music has no small card: it opens straight into the full player.
    if (State.mode !== "expanded" || view !== State.view) State.peek = view !== "music";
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
    // A tab the user switched off in Settings â†’ Features can't be opened (voice, tray or events included).
    const asked = view;
    if (!State.viewAllowed(view)) view = "overview";
    // The Browser opens as the plain Browser unless the wheel's Search menu just picked a skin (TikTok ...): the dock, a tray
    // click or a voice command never bring a skin back by themselves.
    if (view === "browser" && State.view !== "browser" && !this.browserSkinPicked) openBrowserSkin("");
    trace("island", `setView('${asked}')${asked !== view ? ` -> BLOCKED (tab switched off in Settings -> Features), showing '${view}' instead` : ""}; island is ${State.mode}/${State.view}${State.mode !== "expanded" ? " (closed: it will be opened)" : ""}`);
    if (view !== State.view) State.peek = view !== "music";   // Weather / Timer / Recognize / Stats open small; Music opens FULL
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
    // amine 2: remember the open tab's current size (as drawn right now, even mid-resize) for the leave freeze in syncDom().
    this.leaveBox = view !== State.view && this.viewsEl ? { w: this.viewsEl.offsetWidth, h: this.viewsEl.offsetHeight, t: performance.now() } : null;
    // Tab header morph (tabs/tabHeaderMorph.ts): measure the old tab's header name + clock now, syncDom() slides the new tab's own from there.
    if (view !== State.view) { headerMorphBegin(); mochiFlightBegin(); }   // mochiFlight: the Mochi shared by the Mochi / Chat / WhatsApp tabs flies from the old tab to the new one (tabs/mochiFlight.ts)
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

  // â”€â”€ Chat smart auto-close â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // After Lyra answers, the chat closes by itself once you stop using it:
  //   â€¢ plain answer          â†’ closes ~10s after she finishes
  //   â€¢ answer with results   â†’ stays ~30s so you can read / click a result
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
      this.lyraThinking || this.typedHold || this.typedTurn || this.approvalOpen || this.terminalRunOpen ||
      this.lyraListening ||
      this.lyraSpeaking
    );
  }

  armChatAutoClose() {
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
    // island then did nothing â€” the island could never be reopened.
    this.fsm.forcePetit(why);
  }

  /** Alert from the hook server: open on this view. Pinned alerts never auto-close. */
  alert(view: IslandViewName) {
    this.fsm.pinned = State.isPinned;
    this.fsm.forceHome();
    this.expand(view);
  }

  // Lyra's turn (thinking / typed command / listening / speaking / dictation / Circle to ask) lives in islandVoice.ts (Tidy 3, slice 8); the state fields stay on the Island.
  /** Track the thinking phase for island behavior without showing an island indicator. */
  setThinking(on: boolean) { return this.voiceCtl.setThinking(on); }

  // â”€â”€ Typed command: small notch while Lyra works, then back to the Chat tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** client.ts: Lyra's answer arrived. A Mochi sound is not spoken, so there is no voice to wait for. */
  onTypedReply(mochi: boolean) { return this.voiceCtl.onTypedReply(mochi); }

  // â”€â”€ Chat tab idle limit â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** TAB-PREWARM: 4 s after launch (and once more at 15 s, in case the engine was still starting) every tab that has a warm() fetches its data once, one per idle slice, so the first open is already filled. Not in the Settings preview, not in Eco mode. Remove = delete this method + its call after `viewsEl.append`. */
  private prewarmViews() {
    if (inPreview()) return;
    const idle = (cb: () => void) => {
      const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) ric(cb, { timeout: 1500 }); else window.setTimeout(cb, 80);
    };
    const run = () => {
      if (isEco()) return;
      const todo = [...this.views.values()].filter((v) => v.warm);
      const next = () => {
        const v = todo.shift();
        if (!v) return;
        try { v.warm?.(); } catch { /* a tab's pre-load must never break the island */ }
        idle(next);
      };
      idle(next);
    };
    window.setTimeout(run, 4_000);
    window.setTimeout(run, 15_000);
  }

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

  /** The words you are saying, as you say them (backend "live_text"); `final` is the accurate text that replaces the guess. */
  onLiveText(text: string, final: boolean, source: string) { return this.voiceCtl.onLiveText(text, final, source); }

  /** The finished words of a dictation started from the Apps chat bar: they go back into that chat box. */
  onDictationResult(text: string): void { appsDictationResult(text); }

  /** Dictation phases from the backend ("dictation_pill"): listening, processing, done, cancelled, idle. */
  onDictationPill(state: string, app: string) { return this.voiceCtl.onDictationPill(state, app); }

  /** Circle to ask phases from the backend ("circle_pill"): drawing, looking, idle. */
  onCirclePill(state: string) { return this.voiceCtl.onCirclePill(state); }

  /** The loudness envelope of the sentence Lyra is saying (backend "wave" event): drives the white wave. */
  feedWave(levels: number[], hz: number, startMs: number) { return this.voiceCtl.feedWave(levels, hz, startMs); }

  /** Lyra started / stopped listening: the listening HUD owns the compact notch exclusively. */
  setListening(on: boolean) { return this.voiceCtl.setListening(on); }

  /** Lyra started / stopped talking; keep the island available during speech. */
  setSpeaking(on: boolean) { return this.voiceCtl.setSpeaking(on); }

  reveal() {
    this.fsm.reveal();
  }

  /** An alert stopped waiting for an answer: let the island auto-close again. */
  dropPin() {
    this.fsm.pinned = false;
  }

  // â”€â”€ Volume HUD â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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
        this.collapseOpenIsland("song played");
      }
      this.playPulse(describeSong({ title, artist: s.subtitle || "", artworkUrl: s.iconUrl || "", spotifyUrl: s.url || "spotify:" }), "", Island.PLAY_MS, "ok");
      Sound.activity("music");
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
        Sound.activity("downloadFail");
      } else if (s.phase === "success") {
        delete this.volumeHud.dataset.downloadPhase;
        Sound.activity("downloadDone");
      } else if (!wasDl) {
        // the first progress report of a transfer: the island draws it in
        Sound.activity("downloadStart");
      }
      return;
    }

    // Music recognition is intentionally ambient: when the user asks Lyra to
    // recognize music without opening the Recognition tab, never turn the
    // whole Island into a page. Show only the compact status pill.
    if (s.kind === "app_launch") {
      // App launches are compact Island notifications. If a full panel is
      // open, close it first so the app icon + "Opening â€¦" is the thing the
      // user actually sees rather than a HUD floating over the page.
      if (State.mode === "expanded") {
        this.collapseOpenIsland("app launch");
      }
      // claude 2026-12-01 (LAUNCH-CARD-BLOB): a command typed in the Chat tab is over once the app opens. If its turn stayed alive, islandVoice.ts
      // returned to the Chat tab ~0.6 s after the reply (forceHome = the island swelled to the Chat size for a frame) and only then showed "Opened".
      // Restore = delete this line.
      this.voiceCtl.dropTypedReturn();
      this.appLaunchHudOn = true;
      // claude 2026-12-01 (APP-LAUNCH-CARD): ONE card for every app and folder: the real icon on a tile, the name, a quiet second line
      // (Openingâ€¦ / Opened / Couldn't open) and a bar on the bottom edge in the icon's colour (launchUi.ts, styles/appLaunch.css).
      const phase = s.phase === "success" || s.phase === "fail" ? s.phase : "start";
      const name = launchName(title);
      this.volumeHud.dataset.launchPhase = phase;
      const sub = (s.subtitle || "").trim() || (phase === "success" ? "Opened" : phase === "fail" ? "Couldnâ€™t open" : "Openingâ€¦");
      this.showHudForced(launchTileHtml(s.iconUrl, appKey, name), name, s.durationMs, "", sub, s.kind);
      this.volumeHud.title = name;
      const lcBar = this.volumeDlBar.firstElementChild as HTMLElement | null;
      if (lcBar) lcBar.style.width = phase === "start" ? "35%" : "100%";
      this.volumeDlBar.classList.toggle("indeterminate", phase === "start");
      void launchTint(s.iconUrl).then((rgb) => {
        if (this.volumeHud.dataset.activityKind !== "app_launch") return;   // another pop-up took the notch meanwhile
        if (rgb) this.volumeHud.style.setProperty("--lc-tint", rgb); else this.volumeHud.style.removeProperty("--lc-tint");
      });
      this.animateGeometry(false);
      Sound.activity("connect");
      return;
    }

    if (s.kind === "music_recognition") {
      if (State.view !== "recognition" && State.mode === "expanded") {
        this.collapseOpenIsland("music recognition");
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
    if (!State.activityOn("recognition")) return;
    const now = performance.now();
    if (now - this.recCueAt < 1500) return;   // the cue is asked for twice in a row: one sound
    this.recCueAt = now;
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
    this.voiceCtl.endTypedTurn(false);   // the results open the Chat tab on their own
    State.searchResult = result;
    State.notify();

    this.searchResultOpen = true;
    this.fsm.lockSearch();
    this.fsm.pinned = false;
    // The panel is opened below without going through the state machine; if it still thought
    // the island was closed, nothing could ever close it again (black island, no dismiss).
    if (this.fsm.state !== "home") this.fsm.resync("home");
    // The rich-search presentation is the only time Chat gets a genuinely tall
    // native panel. Other tabs keep the normal 1200Ã—320 window.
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

  /** The X / Esc on the search results: close the results and STAY on the Chat tab (the big conversation panel), not the small pill.
   *  (dismissSearchResults() with its default folds the island; that is still right for a click outside, a link, a voice pick, the idle timer.) */
  backToChat() {
    if (!this.searchResultOpen) return;
    this.dismissSearchResults(false);
    if (State.mode === "expanded" && State.view === "prompt") {
      this.armChatAutoClose();
      this.animateGeometry(false);      // the tall results panel shrinks to the Chat tab's size
    }
  }

  /** A question waits for the person's OK (a terminal command or any other action, `kind`): open the approval card on the Chat tab and keep the island open until it is answered. */
  onApproval(id: string, command: string, kind: "terminal" | "action" = "terminal") {
    if (!id || State.approval?.id === id) return;
    this.voiceCtl.endTypedTurn(false);
    State.approval = { id, command, kind };
    State.notify();
    this.approvalOpen = true;
    this.fsm.lockSearch();
    this.fsm.pinned = false;
    if (this.fsm.state !== "home") this.fsm.resync("home");
    this.expand("prompt", true);
  }

  /** The question was answered (a button, a key, or a typed / spoken yes / no): the card goes and the island folds. `id` = the question it is for (an old answer never closes a newer card). */
  dismissApproval(id = "") {
    if (!this.approvalOpen) return;
    if (id && State.approval && State.approval.id !== id) return;
    this.approvalOpen = false;
    State.approval = null;
    // Allow was pressed and the command already started: the live terminal card takes over, the island stays open.
    const keep = this.searchResultOpen || this.terminalRunOpen;
    if (!this.searchResultOpen && !this.terminalRunOpen) this.fsm.unlockSearch();
    State.notify();
    if (State.mode === "expanded" && !keep) this.collapse("Approval answered");
  }

  /** A terminal command is running / has finished: show its live output on the Chat tab (status, command, last lines).
   *  Running and failed cards stay until closed (Close button / Esc); a finished one closes by itself after a few seconds. */
  onTerminalRun(id: string, command: string, phase: string, lines: string[], note: string) {
    if (!id || id === this.trDismissedId) return;                     // the person closed this one: its late updates stay closed
    const ph = phase === "done" || phase === "failed" ? phase : "running";
    const isNew = State.terminalRun?.id !== id;
    State.terminalRun = { id, command, phase: ph, lines, note };
    window.clearTimeout(this.trTimer);
    if (ph === "done") this.trTimer = window.setTimeout(() => this.dismissTerminalRun(id), 4000);
    if (!this.terminalRunOpen || isNew) {
      if (isNew) this.trDismissedId = "";
      this.terminalRunOpen = true;
      this.voiceCtl.endTypedTurn(false);
      this.fsm.lockSearch();
      this.fsm.pinned = false;
      if (this.fsm.state !== "home") this.fsm.resync("home");
      State.notify();
      this.expand("prompt", true);
      return;
    }
    State.notify();
  }

  /** The terminal card is finished (Close, Esc, or the auto-close after "done"). `id` = the run it is for. */
  dismissTerminalRun(id = "") {
    if (!this.terminalRunOpen) return;
    if (id && State.terminalRun && State.terminalRun.id !== id) return;
    window.clearTimeout(this.trTimer);
    this.terminalRunOpen = false;
    this.trDismissedId = State.terminalRun?.id ?? "";
    State.terminalRun = null;
    if (!this.searchResultOpen && !this.approvalOpen) this.fsm.unlockSearch();
    State.notify();
    if (State.mode === "expanded" && !this.searchResultOpen && !this.approvalOpen) this.collapse("Terminal card closed");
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
        Sound.activity("found");
      } else {
        Sound.activity("notFound");
      }
    }

    // The Recognition tab is the only place allowed to remain expanded.
    // Voice/agent recognition stays as a compact Island notification.
    if (State.view !== "recognition" && State.mode === "expanded") {
      this.collapseOpenIsland("music recognition result");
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
      // flippy 2026-11-27 (user: "show it on the tab, only on the Shazam tab, nothing else"): the song used to ALSO drop in over the tab as a banner
      // (`playPulse(describeSong(s), "", Island.SONG_MS, "ok")` = cover + name + Spotify on top). Removed: the Recognition tab shows the result alone.
      // To get the banner back: `if (s.ok) this.playPulse(describeSong(s), "", Island.SONG_MS, "ok");` here.
      // claude 2026-11-28 (user, 2nd screenshot: "still I don't get the animation"): he wants the found CARD (cover + song + artist + Spotify button) on the open Shazam tab too.
      // On an open island playPulse shows it as the strip on top of the tab (tabStrip.ts); it waits (10 s at most) while Lyra's own strip is up. Delete this line = no card on the tab.
      // claude 2026-11-28 (user, 3rd screenshot round): NO strip on top of the open Shazam any more, small or big. The small Shazam (views/peek.ts peekRecognition) plays the found animation itself.
      // To get the strip back: `if (s.ok) this.playPulse(describeSong(s), "", Island.SONG_MS, "ok");` here.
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
        // Replace the "Listeningâ€¦" card (it must not put the island back to sleep in between).
        if (this.volumeTimer != null) window.clearTimeout(this.volumeTimer);
        this.volumeRevealed = false;
        this.endVolumeHud();
      }
      this.playPulse(describeSong(s), "", Island.SONG_MS, "ok");
      if (wasRevealed) this.pulseRevealed = true;
      return;
    }
    const label = [s.title, s.artist].filter(Boolean).join(" â€” ").slice(0, 48) || "Track identified";
    let icon =
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M9 17.5V6.6l10-2v10.9a2.7 2.7 0 1 1-1.6-2.5V7.6L10.6 9v8.5A2.7 2.7 0 1 1 9 17.5z"/></svg>';
    if (s.artworkUrl) {
      icon = `<img src="${s.artworkUrl.replace(/"/g, "")}" width="22" height="22" style="border-radius:4px;object-fit:cover" alt=""/>`;
    }
    this.showHudForced(icon, label, 8000, s.spotifyUrl || "");
  }

  // File drag / drop (Clipboard for an incoming file, Mochi eats a file, save to Clipboard) lives in islandDrop.ts (Tidy 3, slice 4).

  /**
   * Sounds and view changes hung off the canvas timeline: a `tick` every 10 %,
   * the âœ“ chime when the bar completes, then `choose` once Mochi has grown back.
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

  // â”€â”€ Geometry â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /**
   * ATTACHED island only (the floating island is never touched): style.css pushes a tab's content 10px down so the
   * title is not swallowed by the clipped top edge. These tabs are sized for their content, so they get those 10px
   * back at the bottom, otherwise their last row ends up squashed against / under the rounded bottom corners.
   */
  private wireInput() {
    // The wake strip is the only thing the OS can hit while the island is hidden.
    // mouseenter + mousemove: if the cursor was already at the top when the
    // island retracted, mouseenter alone never fires again â€” mousemove still does.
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

    this.islandEl.addEventListener("mousedown", (e) => {
      // A press on a Discord quick button / unread chip is that button's own click, never a click on the island.
      if ((e.target as Element | null)?.closest?.(".dc-btn, .dc-unread")) return;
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
        this.pendingCompactClickView = this.discordHudOn
          ? (this.discordPill.inVoice ? "discord" : "overview")   // the Discord pill owns the notch: in a call a click opens the expanded Discord view, with only unread chips it opens Home
          : main === "timer"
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
      if (e.key === "Escape" && State.mode === "expanded" && !State.isPinned) {
        if (this.searchResultOpen && State.view === "prompt") this.backToChat();   // search results: Esc goes back to the Chat tab, a second Esc closes it
        else this.collapse("Escape key");
      }
      State.lastActivity = performance.now();
    });

    void onDragDrop((e) => this.dropCtl.onDragDrop(e));
    this.dropCtl.wireHtmlFileDrag();
    this.resizeCtl.wire();   // Ctrl + wheel over the island = its size (islandResize.ts)

    // Outside Tauri (plain browser) drive the cursor from DOM events so the
    // island can be inspected with `npm run dev`.
    if (!IS_TAURI) this.followPageCursor();
  }

  // The cursor, the pointer dodge and the wake gesture live in islandPointer.ts (Tidy 3, slice 5); the dodge / wake state fields stay on the Island.
  followPageCursor() { return this.pointerCtl.followPageCursor(); }
  /** Cursor in window-logical coordinates. */
  onCursor(x: number, y: number) { return this.pointerCtl.onCursor(x, y); }
  wakeGesture(x: number, y: number): boolean { return this.pointerCtl.wakeGesture(x, y); }






  // â”€â”€ Frame loop â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  ensureRunning() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = 0;   // 0 = "first frame of this run": frame() uses a normal 1/60 s step for it (no timestamp to compare with yet)
    requestAnimationFrame(this.frame);
  }

  frame = (nowMs: number) => {
    // Never negative: the rAF timestamp is the START of the frame, while a `performance.now()` taken in ensureRunning (what it used to store) is a few ms
    // LATER, so the first frame of every animation got a negative dt and the spring was integrated BACKWARDS for that frame.
    const dt = this.lastFrame === 0 ? 1 / 60 : Math.max(0, Math.min(0.05, (nowMs - this.lastFrame) / 1000));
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
    // looping animation â€” breathing, ratelimit sweat, sleeping z's, the search
    // sweep â€” so a hidden island went on burning frames in exactly the states it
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
      this.geometry.scheduleCheck();   // the island stopped: 250 ms later it is checked that it ended at the size it should have (islandGeometry.ts reconcile)
    }
  };





  isSpotifyMediaActive(): boolean {
    if (!State.activityOn("music")) return false;
    const s = this.spotifyState;
    return !!s?.running && s.status !== "idle";
  }

  /** True when the small pill is showing, OR was showing and only stepped aside for a pointer dodge (mode "hidden" + fsm.dodging).
   *  Everything gated on "the compact notch is up" (music pill, album colours + glow, timer chip + its last-3-seconds tick, game pill,
   *  the download circle's secondary look, Lyra's lyric line) uses this instead of `State.mode === "compact"`, so a dodge does not
   *  switch it all off and back on at the return (the glow and the edge light replayed, the pill re-built). Auto-hide is NOT a dodge:
   *  then the notch is really gone and everything goes off as before. The layers are not DRAWN meanwhile: styles/notch.css, last block. */
  compactOrDodging(): boolean {
    return State.mode === "compact" || (State.mode === "hidden" && this.fsm.dodging);
  }

  /** True when the download is only the small right-hand circle (another activity owns the notch). */
  isSpotifyCompactActive(): boolean {
    return this.compactOrDodging() && !this.gameOn && !this.discordHudOn && this.isSpotifyMediaActive() && this.activities.main() !== "timer" && (!this.volumeHudOn || this.downloadIsSecondary()) && !this.appLaunchHudOn;
    // Not decided here: while Lyra listens / thinks / speaks, lyraStatus.ts draws over the notch and its CSS hides this
    // pill (#island.lyra-status), so the notch is never blank and never shows two things at once.
  }

  /** The small media pill (title, artwork, album colours): see islandCompactMusic.ts. */
  sourceDisplayName(src: string, title: string): string { return this.compactMusic.sourceDisplayName(src, title); }
  sourceIconFor(name: string): string { return this.compactMusic.sourceIconFor(name); }

  syncSpotifyCompact() { this.syncDiscord(false); return this.compactMusic.syncSpotifyCompact(); }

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

  // â”€â”€ DOM sync â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** amine 2: the parts of a tab that fade during a tab change = everything EXCEPT the shared header's `.tk-info` (battery ring, date, clock), which stays put
   *  like Nusa's header; only the header title fades. Nodes that merely contain the header (e.g. `.lt-main`) are walked into, their other children fade. */
  private tabFadeTargets(root: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    const walk = (el: HTMLElement) => {
      for (const c of Array.from(el.children) as HTMLElement[]) {
        if (c.classList.contains("tk-head")) {
          const t = c.querySelector<HTMLElement>(".tk-title");
          if (t) out.push(t);
        } else if (c.querySelector(".tk-head")) walk(c);
        else {
          // Imad (user video 2026-11-22_16-09-51: "calendar and timer issue while switching"): a part that is HIDDEN on purpose (opacity 0 /
          // display none: the Calendar add form `.cal-form`, the Timer's mode bar `.lt-bar`) must never be faded: a running animation beats the
          // css `opacity: 0`, so it showed as a ~170 ms flash of the add form / mode bar over the old and the new tab. `visibility` is NOT
          // tested on purpose: it is inherited and the incoming tab is not `.on` yet when this runs.
          const cs = getComputedStyle(c);
          if (cs.display === "none" || parseFloat(cs.opacity) === 0) continue;
          out.push(c);
        }
      }
    };
    walk(root);
    return out.length ? out : [root];
  }

  /** amine 2: cancel only the fades started by syncDom (script animations), never a CSS animation / transition (equaliser bars, ltRise ...). */
  private cancelTabFades(root?: HTMLElement | null) {
    if (!root || typeof root.getAnimations !== "function") return;
    for (const a of root.getAnimations({ subtree: true })) {
      if (!("animationName" in a) && !("transitionProperty" in a)) a.cancel();
    }
  }

  /** amine 2: undo the "leaving tab frozen at its old size" inline styles of syncDom(). */
  private unfreezeView(el?: HTMLElement | null) {
    if (!el || !el.style.width) return;
    for (const p of ["inset", "top", "left", "right", "bottom", "width", "height", "margin-left"]) el.style.removeProperty(p);
  }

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
    if (prevTheme && prevTheme !== State.theme) this.compactMusic.playThemeSwitchAnim();
    // Glass (GLASS-LUCENT): the live blurred desktop is drawn behind the island by glass/glassCanvas.ts. Not in the Settings preview
    // (no capture there; glass.css gives that one a plain frosted look). start is idempotent, stop does nothing when not running.
    if (State.theme === "glass" && !inPreview()) startGlass(this.islandEl);
    else stopGlass();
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
        this.unfreezeView(view.el);
      }
      const outgoing = this.views.get(previousView)?.el;
      const incoming = this.views.get(State.view)?.el;
      // Direction-aware motion: moving right along the dock slides content in from the right (order: TAB_ORDER in views/dock.ts).
      this.islandEl.dataset.nav = tabSlideDirection(previousView, State.view);
      // MohamedSon (second try, user: "both tabs are still visible"): the old tab is NOT faded any more. It is hidden in the SAME frame the tab
      // changes (no `is-leaving`, and style.css `.view` has no transition when it turns off), so two tabs can never be on screen together,
      // whatever the frame timing. Only the new tab fades in.
      incoming?.classList.add("is-entering");
      this.tabDock.el.classList.add("switching");

      // Tab change motion: a plain slide + fade (only opacity and transform, on the GPU). No blur, no stretch: a blurred
      // filter on a whole tab made opening tabs lag. Cancelled on every new switch.
      const dir = this.islandEl.dataset.nav === "back" ? -1 : 1;
      for (const v of this.views.values()) this.cancelTabFades(v.el);
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (!calm && incoming && typeof incoming.animate === "function") {
        // Mohamed (recordings 2026-11-22: "extra moves"): a tab change is a pure CROSS-FADE now, no slide / scale. The old 40 / 48 px slides ran on top of the
        // island's own resize and outlived it (the second move). Opacity only = nothing changes place, and it is over (200 ms) before the island has settled.
        void dir;
        // MohamedSon (recording 2026-11-22_15-18-41, Sounds -> Mochi, frames 1081-1085): the two fades used to OVERLAP (old tab out 0-110 ms,
        // new tab in from 60 ms), so for ~5 frames both tabs were drawn on top of each other. Now strictly one after the other: the old tab is
        // fully gone (70 ms) BEFORE the new one starts (80 ms delay, 130 ms fade), so two tabs are never visible in the same frame.
        outgoing?.getAnimations?.().forEach((a) => a.cancel());
        // Amine1 (user: "give Lyra the exact Nusa animation", recording 2026-11-22_15-26-52): Nusa's tab change is a short CROSS-FADE, no slide: the old
        // tab fades out while the new one fades in, so for ~2 frames both are drawn ghosted on top of each other (that is the look the user likes).
        // This deliberately reverses MohamedSon's "never both tabs" change above. KNOB: if the overlap shows as a glitch again, make
        // TAB_IN_DELAY_MS >= TAB_OUT_MS (e.g. 110 / 120) = strictly one after the other, no overlap.
        // amine 2 (user's 2 videos Lyra_motion.mp4 vs Nusa_motion.mp4, frame by frame): in Nusa the HEADER (battery ring, date, clock) never fades or doubles
        // during a tab change; only the tab BODY cross-fades (~170-200 ms, linear, the island keeps its size). In Lyra the whole tab fades, so the
        // header was drawn twice (two battery rings, "Music" over "Calendar") and the old tab, laid out at the NEW smaller size, was squeezed / cut
        // at the bottom for 3-4 frames before the new one appeared. Now: (1) only the body children + the title fade (`tabFadeTargets`), the
        // `.tk-info` of the new tab is visible at once and the old one is hidden at once (css `.is-leaving .tk-info`) = one constant header;
        // (2) the leaving tab is FROZEN at its old pixel size (`leaveBox`, taken in setView) and centred, so the shrinking island clips it like
        // Nusa instead of squeezing it. Timings follow the Nusa frames: old out 140 ms linear, new in 170 ms ease-out after 30 ms.
        const TAB_OUT_MS = 140;
        const TAB_IN_MS = 170;
        const TAB_IN_DELAY_MS = 30;
        const box = this.leaveBox && performance.now() - this.leaveBox.t < 400 ? this.leaveBox : null;
        this.leaveBox = null;
        this.unfreezeView(outgoing);
        if (outgoing && box && box.w > 0 && box.h > 0) {
          outgoing.style.inset = "auto";
          outgoing.style.top = "0px";
          outgoing.style.left = "50%";
          outgoing.style.width = `${box.w}px`;
          outgoing.style.height = `${box.h}px`;
          outgoing.style.marginLeft = `${-box.w / 2}px`;
        }
        outgoing?.classList.add("is-leaving");   // keeps the old tab painted (style.css `.is-leaving` = visible, opacity 1, z-index 0) while its parts fade
        if (TAB_FX_ON) {
          // Lyrr (user: "make the tab switching very smooth, creative"): wave motion + light sweep, see tabSwitchFx.ts. Flag false = the old fade below.
          playTabSwitch({
            outgoing: outgoing ? this.tabFadeTargets(outgoing) : [],
            incoming: incoming ? this.tabFadeTargets(incoming) : [],
            dir,
            host: this.clipEl,
          });
          // claude 2026-12-06 (SIDE-PILLS 2b): the two tab roots zoom with the island when its size changes (small card -> big tab ...), see tabSwitchFx.ts playTabZoom. Delete = the wave only.
          const tgt = this.targetSize();
          const w0 = this.width.value;
          if (w0 > 0) playTabZoom({ outgoing, incoming, ratio: tgt.w / w0 });
        } else {
          if (outgoing) for (const t of this.tabFadeTargets(outgoing)) t.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: TAB_OUT_MS, easing: "linear", fill: "both" });
          if (incoming) for (const t of this.tabFadeTargets(incoming)) t.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: TAB_IN_MS, delay: TAB_IN_DELAY_MS, easing: "ease-out", fill: "backwards" });
        }
      } else {
        requestAnimationFrame(() => {
          if (transitionSeq !== this.viewTransitionSeq) return;
          // Reduced motion / no Web Animations: hard swap. `is-leaving` keeps the old tab visible, so it must go with the first frame (it used to stay until the 640 ms timer = both tabs on screen).
          outgoing?.classList.remove("is-leaving");
          this.unfreezeView(outgoing);
          incoming?.classList.remove("is-entering");
        });
      }

      if (this.viewTransitionTimer != null) window.clearTimeout(this.viewTransitionTimer);
      this.viewTransitionTimer = window.setTimeout(() => {
        if (transitionSeq !== this.viewTransitionSeq) return;
        this.cancelTabFades(outgoing);
        this.unfreezeView(outgoing);
        outgoing?.classList.remove("is-leaving");
        incoming?.classList.remove("is-entering");
        this.tabDock.el.classList.remove("switching");
        this.viewTransitionTimer = null;
      }, 640);
    } else if (!expanded || (viewChanged && !wasOpen)) {
      for (const view of this.views.values()) { view.el.classList.remove("is-entering", "is-leaving"); this.unfreezeView(view.el); if (!tabCloseActive()) this.cancelTabFades(view.el); }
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
    // Music morph (tabs/music/musicMorph.ts): the new stage (small player / big player) is in the DOM now; its real parts slide + grow from where the old stage's were.
    // Does nothing unless morphBegin() ran just before the change.
    morphEnd(() => this.targetSize());   // claude 2026-11-28: the size is needed when the NEW stage is the pill (closing from the small player), see musicMorph.ts run()
    // Tab header morph (tabs/tabHeaderMorph.ts): same for a tab -> tab change: the new header's name + clock slide from where the old header's were.
    headerMorphEnd(() => this.targetSize());
    mochiFlightEnd(() => this.targetSize());   // the shared Mochi flies from the old tab's place to the new one's (does nothing unless mochiFlightBegin() ran just before)
    // Idle pill -> tab header morph (tabs/idleHeaderMorph.ts): the island just opened from the resting pill, the header's clock + battery ring fly in from the pill's. Does nothing unless idleHeaderMorphBegin() ran in setMode.
    idleHeaderMorphEnd();
    idleHeaderCloseEnd(() => this.targetSize());   // the way back into the resting pill (does nothing unless idleHeaderCloseBegin() ran just before)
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

  // â”€â”€ Timers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€



  /** Live timer state from the backend. The chip owns its own 250ms countdown. */
  /** A YouTube video was picked by voice: always open the island Watch view (never the browser). */
  onYoutubeWatch(ev: { url: string; title?: string; channel?: string; thumbnail?: string }) {
    if (State.paused || !ev.url) return;
    // Always play on the island for engine/voice picks â€” never open the system browser.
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
    const show = this.gameOn && !State.paused && this.compactOrDodging() && this.lyraStatusKind === null
      && !this.volumeHudOn && !this.toastOn && !this.pulseOn && !this.appLaunchHudOn;
    if (show === this.gameHudOn) return;
    this.gameHudOn = show;
    this.gameHud.show(show);
    this.islandEl.classList.toggle("game-hud", show);
    this.syncSpotifyCompact();       // the music bar and the timer chip step aside while the pill is up
    this.syncTimerChip();
    this.syncDiscord(false);        // the Discord pill gives way to the game pill (and returns after it)
    if (geometry) this.animateGeometry(!show);   // setMode() animates the size itself, right after calling this with false
  }

  /** The engine's `discord` event (shared/lyra/client.ts): who is in the user's voice channel and who talks. */
  onDiscord(snap: DiscordSnap | null) {
    const changed = this.discordPill.setState(snap);
    setDiscordSnapshot(snap);   // the expanded Discord view (tabs/discord/discord.ts) redraws from the same snapshot
    // The open Discord tab is as tall as the call needs (discordSize): someone joined / left a row -> the island follows.
    const tabH = discordSize().h;
    const tabGrew = tabH >= this.discordTabH;
    if (tabH !== this.discordTabH) {
      this.discordTabH = tabH;
      if (State.mode === "expanded" && State.view === "discord") this.animateGeometry(!tabGrew);
    }
    this.syncDiscord(changed);
    this.paintSecondary();      // the satellite beside the music pill (speaking rings, mic) follows every event
  }

  /** In a call while music owns the notch: the call is a small satellite beside the music pill instead of replacing it (islandDownloads.ts paintSlot "discord"). */
  discordBesideMusic(): boolean {
    return this.discordPill.inVoice && !this.gameOn && this.isSpotifyMediaActive();
  }

  /** Discord rides as a small satellite beside the island: a call while music owns the notch, OR just unread messages (no call): a badge with the count,
   *  so the notch itself keeps showing what it normally shows (music, clock, ...) instead of being taken over by a "1 new" pill. */
  discordSatellite(): boolean {
    // claude 2026-12-06 (SIDE-PILLS): in an OPEN island a call has no compact pill of its own to show, so it rides beside the island too (paintSecondary hides it on the Discord tab itself).
    return this.discordBesideMusic() || (this.discordPill.badgeOnly && !this.gameOn) || (State.mode === "expanded" && this.discordPill.inVoice && !this.gameOn);
  }

  /** The Discord voice pill shows only on the resting notch with nothing else on it (same rules as the game pill, which wins). */
  syncDiscord(geometry = true) {
    // Music started / stopped during a call, or unread messages came / went: the satellite beside the island appears or goes (only when that really flips).
    if (this.discordSatellite() !== this.activities.isActive("discord")) this.paintSecondary();
    const show = this.discordPill.active && !this.discordBesideMusic() && !this.gameOn && !State.paused && this.compactOrDodging() && this.lyraStatusKind === null
      && !this.volumeHudOn && !this.toastOn && !this.pulseOn && !this.appLaunchHudOn;
    if (show === this.discordHudOn) { if (geometry && show) this.animateGeometry(false); return; }
    this.discordHudOn = show;
    this.discordPill.show(show);
    this.islandEl.classList.toggle("discord-hud", show);
    this.compactMusic.syncSpotifyCompact();   // the music bar and the timer chip step aside while the pill is up
    this.syncTimerChip();
    if (geometry) this.animateGeometry(!show);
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

  // â”€â”€ Tab wheel â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // The logic lives in islandWheel.ts (Tidy 3, slice 6); `wheelUp` / `browserSkinPicked` stay on the Island.
  openWheel(atCursor: boolean, hold = false) { return this.wheelCtl.openWheel(atCursor, hold); }
  closeWheel() { return this.wheelCtl.closeWheel(); }
  toggleWheel(atCursor: boolean) { return this.wheelCtl.toggleWheel(atCursor); }
  onWheelPick(pick: string) { return this.wheelCtl.onWheelPick(pick); }
  onWheelClosed() { return this.wheelCtl.onWheelClosed(); }
  /** The global shortcut (hold Ctrl+CapsLock) and the voice command, from the backend. */
  onWheel(action: string) { return this.wheelCtl.onWheel(action); }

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

  // â”€â”€ "Added" pulse on the compact notch â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  // The logic lives in islandPulse.ts (Tidy 3, slice 3); the pulse* state fields stay on the Island (see top of the class).
  static readonly PULSE_MS = PULSE_MS;
  static readonly SONG_MS = SONG_MS;
  static readonly PLAY_MS = PLAY_MS;

  private showPulse(view: string, text: string, kind: string, status: "ok" | "fail") { return this.pulseCtl.showPulse(view, text, kind, status); }
  private playPulse(info: PulseInfo, view: string, ms: number, status: "ok" | "fail") { return this.pulseCtl.playPulse(info, view, ms, status); }
  /** `now`: the island is opening (or the pulse was clicked), so no slow fade-out. */
  private endPulse(now: boolean) { return this.pulseCtl.endPulse(now); }

  /** The pointer arrived on / left the compact notch: swell and invite, or settle back. */
  syncHover(on: boolean) {
    this.islandEl.classList.toggle("hovering", on && !this.pulseOn);
    if (on && !this.pulseOn && !this.toastOn) {
      const t = performance.now();
      if (t - this.lastHoverSound > 900) { this.lastHoverSound = t; Sound.play("hover"); }
    }
    if (!this.pulseOn) this.animateGeometry(!on);
  }

  /** "Show my stats" by voice: open the Stats tab. */
  onStats(open: boolean) {
    if (!open || State.paused) return;
    this.fsm.forceHome("stats requested");
    this.setView("stats");
  }

  // Timers, reminders, the recording clock and the timer chip live in islandTimers.ts (Tidy 3, slice 7); their state fields stay on the Island.
  onTimers(p: TimersPayload) { return this.timersCtl.onTimers(p); }

  // â”€â”€ Activities & secondary islands â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  /** Feeds the ActivityManager the current state of every activity. */
  refreshActivities() {
    this.activities.set("music", this.isSpotifyMediaActive());
    this.activities.set("timer", this.timerChip.active());
    this.activities.set("record", this.recordingSince !== null);
    // A Discord call rides beside the music pill, and unread messages ride as a small badge (satellite); in a call without music the Discord pill is the main HUD itself (syncDiscord).
    this.activities.set("discord", this.discordSatellite());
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

  onRecord(recording: boolean, startedAt?: number, pausedMs?: number | null) { return this.timersCtl.onRecord(recording, startedAt, pausedMs); }
  /** Recorded time shown on the red pill, in ms: frozen while only the screen recording is paused. */
  recElapsedMs(): number { return this.timersCtl.recElapsedMs(); }
  recPaused(): boolean { return this.timersCtl.recPaused(); }
  onCallRecord(recording: boolean, startedAt?: number) { return this.timersCtl.onCallRecord(recording, startedAt); }
  syncRecordingFromBackend(): Promise<unknown> { return this.timersCtl.syncRecordingFromBackend(); }
  /** Shows the live timer only in the compact notch, alongside/replacing music EQ. */
  syncTimerChip() { return this.timersCtl.syncTimerChip(); }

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

  /** Settings â†’ Island â†’ Auto-hide (or a screen share) decides whether the compact notch may be on screen. */
  private syncAutoHide() {
    const on = autoHidden(normalizeAutoHide(State.settings.islandAutoHide), this.autoCtx);
    if (on === this.fsm.suppressed) return;
    this.fsm.setSuppressed(on, on ? "auto-hide on" : "auto-hide off");
    this.syncKeepCompact();
    void Bridge.log(`island: auto-hide ${on ? "on" : "off"} (mode=${State.settings.islandAutoHide}, desktop=${this.autoCtx.desktop}, covering=${this.autoCtx.covering}, sharing=${this.autoCtx.sharing})`);
  }

  keepNotch(): boolean {
    // The compact notch always stays up; hiding is the Auto-hide setting's job (Settings â†’ Island).
    return !this.fsm.suppressed;
  }

  /** Re-evaluates keepCompact after a settings change (and once at boot). */
  syncKeepCompact() {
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

  // â”€â”€ Delegates to collaborators (keep public API stable) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
  onBluetooth(s: Parameters<IslandHud["onBluetooth"]>[0]) { return this.hud.onBluetooth(s); }
  onLockKey(s: { key: string; on: boolean }) { return this.hud.onLockKey(s); }
  onPrivacy(mic: boolean) { return this.hud.onPrivacy(mic); }
  showHud(iconHtml: string, label: string, fill: number | null, cue?: Parameters<IslandHud["showHud"]>[3], ring: number | null = null) { return this.hud.showHud(iconHtml, label, fill, cue, ring); }
  endVolumeHud() { return this.hud.endVolumeHud(); }
  sfx(name: Parameters<typeof Sound.activity>[0], o: Parameters<typeof Sound.activity>[1] = {}) { return this.hud.sfx(name, o); }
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
  animateGeometry(shrinking: boolean, fast = false) { return this.geometry.animateGeometry(shrinking, fast); }
  applyGeometry() { return this.geometry.applyGeometry(); }
  pushHitShapes(fallback?: { x: number; y: number; w: number; h: number }) { return this.geometry.pushHitShapes(fallback); }
  islandRect() { return this.geometry.islandRect(); }
  wantsTall(mode: string, view: string) { return this.geometry.wantsTall(mode, view); }
  chatPanel(tall: boolean) { return this.geometry.chatPanel(tall); }
  updateWindowCollapsed() { return this.geometry.updateWindowCollapsed(); }
  paintArtistLine() { return this.lyricPill.paintArtistLine(); }
  syncLyricTicker() { return this.lyricPill.syncLyricTicker(); }
  currentLyricLine(): CurrentLine | null { return this.lyricPill.currentLyricLine(); }
  currentLyric(): string | null { return this.lyricPill.currentLyric(); }

}
