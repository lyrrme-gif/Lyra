// Album-art click effects, shared by the three covers (full Music tab, peek card, compact pill).
//
//  - flipArt(el): the cover turns to the LEFT until it is edge-on and comes back, like a coin (transform only).
//  - switchMusicTheme(art, coverUrl, apply): runs `apply` (the code that toggles album colours <-> island theme) inside a
//    View Transition, so the new colours spread out as a circle from the cover over the old look: the "island" colour
//    wipe. Without View Transitions (or in Eco mode) `apply` just runs and nothing animates but the flip.
//
// Cost: the flip is one short compositor animation. The wipe freezes the page for ~0.6 s (snapshot), so Eco skips it.

import "./musicSwitchFx.css";
import { isEco } from "../../../../shared/core/eco";
import { themeForCover } from "./musicTheme";
import { softCover } from "./coverBlur";

const FLIP_MS = 560;
const WIPE_MS = 1050;   // THEME-SWITCH-SLOWER: was 660 (the CSS wipe is 1 s now, musicSwitchFx.css)
const PREFETCH_MS = 250;
let busyUntil = 0;

/** True while a colour switch started by a cover click is playing (island.ts skips its own brightness pulse then). */
export const themeSwitchBusy = (): boolean => performance.now() < busyUntil;

/** The cover turns left until edge-on, then comes back showing the same face (no mirrored picture). */
export function flipArt(el: HTMLElement): void {
  if (typeof el.animate !== "function") return;
  const p = "perspective(240px)";
  el.style.willChange = "transform";   // SNAP-ALL: keep the layer after the flip ends (no 1 device px re-snap of the cover)
  el.animate(
    [
      { transform: `${p} rotateY(0deg) scale(1)`, easing: "cubic-bezier(.5,0,.9,.6)" },
      { transform: `${p} rotateY(-90deg) scale(.9)`, offset: 0.5 },
      { transform: `${p} rotateY(90deg) scale(.9)`, offset: 0.5, easing: "cubic-bezier(.2,.7,.3,1.15)" },
      { transform: `${p} rotateY(0deg) scale(1)` },
    ],
    { duration: FLIP_MS },
  );
}

type VtDoc = Document & { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void> } };

/** Warm the cached theme + soft picture first, so the new colours are ready when the transition takes its snapshot. */
function warm(url: string | null): Promise<unknown> {
  if (!url) return Promise.resolve();
  const work = Promise.all([themeForCover(url), softCover(url)]).catch(() => null);
  return Promise.race([work, new Promise((r) => window.setTimeout(r, PREFETCH_MS))]);
}

/**
 * Click on a cover: flip it and spread the new colours from it. `apply` must toggle the theme exactly like before
 * (write the setting, dispatch "lyra:music-theme", repaint); it is called exactly once, in every case.
 * `opts.wipe = false` (the small island pill): no View Transition, the colours switch at once. The page-wide snapshot froze a tiny
 * transparent window for ~0.9 s and left the old colours (and a doubled pill) on screen before the new ones showed.
 */
export function switchMusicTheme(art: HTMLElement, coverUrl: string | null, apply: () => void, opts: { wipe?: boolean } = {}): void {
  flipArt(art);
  const doc = document as VtDoc;
  if (opts.wipe === false || typeof doc.startViewTransition !== "function" || isEco()) { apply(); return; }
  busyUntil = performance.now() + WIPE_MS + PREFETCH_MS + 200;
  const r = art.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const reach = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));
  void warm(coverUrl).then(() => {
    const root = document.documentElement;
    let applied = false;
    const run = () => { if (!applied) { applied = true; apply(); } };
    const clean = () => {
      root.removeAttribute("data-lyra-vt");
      root.style.removeProperty("--vt-x");
      root.style.removeProperty("--vt-y");
      root.style.removeProperty("--vt-r");
    };
    try {
      root.style.setProperty("--vt-x", `${x}px`);
      root.style.setProperty("--vt-y", `${y}px`);
      root.style.setProperty("--vt-r", `${reach}px`);
      root.setAttribute("data-lyra-vt", "1");
      const t = doc.startViewTransition!(run);
      t.finished.then(clean, clean);
    } catch {
      clean();
      run();
    }
  });
}
