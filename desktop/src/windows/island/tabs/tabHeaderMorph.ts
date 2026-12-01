/** Tab header morph (gamer, user 2026-11-25: "all tabs got the header, so a smooth animation": the same trick as the Music player's morph, for the shared header).
 *
 *  Every tab has the same header (tabs/tabHeader.ts: name on the left, battery + date + time on the right) in the SAME place (tabHeader.css, "placement").
 *  When the island goes from one tab to another its size changes, and an open tab is laid out at the island's FINAL size (islandGeometry.ts applyPins):
 *  the new header used to stand at its final place at once while the shape was still small, then the shape caught up. Now just BEFORE the tab changes
 *  `headerMorphBegin()` measures where the old header's name and clock are; right AFTER the new tab is on screen `headerMorphEnd()` slides the new header's
 *  real name / clock from there to their own place (Web Animations, `transform` only, same curve family as the island's resize), so they travel with the
 *  island's edges. The name's text change keeps its own cross-fade (island.ts `tabFadeTargets` + tabSwitchFx.ts, which use `opacity` / `translate`).
 *
 *  A tab with no header at that moment (Music lyrics, a WhatsApp conversation, voice Translate, Chat ...) simply does not take part.
 *  Wiring: island.ts `setView` (begin) and `syncDom` (end). Off with HEADER_MORPH_ON = false (nothing else changes). */
import { isEco } from "../../../shared/core/eco";

/** false = no header morph (the header stands at its final place at once, as before). */
export const HEADER_MORPH_ON = true;

/** Same families as the Music morph (musicMorph.ts): the shell springs ~0.4 s on a grow, curves 0.34 s on a shrink. */
const GROW_MS = 420;
const SHRINK_MS = 340;
const GROW_EASE = "cubic-bezier(.22, 1, .36, 1)";
const SHRINK_EASE = "cubic-bezier(.32, .72, 0, 1)";

interface Snap {
  /** Island centre-x / top / size when the old header was measured. */
  cx: number; top: number; w: number; h: number;
  /** The name: left edge + top. The info block (battery, date, clock): right edge + top. (client px) */
  title: { x: number; y: number } | null;
  info: { x: number; y: number } | null;
  at: number;
}

let pending: Snap | null = null;

const island = (): HTMLElement | null => document.getElementById("island");
const calm = (): boolean => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The header of the tab that is on screen now (null = none, or hidden). */
function currentHead(): HTMLElement | null {
  const heads = document.querySelectorAll<HTMLElement>("#island .view.on .tk-head");
  for (const el of Array.from(heads)) {
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) return el;
  }
  return null;
}

function parts(head: HTMLElement): { title: HTMLElement | null; info: HTMLElement | null } {
  return { title: head.querySelector<HTMLElement>(".tk-title"), info: head.querySelector<HTMLElement>(".tk-info") };
}

/** Call BEFORE the tab changes (the DOM still shows the old tab). */
export function headerMorphBegin(): void {
  pending = null;
  const isl = island();
  if (!HEADER_MORPH_ON || !isl || calm() || isEco()) return;
  const head = currentHead();
  if (!head) return;
  const { title, info } = parts(head);
  const o = isl.getBoundingClientRect();
  const t = title?.getBoundingClientRect();
  const i = info?.getBoundingClientRect();
  if (!t && !i) return;
  pending = {
    cx: o.left + o.width / 2, top: o.top, w: o.width, h: o.height,
    title: t && t.width > 1 ? { x: t.left, y: t.top } : null,
    info: i && i.width > 1 ? { x: i.right, y: i.top } : null,
    at: performance.now(),
  };
}

/** Call AFTER the new tab is in the DOM (island.ts syncDom). `targetSize`: the island's final size, only to tell a grow from a shrink. Does nothing unless
 *  headerMorphBegin() ran just before the change. */
export function headerMorphEnd(targetSize?: () => { w: number; h: number }): void {
  const snap = pending;
  if (!snap) return;
  pending = null;
  const isl = island();
  if (!isl || performance.now() - snap.at > 800) return;
  const head = currentHead();
  if (!head) return;
  const { title, info } = parts(head);
  const o = isl.getBoundingClientRect();
  const cx = o.left + o.width / 2;
  const top = o.top;
  const tgt = targetSize?.();
  const grow = tgt ? tgt.w + tgt.h >= snap.w + snap.h : true;
  const duration = grow ? GROW_MS : SHRINK_MS;
  const easing = grow ? GROW_EASE : SHRINK_EASE;
  const slide = (el: HTMLElement | null, from: { x: number; y: number } | null, now: { x: number; y: number } | undefined, oldCx: number, oldTop: number) => {
    if (!el || !from || !now || typeof el.animate !== "function") return;
    const dx = from.x - oldCx - (now.x - cx);
    const dy = from.y - oldTop - (now.y - top);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) return;
    for (const a of el.getAnimations?.() ?? []) if (a.id === "hm") a.cancel();
    try {
      el.style.willChange = "transform";   // SNAP-ALL: keep the layer after the slide ends (no 1 device px re-snap), same as musicMorph.run
      const a = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
        { duration, easing, fill: "backwards" },
      );
      a.id = "hm";
    } catch { /* an element that cannot animate just stands at its place */ }
  };
  const t = title?.getBoundingClientRect();
  const i = info?.getBoundingClientRect();
  slide(title, snap.title, t && t.width > 1 ? { x: t.left, y: t.top } : undefined, snap.cx, snap.top);
  slide(info, snap.info, i && i.width > 1 ? { x: i.right, y: i.top } : undefined, snap.cx, snap.top);
}
