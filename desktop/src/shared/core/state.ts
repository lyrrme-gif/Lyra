// App state — mirror of AppState.swift (the parts the island needs).

import type { BotEmoteName, BotStateName, IslandMode, IslandViewName } from "./layout";
import { FEATURE_FOR_ACTIVITY, FEATURE_FOR_VIEW, featureEnabled } from "./features";
import { tabsWith, type Destination } from "./destinations";
import type { AutoHideMode } from "./autohide";
import { inIslandPreview } from "./previewProtocol";

/** Live Activities the island can show. Missing key = enabled. */
export const LIVE_ACTIVITIES = ["music", "timer", "volume", "clipboard", "recognition", "notifications", "listening", "brightness", "devices", "calls", "reminders", "downloads"] as const;
export type LiveActivity = (typeof LIVE_ACTIVITIES)[number];

/** Appearance extras written by the Settings window (same localStorage trick as theme/position). */
export interface UiExtras {
  shapeNotched: "notch" | "island";
  shapeNotchless: "notch" | "island";
  activities: Partial<Record<LiveActivity, boolean>>;
  /** Per-activity sound (Settings → Live Activities). Missing key = on. The global sound switch still applies on top. */
  sound: Partial<Record<LiveActivity, boolean>>;
  /** Per-activity Mochi reaction (the mood it shows while the activity is on the notch). Missing key = on. */
  mochi: Partial<Record<LiveActivity, boolean>>;
  compactStyle: CompactStyle;
  /** Glass 2 only (Settings > Look): what the glass does with the cursor. "lucent" = the Lucent glass (bright thick rim, bulges toward the cursor, also at the sides),
   *  "water" = ripples spread from the cursor, "off" = the plain lens. */
  glass2Effect: "lucent" | "water" | "off";
  /** Island interaction sounds (open, close, click, hover, peek). Missing key = on. Notification / activity sounds are separate. */
  uiSounds: boolean;
  /** Mochi sounds (Settings > Mochi): what the Mochi plays when you click or poke it. Separate from `uiSounds`. Missing key = on. */
  mochiSounds: boolean;
  /** Keep the island hidden even while music plays. */
  hideCompact: boolean;
  keepChat: boolean;
  /** The small island steps aside when the pointer touches it (so what is behind it can be clicked). Missing key = on. */
  pointerDodge: boolean;
  /** Settings window theme: false = dark (default), true = white ("daybreak" in design/tokens.css). Only the Settings window reads it (design/boot.ts); the island stays dark. */
  settingsLight: boolean;
  keepClipboard: boolean;
  /** Colours of the Music tab (player + lyrics): "music" = they follow the album cover, "island" = they follow the island theme. */
  musicTheme: "music" | "island";
  /** Lyrics on the small island when the song has word timing: "grow" = words appear one by one and the island grows, "ghost" = the whole line is there, dim, and each word lights up, "off" = the whole line at once. */
  lyricWords: "grow" | "ghost" | "off";
  /** How a word lights up in the BIG player's word-by-word lyrics: "word" = the whole word turns bright at once, "sweep" = a soft line moves through the word from left to right while it is sung (not letter by letter). */
  lyricFill: "word" | "sweep";
  /** Songs/lines WITHOUT real word timing: true (default) = the words are guessed (Riff-style weights) so every song goes word by word, false = those lines stay whole. Real word timing is always used when it exists. */
  lyricEstimate: boolean;
  /** The small music pill's middle: true (default) = the lyric line / song name, false = NO text at all (only the cover on the left and the bars on the right). */
  pillText: boolean;
  /** Where a picked YouTube video plays: "island" = in the island's Watch view first, "direct" = open it on YouTube at once. */
  youtubeMode: "island" | "direct";
  /** When a video's owner does not allow it in the island's player: "skip" = play the next result that works (and say so;
   *  if none does, open YouTube), "open" = open it on YouTube at once, "ask" = show the message with a button. */
  youtubeBlocked: "skip" | "open" | "ask";
  /** Feature switches (Settings → Features). Missing key = on. See core/features.ts. */
  features: Partial<Record<string, boolean>>;
  /** Optional tabs switched on in Settings > Look > Extra tabs (translate, volume, watch, controls). Missing key = off. See core/destinations.ts. */
  optionalTabs: Partial<Record<string, boolean>>;
  /**
   * Overall scale of the island (resting pill, open card, and text).
   * 1 = original size. Stored as a fraction (e.g. 0.9 = 90%).
   */
  islandScale: number;
  /**
   * Extra scale applied only when the island is open (expanded card, text, controls).
   * The resting pill is unaffected. 1 = no extra change.
   */
  openScale: number;
}
export const EXTRAS_KEY = "lyra-ui-extras";

