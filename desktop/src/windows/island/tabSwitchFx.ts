/**
 * Lyrr (user: "make the tab switching animation very smooth + clean, be creative, shock me"): the motion of a tab -> tab change.
 * claude 2026-12-06 (TAB-SWITCH-WOW, user frames Music <-> Mochi: "look at the transition, make it better, impress me"): choreography rewritten.
 * The previous version is kept in `_removed\tabSwitchFx_before_wow_2026-12-06.ts`.
 *
 *   - ONE flag: `TAB_FX_ON`. false = island.ts falls back to its old plain cross-fade (nothing else changes). `_removed\revert_lyrr_tabfx.ps1` flips it.
 *   - NO GHOSTING. The old version let the old parts leave with a slow-start ease (still ~opaque after 60 ms) while the new ones reached full opacity
 *     at ~150 ms, so for 100 ms both tabs were drawn on top of each other (the user's frames). Now the old parts drop out FAST (ease-out, 110 ms) and
 *     the new ones only start after that beat, so two tabs are never both readable.
 *   - The new parts rise from the BOTTOM (user: "all the same, from the bottom", never from the left / right): the part nearest to the chosen tab
 *     (the dock button when it is on screen, else the bottom centre of the island) lands first, the others follow in a ripple by distance. Each part
 *     travels 26-50 px upward (parallax: later parts travel further) on a damped-SPRING ease (css `linear()`), so it overshoots a few px and settles.
 *   - The light ring that used to expand under the arrival was removed on the user's request.
 *   - Only `opacity` and the individual css prop `translate` are animated on the parts (compositor only). NEVER blur / scale / `transform` on the
 *     parts: blur + scale re-rasterise the text each frame ("a bit laggy") and a scale on a part without its own layer re-snaps by 1 device px at the end
 *     (PIXEL-JUMP note in HANDOFF). A part that already uses its own `translate` gets the opacity only.
 *   - Everything ends on the exact resting values (the spring's last sample is exactly 1), no snap, no lingering style, and it is over in ~0.58 s,
 *     inside island.ts's 640 ms cleanup timer. Opacity of the new parts is a separate animation from the spring (an overshooting opacity is clamped).
 */

export const TAB_FX_ON = true;

const EASE_OUT = "cubic-bezier(.16,1,.3,1)";   // expo-out: fast start, very long soft landing
const EASE_DROP = "cubic-bezier(.2,.7,.3,1)";  // the old parts: they start dropping at once (no slow start = no ghost)

const OUT_MS = 110;
const OUT_STEP_MS = 4;
const OUT_MAX_STEPS = 4;
const IN_DELAY_MS = 70;      // the old parts are (nearly) gone before the new ones show
const IN_STEP_MS = 16;
const MAX_STEPS = 6;
const FADE_MS = 190;
const MOVE_MS = 420;

/** Damped spring step response as a css `linear()` easing: 0 -> ~6 % overshoot -> exactly 1. Falls back to expo-out where `linear()` is unknown. */
function makeSpring(zeta: number, samples: number): string {
  try {
    if (typeof CSS === "undefined" || !CSS.supports?.("animation-timing-function", "linear(0, 1)")) return EASE_OUT;
  } catch {
    return EASE_OUT;
  }
  const wn = 4.6 / zeta;                       // the envelope has decayed to ~1 % at the end
  const wd = wn * Math.sqrt(1 - zeta * zeta);
  const k = zeta / Math.sqrt(1 - zeta * zeta);
  const pts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const y = i === samples ? 1 : 1 - Math.exp(-zeta * wn * t) * (Math.cos(wd * t) + k * Math.sin(wd * t));
    pts.push((Math.round(y * 1000) / 1000).toString());
  }
  return `linear(${pts.join(", ")})`;
}

const SPRING = makeSpring(0.62, 40);

type Part = { el: HTMLElement; rank: number; t: boolean };
type Origin = { x: number; y: number };

/** Where the chosen tab is: the active dock button when it is on screen, else the bottom centre of the island. Clamped into the island. */
function originOf(host: HTMLElement | null): Origin | null {
  if (!host) return null;
  const hr = host.getBoundingClientRect();
  if (hr.width < 80 || hr.height < 40) return null;
  let x = hr.left + hr.width / 2;
  let y = hr.bottom;
  try {
    const btn = document.querySelector<HTMLElement>("#lyra-dock .on[data-view]");
    const r = btn?.getBoundingClientRect();
    if (r && r.width > 0 && r.height > 0) {
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    }
  } catch {
    /* default origin */
  }
  return { x: Math.min(hr.right, Math.max(hr.left, x)), y: Math.min(hr.bottom, Math.max(hr.top, y)) };
}

