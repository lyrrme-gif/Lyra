// Tab registry: every place the island can go, in one list.
//
// The launcher (its own window, see src/wheel) draws itself from this list, and so does the
// "open this tab" path used by the wheel and by Lyra (voice / backend). This file is pure data
// on purpose: the wheel window loads it without loading the island. The `view` id is the shared contract: the
// backend sends `{type: "open_view", view: "<id>"}` and backend/actions/tabs.py maps spoken
// names to the same ids. To add tab number 20, add one entry here (and its spoken names there).
//
// The launcher shows PAGES as its groups (a ring of them); clicking one keeps the ring and slides that
// group's tabs out beside it (to its right or left). `page` is an index into PAGES. Keep a group to 4 tabs
// or fewer, and the ring to 6 groups or fewer (the tabs sit in one short row next to the group, see
// wheelGeometry.tabsBeside; scripts/check-constellation.mjs checks the layout).
//
// (Translate, Sounds, Watch and Controls are always tabs: see OPTIONAL_TABS at the bottom. They are NOT in DESTINATIONS, so the fixed
// registry that check-constellation.mjs checks does not change; `tabsWith` / ALL_TABS add them on top. There is no Settings switch for them any more.)
// Their commands also work by voice ("set Spotify volume to 50", "shut down the PC", "translate hello to French"): the backend/island
// opens those views on its own to show the result (see HIDDEN_DESTINATIONS). Calendar and Timer ARE tabs (group Time); only their small middle (peek) card is gone.

import type { ICONS } from "../views/icons";
import type { IslandViewName } from "./layout";

export const PAGES = [
  { id: "talk", label: "Talk" },
  { id: "media", label: "Media" },
  { id: "time", label: "Time" },
  { id: "info", label: "Info" },
  { id: "capture", label: "Capture" },
  { id: "desk", label: "Desk" },
] as const;

export interface Destination {
  view: IslandViewName;
  label: string;
  icon: keyof typeof ICONS;
  /** Which wheel group it lives in: an index into PAGES. */
  page: number;
  /** Tile colours, same as the Features list (the wheel itself is white; these are for other lists). */
  from: string;
  to: string;
  stroke?: number;
  evenodd?: boolean;
}

export const DESTINATIONS: Destination[] = [
  // Talk
  { view: "overview", label: "Mochi", icon: "homeFill", page: 0, from: "#a58bff", to: "#6b52e8" },
  { view: "prompt", label: "Chat", icon: "messageFill", page: 0, from: "#8f7bff", to: "#5a45e0" },
  // Media
  { view: "music", label: "Music", icon: "noteFill", page: 1, from: "#ff5f7e", to: "#e0245e" },
  { view: "recognition", label: "Recognize", icon: "waveform", page: 1, from: "#4aa3ff", to: "#0a64ff", stroke: 2.4 },
  // Time
  { view: "calendar", label: "Calendar", icon: "calendarFill", page: 2, from: "#ff6b6b", to: "#e5322d", evenodd: true },
  { view: "timer", label: "Timer", icon: "timerFill", page: 2, from: "#ffb340", to: "#ff8a00", evenodd: true },
  { view: "todo", label: "To-do", icon: "listBullet", page: 2, from: "#34c759", to: "#1f9d43" },
  // Info (Weather and Stats are not tabs any more, see HIDDEN_DESTINATIONS: on the wheel this group holds only Settings)
  // Capture
  { view: "camera", label: "Camera", icon: "cameraFill", page: 4, from: "#9aa1ad", to: "#4b505a", evenodd: true },
  { view: "record", label: "Record", icon: "record", page: 4, from: "#ff6b61", to: "#e0245e", evenodd: true },
  { view: "clipboard", label: "Clipboard", icon: "clipboardFill", page: 4, from: "#ffcf5a", to: "#f2a20a", evenodd: true },
  // Desk (the apps, WhatsApp, Spotify... are picked inside the Apps tab)
  { view: "wallpaper", label: "Wallpaper", icon: "photo", page: 5, from: "#4cc3a8", to: "#1f8f78", stroke: 2.2 },
  { view: "apps", label: "WhatsApp", icon: "whatsapp", page: 5, from: "#25d366", to: "#128c7e", stroke: 2 },
  { view: "browser", label: "Browser", icon: "search", page: 5, from: "#4f9dff", to: "#2563d6" },
];