export const DEFAULT_EXTRAS: UiExtras = {
  shapeNotched: "notch",
  shapeNotchless: "island",
  activities: {},
  sound: {},
  mochi: {},
  compactStyle: "black",
  glass2Effect: "lucent",
  uiSounds: true,
  mochiSounds: true,
  hideCompact: false,
  keepChat: false,
  pointerDodge: true,
  settingsLight: false,
  keepClipboard: false,
  musicTheme: "music",
  lyricWords: "grow",
  lyricFill: "word",
  lyricEstimate: true,
  pillText: true,
  youtubeMode: "island",
  youtubeBlocked: "skip",
  features: {},
  optionalTabs: {},
  islandScale: 0.9,
  openScale: 0.95,
};

export function readExtras(): UiExtras {
  try {
    const raw = window.localStorage.getItem(EXTRAS_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Record<string, unknown>;
      // Prefs removed from Settings (outline, idle circle, swipe, tab-bar mode, tab navigation / scroller) are dropped, not carried around.
      for (const k of ["outline", "outlineRest", "idleStyle", "swipeNav", "dockMode", "cleanIsland", "navStyle", "keepWheel", "glass"]) delete saved[k];
      if (saved.musicTheme !== "music" && saved.musicTheme !== "island") delete saved.musicTheme;
      if (saved.lyricWords !== "grow" && saved.lyricWords !== "ghost" && saved.lyricWords !== "off") delete saved.lyricWords;
      if (saved.lyricFill !== "word" && saved.lyricFill !== "sweep") delete saved.lyricFill;
      if (saved.glass2Effect !== "lucent" && saved.glass2Effect !== "water" && saved.glass2Effect !== "off") delete saved.glass2Effect;   // missing or bad = Lucent
      if (typeof saved.lyricEstimate !== "boolean") delete saved.lyricEstimate;   // missing or bad = on
      if (typeof saved.pillText !== "boolean") delete saved.pillText;   // missing or bad = the pill shows its text
      if (typeof saved.pointerDodge !== "boolean") delete saved.pointerDodge;   // missing or bad = on
      if (typeof saved.settingsLight !== "boolean") delete saved.settingsLight;   // missing or bad = dark
      // Voice/engine picks always play on the island; keep setting for manual card taps only.
      if (saved.youtubeMode !== "island" && saved.youtubeMode !== "direct") delete saved.youtubeMode;
      if (saved.youtubeBlocked !== "skip" && saved.youtubeBlocked !== "open" && saved.youtubeBlocked !== "ask") delete saved.youtubeBlocked;
      if (!saved.optionalTabs || typeof saved.optionalTabs !== "object" || Array.isArray(saved.optionalTabs)) delete saved.optionalTabs;   // a bad value means: none are on
      // Clamp scale prefs so a bad localStorage value cannot break layout.
      // (Per-tab floors still raise the floor further when a dense view is open.)
      const clampScale = (v: unknown, fallback: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(1.2, Math.max(0.8, n)) : fallback;
      };
      if ("islandScale" in saved) saved.islandScale = clampScale(saved.islandScale, DEFAULT_EXTRAS.islandScale);
      if ("openScale" in saved) saved.openScale = clampScale(saved.openScale, DEFAULT_EXTRAS.openScale);
      return { ...DEFAULT_EXTRAS, ...saved };
    }
  } catch { /* hardened WebView */ }
  return { ...DEFAULT_EXTRAS };
}
export function writeExtras(patch: Partial<UiExtras>): UiExtras {
  const next = { ...readExtras(), ...patch };
  try {
    window.localStorage.setItem(EXTRAS_KEY, JSON.stringify(next));
    if (patch.compactStyle) window.localStorage.setItem(THEME_KEY, THEME_OF_MATERIAL[next.compactStyle] ?? "frost");   // the open island follows the material
  } catch { /* ignore */ }
  return next;
}

