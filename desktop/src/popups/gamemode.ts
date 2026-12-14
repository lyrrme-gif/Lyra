// gamemode.ts: the GAME PILL. While one of your games is running AND in front, the island becomes a slim pill with the game's numbers: FPS, CPU %, GPU % (with its temperature), RAM %. When you Alt+Tab away the pill goes, when you come back it returns, and when the game closes it is gone for good.
// It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up.
// The numbers come from Rust (gamestats.rs, "game-stats"), which measures only while the game is in front. Which programs are games comes from the list in gameList.ts, which this file sends to Rust.

// Bring in listen: it lets this page hear the messages the Rust side sends ("game-changed" and "game-stats").
import { listen } from "@tauri-apps/api/event";
// Bring in invoke: it calls a command written in Rust (here "set_games").
import { invoke } from "@tauri-apps/api/core";
// Bring in the activity manager: registerActivity tells it this pill exists, showActivity / endActivity / updateActivity show, hide and resize it.
import { registerActivity, showActivity, endActivity, updateActivity } from "../activities";
// Bring in the settings store: getSetting reads a setting, onSettingChange tells us when one changes (also from the settings window).
import { getSetting, onSettingChange } from "../settingsStore";
// Bring in the game list: what the user's games are, when it changes, and the first automatic scan.
import { gamesForRust, hasScanned, onGamesChange, scanForGames } from "../gameList";

// The numbers Rust sends once a second. null means "not known" (no NVIDIA card, no FPS for this game ...).
type Stats = { cpu: number; ram: number; gpu: number | null; gpuTemp: number | null; fps: number | null };

// The state Rust sends when a game starts, goes behind, comes back or closes.
type GameState = { on: boolean; front: boolean; name: string };

// The width of each part of the pill in pixels, fixed so the numbers never make the pill jitter.
const PART_WIDTH = { fps: 62, cpu: 62, gpu: 62, ram: 62 } as const;
// The extra width the GPU part needs when the temperature is shown next to it.
const TEMP_WIDTH = 30;
// The space on the left and right of all the parts, so the first and last part do not touch the round ends.
const SIDE = 22;
// The height of the pill, the same as the closed island.
const HEIGHT = 36;

// The four parts, in the order they appear from left to right.
const PARTS = ["fps", "cpu", "gpu", "ram"] as const;
// One of those four names.
type Part = (typeof PARTS)[number];
// The text shown after each number.
const LABEL: Record<Part, string> = { fps: "FPS", cpu: "CPU", gpu: "GPU", ram: "RAM" };
// The setting that switches each part on or off.
const SETTING: Record<Part, string> = { fps: "gameModeFps", cpu: "gameModeCpu", gpu: "gameModeGpu", ram: "gameModeRam" };

// The small green bar under the island (it is in index.html). It shines while game mode is on and a game runs, even while that game is behind another window (like Lyra's).
const light = document.getElementById("gamemode-light");
// The box of this pill. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "gamemode-popup";
// Its content: one small box per part (the number, its label, and for the GPU also the temperature).
box.innerHTML = PARTS.map((part) => `<div class="gm-part" data-part="${part}"><span class="gm-label">${LABEL[part]}</span><span class="gm-value">--</span>${part === "gpu" ? '<span class="gm-temp"></span>' : ""}</div>`).join("");

// Find the box of one part.
function partBox(part: Part): HTMLElement {
  // Look it up by its data-part word (it always exists, we built it above).
  return box.querySelector<HTMLElement>(`[data-part="${part}"]`)!;
}

// What we know now: the game's state (nothing running at the start) and the last numbers (none yet).
let game: GameState = { on: false, front: false, name: "" };
// The last numbers Rust sent for the game that is in front now (null until the first ones arrive).
let stats: Stats | null = null;

// Is game mode switched on in the settings?
function enabled(): boolean {
  // The setting is the word "on" or "off".
  return getSetting("gameModeEnabled") === "on";
}

// Which parts the user wants to see.
function visibleParts(): Part[] {
  // Keep the parts whose setting is "on".
  return PARTS.filter((part) => getSetting(SETTING[part]) === "on");
}

// Does the GPU temperature show right now? Only when the GPU part is visible and Rust gave us a temperature (no NVIDIA card = no temperature).
function showsTemp(): boolean {
  // Both must be true.
  return visibleParts().includes("gpu") && stats?.gpuTemp != null;
}

// The size the island needs for the pill with the parts shown now.
function size(): { width: number; height: number } {
  // The parts that are on.
  const parts = visibleParts();
  // Add up their widths.
  let width = SIDE * 2 + parts.reduce((sum, part) => sum + PART_WIDTH[part], 0);
  // The GPU part is wider when it shows the temperature.
  if (showsTemp()) width += TEMP_WIDTH;
  // The pill's size.
  return { width, height: HEIGHT };
}

// Choose the colour class for a percent: calm below 70, amber from 70, red from 90 (the same steps Lyra uses).
function levelOf(value: number | null): string {
  // No number: neutral.
  if (value === null) return "none";
  // Red.
  if (value >= 90) return "hot";
  // Amber.
  if (value >= 70) return "warm";
  // Calm.
  return "calm";
}

// Write one part: its number (or "--"), and its colour.
function setPart(part: Part, text: string, level: string): void {
  // The part's box.
  const element = partBox(part);
  // The number.
  element.querySelector<HTMLElement>(".gm-value")!.textContent = text;
  // The colour class (style.css colours the number by it).
  element.dataset.level = level;
}

