/** Volume (Sounds) tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const VOLUME_SIZE: TabSize = {
  layout: { height: 206, botX: 0, botY: null, botDiameter: 0 },   // was 176: the shared 22 px header needs the room
  minScale: 0.82,
  compactCard: true,
  attachedRoom: true,
};