/** Sort the parts (by distance from `origin` when given, else in reading order along the direction of travel) and note which css props are free to animate. */
function prepare(els: HTMLElement[], dir: 1 | -1, origin: Origin | null): Part[] {
  const items = els.map((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const key = origin
      ? Math.hypot(r.left + r.width / 2 - origin.x, r.top + r.height / 2 - origin.y)
      : (dir > 0 ? r.left : -r.right) + r.top * 0.35;
    return { el, key, t: ["", "none", "0px"].includes(cs.getPropertyValue("translate")) };
  });
  items.sort((a, b) => a.key - b.key);
  return items.map((it, i) => ({ el: it.el, rank: i, t: it.t }));
}

/**
 * Play the tab change. `outgoing` / `incoming` = the parts to move (island.ts `tabFadeTargets`), `dir` = +1 moving right along the dock, -1 back.
 * The animations are plain script animations: island.ts `cancelTabFades` already cancels them on a quick next switch.
 */
export function playTabSwitch(o: { outgoing: HTMLElement[]; incoming: HTMLElement[]; dir: 1 | -1; host: HTMLElement | null }) {
  const { dir } = o;
  const origin = originOf(o.host);
  const out = prepare(o.outgoing, dir, null);
  const inn = prepare(o.incoming, dir, origin);

  // OLD parts: gone fast, lifting a few px upward (the new ones rise from below). Ease-out = already mostly transparent after ~40 ms (no ghost).
  for (const p of out) {
    const step = Math.min(p.rank, OUT_MAX_STEPS);
    const keys: Keyframe[] = p.t
      ? [{ opacity: 1, translate: "0px 0px" }, { opacity: 0, translate: `0px ${-(8 + step * 2)}px` }]
      : [{ opacity: 1 }, { opacity: 0 }];
    p.el.animate?.(keys, { duration: OUT_MS, delay: step * OUT_STEP_MS, easing: EASE_DROP, fill: "both" });
  }

  // NEW parts: opacity ramp + a spring-eased rise from the bottom, rippling out from the chosen tab (nearest first).
  for (const p of inn) {
    const step = Math.min(p.rank, MAX_STEPS);
    const delay = IN_DELAY_MS + step * IN_STEP_MS;
    p.el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, delay, easing: "cubic-bezier(.25,.6,.3,1)", fill: "backwards" });
    if (p.t) {
      const y = 26 + step * 4;   // every part rises from the BOTTOM (never from a side); later parts travel further and land last
      p.el.animate?.(
        [{ translate: `0px ${y}px` }, { translate: "0px 0px" }],
        { duration: MOVE_MS, delay, easing: SPRING, fill: "backwards" },
      );
    }
  }

}

/**
 * claude 2026-12-06 (SIDE-PILLS 2b, user: "no animation when switching tab -> tab, I want a morph like the small music player -> the big one"):
 * when the island changes SIZE during a tab change (small peek card -> a Home-sized tab, a big tab -> a small card ...) the two tab roots zoom with it:
 * the old tab (frozen at its old size, see island.ts leaveBox) grows with the island while it softens out, the new tab (already laid out at the new size) starts at the
 * OLD island's proportions and opens to full size. Uniform `scale` from the top centre (the island grows downwards from its top edge), the individual css prop, never `transform`.
 * `ratio` = new island width / old island width. Nearly equal sizes (every Home-sized tab -> Home-sized tab) get nothing: the wave above is all they need.
 * ONE flag: false = no zoom, the wave only. Cancelled by island.ts `cancelTabFades` on a quick next switch; the inline origin is removed when it ends.
 */
export const TAB_ZOOM_ON = true;
const ZOOM_MS = 380;
const ZOOM_MIN_DELTA = 0.04;

export function playTabZoom(o: { outgoing?: HTMLElement | null; incoming?: HTMLElement | null; ratio: number }) {
  if (!TAB_ZOOM_ON || !Number.isFinite(o.ratio) || Math.abs(o.ratio - 1) < ZOOM_MIN_DELTA) return;
  const k = Math.max(0.4, Math.min(2.5, o.ratio));
  const run = (el: HTMLElement | null | undefined, from: number, to: number, fill: FillMode) => {
    if (!el || typeof el.animate !== "function") return;
    if (!["", "none"].includes(getComputedStyle(el).getPropertyValue("scale"))) return;   // a tab root with its own `scale`: left alone
    el.style.transformOrigin = "50% 0";
    const a = el.animate([{ scale: String(from) }, { scale: String(to) }], { duration: ZOOM_MS, easing: EASE_OUT, fill });
    const done = () => el.style.removeProperty("transform-origin");
    a.onfinish = done;
    a.oncancel = done;
  };
  run(o.outgoing, 1, k, "both");
  run(o.incoming, 1 / k, 1, "backwards");
}