// Put the newest numbers (and which parts are visible) onto the pill.
function paint(): void {
  // Show or hide each part by its setting.
  for (const part of PARTS) partBox(part).hidden = !visibleParts().includes(part);
  // The FPS: a whole number, or "--" when we do not know it (no FPS support for this game, or Windows would not let us listen).
  setPart("fps", stats?.fps != null ? String(stats.fps) : "--", stats?.fps != null ? "calm" : "none");
  // The CPU percent.
  setPart("cpu", stats ? `${stats.cpu}%` : "--", levelOf(stats ? stats.cpu : null));
  // The GPU percent.
  setPart("gpu", stats?.gpu != null ? `${stats.gpu}%` : "--", levelOf(stats?.gpu ?? null));
  // The GPU temperature next to it.
  const temp = box.querySelector<HTMLElement>(".gm-temp")!;
  // Show it only when known.
  temp.hidden = !showsTemp();
  // Its text and colour.
  if (stats?.gpuTemp != null) {
    // Degrees with the little circle.
    temp.textContent = `${stats.gpuTemp}\u00B0`;
  }
  // The RAM percent.
  setPart("ram", stats ? `${stats.ram}%` : "--", levelOf(stats ? stats.ram : null));
}

// Tell the manager about this pill. priority 5: lower than every pop-up (a volume bar or a notification must be able to cover it). waits: true = when something stronger takes the island, the pill is NOT thrown away: it comes back when the other one is over. ms: null = it stays as long as the game is in front.
registerActivity({ id: "gamemode", priority: 5, waits: true, ms: null, element: box, size });

// Decide whether the pill should be on the island right now, and show or hide it.
function refresh(): void {
  // The green bar: on while game mode is on and a game runs (in front or not); the CSS fades it and hides it while the island is open.
  light?.classList.toggle("on", enabled() && game.on);
  // The pill shows only when game mode is on, a game runs, it is in front, and at least one part is chosen.
  const wanted = enabled() && game.on && game.front && visibleParts().length > 0;
  // Not wanted: take it off the island (does nothing when it is not there).
  if (!wanted) {
    // End it.
    endActivity("gamemode");
    // Done.
    return;
  }
  // Write the numbers onto it.
  paint();
  // Show it (or keep it shown) and make the island the right size.
  showActivity("gamemode");
}

// Send the list of games to Rust (only the switched-on ones; an empty list while game mode is off, so nothing is detected).
function sendGames(): void {
  // The list, or nothing when game mode is switched off.
  const games = enabled() ? gamesForRust() : [];
  // Tell Rust. The ".catch" keeps a plain browser tab (no Tauri) from showing an error: there is no Rust there.
  invoke("set_games", { games }).catch(() => {});
}

// Show the pill with made-up values, for the console test (no game needed).
export function testGameMode(fps = 144, cpu = 38, gpu = 76, ram = 54, gpuTemp: number | null = 67): void {
  // Pretend a game runs and is in front.
  game = { on: true, front: true, name: "Test game" };
  // Pretend Rust sent these numbers.
  stats = { cpu, ram, gpu, gpuTemp, fps };
  // Show it.
  refresh();
}

// Start game mode. main.ts calls this once.
export function initGameMode(): void {
  // Console test only (notch.gamemodeOff() in main.ts sends this message): pretend the game closed, so the made-up pill goes away.
  window.addEventListener("gamemode-test-off", () => {
    // No game runs any more.
    game = { on: false, front: false, name: "" };
    // The made-up numbers are gone too.
    stats = null;
    // Take the pill off the island.
    refresh();
  });
  // Rust says when a game starts, goes behind, comes back or closes.
  listen<GameState>("game-changed", (event) => {
    // Remember the new state.
    game = event.payload;
    // The old numbers belong to the old situation (another game, or before the Alt+Tab): forget them until new ones arrive.
    if (!game.on || !game.front) stats = null;
    // Show or hide the pill.
    refresh();
  }).catch(() => {});
  // Rust sends the numbers once a second while the game is in front.
  listen<Stats>("game-stats", (event) => {
    // Remember them.
    stats = event.payload;
    // Only a pill that is on the island needs repainting.
    if (!(enabled() && game.on && game.front)) return;
    // Write them.
    paint();
    // The pill may need another width (the temperature appeared); the manager makes the island glide to it.
    updateActivity("gamemode");
  }).catch(() => {});
  // A setting changed (in the settings window or by reset): the list we send to Rust, the visible parts and the on / off switch may all be different now.
  onSettingChange((id) => {
    // Only game mode's own settings matter here.
    if (!id.startsWith("gameMode")) return;
    // Tell Rust the list again (an empty list when switched off).
    sendGames();
    // Show, hide or resize the pill.
    refresh();
  });
  // The list of games changed (a scan, a game switched off, one added): tell Rust.
  onGamesChange(sendGames);
  // First start only: scan the PC for installed games by itself, then send the list. Later starts just send the saved list.
  if (!hasScanned()) {
    // Scan (about 3 seconds in the background, the island is never waiting for it). A failure (no Rust) is ignored: the "Scan for games" button in the settings can be pressed later.
    scanForGames().catch(() => {}).finally(sendGames);
  } else {
    // The saved list, at once.
    sendGames();
  }
}
