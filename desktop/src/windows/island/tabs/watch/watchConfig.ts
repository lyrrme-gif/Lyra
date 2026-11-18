/** Watch (YouTube) tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts). Constants only. Shape: ../tabSize.ts
 *  The real card size comes from watchSize() in watch.ts (called from islandGeometry.ts sizeBase); `layout.height` is only the fallback.
 *  Watch also asks for the tall native window (IslandGeometry.wantsTall): that list is not part of TabSize yet and stays in islandGeometry.ts. */
import type { TabSize } from "../tabSize";

export const WATCH_SIZE: TabSize = {
  layout: { height: 268, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.88,
};
