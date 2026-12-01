/**
 * The shape of every tab's size config (tabs/<tab>/<tab>Config.ts). Types only: no runtime code, no imports except a type.
 * Phase 2 (b) of the folder split: the shared island files (shared/core/layout.ts, island/islandGeometry.ts,
 * island/islandConstants.ts) read these instead of holding one number per tab themselves.
 */
import type { ViewLayout } from "../../../shared/core/layout";

export interface PeekSize { w: number; h: number; r: number }

/** Every island view that is a tab with its own folder under tabs/ (the view names; Mochi = "overview", Chat = "prompt"). */
export type TabViewName =
  | "overview" | "prompt" | "music" | "volume" | "recognition" | "clipboard" | "weather" | "todo" | "wallpaper"
  | "controls" | "stats" | "calendar" | "timer" | "camera" | "watch" | "record" | "translate" | "apps" | "browser" | "discord";

export interface TabSize {
  /** Expanded height + Mochi placement (was the tab's row in VIEW_LAYOUTS, shared/core/layout.ts). */
  layout: ViewLayout;
  /** Smallest Size scale the tab may shrink to (was the groups in IslandGeometry.viewMinScale). */
  minScale: number;
  /** Uses the compact card (400 px wide, the Music footprint) instead of the full 600 px shell (was `compactViews` in islandGeometry.ts). */
  compactCard?: boolean;
  /** Compact card is the tall variant (up to 220 px high) instead of the 176 px one. */
  tallCard?: boolean;
  /** Extra px added to the compact card's height (Weather: 30). */
  extraCardH?: number;
  /** Gets ATTACHED_ROOM extra height in the attached position (was ATTACHED_ROOM_VIEWS, islandConstants.ts). */
  attachedRoom?: boolean;
  /** Needs the tall native window while Lyra's voice strip / a live-activity strip is up (was VOICE_TALL_VIEWS, islandGeometry.ts). */
  voiceTall?: boolean;
  /** Small "peek" island this tab opens as before a tap grows it (was PEEK_SIZES, layout.ts). Omit = no peek. */
  peek?: PeekSize;
  /** Card height is divided by the Size shrink factor so fixed-height rows keep their room (Controls). */
  fitHeight?: boolean;
  /** Music only: higher minimum Size scale while the lyrics card is open (was `v === "music" && State.lyricsOpen` -> 0.9 in islandGeometry.ts). */
  lyricsMinScale?: number;
  /** Music only: also needs the tall native window while the lyrics card is open (was `view === "music" && State.lyricsOpen` in voiceNeedsTall). */
  voiceTallWhenLyrics?: boolean;
  /** May open a bottom bar: the pointer rests at the bottom of the tab and the island grows by TAB_BAR_ROOM (tabs/tabBar.ts). Timer: the mode chooser. */
  bottomBar?: boolean;
}
