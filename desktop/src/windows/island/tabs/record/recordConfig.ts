/** Record tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts
 *  The real expanded card (340 x 84, radius 34) is still drawn in islandGeometry.ts sizeBase(); `layout.height` is the same 84. */
import type { TabSize } from "../tabSize";

export const RECORD_SIZE: TabSize = {
  layout: { height: 84, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.8,
  attachedRoom: true,
};
