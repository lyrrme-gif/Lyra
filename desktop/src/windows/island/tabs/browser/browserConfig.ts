/** Browser tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts). Constants only. Shape: ../tabSize.ts
 *  The real card size comes from browserSize() in browser.ts (called from islandGeometry.ts sizeBase); `layout.height` is the fallback.
 *  Browser also asks for the tall native window (IslandGeometry.wantsTall): that list is not part of TabSize yet and stays in islandGeometry.ts. */
import type { TabSize } from "../tabSize";

export const BROWSER_SIZE: TabSize = {
  layout: { height: 300, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.88,
};
