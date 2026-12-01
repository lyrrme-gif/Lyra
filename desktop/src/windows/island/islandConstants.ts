/** Shared island layout constants. */
import { TAB_SIZES } from "./tabs/tabSizes";
export const ATTACHED_ROOM = 10;
/** Tabs that get ATTACHED_ROOM extra height in the attached position (keep in sync with style.css). Built from the tabs' own configs: `attachedRoom: true` in tabs/<tab>/<tab>Config.ts. */
export const ATTACHED_ROOM_VIEWS = new Set<string>(
  Object.entries(TAB_SIZES).filter(([, t]) => t.attachedRoom).map(([view]) => view),
);

/** A slot of the secondary (side) pills next to the island. */
export interface SecSlot { el: HTMLElement; id: string | null; shown: boolean; w: number; key: string }

/** true = the red pill shows a live m:ss clock (h:mm:ss past an hour) instead of the static word "REC".
 *  The clock only touches one text node once a second. Set false to go back to the fully static pill if recording ever hurts fps. */
export const LIVE_REC_CLOCK = true;
export function fmtClock(secs: number): string {
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** How long the volume / brightness HUD stays up (ms). */
export const VOLUME_HUD_MS = 1600;

/** The game-mode pill (gameHud.ts): width of the notch while a game runs, before the Mochi's slot is added; it is also slimmer than the resting notch. */
export const GAME_HUD_W = 340;     // Mochi + FPS / CPU / GPU / RAM
export const GAME_HUD_H = 36;
/** The Discord voice pill (discord/discordPill.ts): same slim height, width = Mochi slot not included. */
/** Ceiling of the Discord pill's width (it is sized to its content: discordPill.fitWidth) and the floor below which it never shrinks. */
export const DISCORD_HUD_W = 360;   // was 300: the channel name now stays next to the quick buttons on hover (5 avatars + name + 3 buttons ~350)
export const DISCORD_MIN_W = 110;
export const DISCORD_HUD_H = 36;

/** Toasts: how long one stays, when a queued one is too old to show, and the longest it may wait for the island to be free (ms). */
export const TOAST_MS = 4000;
export const TOAST_STALE_MS = 15_000;
export const TOAST_MAX_WAIT_MS = 60_000;
