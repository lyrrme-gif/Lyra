// The 3-4 colours of a cover that the Music background wave (musicWave.ts) is drawn in.
//
// Pure (no DOM, no imports, so `node --test` can run it): RGBA pixels in, `n` "r,g,b" triples out.
// Hues are picked from the vivid pixels only (grey / near-black / near-white do not vote), the loudest hue first, every next
// colour at least MIN_GAP degrees away from the ones already taken. Lightness is held to 35-60% so a ribbon is visible on
// black and white lyrics stay readable. A cover with fewer distinct hues than `n` gets shifted copies of its own hues
// (never a random colour); a grey / black-and-white cover gets a soft white-grey wave (GREY_WAVE). It never throws.

export type Rgb = [number, number, number];

/** Soft white-grey, used when the cover has no vivid colour at all. */
export const GREY_WAVE: Rgb[] = [[175, 178, 188], [118, 121, 132], [208, 210, 218], [150, 153, 163]];

const BINS = 24;            // 15 degrees each
const MIN_GAP = 40;         // degrees between two picked hues
const L_MIN = 0.35, L_MAX = 0.6;
const S_MIN = 0.55, S_MAX = 0.95;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const hueDist = (a: number, b: number): number => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

interface Pick { hue: number; sat: number; light: number }

/** `n` colours (always exactly `n`, n >= 1) for RGBA pixel data. Most important hue first. */
export function topColoursOf(d: ArrayLike<number> | null | undefined, n = 4): Rgb[] {
  const want = Math.max(1, Math.floor(n));
  const grey = (): Rgb[] => Array.from({ length: want }, (_, i) => [...GREY_WAVE[i % GREY_WAVE.length]] as Rgb);
  if (!d || d.length < 4) return grey();

  const w = new Array<number>(BINS).fill(0), sx = new Array<number>(BINS).fill(0), sy = new Array<number>(BINS).fill(0);
  const ss = new Array<number>(BINS).fill(0), sl = new Array<number>(BINS).fill(0);
  let count = 0, total = 0;
  for (let i = 0; i + 3 < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    count++;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    const [h, s, l] = rgbToHsl(r, g, b);
    if (chroma < 0.14 || l < 0.12 || l > 0.9) continue;
    const wt = Math.pow(chroma, 1.5) * (1 - Math.pow(Math.abs(2 * l - 1), 2));
    if (wt <= 0) continue;
    const bin = Math.floor((h / 360) * BINS) % BINS, rad = (h * Math.PI) / 180;
    w[bin] += wt; sx[bin] += Math.cos(rad) * wt; sy[bin] += Math.sin(rad) * wt; ss[bin] += s * wt; sl[bin] += l * wt;
    total += wt;
  }
  if (!count || total < count * 0.02) return grey();      // under ~4% vivid pixels: effectively grey

  const smooth = (b: number): number => w[b] + 0.6 * (w[(b + BINS - 1) % BINS] + w[(b + 1) % BINS]);
  const picks: Pick[] = [];
  const minScore = total * 0.04;
  while (picks.length < want) {
    let best = -1, bestScore = minScore;
    for (let b = 0; b < BINS; b++) {
      const centre = (b + 0.5) * (360 / BINS);
      if (picks.some((p) => hueDist(p.hue, centre) < MIN_GAP)) continue;
      const sc = smooth(b);
      if (sc > bestScore) { bestScore = sc; best = b; }
    }
    if (best < 0) break;
    let X = 0, Y = 0, S = 0, L = 0, W = 0;
    for (const b of [(best + BINS - 1) % BINS, best, (best + 1) % BINS]) { X += sx[b]; Y += sy[b]; S += ss[b]; L += sl[b]; W += w[b]; }
    if (W <= 0) break;
    let hue = (Math.atan2(Y, X) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    picks.push({ hue, sat: clamp(S / W, S_MIN, S_MAX), light: clamp(L / W, L_MIN, L_MAX) });
  }
  if (!picks.length) return grey();

  // Fewer distinct hues than asked: shifted, lighter / darker copies of the hues we have (round robin).
  const base = picks.length;
  for (let k = 0; picks.length < want; k++) {
    const src = picks[k % base];
    const round = Math.floor(k / base) + 1;
    const dir = round % 2 === 1 ? 1 : -1;
    picks.push({
      hue: (src.hue + dir * 22 * Math.ceil(round / 2) + 360) % 360,
      sat: src.sat,
      light: clamp(src.light + (k % 2 === 0 ? 0.08 : -0.06), L_MIN, L_MAX),
    });
  }
  return picks.slice(0, want).map((p) => hslToRgb(p.hue, p.sat, p.light));
}