/** The expanded island's theme. It is NOT a separate choice any more: it always follows the island material. */
export type IslandTheme = "pure-black" | "frost" | "clear" | "glass" | "glass2";
/** Island material (Settings → Look → Material): the small island AND the open island. */
export type CompactStyle = "black" | "frost" | "clear" | "glass" | "glass2";
export const THEME_KEY = "lyra-island-theme";
export const THEME_OF_MATERIAL: Record<CompactStyle, IslandTheme> = { black: "pure-black", frost: "frost", clear: "clear", glass: "glass", glass2: "glass2" };
export const MATERIAL_OF_THEME: Record<IslandTheme, CompactStyle> = { "pure-black": "black", frost: "frost", clear: "clear", glass: "glass", glass2: "glass2" };

/** Any theme name Lyra ever used (old settings, the backend's "island_theme") -> the material it stands for. */
export function materialForThemeName(name: string): CompactStyle | null {
  const m: Record<string, CompactStyle> = {
    "pure-black": "black", "space-black": "black", oled: "black", black: "black",
    frost: "frost", midnight: "frost", graphite: "frost", classic: "frost", aurora: "frost", dynamic: "frost", liquid: "frost",
    titanium: "frost", "macos-dark": "frost", "macos-light": "frost",
    glass: "glass", glass2: "glass2", "glass 2": "glass2", clear: "clear",   // "glass" = the live WebGL Glass (GLASS-LUCENT); "glass2" = the old liquid-glass-react Glass, back on the new capture (GLASS2-RLG)
    transparent: "clear",
  };
  return m[name] ?? null;
}
export type IslandPosition = "floating" | "attached";
/** A connected Bluetooth audio device as the backend lists it ({id: address, name, battery 0-100 or null}). */
export interface BtDevice { id: string; name: string; battery: number | null }
export type PillBadge = "approval" | "finished" | "error";

export interface AgentTask {
  id: string;
  name: string;
  color: string;
  state: BotStateName;
  stepIndex: number;
  steps: string[];
  emote?: BotEmoteName | null;
  pillBadge?: PillBadge | null;
  /** The built-in white "Lyra" pill: normal mode, always first and always on. */
  isNormal?: boolean;
}

/** Id of the white normal-mode pill (displayed as "Lyra"). */
const NORMAL_ID = "lyra";

const RESULTS_ROW: ChatMessage[] = [{ id: 0, role: "assistant", content: "" }];

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  /** Rich web results belong to the assistant message that triggered them. */
  search?: SearchResult;
}

export type PromptContext =
  | { kind: "window"; appName: string; title: string; url?: string }
  | { kind: "file"; name: string; path?: string };

export interface ResultItem {
  label: string;
  detail: string;
  url?: string;
  source?: string;
  thumbnail?: string;
  published?: string;
  channel?: string;
  duration?: string;
}

/** Picture, short description and official links shown above web results (from Wikipedia/Wikidata). */
export interface KnowledgeCard {
  title: string;
  subtitle?: string;
  extract?: string;
  image?: string;
  url?: string;
  /** Name of the main link under the card ("Wikipedia", "TMDB", "Website"). */
  urlLabel?: string;
  socials: Array<{ label: string; url: string }>;
  /** Where to watch it in your country (Netflix, Crunchyroll ...): films, series and anime only. */
  watch?: Array<{ label: string; url: string; logo?: string }>;
}

export interface SearchResult {
  title: string;
  items: ResultItem[];
  note?: string;
  card?: KnowledgeCard;
  /** Who answered: "Google", "DuckDuckGo", "Tavily", "YouTube" ... */
  provider?: string;
  /** Google's related searches: each one runs a new search when tapped. */
  related?: string[];
  /** Spotify: more songs by the same artist, shown under the list ("More by The Weeknd"). */
  more?: ResultItem[];
  moreTitle?: string;
}

export interface Settings {
  soundEnabled: boolean;
  soundVolume: number;
  autoCloseInterval: number;
  compactAutoHideInterval: number;
  screen: "primary" | "cursor" | `display:${number}`;
  autostart: boolean;
  /** Settings → Island → Auto-hide. Screen sharing hides the notch in every mode. */
  islandAutoHide: AutoHideMode;
}

