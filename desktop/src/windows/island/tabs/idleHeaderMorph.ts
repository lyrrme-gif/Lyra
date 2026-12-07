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
  /** The pill's Mochi (notchMochi.ts #notch-mochi), null when it was not showing. It flies to the Mochi tab's big Mochi (`.hx-mochi-host`). */
  mochi: Box | null;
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
  isl?.classList.remove("idle-morph", "idle-morph-mochi");
  finishOut(isl);   // a close morph still running when the island opens again lets go too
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
  // The pill's Mochi (left slot): only when it is really drawn (not away on the screen, not switched off, not mid fade).
  const mEl = document.getElementById("notch-mochi");
  let mochi: Box | null = null;
  if (mEl && !mEl.classList.contains("away") && !mEl.classList.contains("off") && !mEl.classList.contains("yield")) {
    const cs = getComputedStyle(mEl);
    if (cs.visibility !== "hidden" && Number.parseFloat(cs.opacity) >= 0.5) mochi = box(mEl);
  }
  if (!time && !batt) { finish(isl); return; }
  const o = isl.getBoundingClientRect();
  const snap: Snap = { cx: o.left + o.width / 2, top: o.top, time, batt, mochi, at: performance.now() };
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
  // The Mochi tab's big Mochi (tabs/mochi/home.ts): the pill's Mochi flies into it. Other tabs have none.
  const mochiHost = snap.mochi ? head.parentElement?.querySelector<HTMLElement>(".hx-mochi-host") ?? null : null;
  // Old morph animations first: the new place must be measured WITHOUT them.
  for (const el of [title, clk, date, bts, mochiHost]) {
    if (el && typeof el.getAnimations === "function") for (const a of el.getAnimations()) if (a.id === "im") a.cancel();
  }
  const o = isl.getBoundingClientRect();
  const cx = o.left + o.width / 2;
  const top = o.top;
  // Measure everything first (one layout), then start the animations.
  const bClk = box(clk);
  const bDate = box(date);
  const bBts = box(bts);
  const bMochi = mochiHost ? box(mochiHost) : null;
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
  // The Mochi: the pill's little Mochi grows into the big one, centre to centre (the two boxes can differ in height, so no corner-to-corner).
  // The pill's own Mochi is hidden at once (idleHeaderMorph.css) so there are never two of them.
  let flyer: HTMLElement | null = null;
  if (mochiHost && bMochi && snap.mochi) {
    const from = snap.mochi;
    const dx = (from.x + from.w / 2 - snap.cx) - (bMochi.x + bMochi.w / 2 - cx);
    const dy = (from.y + from.h / 2 - snap.top) - (bMochi.y + bMochi.h / 2 - top);
    const s = clamp(from.w / bMochi.w, 0.12, 2.5);
    isl.classList.add("idle-morph-mochi");
    go(mochiHost, [
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, transformOrigin: "50% 50%" },
      { transform: "translate(0px, 0px) scale(1)", transformOrigin: "50% 50%" },
    ], { duration: MS + 40, easing: EASE });
    flyer = mochiHost;
  }
  // The tab name: the Mochi stands in the pill's left slot, the name rises in beside it.
  if (title && box(title)) {
    go(title, [
      { opacity: 0, transform: "translate(-8px, 0px)" },
      { opacity: 1, transform: "translate(0px, 0px)" },
    ], { duration: Math.max(120, MS - EMERGE_DELAY_MS), delay: EMERGE_DELAY_MS, easing: EMERGE_EASE });
  }
  // The body of the tab (everything next to the header) keeps its soft appearance; only the header had to be there at once.
  // The flying Mochi must not be inside a fading parent (it would be invisible at the start of its flight): the fade goes around it, to its siblings.
  const fadeBody = (el: HTMLElement): void => {
    if (flyer && el === flyer) return;
    if (flyer && el.contains(flyer)) { for (const c of Array.from(el.children)) if (c instanceof HTMLElement) fadeBody(c); return; }
    go(el, [{ opacity: 0 }, { opacity: 1 }], { duration: BODY_MS, delay: BODY_DELAY_MS, easing: "ease-out" });
  };
  const root = head.parentElement;
  if (root) {
    for (const el of Array.from(root.children)) {
      if (el === head || !(el instanceof HTMLElement)) continue;
      fadeBody(el);
    }
  }
  if (!anims.length) { finish(isl); return; }
  void Promise.all(anims.map((a) => a.finished.then(() => 0, () => 0))).then(() => {
    if (token === runToken) finish(isl);
  });
}

