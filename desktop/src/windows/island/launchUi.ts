/** App / folder launch card (claude 2026-12-01, APP-LAUNCH-CARD): the tile html + the tint colour taken from the real icon.
 *  The engine (engine/features/apps/launch_card.py) sends kind "app_launch" with title = the NAME ONLY, subtitle = Opening… / Opened / Couldn't open,
 *  app = "folder" for a folder, and the real icon as a PNG data URL (icon_url). island.ts onActivity draws it, styles/appLaunch.css styles it. */
import { activityIconSvg } from "./islandIcons";

/** Name for the card: an older backend still sent "Opening Discord…" / "Discord opened" / "Couldn't open Discord" as the title. */
export function launchName(title: string): string {
  let t = (title || "").trim();
  t = t.replace(/^opening\s+/i, "").replace(/^couldn.t open\s+/i, "").replace(/\s+opened$/i, "").replace(/(\u2026|\.\.\.)$/, "").trim();
  return t || (title || "").trim();
}

const FOLDER_SVG =
  '<svg class="lc-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.2 7.4a2 2 0 0 1 2-2h4l2 2.3h7.6a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2z" fill="currentColor"/></svg>';

/** The icon tile. It does NOT depend on the phase (the phase is data-launch-phase on #volume-hud), so the same html comes back for
 *  Opening… and Opened and the picture is not re-created (no flicker). */
export function launchTileHtml(iconUrl: string | undefined, app: string, title: string): string {
  let inner: string;
  if (iconUrl && iconUrl.startsWith("data:image/")) {
    inner = `<img class="lc-img" src="${iconUrl}" alt="" draggable="false" />`;
  } else if (app === "folder") {
    inner = FOLDER_SVG;
  } else {
    // no icon found: the brand glyph, else a letter tile (the same fallbacks as before)
    inner = activityIconSvg("app_launch", "start", app, title).replace(/width="22" height="22"/, 'class="lc-glyph" width="22" height="22"');
  }
  return `<span class="lc-tile">${inner}</span>`;
}

const tintCache = new Map<string, string | null>();

/** Dominant colour of an icon ("r, g, b"), for the glow and the bar of the card. Looks at the saturated, opaque pixels only;
 *  a grey / white icon gives null (the card then uses plain white). Cached per icon. */
export function launchTint(iconUrl: string | undefined): Promise<string | null> {
  if (!iconUrl || !iconUrl.startsWith("data:image/")) return Promise.resolve(null);
  if (tintCache.has(iconUrl)) return Promise.resolve(tintCache.get(iconUrl) ?? null);
  return new Promise((resolve) => {
    const done = (v: string | null) => { tintCache.set(iconUrl, v); resolve(v); };
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const n = 24;
          const c = document.createElement("canvas");
          c.width = n; c.height = n;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) return done(null);
          ctx.drawImage(img, 0, 0, n, n);
          const d = ctx.getImageData(0, 0, n, n).data;
          let r = 0, g = 0, b = 0, w = 0;
          for (let i = 0; i < d.length; i += 4) {
            const a = d[i + 3] / 255;
            if (a < 0.6) continue;
            const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
            const sat = mx === 0 ? 0 : (mx - mn) / mx;
            const wt = sat * sat * a * (0.35 + mx / 255);   // vivid, lit pixels count most
            if (wt < 0.02) continue;
            r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt;
          }
          if (w < 0.5) return done(null);
          // lift it a little so a dark brand colour (deep blue ...) still glows on the black island
          const lift = (v: number) => Math.min(255, Math.round(v / w * 0.8 + 255 * 0.2));
          done(`${lift(r)}, ${lift(g)}, ${lift(b)}`);
        } catch { done(null); }
      };
      img.onerror = () => done(null);
      img.src = iconUrl;
    } catch { done(null); }
  });
}
