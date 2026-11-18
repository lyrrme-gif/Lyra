/**
 * To-do tab: every size / layout number the shared island files used to hold for it.
 * Pure constants, NO runtime imports (shared/core/layout.ts and the island geometry import this file: keep it free of
 * imports from them, or it becomes a cycle). Change the To-do size here, not in layout.ts / islandGeometry.ts.
 */
import type { ViewLayout } from "../../../../shared/core/layout";

export const TODO_SIZE: {
  /** Expanded height + Mochi placement (was `todo:` in VIEW_LAYOUTS, shared/core/layout.ts). */
  layout: ViewLayout;
  /** Smallest Size scale the tab may shrink to (was the 0.84 group in IslandGeometry.viewMinScale). */
  minScale: number;
  /** Uses the compact card width (400 px, the Music footprint) instead of the full 600 px shell (was "todo" in `compactViews`). */
  compactCard: boolean;
  /** Compact card is the tall variant (up to 220 px high, like Camera / Recognition) instead of the 176 px one. */
  tallCard: boolean;
  /** Gets the extra attached-position room (was "todo" in ATTACHED_ROOM_VIEWS, islandConstants.ts). */
  attachedRoom: boolean;
} = {
  layout: { height: 220, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.84,
  compactCard: true,
  tallCard: true,
  attachedRoom: true,
};
