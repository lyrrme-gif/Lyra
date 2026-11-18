/** Music tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts
 *  The card sizes themselves (400 x 176 player, 580 x 268 with lyrics) are drawn in islandGeometry.ts sizeBase() and are NOT moved here yet. */
import type { TabSize } from "../tabSize";

export const MUSIC_SIZE: TabSize = {
  layout: { height: 186, botX: 0, botY: 0, botDiameter: 0 },   // botY is 0 here (not null) on purpose: it is how layout.ts had it
  minScale: 0.88,
  lyricsMinScale: 0.9,        // the lyrics card is denser
  attachedRoom: true,
  voiceTallWhenLyrics: true,  // with the lyrics open the card + Lyra's strip no longer fits the 320 px window
  peek: { w: 380, h: 84, r: 30 },
};
