/** Timer tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts, islandConstants.ts). Constants only. Shape: ../tabSize.ts */
import type { TabSize } from "../tabSize";

export const TIMER_SIZE: TabSize = {
  layout: { height: 220, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.82,
  compactCard: true,
  tallCard: true,       // up to 220 px high instead of the 176 px compact card (room for the bigger dial)
  attachedRoom: true,
  bottomBar: true,      // pointer at the bottom of the tab: the island grows by a bar with the Timer / Pomodoro / Stopwatch chooser (tabs/tabBar.ts)
};
