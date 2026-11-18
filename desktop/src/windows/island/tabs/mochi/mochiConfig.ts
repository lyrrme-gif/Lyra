/** Mochi tab (the Home tab, island view name "overview"): its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const MOCHI_SIZE: TabSize = {
  layout: { height: 258, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.84,
  attachedRoom: true,
  voiceTall: true,    // 258 px + Lyra's 60 px strip + the island's top gap does not fit the 320 px window
};
