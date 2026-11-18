/** Translate tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts). Constants only. Shape: ../tabSize.ts
 *  The real card size comes from translateSize() in translate.ts (divided by the shrink factor in islandGeometry.ts sizeBase); `layout.height` is the fallback. */
import type { TabSize } from "../tabSize";

export const TRANSLATE_SIZE: TabSize = {
  layout: { height: 232, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.82,
};
