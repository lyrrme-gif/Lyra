// Island views — DOM ports of IslandViewContent.swift. Paddings, font sizes,
// colours and wording are copied from the Swift views so both platforms read
// identically.

import { buildHome } from "../tabs/mochi/home";
import { buildWeather } from "../tabs/weather/weather";
import { buildCalendar } from "../tabs/calendar/calendar";
import { buildTodo } from "../tabs/todo/todo";
import { buildStats } from "../tabs/stats/stats";
import { buildControls } from "../tabs/controls/controls";
import { buildWallpaper } from "../tabs/wallpaper/wallpaper";
import { h } from "../../../shared/views/dom";
import { State, type IslandTheme, type IslandPosition } from "../../../shared/core/state";
import { washRGBA, type IslandViewName, type Wash } from "../../../shared/core/layout";
import { buildPrompt } from "../tabs/chat/chat";
import { buildChoose, buildUpload, buildUploading } from "./upload";
import { buildMusic } from "../tabs/music/music";
import { buildRecognition } from "../tabs/recognition/recognition";
import { buildClipboard } from "../tabs/clipboard/clipboard";
import { buildTimer } from "../tabs/timer/timer";
import { buildCamera } from "../tabs/camera/camera";
import { buildWatch } from "../tabs/watch/watch";
import { buildApps } from "../tabs/apps/apps";
import { buildBrowser } from "../tabs/browser/browser";
import { buildDiscord } from "../tabs/discord/discord";

import { buildVolume } from "../tabs/volume/volume";
import { buildTranslate } from "../tabs/translate/translate";
import { buildRecord } from "../tabs/record/record";
import { peekMusic, peekWeather, peekRecognition, peekRecord, peekStats, withPeek } from "./peek";

export interface ViewActions {
  setView(v: IslandViewName): void;
  collapse(): void;
  setFocus(id: string): void;
  openUrl(url: string): void;
  toggleSound(): void;
  setVolume(v: number): void;
  setAutoClose(seconds: number): void;
  setTheme(theme: IslandTheme): void;
  setIslandPosition(position: IslandPosition): void;
  /** true = small peek, false = the full tab (Music, Timer, Weather, Recognize). */
  setPeek(on: boolean): void;
  /** The island's target size changed without a view/mode change (Music: lyrics opened / closed): animate to it. */
  relayout(shrinking: boolean): void;
  openSettingsWindow(): void;
  blip(): void;
}

export interface ViewHost {
  el: HTMLElement;
  sync(): void;
  /** Called when the view becomes active, for views with a text field. */
  focus?(): void;
  /** Called every frame while the view is on screen. */
  tick?(nowMs: number): void;
  /**
   * Called when the view really becomes visible (selected AND island open) or stops
   * being. For views that talk to something outside the island, like the Music tab.
   */
  setActive?(on: boolean): void;
}

// ── Shared pieces ─────────────────────────────────────────────────────────────

function card(wash: Wash, ...children: (Node | string)[]): HTMLElement {
  const el = h("div", { class: wash ? "card wash" : "card" }, ...children);
  if (wash) el.style.setProperty("--wash", washRGBA(wash));
  return el;
}

function btn(
  label: string,
  kind: "primary" | "secondary",
  onClick: () => void,
  kbd?: string,
): HTMLElement {
  return h(
    "button",
    { class: `btn ${kind}`, onclick: onClick },
    h("span", { text: label }),
    kbd ? h("span", { class: "kbd", text: kbd }) : null,
  );
}

// ── Header ────────────────────────────────────────────────────────────────────

export { buildTabDock } from "./dock";


// ── Empty ─────────────────────────────────────────────────────────────────────

function buildEmpty(actions: ViewActions): ViewHost {
  const body = h(
    "div",
    { class: "stack", style: "padding:0 16px 0 16px;flex-direction:row;align-items:center;gap:16px" },
    h(
      "div",
      { style: "display:flex;flex-direction:column;gap:5px" },
      h("div", { class: "title", text: "Nothing running right now." }),
      h("div", { class: "sub", text: "Drop a file or window, or ask me anything." }),
    ),
    h("div", { class: "grow" }),
    btn("Ask Lyra", "primary", () => actions.setView("prompt")),
  );
  return { el: h("div", { class: "view" }, card(null, body)), sync() {} };
}

