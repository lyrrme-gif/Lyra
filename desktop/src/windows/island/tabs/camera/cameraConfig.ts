/** Camera tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const CAMERA_SIZE: TabSize = {
  layout: { height: 220, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.84,
  compactCard: true,
  tallCard: true,      // up to 220 px high instead of the 176 px compact card
};
