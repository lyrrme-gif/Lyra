// Messages between Settings and the live island preview (island-preview.html inside an iframe).
// Settings sends commands, the preview answers with "ready" and with its size so the stage can fit it.

import type { LiveActivity } from "./state";

export const PREVIEW_TAG = "lyra-island-preview" as const;

export type PreviewCommand =
  | { tag: typeof PREVIEW_TAG; type: "rest" }                                  // plain resting notch
  | { tag: typeof PREVIEW_TAG; type: "play"; activity: LiveActivity }          // play one Live Activity
  | { tag: typeof PREVIEW_TAG; type: "music-look" }                            // open Music tab with a made-up track
  | { tag: typeof PREVIEW_TAG; type: "home-look" }                             // open the expanded island (Home: clock, weather, to-do)
  | { tag: typeof PREVIEW_TAG; type: "game-look" }                             // the slim game-mode pill: Mochi with a controller + CPU / GPU / RAM
  | { tag: typeof PREVIEW_TAG; type: "features-changed" };                     // Mochi / feature switches were saved

export type PreviewEvent =
  | { tag: typeof PREVIEW_TAG; type: "ready" }
  | { tag: typeof PREVIEW_TAG; type: "size"; w: number; h: number };

export const isPreviewMsg = (d: unknown): d is PreviewCommand | PreviewEvent =>
  !!d && typeof d === "object" && (d as { tag?: unknown }).tag === PREVIEW_TAG;

/** True inside the island preview of Settings (previewShim.ts sets the flag first thing). The Mochi there looks straight at you
 *  instead of following a cursor that belongs to another window. */
export const inIslandPreview = (): boolean =>
  typeof window !== "undefined" && (window as unknown as { __LYRA_PREVIEW__?: boolean }).__LYRA_PREVIEW__ === true;

/** The message without its tag (Omit on a union loses the members' own fields, so it is spread over each one). */
type Body<T> = T extends unknown ? Omit<T, "tag"> : never;
export type PreviewCommandBody = Body<PreviewCommand>;
export type PreviewEventBody = Body<PreviewEvent>;
