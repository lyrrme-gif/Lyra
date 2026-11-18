/** Chat tab (island view name "prompt"): its size numbers (were in shared/core/layout.ts, islandGeometry.ts). Constants only. Shape: ../tabSize.ts
 *  Chat's real height is dynamic: chatPromptHeight() in layout.ts and the composer / answer / search-deck sizes in islandGeometry.ts sizeBase(): not moved here yet.
 *  The Mochi placement (botX 44, 36 px) is the one Chat keeps. */
import type { TabSize } from "../tabSize";

export const CHAT_SIZE: TabSize = {
  layout: { height: 140, botX: 44, botY: null, botDiameter: 36 },
  minScale: 0.84,
};
