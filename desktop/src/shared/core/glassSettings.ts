// The Glass look = liquid-glass-react with FIXED values (GLASS-FIXED, 2026-12-07): the user tuned them in a test app and wants exactly these,
// so there is no Settings page for them any more. Two sets: the small pill and the expanded island (card).
// Nothing here touches the DOM.

export type GlassMode = "standard" | "polar" | "prominent" | "shader";

export interface GlassSettings {
  mode: GlassMode;
  displacementScale: number;
  blurAmount: number;
  saturation: number;
  aberrationIntensity: number;
  elasticity: number;
  cornerRadius: number;
  overLight: boolean;
}

/** The small pill (the "button" of the test app). */
export const GLASS_PILL: GlassSettings = {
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
export const GLASS_EXPANDED: GlassSettings = {
  mode: "standard",
  displacementScale: 21,
  blurAmount: 0,
  saturation: 100,
  aberrationIntensity: 5,
  elasticity: 0.41,
  cornerRadius: 54,
  overLight: false,
};
