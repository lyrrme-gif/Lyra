// Settings: the island's theme and position choices that other pages (Look, the backup file, the setup wizard) read and write.
// Tidy 4 A3: moved out of main.ts, text unchanged.

import { readExtras, writeExtras, THEME_OF_MATERIAL, materialForThemeName } from "../../shared/core/state";

/** The open island's theme IS the island material (Look > Material): one choice. The setup wizard's theme step reads and writes it here. */
export function readIslandTheme(): string {
  return THEME_OF_MATERIAL[readExtras().compactStyle] ?? "frost";
}

export function readIslandPosition(): "floating" | "attached" {
  try {
    return window.localStorage.getItem("lyra-island-position") === "attached" ? "attached" : "floating";
  } catch {
    return "floating";
  }
}

export function writeIslandTheme(theme: string): void {
  writeExtras({ compactStyle: materialForThemeName(theme) ?? "black" });
}

export function writeIslandPosition(position: "floating" | "attached") {
  try { window.localStorage.setItem("lyra-island-position", position); } catch { /* ignore */ }
}
