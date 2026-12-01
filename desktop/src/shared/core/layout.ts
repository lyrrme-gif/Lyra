// Island geometry — ported from IslandTypes.swift + IslandWindowController.islandSize
// + IslandRootView.botPosition. All values are logical pixels, identical to the
// macOS app's points.

export type IslandMode = "hidden" | "compact" | "expanded";

// Per-tab size config lives next to the tab (Folder split, Phase 2 b): windows/island/tabs/<tab>/<tab>Config.ts, collected in tabs/tabSizes.ts.
// Those files are constants only (type-only imports back to this file), so there is no import cycle.
import { TAB_SIZES } from "../../windows/island/tabs/tabSizes";
import type { PeekSize, TabViewName } from "../../windows/island/tabs/tabSize";

export type IslandViewName =
  | "overview"
  | "empty"
  | "upload"
  | "uploading"
  | "choose"
  | "mail"
  | "prompt"
  | "searching"
  | "result"
  | "note"
  | "settings"
  | "music"
  | "volume"
  | "recognition"
  | "clipboard"
  | "timer"
  | "weather"
  | "calendar"
  | "todo"
  | "stats"
  | "controls"
  | "wallpaper"
  | "camera"
  | "screen"
  | "translate"
  | "record"
  | "watch"
  | "apps"
  | "browser"
  | "discord";

export type BotStateName =
  | "idle"
  | "working"
  | "thinking"
  | "searching"
  | "approval"
  | "question"
  | "error"
  | "finished"
  | "ratelimit"
  | "sleeping"
  | "dizzy"
  | "focus"
  | "hot"
  | "thirsty"
  | "ringing"
  | "lowbat";

export type BotEmoteName = "love" | "surprised" | "proud" | "wink" | "yawn" | "happy" | "annoyed";

export interface ViewLayout {
  height: number;
  botX: number;
  botY: number | null; // null = auto-centred
  botDiameter: number;
}

// The window is a fixed 1200×320 (wide on purpose, was 720: a lyric pill at Size 120% is 720 px by itself and was cut by the window edges);
// the island is drawn inside it, glued to the top edge and horizontally centred. Keep in sync with PANEL_W in src-tauri/src/island.rs.
// If this does not match the native window, the notch rect pushed to Rust and the pointer / Pointer dodge hit tests sit off to the side of the real notch.
export const PANEL_W = 1200;
export const PANEL_H = 320;

// No notch on a PC: these are the hidden/compact sizes from docs/SPEC.md.
export const NOTCH_W = 150;
export const NOTCH_H = 44;   // was 38: the resting notch now has the size it used to have under the pointer
export const COMPACT_W = 274; // resting notch (was 248; 274 x 44 is the old "pointer on it" size). Pointer / notifications / activities grow from here
/** Width of the notch while the volume HUD is showing (speaker icon, label, slider). */
export const VOLUME_HUD_W = 340;
/** Height of the notch while the volume HUD is showing. Same as NOTCH_H (was 48: a 4 px height step every time a volume / Bluetooth / Caps pop-up replaced the resting or music pill). */
export const VOLUME_HUD_H = 44;
export const EXPANDED_W = 600;
/** Extra width the compact notch gets while a Live Activity is showing, so the Mochi has its own slot on the left
 *  (Mochi body 30 px + the gap before the activity's icon). See windows/island/notchMochi.ts and styles/mochiSlot.css. */
export const MOCHI_SLOT_W = 40;

export const ROUNDED_CORNER = 16; // hidden / compact
export const EXPANDED_CORNER = 24;