// ── Note ──────────────────────────────────────────────────────────────────────

function buildNote(): ViewHost {
  const title = h("div", { class: "title" });
  const el = h("div", { class: "view" }, card(null, h("div", { class: "stack", style: "padding:0 16px 0 16px" }, title)));
  return {
    el,
    sync() {
      title.textContent = State.noteMessage ?? "";
    },
  };
}

// ── Placeholders filled in later stages ───────────────────────────────────────

function buildPlaceholder(title: string, sub: string): ViewHost {
  const body = h(
    "div",
    { class: "stack", style: "padding:0 16px 0 16px" },
    h("div", { class: "title", text: title }),
    h("div", { class: "sub", text: sub }),
  );
  return { el: h("div", { class: "view" }, card(null, body)), sync() {} };
}

// ── Registry ──────────────────────────────────────────────────────────────────

export function buildViews(
  actions: ViewActions,
  onChatHeightChange: () => void,
): Map<IslandViewName, ViewHost> {
  const map = new Map<IslandViewName, ViewHost>();
  map.set("overview", buildHome(actions));
  map.set("weather", withPeek(buildWeather(), peekWeather(), actions.setPeek));
  map.set("calendar", buildCalendar());   // no middle (peek) card: opens straight to the full tab
  map.set("todo", buildTodo());
  map.set("stats", withPeek(buildStats(), peekStats(), actions.setPeek, () => false));   // Lyrr (user: remove the big Stats tab, keep only the small bars card): a tap no longer grows it; delete the 4th argument to bring the big tab back
  map.set("controls", buildControls());
  map.set("wallpaper", buildWallpaper());
  map.set("empty", buildEmpty(actions));
  map.set("note", buildNote());
  map.set("prompt", buildPrompt(onChatHeightChange));
  // Luffy 2026-11-27 (Music upgrade phase 1): EVERY source with a media session (Brave, VLC, Apple Music...) grows to the big player, not only Spotify.
  // Old rule (only Spotify grows, others stay on the small card): `() => !MUSIC_PEEK_ON || !nowPlaying.source || isSpotifySource(nowPlaying)` as 4th argument (+ the 3 imports).
  map.set("music", withPeek(buildMusic(actions), peekMusic(), actions.setPeek));
  map.set("volume", buildVolume());
  map.set("recognition", withPeek(buildRecognition(), peekRecognition(), actions.setPeek));
  map.set("translate", buildTranslate(onChatHeightChange));
  map.set("record", withPeek(buildRecord(), peekRecord(), actions.setPeek));   // claude 2026-11-28 (user: "like the Shazam, a small tab and a big one"): small = the red button + name, big = + the old recordings. Back to one size: this line = `buildRecord()` and delete `peek` in tabs/record/recordConfig.ts
  map.set("clipboard", buildClipboard());
  map.set("timer", buildTimer(actions));   // no middle (peek) card: opens straight to the full tab; actions = the bottom bar grows the island (relayout)
  map.set("camera", buildCamera());
  map.set("watch", buildWatch(actions));
  map.set("apps", buildApps(onChatHeightChange));
  map.set("browser", buildBrowser(actions));
  map.set("discord", buildDiscord());
  map.set("upload", buildUpload());
  map.set("uploading", buildUploading());
  map.set("choose", buildChoose(actions));
  // Screen Watch and Search tabs removed — search results appear in chat.
  map.set("mail", buildPlaceholder("Sending by email isn't in this version.", ""));
  map.set("searching", buildPlaceholder("Lyra is searching…", ""));
  map.set("result", buildPlaceholder("Search results appear in chat.", "Ask Lyra anything and web results show up there."));
  map.set("screen", buildPlaceholder("Screen Watch has been removed.", "Ask about the screen from chat if needed."));
  map.set("settings", buildPlaceholder("Settings live in the Settings window.", "Use the gear icon to open them."));
  return map;
}
