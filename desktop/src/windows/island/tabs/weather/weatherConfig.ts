/** Weather tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const WEATHER_SIZE: TabSize = {
  layout: { height: 214, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.82,
  compactCard: true,
  extraCardH: 30,     // a little taller than the other compact tabs: the big temperature, the hourly row and the degrees under it need room
  attachedRoom: true,
  voiceTall: true,
  peek: { w: 340, h: 72, r: 30 },
};
