// Glass 2 = the OLD Glass look (liquid-glass-react) with FIXED values (the values the user tuned in a test app on 2026-12-07, GLASS-FIXED).
// Two sets: the small pill and the expanded island (card). Brought back on 2026-12-10 (GLASS2-RLG); copy of the old shared/core/glassSettings.ts.
// Nothing here touches the DOM.

export type Glass2Mode = "standard" | "polar" | "prominent" | "shader";

export interface Glass2Settings {
  mode: Glass2Mode;
  displacementScale: number;
  blurAmount: number;
  saturation: number;
  aberrationIntensity: number;
  elasticity: number;
  cornerRadius: number;
  overLight: boolean;
}

/** The small pill (the "button" of the test app). */
export const GLASS2_PILL: Glass2Settings = {
  mode: "standard",
  displacementScale: 21,
  blurAmount: 0,
  saturation: 100,
  aberrationIntensity: 4.9,
  elasticity: 0.7,
  cornerRadius: 54,
  overLight: false,
};

/** The expanded island (the "card" of the test app). */
export const GLASS2_EXPANDED: Glass2Settings = {
  mode: "standard",
  displacementScale: 21,
  blurAmount: 0,
  saturation: 100,
  aberrationIntensity: 5,
  elasticity: 0.41,
  cornerRadius: 54,
  overLight: false,
};

/** GLASS2-BEND: transparent margin (css px, each side) around the island that canvas.lg-cap and the layer's clip leave free, so the glass edge can bend outward toward the cursor. */
export const GLASS2_BEND_MARGIN = 40;