export const VIEW_LAYOUTS: Record<IslandViewName, ViewLayout> = {
  // Every tab's row is its own config (windows/island/tabs/<tab>/<tab>Config.ts, `layout`). Home + Chat keep a smaller Mochi, everything else is Mochi-free and compact.
  overview: TAB_SIZES.overview.layout,
  empty: { height: 120, botX: 0, botY: null, botDiameter: 0 },
  // The rate-limit / "Too many hits" view keeps Mochi visible, like Home.
  // Upload sequence draws its own Mochi on the canvas.
  upload: { height: 176, botX: 140, botY: 104, botDiameter: 0 },
  uploading: { height: 176, botX: 46, botY: 103, botDiameter: 0 },
  choose: { height: 140, botX: 0, botY: null, botDiameter: 0 },
  mail: { height: 160, botX: 0, botY: null, botDiameter: 0 },
  prompt: TAB_SIZES.prompt.layout,
  searching: { height: 120, botX: 0, botY: null, botDiameter: 0 },
  result: { height: 160, botX: 0, botY: null, botDiameter: 0 },
  note: { height: 120, botX: 0, botY: null, botDiameter: 0 },
  settings: { height: 160, botX: 0, botY: null, botDiameter: 0 },
  // Music reference size — no Mochi.
  music: TAB_SIZES.music.layout,
  volume: TAB_SIZES.volume.layout,
  recognition: TAB_SIZES.recognition.layout,
  clipboard: TAB_SIZES.clipboard.layout,
  weather: TAB_SIZES.weather.layout,
  todo: TAB_SIZES.todo.layout,
  wallpaper: TAB_SIZES.wallpaper.layout,
  controls: TAB_SIZES.controls.layout,
  stats: TAB_SIZES.stats.layout,
  calendar: TAB_SIZES.calendar.layout,
  timer: TAB_SIZES.timer.layout,
  camera: TAB_SIZES.camera.layout,
  // A YouTube video: the same card as the Music player with its lyrics open (the size itself comes from views/watch.ts, watchSize()).
  watch: TAB_SIZES.watch.layout,
  screen: { height: 176, botX: 0, botY: null, botDiameter: 0 },
  record: TAB_SIZES.record.layout,
  translate: TAB_SIZES.translate.layout,
  apps: TAB_SIZES.apps.layout,
  // A real web page inside the island (views/browser.ts, browserSize() gives the card size).
  browser: TAB_SIZES.browser.layout,
  // The expanded Discord island while in a call (tabs/discord/discord.ts).
  discord: TAB_SIZES.discord.layout,
  // Compact intro island — smaller footprint, Mochi dead-centre.
};

// The upload views above are only the fallback geometry. Once a file is actually
// dropped the whole sequence — Mochi included — is drawn by src/upload, which
// owns its own constants (USC) straight from UploadSequenceEngine.swift.

/**
 * Peek size: these tabs first open as a slightly bigger small island (like the previews in Settings →
 * Features) showing the one or two things you glance at. A tap grows it to the full tab; the small arrow
 * in the full tab shrinks it again. Tabs that are all content (Stats, Controls, Calendar…) have no peek.
 */
const peekSizes: Partial<Record<IslandViewName, PeekSize>> = {};
for (const k of Object.keys(TAB_SIZES) as TabViewName[]) {
  const p = TAB_SIZES[k].peek;   // each tab's own peek size: tabs/<tab>/<tab>Config.ts (`peek`): Music, Weather, Recognition, Stats
  if (p) peekSizes[k] = p;
}
export const PEEK_SIZES: Partial<Record<IslandViewName, PeekSize>> = peekSizes;

/**
 * Chat is a real conversation surface, not a small card.  Once expanded,
 * give it essentially the full available desktop height so the message log
 * never gets squeezed into a tiny fading/overflowing viewport.  Keep a small
 * margin from the screen edges for the floating island shadow.
 */
export function chatPromptHeight(messageCount: number): number {
  // Keep Chat at its original Dynamic-Island size. The expanded chat uses the
  // existing message viewport as the scroll area; do not turn the whole native
  // window into a full-screen chat surface.
  return Math.min(280, 200 + messageCount * 36);
}

export function islandSize(
  mode: IslandMode,
  view: IslandViewName,
  chatCount = 0,
): { w: number; h: number } {
  switch (mode) {
    case "hidden":
      // No notch to hide inside on a PC: the island retracts to zero height and
      // slides into the top edge of the screen instead of sitting there as a bar.
      return { w: NOTCH_W, h: 0 };
    case "compact":
      return { w: COMPACT_W, h: NOTCH_H };
    case "expanded": {
      const h = view === "prompt" ? chatPromptHeight(chatCount) : VIEW_LAYOUTS[view].height;
      return { w: EXPANDED_W, h };
    }
  }
}

// Card wash colours (CardBackground.washColor)
export type Wash = "red" | "green" | "pink" | "amber" | "cyan" | "indigo" | "soft" | null;

export function washRGBA(wash: Wash): string {
  switch (wash) {
    case "red":
      return "rgba(244,80,94,0.55)";
    case "green":
      return "rgba(52,211,153,0.5)";
    case "pink":
      return "rgba(244,114,182,0.55)";
    case "amber":
      return "rgba(245,165,36,0.42)";
    case "cyan":
      return "rgba(34,211,238,0.38)";
    case "indigo":
      return "rgba(99,102,241,0.5)";
    case "soft":
      return "rgba(255,255,255,0.08)";
    default:
      return "rgba(0,0,0,0)";
  }
}
