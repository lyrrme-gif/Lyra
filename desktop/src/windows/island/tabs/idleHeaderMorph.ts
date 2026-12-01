/** Idle pill -> tab header morph (Chill, user 2026-11-25: "from the small pill into any tab that got a header we should get the battery and time animation,
 *  like going from the small pill into their place on the tab, like the music player animations").
 *
 *  The resting notch (idleClock.ts) shows the time in the middle and the green battery ring on the right. Every tab that has the shared header
 *  (tabs/tabHeader.ts) shows the SAME two things at its top right (date, bold time; the tabs' battery ring was removed 2026-11-28, so the pill's ring just goes away with the pill). Instead of the pill's clock vanishing and the header
 *  popping in, the island FLIPs them (same idea as music/musicMorph.ts): just BEFORE the island opens `idleHeaderMorphBegin()` measures where the pill's
 *  time and ring are; right AFTER the tab is on screen `idleHeaderMorphEnd()` slides + scales the tab header's real clock and ring from those places to their own
 *  (Web Animations, transform only). Things the pill did not have grow out of the old clock place: the date and the Bluetooth chips unfold from it (delayed),
 *  the tab name fades in. The rest of the tab keeps a short ghost fade, so only the header is there at once.
 *
 *  Why it works: the open tab is laid out at the island's FINAL size and the island's shape springs around it (islandGeometry.ts applyPins), so a part's
 *  place measured from the island's centre-top line is the same during the whole resize (same assumption as musicMorph.ts / tabHeaderMorph.ts).
 *
 *  A tab with no header on screen (Music peek / lyrics, Chat, Watch, Camera ...) simply does not take part: nothing is changed for it.
 *  Wiring: island.ts `setMode` (begin, when the island opens) and `syncDom` (end, right after headerMorphEnd). CSS: idleHeaderMorph.css.
 *  Off with IDLE_HEADER_MORPH_ON = false (the pill's clock disappears and the header stands at its place at once, as before). */
import "./idleHeaderMorph.css";
import { State } from "../../../shared/core/state";
import { isEco } from "../../../shared/core/eco";

/** false = no morph (nothing else changes). */
export const IDLE_HEADER_MORPH_ON = true;

/** Same family as the Music morph's grow (musicMorph.ts GROW_MS / GROW_EASE): the shell springs ~0.4 s when the island opens. */
const MS = 440;
const EASE = "cubic-bezier(.22, 1, .36, 1)";
/** Parts the pill did not have wait this long (ms), so the clock and the ring lead the move. */
const EMERGE_DELAY_MS = 70;
const EMERGE_EASE = "cubic-bezier(.2, .8, .2, 1)";
/** The tab body keeps the fade it had before (style.css `#content` .2 s after .05 s), only the header is exempt. */
const BODY_DELAY_MS = 50;
const BODY_MS = 200;

interface Box { x: number; y: number; w: number; h: number }
interface Snap {
  /** Island centre-x / top when the pill's parts were measured. */
  cx: number; top: number;
  time: Box | null;
  batt: Box | null;
  at: number;
}

let pending: Snap | null = null;
let staleTimer = 0;
let runToken = 0;

const island = (): HTMLElement | null => document.getElementById("island");
const calm = (): boolean => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function box(el: Element | null): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width < 1 || r.height < 1 ? null : { x: r.left, y: r.top, w: r.width, h: r.height };
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 1;
}

/** Let go of everything this morph switched on (musicMorph.css-style class on #island). */
function finish(isl: HTMLElement | null): void {
  isl?.classList.remove("idle-morph");
}

/** The header of the tab that is on screen now (null = none). */
function currentHead(): HTMLElement | null {
  const heads = document.querySelectorAll<HTMLElement>("#island .view.on .tk-head");
  for (const el of Array.from(heads)) {
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) return el;
  }
  return null;
}

/** Call BEFORE the island opens (island.ts setMode: the DOM still shows the resting pill). */
export function idleHeaderMorphBegin(): void {
  window.clearTimeout(staleTimer);
  runToken++;                                          // an older morph's clean-up must not end this one
  pending = null;
  const isl = island();
  if (!IDLE_HEADER_MORPH_ON || !isl || calm() || isEco()) { finish(isl); return; }
  const wrap = document.getElementById("idle-clock");
  // Only from the resting pill: compact, the clock layer up and (nearly) fully drawn. A dodged / hidden notch, a Spotify pill, a toast ... do not take part.
  if (!wrap || isl.dataset.mode !== "compact" || !wrap.classList.contains("on") || Number.parseFloat(getComputedStyle(wrap).opacity) < 0.5) { finish(isl); return; }
  const time = box(wrap.querySelector(".ic-time"));
  const batt = wrap.classList.contains("has-batt") ? box(wrap.querySelector(".ic-batt")) : null;
  if (!time && !batt) { finish(isl); return; }
  const o = isl.getBoundingClientRect();
  const snap: Snap = { cx: o.left + o.width / 2, top: o.top, time, batt, at: performance.now() };
  pending = snap;
  isl.classList.add("idle-morph");                     // from now on no view / content fade may start (idleHeaderMorph.css)
  staleTimer = window.setTimeout(() => {               // the island never opened: let go
    if (pending === snap) { pending = null; finish(isl); }
  }, 900);
}