export function destinationFor(view: string): Destination | undefined {
  return DESTINATIONS.find((d) => d.view === view);
}

/**
 * Views that are NOT tabs (not on the wheel, the dock or the scroller) but that Lyra still opens by herself to
 * show the result of a command: "translate hello to French", "set Spotify volume to 50", "turn off bluetooth".
 * `page` is -1: they belong to no group.
 */
export const HIDDEN_DESTINATIONS: Destination[] = [
  { view: "translate", label: "Translate", icon: "languages", page: -1, from: "#4aa3ff", to: "#5a45e0", stroke: 2 },
  { view: "volume", label: "Sounds", icon: "volumeWave", page: -1, from: "#ff6b8a", to: "#e0245e", stroke: 2 },
  { view: "controls", label: "Controls", icon: "sliders", page: -1, from: "#46d4ee", to: "#1595b8", stroke: 2.2 },
  // Stats: no tab, no wheel entry, no Mochi-tab icon. Only Lyra opens it, when you ask about the PC ("what's the PC stats", "why is my PC slow": engine/features/tab_sync.py).
  { view: "stats", label: "Stats", icon: "chartFill", page: -1, from: "#8f7bff", to: "#5a45e0" },
  // Weather: same (Lyrr: "same thing with the weather"). Opens only when you ask about the weather ("what's the weather": engine/features/tab_sync.py).
  { view: "weather", label: "Weather", icon: "cloudFill", page: -1, from: "#4aa3ff", to: "#0a64ff" },
  // Watch is not a tab (not on the wheel, dock or scroller); the video player still opens by itself from the "Watch" button of a search result.
  { view: "watch", label: "Watch", icon: "play", page: -1, from: "#ff6b61", to: "#c4161c" },
  // Discord: the expanded call view. Not on the wheel or dock; a click on the Discord pill opens it while you are in a call (island.ts).
  { view: "discord", label: "Discord", icon: "messageFill", page: -1, from: "#7b86ff", to: "#4752c4" },
];

/** Where Lyra (voice / backend) may send the island: a tab or one of the hidden views. The wheel and dock use `destinationFor` (tabs only). */
export function openableFor(view: string): Destination | undefined {
  return destinationFor(view) ?? HIDDEN_DESTINATIONS.find((d) => d.view === view);
}

/**
 * Sounds and Controls (Translate left this list too: it is hidden now, see HIDDEN_DESTINATIONS): ALWAYS tabs (wheel, dock, scroller). (Watch used to be one too: it is a hidden view now, see HIDDEN_DESTINATIONS.) They used to be switches in Settings > Look > Extra tabs; those
 * switches are gone and an old saved value is ignored. They are kept apart from DESTINATIONS on purpose (that list is the fixed registry
 * scripts/check-constellation.mjs checks); `tabsWith` adds them on top.
 * Group sizes (Info also holds Settings on the wheel): Talk 3, Media 3, Time 3, Info 3, Capture 3, Desk 4.
 * The limit is 4 tabs per group and 6 groups; the check script verifies this.
 */
export const OPTIONAL_TABS: Destination[] = [
  // Translate: not a tab any more (Lyrr: "now also translate"). It stays in HIDDEN_DESTINATIONS, Lyra opens it when you ask her to translate.
  { view: "volume", label: "Sounds", icon: "volumeWave", page: 1, from: "#ff6b8a", to: "#e0245e", stroke: 2 },
  { view: "controls", label: "Controls", icon: "sliders", page: 5, from: "#46d4ee", to: "#1595b8", stroke: 2.2 },
];

/** Every tab: the fixed ones plus Translate, Sounds, Watch and Controls. The parameter (the old UiExtras.optionalTabs switches) is ignored; it stays so every caller keeps working. */
export function tabsWith(_on?: Partial<Record<string, boolean>> | undefined): Destination[] {
  return ALL_TABS;
}

/** Every tab that can exist (fixed + optional): what the wheel draws from, filtered by the list of views the island sends. */
export const ALL_TABS: Destination[] = [...DESTINATIONS, ...OPTIONAL_TABS];