// ── The way back: open tab -> resting pill (claude 2026-12-01, "the inverse, into the small pill") ──────────────────────────────────────────────────
// Same idea mirrored. BEFORE the island closes (setMode, expanded -> compact) the tab's header clock and, on the Mochi tab, its big Mochi are measured. AFTER the pill is there
// (syncDom) the PILL's real parts (time, battery ring, the notch Mochi) fly from those places to their own, with the shell's own close time + curve (musicMorph.ts CLOSE_MS).
// The pill's parts hang on the island's edges (ring: right 12 px, Mochi: left 14 px), and the island is still big while it shrinks, so for the move the pill layers are PINNED to the
// pill's final size (--ip-w / --ip-h, idleHeaderMorph.css; same trick as musicMorph.ts --mm-w): then a part's place measured from the centre-top line is its final place all the time.
// The tab's own clock / Mochi are hidden at once (`idle-morph-out`) so there are never two. Only when the pill that comes up is the resting one (idleClock.ts `.on`).
const CLOSE_MS = 220;
const CLOSE_EASE = "cubic-bezier(.45, 0, .2, 1)";

interface OutSnap { cx: number; top: number; clk: Box | null; mochi: Box | null; at: number }
let pendingOut: OutSnap | null = null;
let staleOutTimer = 0;
let outToken = 0;

function finishOut(isl: HTMLElement | null): void {
  if (!isl) return;
  isl.classList.remove("idle-morph-in", "idle-morph-in-mochi", "idle-morph-out");
  isl.style.removeProperty("--ip-w");
  isl.style.removeProperty("--ip-h");
}

/** Call BEFORE the island closes (island.ts setMode, expanded -> compact: the DOM still shows the tab). */
export function idleHeaderCloseBegin(): void {
  window.clearTimeout(staleOutTimer);
  outToken++;                                          // an older close morph's clean-up must not end this one
  pendingOut = null;
  const isl = island();
  finishOut(isl);
  if (!IDLE_HEADER_MORPH_ON || !isl || calm() || isEco() || isl.dataset.mode !== "expanded") return;
  const head = currentHead();
  if (!head) return;                                   // a tab without the shared header (Music, Chat, Camera ...) takes no part, as on the way in
  const clk = box(head.querySelector(".tk-clk"));
  const mochi = box(head.parentElement?.querySelector(".hx-mochi-host") ?? null);
  if (!clk && !mochi) return;
  const o = isl.getBoundingClientRect();
  pendingOut = { cx: o.left + o.width / 2, top: o.top, clk, mochi, at: performance.now() };
  const snap = pendingOut;
  staleOutTimer = window.setTimeout(() => { if (pendingOut === snap) pendingOut = null; }, 900);   // the island never closed: let go
}

/** Call AFTER the closed island's DOM is in place (island.ts syncDom). `targetSize`: the pill's final size. Does nothing unless idleHeaderCloseBegin() ran just before. */
export function idleHeaderCloseEnd(targetSize: () => { w: number; h: number }): void {
  const snap = pendingOut;
  if (!snap) return;
  const isl = island();
  if (!isl || State.mode !== "compact" || isl.dataset.mode !== "compact") return;   // a render before the mode really changed: keep waiting (the stale timer lets go)
  pendingOut = null;
  window.clearTimeout(staleOutTimer);
  if (performance.now() - snap.at > 800) return;
  const token = ++outToken;
  // idleClock.ts / notchMochi.ts decide `.on` / the slot in MutationObserver callbacks (microtasks queued by the data-mode change a moment ago): run after them, still before the next paint.
  queueMicrotask(() => runOut(snap, isl, targetSize, token));
}