export const DEFAULT_SETTINGS: Settings = {
  soundEnabled: true,
  soundVolume: 0.12,
  autoCloseInterval: 15,
  compactAutoHideInterval: 8,
  screen: "primary",
  autostart: false,
  islandAutoHide: "always",
};

type Listener = () => void;

class AppState {
  mode: IslandMode = "hidden";
  /** Visual skin for the Dynamic Island. Stored locally so it does not depend on backend schema. */
  theme: IslandTheme = this.loadTheme();
  /** Floating keeps a small breathing gap above the Island; attached glues it to the top edge. */
  islandPosition: IslandPosition = this.loadIslandPosition();
  extras: UiExtras = readExtras();
  /** Latest battery reading from status_watch. null = desktop / unknown. */
  battery: { percent: number; charging: boolean } | null = null;
  /** Connected Bluetooth audio devices with the charge they report (status_watch / bt_battery.py). battery null = the device reports none. */
  bluetooth: BtDevice[] = [];
  view: IslandViewName = "overview";

  tasks: AgentTask[] = [];
  focusId: string | null = null;
  /** Mods last received from Lyra (undefined until the first fetch). */

  stateOverride: BotStateName | null = null;

  /** Cursor in logical screen pixels, origin top-left (like AppState.mousePosition). */
  mouse = { x: 0, y: 0 };
  /** Cursor relative to the island's top-left corner. */
  mouseInIsland = { x: 0, y: 0 };

  isPinned = false;
  /** The Music tab's lyrics are open: the panel must not auto-close. */
  lyricsOpen = false;
  /** Recognize tab is listening: the island must not auto-close mid-capture. */
  recognitionBusy = false;
  paused = false;

  uploadProgress = 0;
  uploadDuration = 2.4;
  fileDragOver = false;

  promptContext: PromptContext | null = null;
  droppedFile: { name: string; path: string } | null = null;
  noteMessage: string | null = null;
  /** Peek-capable tabs (see PEEK_SIZES) open small; false once the user grew one to the full tab. */
  peek = true;
  /** performance.now() of the last time the panel opened: the click that opened it must not also grow the small card. */
  openedAt = 0;
  /** Extra height (px) the Chat tab needs under the typing pill for the last answer / history; 0 = just the pill. */
  chatExtra = 0;
  /** The Chat tab keeps no conversation any more: it is a small typing box that only
   *  grows while rich search results are on screen. One placeholder row stands for those. */
  chatVisible(): ChatMessage[] {
    return this.searchResult && (this.searchResult.items.length || this.searchResult.card) ? RESULTS_ROW : [];
  }
  searchResult: SearchResult | null = null;
  /** A question is waiting for the person's OK (Deny / Always allow / Allow): the Chat tab shows the approval card until it is answered. `kind`: "terminal" = a command (shown as code), "action" = plain words (delete a file ...). Nothing is ever asked out loud. */
  approval: { id: string; command: string; kind?: "terminal" | "action" } | null = null;
  /** A terminal command is running / just finished: the Chat tab shows its live output (see tabs/chat/terminalCard.css). */
  terminalRun: { id: string; command: string; phase: "running" | "done" | "failed"; lines: string[]; note: string } | null = null;
  /** Search event can arrive just before or just after the assistant reply. */
  pendingSearchResult: SearchResult | null = null;
  chatHistory: ChatMessage[] = [];

  lastActivity = performance.now();

  settings: Settings = { ...DEFAULT_SETTINGS };

  private listeners = new Set<Listener>();

  /** The open island's theme = the island material (Settings → Look → Material). The stored "lyra-island-theme" is kept in step
   *  for anything that still reads it, but the material is what counts: black -> pure-black, frost -> frost, clear -> clear. */
  private loadTheme(): IslandTheme {
    const theme = THEME_OF_MATERIAL[readExtras().compactStyle] ?? "frost";
    try { if (window.localStorage.getItem(THEME_KEY) !== theme) window.localStorage.setItem(THEME_KEY, theme); } catch { /* hardened WebView */ }
    return theme;
  }

  private loadIslandPosition(): IslandPosition {
    try {
      return window.localStorage.getItem("lyra-island-position") === "attached" ? "attached" : "floating";
    } catch { return "floating"; }
  }

