/** Discord tab (the expanded Discord view, island "discord" view): its size numbers. Constants only. Shape: ../tabSize.ts
 *  The REAL size comes from discordSize() in discord.ts (440 wide, 158 high for one row of people, +55 per extra row), used by islandGeometry.ts sizeBase;
 *  `layout.height` here is only the one-row height for the shared layout table (VIEW_LAYOUTS). The tab is NOT Home-sized (OWN_SIZE_VIEWS in islandGeometry.ts). */
import type { TabSize } from "../tabSize";

export const DISCORD_SIZE: TabSize = {
  layout: { height: 158, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.82,
  compactCard: true,
  attachedRoom: true,
};
