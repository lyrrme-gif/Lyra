/** Apps tab: its size numbers (were in shared/core/layout.ts, islandGeometry.ts). Constants only. Shape: ../tabSize.ts
 *  An open conversation (WhatsApp) uses APPS_CHAT_W / APPS_CHAT_H from apps.ts: not moved here. */
import type { TabSize } from "../tabSize";

export const APPS_SIZE: TabSize = {
  layout: { height: 250, botX: 0, botY: null, botDiameter: 0 },
  minScale: 0.86,
  voiceTall: true,
};
