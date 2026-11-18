/** Recognition (Shazam) tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const RECOGNITION_SIZE: TabSize = {
  layout: { height: 250, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.86,
  compactCard: true,
  tallCard: true,      // up to 220 px high instead of the 176 px compact card
  attachedRoom: true,
  peek: { w: 320, h: 72, r: 32 },
};
