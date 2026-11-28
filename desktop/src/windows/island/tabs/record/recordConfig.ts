/** Record tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts
 *  The real expanded card (400 x 124, radius 34: the shared 22 px tab header + the old 84 px card + air) is still drawn in islandGeometry.ts sizeBase(); `layout.height` is the same 124. */
import type { TabSize } from "../tabSize";

export const RECORD_SIZE: TabSize = {
  layout: { height: 124, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.86,
  attachedRoom: true,
  peek: { w: 320, h: 72, r: 32 },   // the small card (red button + name), same size as the small Shazam; a tap grows it to the big tab (home-sized) with the recordings list. Delete this line = the Record tab is one size again.
};
