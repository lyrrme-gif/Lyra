/** Stats tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const STATS_SIZE: TabSize = {
  layout: { height: 250, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.86,
  attachedRoom: true,
  voiceTall: true,
  peek: { w: 340, h: 128, r: 30 },
};
