// edgeLook.ts: turns the Edge docks settings (settings.ts, section "edge") into plain numbers. BOTH the real docks (edgedock.ts) and the preview in the settings window (edgePreview.ts) read their numbers from here, so the preview always shows what the real dock will do.

// Bring in the store, to read the current value of a setting.
import { getSetting } from "./settingsStore";

// The button size (pixels) for each "Button size" choice.
export const BUTTON_PX: Record<string, number> = { small: 28, medium: 34, large: 42 };
// The corner radius (pixels) of the dock's round side for each "Corners" choice.
export const RADIUS_PX: Record<string, number> = { sharp: 6, soft: 18, pill: 28 };
// The slide time (milliseconds) for each "Slide speed" choice.
export const SPEED_MS: Record<string, number> = { fast: 200, normal: 400, slow: 700 };
// How close to the screen edge (pixels) the cursor must be, for each "Edge touch zone" choice.
export const ZONE_PX: Record<string, number> = { thin: 2, normal: 6, wide: 12 };
// The width (pixels) of a dock that shows its names all the time.
export const NAMES_WIDTH = 150;
// The space (pixels) between the dock and the top / bottom of the screen when it is moved to the very top or bottom.
export const SCREEN_GAP = 8;
// The space (pixels) around and between the parts inside a dock: left / right padding, top / bottom padding, gap between rows and parts.
export const PAD_X = 6;
export const PAD_Y = 8;
export const ROW_GAP = 6;

// Everything the docks need from the settings, read at one moment.
export type EdgeLook = {
  // Button size in pixels.
  button: number;
  // Corner radius in pixels.
  radius: number;
  // Slide time in milliseconds.
  speed: number;
  // Touch zone in pixels.
  zone: number;
  // True = the cursor may touch the edge anywhere (not only at the dock's height).
  wholeEdge: boolean;
  // True = names are always shown next to the buttons.
  names: boolean;
  // The dock's background strength, 0.3 to 1.
  alpha: number;
  // Wait before a dock comes out (ms) and stay after the cursor left (ms).
  dwell: number;
  hide: number;
  // True = a file dragged toward the edge brings the dock out.
  dragShow: boolean;
  // True = the dock slides away after a button was used.
  closeAfter: boolean;
};

// Read a number setting and keep it inside its limits (the store already does, this is a second safety for a missing value).
function num(id: string, fallback: number, min: number, max: number): number {
  // The raw value.
  const value = Number(getSetting(id));
  // Not a real number: the fallback.
  if (!Number.isFinite(value)) return fallback;
  // Inside the limits.
  return Math.min(max, Math.max(min, value));
}

// Read all the look settings now.
export function readLook(): EdgeLook {
  // Hand back one object with everything, using the tables above (an unknown word falls back to the middle choice).
  return {
    button: BUTTON_PX[String(getSetting("edgeSize"))] ?? BUTTON_PX.medium,
    radius: RADIUS_PX[String(getSetting("edgeRound"))] ?? RADIUS_PX.soft,
    speed: SPEED_MS[String(getSetting("edgeSpeed"))] ?? SPEED_MS.normal,
    zone: ZONE_PX[String(getSetting("edgeZone"))] ?? ZONE_PX.thin,
    wholeEdge: getSetting("edgeBand") === "edge",
    names: getSetting("edgeNames") === "always",
    alpha: num("edgeOpacity", 100, 30, 100) / 100,
    dwell: num("edgeDwell", 250, 0, 1500),
    hide: num("edgeHide", 500, 100, 3000),
    dragShow: getSetting("edgeDragShow") !== "off",
    closeAfter: getSetting("edgeCloseAfter") !== "off",
  };
}

// The width of a dock: as wide as a button plus the side padding, or the names width when names are always shown.
export function dockWidth(look: EdgeLook): number {
  // Names always: wide. Otherwise: just the buttons.
  return look.names ? NAMES_WIDTH : look.button + PAD_X * 2;
}

// The height of a dock with this many buttons (used by the preview; the real dock measures itself). Buttons, the gaps between them, the padding.
export function dockHeight(look: EdgeLook, items: number): number {
  return Math.max(0, items * look.button + (items - 1) * ROW_GAP) + PAD_Y * 2;
}

// Where the top of a dock is (pixels from the top of the screen) for a position in percent: 0 = at the top, 50 = in the middle, 100 = at the bottom. It never leaves the screen.
export function dockTop(percent: number, screenHeight: number, height: number): number {
  // The free space the dock can move in.
  const free = Math.max(0, screenHeight - height - SCREEN_GAP * 2);
  // The top: the gap plus the chosen part of the free space.
  return Math.round(SCREEN_GAP + (free * Math.min(100, Math.max(0, percent))) / 100);
}