/**
 * claude 2026-12-06 (TAB-CLOSE-WOW, user video Mochi tab -> resting pill: "is there a transition from the big island into the small pill? add one, be creative"):
 * the way back. Before, an open tab just shrank with the island in ~4 frames and the pill's content appeared ghosted over it. Now the parts of the leaving tab
 * FUNNEL up into the pill: the farthest part leaves first, each one drifts toward the pill's centre (top middle of the island) and accelerates into it while it fades,
 * and the tab root eases down a little (scale 0.9 from the top centre; the root has its own layer, `.view.on { will-change: transform }`) so the whole tab seems
 * to be pulled in. It is the mirror of the opening (parts rise from the bottom). Only opacity + `translate` on the parts, `scale` on the root: compositor only.
 *
 * Not for the Music tab (musicMorph.ts has its own closing morph) and the header's clock / ring are not in `parts` (idleHeaderMorph.ts flies them).
 * The animations hold their last frame (`fill: forwards`) while the island content fades (style.css `#content`, .25 s), then cancel themselves after ~400 ms so the
 * tab is at its resting values again when the island opens next. island.ts `syncDom` would cancel them at its next call (it cancels every tab fade while the island is
 * closed), so it asks `tabCloseActive()` first. ONE flag: `TAB_CLOSE_ON` (false = the plain shrink as before).
 */
export const TAB_CLOSE_ON = true;
const CLOSE_MS = 210;
const CLOSE_STEP_MS = 9;
const CLOSE_MAX_STEPS = 7;
const CLOSE_ROOT_MS = 280;
const CLOSE_HOLD_MS = 420;
const EASE_FUNNEL = "cubic-bezier(.55,.05,.8,.4)";   // slow start, accelerating: the part is "sucked" into the pill

let closeUntil = 0;
let closeTimer = 0;
let closeAnims: Animation[] = [];

/** true for ~0.4 s after `playTabClose` started: island.ts must not cancel the tab animations in that time. */
export function tabCloseActive(): boolean {
  return performance.now() < closeUntil;
}

/** Stops a running close at once (the tab goes back to its resting values). Called by itself after CLOSE_HOLD_MS. */
export function cancelTabClose() {
  window.clearTimeout(closeTimer);
  closeTimer = 0;
  closeUntil = 0;
  for (const a of closeAnims) {
    try { a.cancel(); } catch { /* already gone */ }
  }
  closeAnims = [];
}

export function playTabClose(o: { parts: HTMLElement[]; root: HTMLElement | null; host: HTMLElement | null }) {
  if (!TAB_FX_ON || !TAB_CLOSE_ON || !o.host || typeof o.host.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  cancelTabClose();
  const hr = o.host.getBoundingClientRect();
  if (hr.width < 80 || hr.height < 40) return;
  const tx = hr.left + hr.width / 2;
  const ty = hr.top + 14;   // the pill's middle: the island keeps its top edge, the pill sits there

  const items = o.parts.map((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return { el, cx, cy, d: Math.hypot(cx - tx, cy - ty), t: ["", "none", "0px"].includes(getComputedStyle(el).getPropertyValue("translate")) };
  });
  items.sort((a, b) => b.d - a.d);   // farthest first

  items.forEach((it, i) => {
    const step = Math.min(i, CLOSE_MAX_STEPS);
    const dx = Math.max(-70, Math.min(70, (tx - it.cx) * 0.45));
    const dy = Math.max(-150, Math.min(0, (ty - it.cy) * 0.5));
    const keys: Keyframe[] = it.t
      ? [{ opacity: 1, translate: "0px 0px" }, { opacity: 1, offset: 0.35 }, { opacity: 0, translate: `${Math.round(dx)}px ${Math.round(dy)}px` }]
      : [{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }];
    const a = it.el.animate?.(keys, { duration: CLOSE_MS, delay: step * CLOSE_STEP_MS, easing: EASE_FUNNEL, fill: "forwards" });
    if (a) closeAnims.push(a);
  });

  const root = o.root;
  if (root && typeof root.animate === "function" && ["", "none"].includes(getComputedStyle(root).getPropertyValue("scale"))) {
    root.style.transformOrigin = "50% 0";
    const a = root.animate([{ scale: "1" }, { scale: "0.9" }], { duration: CLOSE_ROOT_MS, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
    closeAnims.push(a);
    const clean = () => root.style.removeProperty("transform-origin");
    a.onfinish = () => { /* held until cancelTabClose() */ };
    a.oncancel = clean;
  }

  closeUntil = performance.now() + CLOSE_HOLD_MS;
  closeTimer = window.setTimeout(cancelTabClose, CLOSE_HOLD_MS);
}
