// gameList.ts: the LIST OF GAMES that game mode reacts to. It is kept in the browser's saved storage (localStorage), so the island window and the settings window share it, and it survives a restart.
// The list is filled by a SCAN of the installed games (Rust does the scanning, see gamescan.rs): once by itself on the very first start, and again when the user presses "Scan for games". A scan only ADDS games it has not seen: it never removes or switches back anything the user changed.

// Bring in invoke: it calls a command written in Rust (here "scan_games").
import { invoke } from "@tauri-apps/api/core";

// One game in our list.
export type Game = {
  // The name shown to the user.
  name: string;
  // Every program of the game (file names like "cs2.exe"). Any of them in front counts as "the game is running".
  exes: string[];
  // Where the scan found it ("Steam", "Epic", "Games folder" ...) or "Added by you".
  source: string;
  // false = the user switched this game off: game mode ignores it.
  enabled: boolean;
};

// What the Rust scan sends back for each game it found.
type Found = { name: string; exe: string; exes: string[]; source: string };

// The saved list lives under this name in localStorage.
const LIST_KEY = "islet.games";
// This flag is set after the first scan, so the automatic scan happens only once.
const SCANNED_KEY = "islet.games.scanned";

// The functions to call when the list changes in THIS window (the "storage" message only comes from OTHER windows).
const listeners = new Set<() => void>();

// Read the saved list. A missing or broken file gives an empty list, and every entry is checked so a bad one can never reach the island.
export function loadGames(): Game[] {
  // Reading storage can fail (storage switched off): then there is no list.
  try {
    // The saved text, or null when nothing is saved yet.
    const text = localStorage.getItem(LIST_KEY);
    // Nothing saved: an empty list.
    if (!text) return [];
    // Turn the text back into data.
    const raw: unknown = JSON.parse(text);
    // It must be a list.
    if (!Array.isArray(raw)) return [];
    // Keep only the entries that look right.
    const list: Game[] = [];
    // Look at each saved entry.
    for (const item of raw) {
      // An entry must be an object with a name and a list of programs.
      if (typeof item !== "object" || item === null) continue;
      // Read the fields we need (they may be missing or wrong, so each is checked).
      const { name, exes, source, enabled } = item as Record<string, unknown>;
      // The name must be text and the programs a list.
      if (typeof name !== "string" || !Array.isArray(exes)) continue;
      // Keep only the programs that are text.
      const programs = exes.filter((exe): exe is string => typeof exe === "string" && exe.trim() !== "");
      // A game without any program can never be detected: skip it.
      if (programs.length === 0) continue;
      // Keep the entry, with safe defaults for the rest.
      list.push({ name, exes: programs, source: typeof source === "string" ? source : "", enabled: enabled !== false });
    }
    // Give the checked list back.
    return list;
  } catch {
    // Broken storage or broken text: start from an empty list.
    return [];
  }
}

// Save the list and tell the listeners of this window (other windows hear it through the "storage" message).
export function saveGames(list: Game[]): void {
  // Writing can fail (storage full or off): then the change simply does not stick.
  try {
    // Save the list as text.
    localStorage.setItem(LIST_KEY, JSON.stringify(list));
  } catch {
    // Nothing to do.
  }
  // Tell everyone in this window.
  for (const listener of listeners) listener();
}

// Call this function whenever the list changes, in this window or in another one. Call it once per window.
export function onGamesChange(listener: () => void): void {
  // Remember it for changes made in this window.
  listeners.add(listener);
  // The "storage" message arrives when ANOTHER window saved something.
  window.addEventListener("storage", (event) => {
    // Only our list matters (a null key means the whole storage was cleared).
    if (event.key === LIST_KEY || event.key === null) listener();
  });
}

// Has the automatic first scan already happened?
export function hasScanned(): boolean {
  // The flag is saved as "1".
  try {
    // Read it.
    return localStorage.getItem(SCANNED_KEY) === "1";
  } catch {
    // No storage: say "not yet", the scan is harmless to repeat.
    return false;
  }
}

// Scan the PC for installed games and ADD the new ones to the list. Returns how many games were added. A failed scan (for example in a plain browser tab with no Rust) throws, so the caller can say so.
export async function scanForGames(): Promise<number> {
  // Ask Rust (it needs about 3 seconds on a cold start).
  const found = await invoke<Found[]>("scan_games");
  // The list as it is now.
  const list = loadGames();
  // Every program name we already know, in lower case (Windows file names ignore upper / lower case).
  const known = new Set(list.flatMap((game) => game.exes.map((exe) => exe.toLowerCase())));
  // How many games we add.
  let added = 0;
  // Look at each game the scan found.
  for (const item of found) {
    // Its programs (the main one if the list is empty).
    const exes = item.exes && item.exes.length > 0 ? item.exes : [item.exe];
    // Already in the list (any of its programs is known): skip it, the user's choices stay as they are.
    if (exes.some((exe) => known.has(exe.toLowerCase()))) continue;
    // New game: add it, switched on.
    list.push({ name: item.name, exes, source: item.source, enabled: true });
    // Remember its programs, so a second game with the same program is not added twice.
    for (const exe of exes) known.add(exe.toLowerCase());
    // Count it.
    added += 1;
  }
  // Remember that a scan happened.
  try {
    // Set the flag.
    localStorage.setItem(SCANNED_KEY, "1");
  } catch {
    // Nothing to do.
  }
  // Save the longer list (this also tells the listeners).
  saveGames(list);
  // How many were new.
  return added;
}

// Add one game by hand (a program the scan did not find). Returns false when the program name is empty or already in the list.
export function addGame(name: string, exe: string): boolean {
  // Clean the program name: no spaces around it, and ".exe" added when the user forgot it.
  let program = exe.trim();
  // Nothing typed: nothing to add.
  if (program === "") return false;
  // "valorant" works as well as "valorant.exe".
  if (!program.toLowerCase().endsWith(".exe")) program += ".exe";
  // The list as it is now.
  const list = loadGames();
  // Already there (any game with this program): refuse.
  if (list.some((game) => game.exes.some((existing) => existing.toLowerCase() === program.toLowerCase()))) return false;
  // The shown name: what the user typed, or the program name when the name is empty.
  const shown = name.trim() === "" ? program : name.trim();
  // Add it, switched on.
  list.push({ name: shown, exes: [program], source: "Added by you", enabled: true });
  // Save (this also tells the listeners).
  saveGames(list);
  // Added.
  return true;
}

// The list in the shape Rust wants (set_games): only the switched-on games, with just name and programs.
export function gamesForRust(): { name: string; exes: string[] }[] {
  // Keep the enabled games and drop the other fields.
  return loadGames().filter((game) => game.enabled).map((game) => ({ name: game.name, exes: game.exes }));
}