/** Call AFTER the opened tab is in the DOM (island.ts syncDom). Does nothing unless idleHeaderMorphBegin() ran just before. */
export function idleHeaderMorphEnd(): void {
  const snap = pending;
  if (!snap) return;
  const isl = island();
  // A render before the mode really changed (data-mode is set early in syncDom): keep waiting, the stale timer lets go if it never comes.
  if (!isl || State.mode !== "expanded" || isl.dataset.mode !== "expanded") return;
  pending = null;
  window.clearTimeout(staleTimer);
  const head = currentHead();
  if (performance.now() - snap.at > 800 || !head) { finish(isl); return; }   // too late, or this tab has no header: nothing to fly
  run(snap, head, isl);
}

function run(snap: Snap, head: HTMLElement, isl: HTMLElement): void {
  const token = ++runToken;
  const q = (sel: string): HTMLElement | null => head.querySelector<HTMLElement>(sel);
  const title = q(".tk-title");
  const clk = q(".tk-clk");
  const date = q(".tk-date");
  const bts = q(".tk-bts");
  // Old morph animations first: the new place must be measured WITHOUT them.
  for (const el of [title, clk, date, bts]) {
    if (el && typeof el.getAnimations === "function") for (const a of el.getAnimations()) if (a.id === "im") a.cancel();
  }
  const o = isl.getBoundingClientRect();
  const cx = o.left + o.width / 2;
  const top = o.top;
  // Measure everything first (one layout), then start the animations.
  const bClk = box(clk);
  const bDate = box(date);
  const bBts = box(bts);
  const anims: Animation[] = [];
  const go = (el: HTMLElement | null, kf: Keyframe[], opts: KeyframeAnimationOptions): void => {
    if (!el || typeof el.animate !== "function") return;
    try {
      el.style.willChange = "transform";   // SNAP-ALL: keep the layer after the animation ends (no 1 device px re-snap), same as musicMorph.run
      const a = el.animate(kf, { fill: "backwards", ...opts });
      a.id = "im";
      anims.push(a);
    } catch { /* an element that cannot animate just stands at its place */ }
  };
  const origin = "0px 0px";

  /** A part the pill also had: starts at the pill's place (and size), ends at home. */
  const fly = (el: HTMLElement | null, now: Box | null, from: Box | null): boolean => {
    if (!el || !now || !from) return false;
    const dx = from.x - snap.cx - (now.x - cx);
    const dy = from.y - snap.top - (now.y - top);
    const s = clamp(from.w / now.w, 0.4, 2.5);
    go(el, [
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, transformOrigin: origin },
      { transform: "translate(0px, 0px) scale(1)", transformOrigin: origin },
    ], { duration: MS, easing: EASE });
    return true;
  };
  // The place the date / chips unfold from: the pill's time (or its ring when there is no time).
  const anchor = snap.time ?? snap.batt;
  const emerge = (el: HTMLElement | null, now: Box | null, fromAnchor: boolean): void => {
    if (!el || !now) return;
    let tx = 0;
    let ty = 6;
    let sc = 0.94;
    if (fromAnchor && anchor) {
      tx = anchor.x + anchor.w / 2 - snap.cx - (now.x + now.w / 2 - cx);
      ty = anchor.y + anchor.h / 2 - snap.top - (now.y + now.h / 2 - top);
      sc = 0.7;
    }
    go(el, [
      { opacity: 0, transform: `translate(${tx}px, ${ty}px) scale(${sc})`, transformOrigin: "50% 50%" },
      { opacity: 1, transform: "translate(0px, 0px) scale(1)", transformOrigin: "50% 50%" },
    ], { duration: Math.max(120, MS - EMERGE_DELAY_MS), delay: EMERGE_DELAY_MS, easing: EMERGE_EASE });
  };

  if (!fly(clk, bClk, snap.time)) emerge(clk, bClk, false);
  emerge(date, bDate, true);
  emerge(bts, bBts, true);
  // The tab name: the Mochi stands in the pill's left slot, the name rises in beside it.
  if (title && box(title)) {
    go(title, [
      { opacity: 0, transform: "translate(-8px, 0px)" },
      { opacity: 1, transform: "translate(0px, 0px)" },
    ], { duration: Math.max(120, MS - EMERGE_DELAY_MS), delay: EMERGE_DELAY_MS, easing: EMERGE_EASE });
  }
  // The body of the tab (everything next to the header) keeps its soft appearance; only the header had to be there at once.
  const root = head.parentElement;
  if (root) {
    for (const el of Array.from(root.children)) {
      if (el === head || !(el instanceof HTMLElement)) continue;
      go(el, [{ opacity: 0 }, { opacity: 1 }], { duration: BODY_MS, delay: BODY_DELAY_MS, easing: "ease-out" });
    }
  }
  if (!anims.length) { finish(isl); return; }
  void Promise.all(anims.map((a) => a.finished.then(() => 0, () => 0))).then(() => {
    if (token === runToken) finish(isl);
  });
}
