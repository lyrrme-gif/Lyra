/** Wallpaper tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const WALLPAPER_SIZE: TabSize = {
  layout: { height: 210, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.84,
  attachedRoom: true,
};
