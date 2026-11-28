// Settings > Features: the tour, the screen guide, smart heads-ups and game mode, plus the two helpers that read / write a feature switch.
// Tidy 4 A8: moved out of main.ts, text unchanged except one thing: `featuresCards` takes `replayTour` (what "Replay tour" does) instead of
// calling `showOnboarding` itself, so this file and onboarding.ts do not import each other.
// main.ts still builds the page: `[...featuresCards(featurePrefs, () => void showOnboarding(root, { replay: true }))]`.

import { h } from "../../../shared/views/dom";
import { readExtras, writeExtras } from "../../../shared/core/state";
import type { FeatureDef } from "../../../shared/core/features";
import { LYRA, card, item, toggle } from "../pageKit";
import { type Prefs, prefRange, prefTime } from "../prefs";
import { accessCards } from "../accessCards";
import { gameListEditor, parseGames, serializeGames } from "../gameList";
import { islandStage } from "../livePreview";

/** Current state of a feature: the island switch AND, for helpers, the backend switch. */
export function featureIsOn(f: FeatureDef, featPrefs: Prefs): boolean {
  // The two Mochi switches are OFF until the user turns them on (a missing value is not "on"), also on a fresh install.
  if (MOCHI_FEATURE_IDS.has(f.id)) return !!f.backend && featPrefs.data[f.backend] === true;
  return true;                                  // everything else is always on
}

/** Applies one switch. Island tabs apply live; backend helpers apply when Lyra restarts. */
export function applyFeature(f: FeatureDef, on: boolean, featPrefs: Prefs) {
  writeExtras({ features: { ...readExtras().features, [f.id]: on } });
  if (f.backend) featPrefs.set(f.backend, on);
}

/** The Mochi switches live in General (Mochi) only. */
const MOCHI_FEATURE_IDS = new Set(["mascot", "mascot_stay"]);

/** Settings - Features: the tour, the screen guide, smart heads-ups and game mode. (There are no on/off switches for features any more.) */
export function featuresCards(featPrefs: Prefs, replayTour: () => void): HTMLElement[] {
  const replay = item("Take the tour again", "Walks through everything Lyra can do.",
    h("button", { class: "btn", type: "button", text: "Replay tour", onclick: () => replayTour() }));
  const intro = card(null, replay);

  const access = accessCards({ prefs: featPrefs, card, item, lyra: LYRA });
  const proactive = card("Smart heads-ups",
    ...(["proactive_deadlines", "proactive_break", "proactive_hydration", "proactive_bedtime", "proactive_resources"] as const).map((key) =>
      item(key.replace("proactive_", "").replaceAll("_", " "), "", toggle(featPrefs.data[key] !== false, (v) => featPrefs.set(key, v)))));
  // The same heads-ups, by when they fire: how long, how often, and at what load.
  const alerts = card("When to alert",
    item("Break interval", "Minutes of activity before a reminder.", ...prefRange(featPrefs, "proactive_break_minutes", 10, 240, 5, (v) => `${v} min`)),
    item("Hydration interval", "Minutes between optional reminders.", ...prefRange(featPrefs, "proactive_hydration_minutes", 20, 240, 10, (v) => `${v} min`)),
    item("CPU alert threshold", "Percent used before Lyra alerts.", ...prefRange(featPrefs, "proactive_cpu_percent", 50, 100, 1, (v) => `${v}%`)),
    item("Memory alert threshold", "Percent used before Lyra alerts.", ...prefRange(featPrefs, "proactive_ram_percent", 50, 100, 1, (v) => `${v}%`)),
    item("Disk alert threshold", "Percent used before Lyra alerts.", ...prefRange(featPrefs, "proactive_disk_percent", 50, 100, 1, (v) => `${v}%`)),
    item("Bedtime", "Local time for the optional wind-down reminder.", prefTime(featPrefs, "proactive_bedtime_time")));
  // One game per row (gameList.ts); stored as the same comma-separated text the backend has always read.
  const gameApps = gameListEditor(String(featPrefs.data.game_mode_apps ?? ""), (text) => featPrefs.set("game_mode_apps", text));
  // "Scan for games": the backend reads Steam / Epic / GOG / Ubisoft / Riot / Xbox / "Games" folders and returns the new exe names.
  const scanNote = h("div", { class: "hint", role: "status", "aria-live": "polite" });
  scanNote.style.cssText = "margin-top:6px;font-size:12px;opacity:.75;max-width:420px;text-align:right;";
  const scanBtn = h("button", { class: "btn", type: "button", text: "Scan for games" }) as HTMLButtonElement;
  scanBtn.addEventListener("click", async () => {
    scanBtn.disabled = true;
    scanBtn.textContent = "Scanning...";
    scanNote.textContent = "";
    try {
      const res = await fetch(`${LYRA}/games/scan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const d = (await res.json()) as { ok?: boolean; found?: number; added?: { name: string; exe: string }[]; list?: string };
      if (!res.ok || !d.ok) throw new Error("scan failed");
      const added = d.added || [];
      if (added.length) {
        if (d.list) {
          gameApps.set(d.list);
          featPrefs.set("game_mode_apps", serializeGames(parseGames(d.list)));
        }
      }
      const names = added.slice(0, 6).map((g) => g.name).join(", ");
      scanNote.textContent = !d.found ? "No games found. Add the program name by hand below."
        : !added.length ? `Found ${d.found} game${d.found === 1 ? "" : "s"}; all of them are already in the list.`
        : `Found ${d.found}, added ${added.length} new: ${names}${added.length > 6 ? ` and ${added.length - 6} more` : ""}. Remove any you do not want from the list below.`;
    } catch {
      scanNote.textContent = "Could not scan. Is Lyra's backend running?";
    } finally {
      scanBtn.disabled = false;
      scanBtn.textContent = "Scan for games";
    }
  });
  const scanBox = h("div", { class: "scan-games" }, scanBtn, scanNote);
  scanBox.style.cssText = "display:flex;flex-direction:column;align-items:flex-end;";
  // What the notch becomes while a game runs: the real island, with real CPU / GPU / RAM (livePreview.ts, "game-look").
  const gameStage = islandStage({ initial: "game-look", caption: "Your island while you play" });
  const gameListItem = item("Game list", null, gameApps.el);
  gameListItem.dataset.s += " programs that switch game mode on while they run one game per line";   // what the search looks at
  const gameMode = card("Game mode",
    item("Switch Lyra's key shortcuts off while you play", "Right Ctrl, Left Alt (dictation), Ctrl+Win, tap-and-hold Ctrl, Ctrl+CapsLock, your own shortcuts and the recording shortcuts are fully removed during a game, so nothing of Lyra sits in the keyboard path. The island shrinks to a slim pill with the Mochi and your CPU, GPU and RAM load. Press Ctrl+Alt+L to talk to her meanwhile, or say “Hey Lyra”.",
      toggle(featPrefs.data.feature_game_mode !== false, (v) => featPrefs.set("feature_game_mode", v))),
    item("Scan for games", "Looks through Steam, Epic, GOG, Ubisoft, Riot, Xbox and your Games folders and adds what it finds to the list below. Nothing is removed.", scanBox),
    gameListItem);
  return [...access, proactive, alerts, gameStage.el, gameMode, intro];   // the tour replay goes last: it is a one-off button, not a setting
}
