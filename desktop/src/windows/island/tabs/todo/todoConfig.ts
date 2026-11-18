/**
 * To-do tab: every size / layout number the shared island files used to hold for it.
 * Pure constants, NO runtime imports (shared/core/layout.ts and the island geometry import this file: keep it free of
 * imports from them, or it becomes a cycle). Change the To-do size here, not in layout.ts / islandGeometry.ts.
 * Shape: see ../tabSize.ts.
 */
import type { TabSize } from "../tabSize";

export const TODO_SIZE: TabSize = {
  layout: { height: 220, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.84,
  compactCard: true,
  tallCard: true,
  attachedRoom: true,
};