  setIslandPosition(position: IslandPosition) {
    this.islandPosition = position;
    try { window.localStorage.setItem("lyra-island-position", position); } catch { /* ignore */ }
    this.notify();
  }

  /** Sets the theme by setting the material (the two are one choice). */
  setTheme(theme: IslandTheme) {
    this.extras = writeExtras({ compactStyle: MATERIAL_OF_THEME[theme] ?? "black" });
    this.theme = theme;
    this.notify();
  }

  /** Re-read theme/position from localStorage (Settings window writes the same keys). */
  reloadAppearance() {
    const theme = this.loadTheme();
    const position = this.loadIslandPosition();
    let extras = readExtras();
    // The island preview inside Settings is a picture of your island: switching an Extra tab (Translate, Sounds, Watch, Controls)
    // on or off must not move anything there, so the preview keeps the tabs it started with. The real island is not affected.
    if (inIslandPreview()) extras = { ...extras, optionalTabs: this.extras.optionalTabs };
    const extrasChanged = JSON.stringify(extras) !== JSON.stringify(this.extras);
    if (theme !== this.theme || position !== this.islandPosition || extrasChanged) {
      this.theme = theme;
      this.islandPosition = position;
      this.extras = extras;
      this.notify();
    }
  }

  /** True unless the user switched this feature off in Settings → Features. */
  featureOn(id: string): boolean {
    return featureEnabled(this.extras.features, id);
  }

  /** Home is always allowed; every other view follows its feature switch. */
  viewAllowed(view: IslandViewName): boolean {
    const id = FEATURE_FOR_VIEW[view];
    return !id || this.featureOn(id);
  }

  /** The tabs on the wheel, the dock and the scroller: the fixed registry plus any optional tab switched on (Settings > Look > Extra tabs). */
  tabs(): Destination[] {
    return tabsWith(this.extras.optionalTabs).filter((d) => this.viewAllowed(d.view));
  }

  /** One tab by view id (fixed or optional-and-on), or undefined. */
  tabFor(view: string): Destination | undefined {
    return this.tabs().find((d) => d.view === view);
  }

  /** True unless the user switched this Live Activity (or the feature behind it) off in Settings. */
  activityOn(a: LiveActivity): boolean {
    const owner = FEATURE_FOR_ACTIVITY[a];
    if (owner && !this.featureOn(owner)) return false;
    if (a === "music" && this.extras.hideCompact) return false;
    return this.extras.activities[a] !== false;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Marks the UI dirty; the island re-renders on the next frame. */
  notify() {
    for (const fn of this.listeners) fn();
  }

  get focusTask(): AgentTask | null {
    return this.tasks.find((t) => t.id === this.focusId) ?? this.tasks[0] ?? null;
  }

  get effectiveState(): BotStateName {
    return this.stateOverride ?? this.focusTask?.state ?? "idle";
  }

  get otherTasks(): AgentTask[] {
    return this.tasks.filter((t) => t.id !== this.focusId);
  }

  setFocus(id: string) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return;
    this.focusId = id;
    t.pillBadge = null;
    this.notify();
  }

  updateTask(id: string, state: BotStateName) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return;
    t.state = state;
    this.notify();
  }

  setPillBadge(id: string, badge: PillBadge | null) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return;
    t.pillBadge = badge;
    this.notify();
  }

  /** The single Lyra task every view hangs off. */
  loadIntegrationTasks() {
    this.tasks = this.tasks.filter((t) => t.id === NORMAL_ID);
    let normal = this.tasks.find((t) => t.id === NORMAL_ID);
    if (!normal) {
      normal = {
        id: NORMAL_ID, name: "Lyra", color: "#F5F6F8", state: "idle", stepIndex: 0,
        steps: [],
      };
      this.tasks.unshift(normal);
    }
    normal.isNormal = true;
    if (!this.focusId || !this.tasks.some((t) => t.id === this.focusId)) {
      this.focusId = this.tasks[0]?.id ?? null;
    }
    this.notify();
  }

  defaultView(): IslandViewName {
    // Lyra behaviour: overview if tasks exist, otherwise empty — not chat
    return this.tasks.length === 0 ? "empty" : "overview";
  }
}

export const State = new AppState();
