// The cover's MAIN colour for the Music tab (dark-mode look, see coverTheme.ts).
//
// The old way was an average of every pixel. A cover with a white background and a pink head averaged to a dusty,
// pale rose; a red cover with a bit of white became a washed-out red. Here we look for the most common VIVID hue
// instead: white / grey / near-black pixels are ignored, the rest vote for their hue (more chroma = a louder vote),
// and the winner is the colour the player is built from. A cover with no vivid colour at all (black and white)
// returns null: the caller keeps a neutral dark theme.
//
// `dominantVivid()` is pure (no DOM), so coverBlur.ts can reuse it on its own tiny grid.

import { hslToRgb, rgbToHsl, type RGB } from "./coverTheme";
import { topColoursOf } from "./waveColours";   // flippy 2026-11-27 (Music upgrade phase 3)

export interface Vivid {
  /** Degrees, 0..360. */
  hue: number;
  /** HSL saturation of the winning pixels, 0..1. */
  sat: number;
}

const BINS = 24;                    // 15 degrees each; the winner also takes its two neighbours

/** The dominant vivid hue of RGBA pixel data, or null when the picture has (almost) no vivid colour. */
export function dominantVivid(d: ArrayLike<number>): Vivid | null {
  const w = new Array<number>(BINS).fill(0);
  const sx = new Array<number>(BINS).fill(0);
  const sy = new Array<number>(BINS).fill(0);
  const ss = new Array<number>(BINS).fill(0);
  let count = 0, total = 0;
  for (let i = 0; i + 3 < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    count++;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    const [h, s, l] = rgbToHsl([r, g, b]);
    if (chroma < 0.14 || l < 0.12 || l > 0.9) continue;                  // grey, near-black, near-white: no vote
    const wt = Math.pow(chroma, 1.5) * (1 - Math.pow(Math.abs(2 * l - 1), 2));
    const bin = Math.floor((h / 360) * BINS) % BINS;
    const rad = (h * Math.PI) / 180;
    w[bin] += wt; sx[bin] += Math.cos(rad) * wt; sy[bin] += Math.sin(rad) * wt; ss[bin] += s * wt;
    total += wt;
  }
  if (!count || total < count * 0.02) return null;                       // under ~4% vivid pixels: effectively grey
  let best = 0, bestW = -1;
  for (let b = 0; b < BINS; b++) {
    const sw = w[b] + 0.6 * (w[(b + BINS - 1) % BINS] + w[(b + 1) % BINS]);
    if (sw > bestW) { bestW = sw; best = b; }
  }
  let X = 0, Y = 0, S = 0, W = 0;
  for (const b of [(best + BINS - 1) % BINS, best, (best + 1) % BINS]) { X += sx[b]; Y += sy[b]; S += ss[b]; W += w[b]; }
  if (W <= 0) return null;
  let hue = (Math.atan2(Y, X) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return { hue, sat: S / W };
}

/** Smallest distance between two hues, degrees 0..180. */
export const hueDistance = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * The cover's main colour as "r,g,b" (a clear, saturated mid-tone of the winning hue; coverTheme.ts darkens it), or
 * null when the image can't be read or has no vivid colour (the caller then uses the plain average, which is grey).
 */
export function artVivid(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    const done = (v: string | null) => { img.onload = img.onerror = null; resolve(v); };
    img.onerror = () => done(null);
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 32;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return done(null);
        g.drawImage(img, 0, 0, 32, 32);
        const v = dominantVivid(g.getImageData(0, 0, 32, 32).data);
        if (!v) return done(null);
        const [r, gg, b] = hslToRgb(v.hue, Math.max(0.6, Math.min(0.95, v.sat)), 0.5);
        done(`${r},${gg},${b}`);
      } catch { done(null); }
    };
    img.src = url;
  });
}

/**
 * Dark-mode regrade of a small RGBA picture, in place (used by coverBlur.ts on its 28x28 grid): the cover's main colour
 * is kept (white / grey parts melt into it, other colours stay but quieter) and the lightness is squeezed into about
 * 9%..43%, so whatever the cover looks like, the moving layers cannot turn the player pale.
 */
export function darkRegrade(d: Uint8ClampedArray): void {
  const dom = dominantVivid(d);                      // the cover's main colour, read before the pixels change
  const hsl: [number, number, number][] = [];
  const lums: number[] = [];
  for (let i = 0; i + 3 < d.length; i += 4) {
    const v = rgbToHsl([d[i], d[i + 1], d[i + 2]] as RGB);
    hsl.push(v);
    lums.push(v[2]);
  }
  const sorted = lums.slice().sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.04)], hi = sorted[Math.floor(sorted.length * 0.96)];
  const span = Math.max(0.25, hi - lo);
  for (let k = 0, i = 0; i + 3 < d.length; i += 4, k++) {
    const [h, s, l] = hsl[k];
    const chroma = (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 255;
    const norm = Math.max(0, Math.min(1, (l - lo) / span));
    let L = 0.09 + 0.34 * norm;
    let H = h, S = s;
    if (dom) {
      if (chroma < 0.12 || s < 0.16) {               // white, grey, black: melt into the main colour
        H = dom.hue;
        S = Math.max(0.55, Math.min(0.9, dom.sat)) * 0.9;
      } else if (hueDistance(h, dom.hue) <= 40) {    // the main colour (and its neighbours): rich
        S = Math.max(0.55, Math.min(0.95, s * 1.2));
      } else {                                       // another colour on the cover: stays, quieter, so the main one leads
        S = Math.max(0.4, Math.min(0.85, s));
        L *= 0.85;
      }
    } else {
      S = Math.min(s, 0.12);                         // a black-and-white cover stays neutral
    }
    const [r, g, b] = hslToRgb(H, S, L);
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
}

/**
 * The cover's `n` wave colours as "r,g,b" strings (musicWave.ts; the picking itself is the pure topColoursOf() in waveColours.ts).
 * Cached per cover. Never rejects: an unreadable cover (null) is NOT cached, so a later retry can still work; a grey cover gives
 * a soft white-grey wave.
 */
const topCache = new Map<string, string[]>();
export function topColours(url: string, n = 4): Promise<string[] | null> {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const key = `${n}|${url}`;
    const hit = topCache.get(key);
    if (hit) return resolve(hit);
    const img = new Image();
    img.crossOrigin = "anonymous";
    const done = (v: string[] | null) => { img.onload = img.onerror = null; resolve(v); };
    img.onerror = () => done(null);
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 32;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return done(null);
        g.drawImage(img, 0, 0, 32, 32);
        const cols = topColoursOf(g.getImageData(0, 0, 32, 32).data, n).map(([r, gg, b]) => `${r},${gg},${b}`);
        topCache.set(key, cols);
        while (topCache.size > 32) { const k = topCache.keys().next().value; if (k === undefined) break; topCache.delete(k); }
        done(cols);
      } catch { done(null); }
    };
    img.src = url;
  });
}