function runOut(snap: OutSnap, isl: HTMLElement, targetSize: () => { w: number; h: number }, token: number): void {
  if (token !== outToken) return;
  const wrap = document.getElementById("idle-clock");
  if (!wrap || !wrap.classList.contains("on") || isl.dataset.mode !== "compact") return;   // not the resting pill (a song, a toast ...): nothing to fly into
  const t = targetSize();
  if (!t || t.w < 2 || t.h < 2) return;
  const timeEl = wrap.querySelector<HTMLElement>(".ic-time");
  const battEl = wrap.classList.contains("has-batt") ? wrap.querySelector<HTMLElement>(".ic-batt") : null;
  const mEl = document.getElementById("notch-mochi");
  const mochiShown = !!mEl && !mEl.classList.contains("away") && !mEl.classList.contains("off") && !mEl.classList.contains("yield");
  // Old morph animations first: the new places must be measured WITHOUT them.
  for (const el of [timeEl, battEl, mEl]) {
    if (el && typeof el.getAnimations === "function") for (const a of el.getAnimations()) if (a.id === "im") a.cancel();
  }
  isl.style.setProperty("--ip-w", `${t.w}px`);
  isl.style.setProperty("--ip-h", `${t.h}px`);
  isl.classList.add("idle-morph-in", "idle-morph-out");
  if (mochiShown) isl.classList.add("idle-morph-in-mochi");
  const o = isl.getBoundingClientRect();
  const cx = o.left + o.width / 2;
  const top = o.top;
  // Measure everything first (one layout), then start the animations.
  const bTime = box(timeEl);
  const bBatt = box(battEl);
  const bMochi = mochiShown ? box(mEl) : null;
  const anims: Animation[] = [];
  const go = (el: HTMLElement | null, kf: Keyframe[], opts: KeyframeAnimationOptions): void => {
    if (!el || typeof el.animate !== "function") return;
    try {
      el.style.willChange = "transform";   // SNAP-ALL: keep the layer after the animation ends (no 1 device px re-snap)
      const a = el.animate(kf, { fill: "backwards", ...opts });
      a.id = "im";
      anims.push(a);
    } catch { /* an element that cannot animate just stands at its place */ }
  };
  /** Centre-to-centre offset from where a tab part was to where the pill part is now (both relative to the island's centre-top line). */
  const off = (from: Box, now: Box): { dx: number; dy: number } => ({
    dx: from.x + from.w / 2 - snap.cx - (now.x + now.w / 2 - cx),
    dy: from.y + from.h / 2 - snap.top - (now.y + now.h / 2 - top),
  });
  // The time: .ic-time is centred by its own CSS transform (translate(-50%, -50%)), which the animation replaces, so it is part of both keyframes.
  if (timeEl && bTime) {
    if (snap.clk) {
      const { dx, dy } = off(snap.clk, bTime);
      const s = clamp(snap.clk.w / bTime.w, 0.4, 2.5);
      go(timeEl, [
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${s})`, transformOrigin: "50% 50%" },
        { transform: "translate(-50%, -50%) scale(1)", transformOrigin: "50% 50%" },
      ], { duration: CLOSE_MS, easing: CLOSE_EASE });
    } else {
      go(timeEl, [{ opacity: 0 }, { opacity: 1 }], { duration: CLOSE_MS, easing: "ease-out" });
    }
  }
  // The ring: the tab header has none any more, so it grows in at its place a beat later.
  if (battEl && bBatt) {
    go(battEl, [
      { opacity: 0, transform: "scale(0.5)", transformOrigin: "50% 50%" },
      { opacity: 1, transform: "scale(1)", transformOrigin: "50% 50%" },
    ], { duration: Math.max(120, CLOSE_MS - 60), delay: 60, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  // The Mochi: the big one of the Mochi tab shrinks into the notch's left slot (#notch-mochi is centred vertically by translate(0, -50%)).
  if (mEl && bMochi && snap.mochi) {
    const { dx, dy } = off(snap.mochi, bMochi);
    const s = clamp(snap.mochi.w / bMochi.w, 0.4, 8);
    go(mEl, [
      { transform: `translate(${dx}px, calc(-50% + ${dy}px)) scale(${s})`, transformOrigin: "50% 50%" },
      { transform: "translate(0px, -50%) scale(1)", transformOrigin: "50% 50%" },
    ], { duration: CLOSE_MS, easing: CLOSE_EASE });
  }
  if (!anims.length) { finishOut(isl); return; }
  void Promise.all(anims.map((a) => a.finished.then(() => 0, () => 0))).then(() => {
    if (token === outToken) finishOut(isl);
  });
}
