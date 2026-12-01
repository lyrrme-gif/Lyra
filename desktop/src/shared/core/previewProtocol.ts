// Messages between Settings and the live island preview (island-preview.html inside an iframe).
// Settings sends commands, the preview answers with "ready" and with its size so the stage can fit it.

import type { LiveActivity } from "./state";

export const PREVIEW_TAG = "lyra-island-preview" as const;

export type PreviewCommand =
  | { tag: typeof PREVIEW_TAG; type: "rest" }                                  // plain resting notch
  | { tag: typeof PREVIEW_TAG; type: "play"; activity: LiveActivity }          // play one Live Activity
  | { tag: typeof PREVIEW_TAG; type: "music-look"; lyrics?: boolean }          // open Music tab with a made-up track; `lyrics`: also open the lyrics panel (word by word)
  | { tag: typeof PREVIEW_TAG; type: "music-pill" }                            // the SMALL music pill, playing the made-up track with its lyrics word by word (stays on)
  | { tag: typeof PREVIEW_TAG; type: "approval-look" }                         // the approval card ("Lyra needs permission": Deny / Allow / Always); Allow runs a made-up command in the live terminal card (website only)
  | { tag: typeof PREVIEW_TAG; type: "search-look"; kind: "web" | "yt" }       // the result deck for a made-up search: Google-style web results, or YouTube videos (tap one: the Watch tab plays a made-up video) (website only)
  | { tag: typeof PREVIEW_TAG; type: "watch-look" }                            // the Watch tab playing a made-up video (website only)
  | { tag: typeof PREVIEW_TAG; type: "shazam-look" }                           // the Recognition tab: listening, then the made-up song is found (website only)
  | { tag: typeof PREVIEW_TAG; type: "home-look" }                             // open the expanded island (Home: clock, weather, to-do)
  | { tag: typeof PREVIEW_TAG; type: "game-look" }                             // the slim game-mode pill: Mochi with a controller + CPU / GPU / RAM
  | { tag: typeof PREVIEW_TAG; type: "features-changed" }                      // Mochi / feature switches were saved
  | { tag: typeof PREVIEW_TAG; type: "carry-ok" }                              // the page that hosts the preview can take the Mochi out of the island: dragging it out is allowed (Settings never sends this)
  | { tag: typeof PREVIEW_TAG; type: "carry-state"; over?: boolean; end?: "screen" | "island" }   // the page's answer to a drag: `over` = held above the island, `end` = let go (same as CarryState in mascot/carry.ts)
  | { tag: typeof PREVIEW_TAG; type: "carry-away"; away: boolean }           // heartbeat from the page while the Mochi is out of the island (same as the mascot-away event)
  | { tag: typeof PREVIEW_TAG; type: "mouse"; x: number; y: number };        // the page's cursor in the preview's own window coordinates (far away = off the page): the Mochi's eyes follow it (website only)

export type PreviewEvent =
  | { tag: typeof PREVIEW_TAG; type: "ready" }
  | { tag: typeof PREVIEW_TAG; type: "size"; w: number; h: number }
  // The Mochi was pulled out of the Mochi tab. Positions are the cursor in the preview's own window coordinates (the page converts them).
  | { tag: typeof PREVIEW_TAG; type: "carry-start"; shape: string; x: number; y: number; gx: number; gy: number; body: number }
  | { tag: typeof PREVIEW_TAG; type: "carry-move"; x: number; y: number }
  | { tag: typeof PREVIEW_TAG; type: "carry-end"; x: number; y: number };

export const isPreviewMsg = (d: unknown): d is PreviewCommand | PreviewEvent =>
  !!d && typeof d === "object" && (d as { tag?: unknown }).tag === PREVIEW_TAG;

/** True inside the island preview of Settings (previewShim.ts sets the flag first thing). The Mochi there looks straight at you
 *  instead of following a cursor that belongs to another window. */
export const inIslandPreview = (): boolean =>
  typeof window !== "undefined" && (window as unknown as { __LYRA_PREVIEW__?: boolean }).__LYRA_PREVIEW__ === true;

/** Where the page's cursor is, in the preview's own window coordinates. Only the website sends it ("mouse" command); until then it stays
 *  far away and the Mochi looks straight at you, as in Settings. */
export const previewPointer = { x: -99999, y: -99999, on: false };

/** The message without its tag (Omit on a union loses the members' own fields, so it is spread over each one). */
type Body<T> = T extends unknown ? Omit<T, "tag"> : never;
export type PreviewCommandBody = Body<PreviewCommand>;
export type PreviewEventBody = Body<PreviewEvent>;
