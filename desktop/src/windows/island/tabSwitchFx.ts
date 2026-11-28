/**
 * Lyrr (user: "make the tab switching animation very smooth + clean, be creative, shock me"): the motion of a tab -> tab change.
 *
 *   - ONE flag: `TAB_FX_ON`. false = island.ts falls back to its old plain cross-fade (nothing else changes). `_removed\revert_lyrr_tabfx.ps1` flips it.
 *   - Parts of the tabs (not the whole tab, the shared header stays still: see `tabFadeTargets` in island.ts) glide as a WAVE in the direction of the
 *     dock: the old parts slip out toward the side they came from while softening, the new parts arrive from the other side one after the other,
 *     further parts travelling a bit more (parallax / depth), resolving from a soft blur to crisp with an expo-out ease (no bounce, no overshoot).
 *   - A faint light sweep crosses the island with the motion (overlay in `#island-clip`, pointer-events none, removed after it ends).
 *   - Uses the INDIVIDUAL css props `translate` / `scale` / `filter` (never `transform`): a tab part that centres itself with a transform keeps it.
 *     A part that already uses one of those props in its own css is animated on the others only (opacity always).
 *   - Everything is over in ~0.4 s, close to the island's own resize, and ends on the exact resting values (no snap, no lingering style).
 */

export const TAB_FX_ON = true;

const EASE_OUT = "cubic-bezier(.16,1,.3,1)";   // expo-out: fast start, very long soft landing
const EASE_IN = "cubic-bezier(.4,0,1,1)";

const OUT_MS = 150;
const IN_MS = 270;
const IN_DELAY_MS = 40;
const STEP_MS = 20;
const MAX_STEPS = 5;
const BLUR_MAX_PARTS = 14;   // blur costs a bit per element: skipped when a tab has many parts

type Part = { el: HTMLElement; rank: number; t: boolean; s: boolean; f: boolean };

/** Sort the parts in reading order along the direction of travel and note which individual props are free to animate. */
function prepare(els: HTMLElement[], dir: 1 | -1): Part[] {
  const items = els.map((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      el,
      key: (dir > 0 ? r.left : -r.right) + r.top * 0.35,
      t: ["", "none", "0px"].includes(cs.getPropertyValue("translate")),
      s: ["", "none"].includes(cs.getPropertyValue("scale")),
      f: cs.getPropertyValue("filter") === "none",
    };
  });
  items.sort((a, b) => a.key - b.key);
  return items.map((it, i) => ({ el: it.el, rank: i, t: it.t, s: it.s, f: it.f }));
}

function frame(p: Part, o: { x: number; scale: number; blur: number; opacity: number }, blurOn: boolean): Keyframe {
  const k: Keyframe = { opacity: o.opacity };
  if (p.t) k.translate = `${o.x}px 0px`;
  // Lag fix (user: "a bit laggy"): blur + scale re-rasterise the text every frame, so only opacity + translate (compositor-only) are animated now.
  void blurOn; void o.scale; void o.blur;
  return k;
}

function sweep(host: HTMLElement | null, dir: 1 | -1) {
  if (!host || typeof host.animate !== "function") return;
  host.querySelectorAll(":scope > .tab-sweep").forEach((n) => n.remove());
  const w = host.clientWidth;
  if (w < 80) return;
  const wrap = document.createElement("div");
  wrap.className = "tab-sweep";
  wrap.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;border-radius:inherit;z-index:60;";
  const band = document.createElement("div");
  const bw = Math.round(w * 0.62);
  band.style.cssText =
    `position:absolute;top:-12%;bottom:-12%;left:0;width:${bw}px;will-change:transform,opacity;opacity:0;` +
    "background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.035) 26%,rgba(255,255,255,.15) 50%,rgba(255,255,255,.035) 74%,rgba(255,255,255,0) 100%);";
  wrap.appendChild(band);
  host.appendChild(wrap);
  const from = dir > 0 ? -bw : w;
  const to = dir > 0 ? w : -bw;
  const a = band.animate(
    [
      { transform: `translate3d(${from}px,0,0) skewX(${-14 * dir}deg)`, opacity: 0 },
      { opacity: 1, offset: 0.22 },
      { opacity: 1, offset: 0.6 },
      { transform: `translate3d(${to}px,0,0) skewX(${-14 * dir}deg)`, opacity: 0 },
    ],
    { duration: 640, delay: 20, easing: "cubic-bezier(.45,.05,.2,1)", fill: "both" },
  );
  const done = () => wrap.remove();
  a.onfinish = done;
  a.oncancel = done;
  window.setTimeout(done, 1000);   // failsafe
}

/**
 * Play the tab change. `outgoing` / `incoming` = the parts to move (island.ts `tabFadeTargets`), `dir` = +1 moving right along the dock, -1 back.
 * The animations are plain script animations: island.ts `cancelTabFades` already cancels them on a quick next switch.
 */
export function playTabSwitch(o: { outgoing: HTMLElement[]; incoming: HTMLElement[]; dir: 1 | -1; host: HTMLElement | null }) {
  const { dir } = o;
  const out = prepare(o.outgoing, dir);
  const inn = prepare(o.incoming, dir);

  const blurOut = out.length <= BLUR_MAX_PARTS;
  for (const p of out) {
    const far = Math.min(p.rank, 6);   // later parts leave a little further
    p.el.animate?.(
      [
        frame(p, { x: 0, scale: 1, blur: 0, opacity: 1 }, blurOut),
        { ...frame(p, { x: -dir * (16 + far * 2), scale: 0.985, blur: 4, opacity: 0 }, blurOut), offset: 1 },
      ],
      { duration: OUT_MS, easing: EASE_IN, fill: "both" },
    );
  }

  const blurIn = inn.length <= BLUR_MAX_PARTS;
  for (const p of inn) {
    const step = Math.min(p.rank, MAX_STEPS);
    const x = dir * (22 + step * 3);   // parallax: later parts travel further and land last
    const start = frame(p, { x, scale: 0.965, blur: 5, opacity: 0 }, blurIn);
    const rest = frame(p, { x: 0, scale: 1, blur: 0, opacity: 1 }, blurIn);
    p.el.animate?.(
      [start, { opacity: 1, offset: 0.4 }, rest],
      { duration: IN_MS, delay: IN_DELAY_MS + step * STEP_MS, easing: EASE_OUT, fill: "backwards" },
    );
  }

  // Light sweep removed on the user's request (function `sweep` kept above, unused).
  void sweep;
}
