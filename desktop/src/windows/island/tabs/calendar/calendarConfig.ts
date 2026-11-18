/** Calendar tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const CALENDAR_SIZE: TabSize = {
  layout: { height: 200, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.86,
  compactCard: true,
  attachedRoom: true,
};
