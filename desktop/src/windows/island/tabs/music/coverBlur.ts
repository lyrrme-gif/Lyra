// A soft, melted copy of the cover for the Music tab background ("aurora"), regraded to DARK MODE: the cover's main colour
// is kept (white / grey parts melt into it, other colours stay but quieter) and the lightness is squeezed into a deep
// range, so the moving layers can never turn the player pale, whatever the cover looks like.
//
// The blur is NOT a CSS filter (this app is GPU heavy and eco.css strips filters): the cover is shrunk to a tiny
// square once, saturated a little, and blown back up to 160 px with smoothing, which gives the same soft colour
// field for free. The browser then stretches that small picture over the island, so it costs one 160x160 texture
// per song. Cached per cover (like musicTheme.ts), a null answer (unreadable image) is cached too.

import { coverKey } from "./musicTheme";
import { darkRegrade } from "./coverPalette";

const TINY = 28;       // the colour grid the cover is reduced to
const OUT = 160;       // the smoothed picture handed to CSS
const MAX_ENTRIES = 32;

const done = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

function remember(key: string, v: string | null) {
  done.delete(key);
  done.set(key, v);
  while (done.size > MAX_ENTRIES) {
    const oldest = done.keys().next().value;
    if (oldest === undefined) break;
    done.delete(oldest);
  }
}

/** The soft picture if this cover was already processed (null = could not be made), undefined = not yet. */
export function cachedSoft(url: string): string | null | undefined {
  return done.get(coverKey(url));
}

function make(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.crossOrigin = "anonymous";   // same as artColor(): without it a web cover taints the canvas and nothing can be read
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        if (!side) { resolve(null); return; }
        const sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
        // Two steps (big -> 96 -> TINY) so the reduction averages instead of skipping pixels.
        const mid = document.createElement("canvas"); mid.width = mid.height = 96;
        const mc = mid.getContext("2d")!;
        mc.imageSmoothingQuality = "high";
        mc.drawImage(img, sx, sy, side, side, 0, 0, 96, 96);
        const tiny = document.createElement("canvas"); tiny.width = tiny.height = TINY;
        const tc = tiny.getContext("2d")!;
        tc.imageSmoothingQuality = "high";
        tc.drawImage(mid, 0, 0, TINY, TINY);
        // Dark-mode regrade of the 28x28 grid (coverPalette.ts): the lightest patch of the cover becomes a rich mid-dark tone
        // and the darkest a near-black of the same hue, so the layers still show light moving across each other, but only
        // inside a deep range (about 9%..43% lightness).
        const px = tc.getImageData(0, 0, TINY, TINY);
        darkRegrade(px.data);
        tc.putImageData(px, 0, 0);
        const out = document.createElement("canvas"); out.width = out.height = OUT;
        const oc = out.getContext("2d")!;
        oc.imageSmoothingEnabled = true;
        oc.imageSmoothingQuality = "high";
        oc.drawImage(tiny, 0, 0, OUT, OUT);
        resolve(out.toDataURL("image/jpeg", 0.82));
      } catch {
        resolve(null);   // tainted / unreadable image: the plain gradient stays
      }
    };
    img.src = url;
  });
}

/** The soft picture for a cover (cached). Never rejects; null = no aurora, plain gradient. */
export function softCover(url: string | null | undefined): Promise<string | null> {
  if (!url) return Promise.resolve(null);
  const key = coverKey(url);
  if (done.has(key)) return Promise.resolve(done.get(key) ?? null);
  let p = pending.get(key);
  if (!p) {
    p = make(url).then((v) => { remember(key, v); pending.delete(key); return v; });
    pending.set(key, p);
  }
  return p;
}
