// ONE switch for the whole "black + album-colour wave" look (Music upgrade phase 3). false = every surface is back to the old album gradients.
// Own tiny file so coverTheme.ts (colours) and musicWave.ts (drawing) can both read it without importing each other.
export const MUSIC_WAVE_ON = true;
// flippy 2026-11-27: the wave layer behind the WHOLE island (pill, small player card, every other tab, islandWave.ts).
// The user tried "only on the big player" (false) and then asked to revert it: ON again. false = wave only in the big Music player (musicWave.ts, MUSIC_WAVE_ON).
export const ISLAND_WAVE_ON = true;