// Music tab colours, derived from the cover's average colour.
//
// Input is the "r,g,b" string that `artColor()` (pulse.ts) already returns: this file does NOT read images, it only
// turns that one colour into a set of CSS variables. No DOM and no imports, so it can be tested with plain node.
//
// Dark mode, always: the cover's MAIN colour (coverPalette.ts picks it: the most common vivid hue, not an average that
// a white background washes out) becomes a deep, rich background. A red cover gives deep reds, a blue one deep blues; a
// black-and-white cover stays neutral dark grey. Lightness is kept low on purpose (the gradient stops sit around 25% and
// 8%, the glow around 50% but weak); the cover's hue and saturation are what you see.
//
// Readability rule: the tab always shows white text on the gradient, so the gradient stops are also darkened (towards
// black, keeping the hue) until white text on them reaches a minimum WCAG contrast, even for a bright yellow cover. The
// glow's strength is capped so that its brightest point still keeps white text legible.

export type RGB = [number, number, number];

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [255, 255, 255];

/** White text on the gradient start / end must reach at least this contrast (WCAG: 4.5 = normal text AA). */
export const MIN_CONTRAST_BG_A = 7;
export const MIN_CONTRAST_BG_B = 10;
/** The brightest point of the glow (glow colour at full strength over the gradient start). */
export const MIN_CONTRAST_GLOW = 5.5;
/** Opacity of the not-yet-sung part of the current lyric line (white-ish text). Checked: with 0.66 it keeps >= 3:1
 *  contrast, even on the brightest point of the glow of the brightest covers (see the contrast tests). */
export const UNSUNG_ALPHA = 0.66;

const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

export function parseRgb(s: string | null | undefined): RGB | null {
  if (!s) return null;
  const p = s.split(",").map((x) => Number(x.trim()));
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return null;
  return [clamp255(p[0]), clamp255(p[1]), clamp255(p[2])];
}

/** RGB 0..255 → [hue 0..360, saturation 0..1, lightness 0..1] (HSL). */
export function rgbToHsl(c: RGB): [number, number, number] {
  const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const l = (mx + mn) / 2;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, Math.min(1, s), l];
}

/** HSL → RGB 0..255. */
export function hslToRgb(h: number, s: number, l: number): RGB {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [clamp255((r + m) * 255), clamp255((g + m) * 255), clamp255((b + m) * 255)];
}

export const mix = (a: RGB, b: RGB, t: number): RGB => [
  clamp255(a[0] + (b[0] - a[0]) * t),
  clamp255(a[1] + (b[1] - a[1]) * t),
  clamp255(a[2] + (b[2] - a[2]) * t),
];

const str = (c: RGB) => `${c[0]},${c[1]},${c[2]}`;

/** WCAG relative luminance, 0..1. */
export function luminance(c: RGB): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}

/** WCAG contrast ratio between two colours, 1..21. */
export function contrast(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const contrastWithWhite = (c: RGB) => contrast(WHITE, c);

/** Darkens `c` towards black, in small steps, until white text on it reaches `min` contrast. */
export function darkenUntil(c: RGB, min: number): RGB {
  for (let t = 0; t <= 1.0001; t += 0.03) {
    const o = mix(c, BLACK, t);
    if (contrastWithWhite(o) >= min) return o;
  }
  return BLACK;
}

export interface CoverTheme {
  /** Custom properties for the music view root (the "--cv-*" set). */
  vars: Record<string, string>;
  /** Same colours as plain "r,g,b" strings, for the per-layer copies the cross-fade needs. */
  bgA: string;
  bgB: string;
  glow: string;
  glowA: string;
  glowA2: string;
}

/** Builds the theme for a cover colour, or null when there is no usable colour (caller falls back to the island theme). */
/** `blackBase` (phase 3, musicTheme.ts passes MUSIC_WAVE_ON): bgA / bgB come out pure black, the wave carries the colour. */
export function buildCoverTheme(rgb: string | null | undefined, blackBase = false): CoverTheme | null {
  const base = parseRgb(rgb);
  if (!base) return null;

  // Dark-first: keep the cover's hue, make it rich, and put the lightness low. (A near-grey cover stays grey.)
  const [hue, s0] = rgbToHsl(base);
  const chromatic = s0 >= 0.12;
  const sat = chromatic ? Math.max(0.6, Math.min(0.92, s0)) : s0 * 0.5;

  const light = hslToRgb(hue, Math.min(1, sat + 0.05), 0.52);       // the glow colour: vivid, not pale
  const dark = hslToRgb(hue, sat, 0.12);
  const hi = mix(hslToRgb(hue, sat, 0.62), WHITE, 0.72);            // highlighted lyric text, progress, active buttons

  const bgA = darkenUntil(hslToRgb(hue, sat, 0.25), MIN_CONTRAST_BG_A);
  const bgB = darkenUntil(hslToRgb(hue, sat * 0.9, 0.085), MIN_CONTRAST_BG_B);

  // Glow: as strong as it can be while white text still reads on its brightest point.
  let a = 0.5;
  while (a > 0 && contrastWithWhite(mix(bgA, light, a)) < MIN_CONTRAST_GLOW) a -= 0.02;
  a = Math.max(0, Math.round(a * 100) / 100);
  const a2 = Math.round(a * 55) / 100;

  // Music upgrade phase 3 (flippy 2026-11-27): the cover's colour no longer paints a gradient base; every surface that reads bgA / bgB (small pill,
  // small islands, small player card, open tabs, music tint) gets pure black and the wave (musicWave.ts) carries the colour. glow / hi / light stay.
  const bgOut: RGB = blackBase ? [0, 0, 0] : bgA;
  const bgOutB: RGB = blackBase ? [0, 0, 0] : bgB;
  const t: CoverTheme = {
    vars: {
      "--cv-rgb": str(base),
      "--cv-light-rgb": str(light),
      "--cv-dark-rgb": str(dark),
      "--cv-hi-rgb": str(hi),
      "--cv-bg-a": str(bgOut),
      "--cv-bg-b": str(bgOutB),
      "--cv-glow-rgb": str(light),
      "--cv-glow-a": String(a),
    },
    bgA: str(bgOut),
    bgB: str(bgOutB),
    glow: str(light),
    glowA: String(a),
    glowA2: String(a2),
  };
  return t;
}
