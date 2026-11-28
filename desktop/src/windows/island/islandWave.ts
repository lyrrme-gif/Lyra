// The black + album-colour wave on the WHOLE island (Music upgrade phase 3 follow-up, flippy 2026-11-27).
//
// ONE wave layer (the same musicWave.ts as the Music tab, class "iw") is the first child of #island, so it sits behind
// #island-clip and behind the pill's text: it shows in the small pill, in the small player card and in every open tab.
// The full Music player paints its own black + wave on top of it. islandCompactMusic.ts calls sync() whenever the media
// state changes; it decides WHEN the wave is wanted (album colours on, a cover, not game mode), this class only drives the layer.
// Eco mode: musicWave.ts itself refuses to run (the island stays plain black).

import { createMusicWave, type MusicWave } from "./tabs/music/musicWave";

export class IslandWave {
  private readonly wave: MusicWave;

  constructor(island: HTMLElement) {
    this.wave = createMusicWave(() => true, "iw");
    island.prepend(this.wave.el);
  }

  /** `on`: the wave is wanted now. `cover`: the playing cover (its colours are the wave's). `playing`: false = frozen. */
  sync(on: boolean, cover: string | null, playing: boolean): void {
    this.wave.setCover(on ? cover : null);
    this.wave.setPlaying(playing);
    this.wave.setActive(on);
  }
}