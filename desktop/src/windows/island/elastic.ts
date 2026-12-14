// Hold-and-drag elastic stretch of the WHOLE island (content included), every theme, only while the left mouse button is held on the island.
// Maths: activation zone 200 px, stretch 0.3 / 0.15, pull = 0.1 of the cursor offset; strengths pill / expanded below. (Born with the Glass theme,
// which was deleted on 2026-12-08; this file was kept because it works on every theme.)
// Only the CSS properties `translate` + `scale` of #island are used, so the inline `transform: translateY()` of islandGeometry.ts, the WAAPI
// animations and the CSS transitions are untouched. The top edge stays fixed (transform-origin 50% 0, pull never goes up), so the notch never
// detaches from the screen edge.

import { reducedMotion } from "./startup";

const ACTIVATION = 200;   // px around the island where it reacts (the library's activationZone)
const EASE = 0.09;        // per frame (~180 ms to settle at 60 fps): the library's CSS transition (ease-out .2s), a snappier 0.22 felt like too much
const MOVE_FACTOR = 0.5;  // the pull (translate) is halved
const EPS = 0.0004;
const STRENGTH_PILL = 0.7;       // the resting pill
const STRENGTH_EXPANDED = 0.41;   // the open island

export function mountIslandElastic(islandEl: HTMLElement): void {
  let mx = 0, my = 0, inside = false;   // `inside` = the mouse button is held (pressed on the island), the stretch follows the cursor only then
  let curX = 0, curY = 0, curSx = 1, curSy = 1;   // what is painted now
  let raf = 0;

  const strength = (): number => (islandEl.dataset.mode === "expanded" ? STRENGTH_EXPANDED : STRENGTH_PILL);
  const active = (): boolean =>
    inside && islandEl.dataset.mode !== "hidden" && !reducedMotion();

  /** Target translate (px) + scale for the current cursor position. */
  function target(): { x: number; y: number; sx: number; sy: number } {
    if (!active()) return { x: 0, y: 0, sx: 1, sy: 1 };
    const r = islandEl.getBoundingClientRect();
    const w = islandEl.offsetWidth || r.width, h = islandEl.offsetHeight || r.height;
    if (!w || !h) return { x: 0, y: 0, sx: 1, sy: 1 };
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const dx = mx - cx, dy = my - cy;
    const edgeX = Math.max(0, Math.abs(dx) - w / 2), edgeY = Math.max(0, Math.abs(dy) - h / 2);
    const edge = Math.hypot(edgeX, edgeY);
    if (edge > ACTIVATION) return { x: 0, y: 0, sx: 1, sy: 1 };
    const fade = 1 - edge / ACTIVATION;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return { x: 0, y: 0, sx: 1, sy: 1 };
    const e = strength();
    const nx = dx / dist, ny = dy / dist;
    const intensity = Math.min(dist / 300, 1) * e * fade;
    const sx = Math.max(0.8, 1 + Math.abs(nx) * intensity * 0.3 - Math.abs(ny) * intensity * 0.15);
    const sy = Math.max(0.8, 1 + Math.abs(ny) * intensity * 0.3 - Math.abs(nx) * intensity * 0.15);
    return { x: dx * e * fade * 0.1 * MOVE_FACTOR, y: Math.max(0, dy * e * fade * 0.1 * MOVE_FACTOR), sx, sy };
  }

  function paint(): void {
    if (Math.abs(curX) < 0.01 && Math.abs(curY) < 0.01 && Math.abs(curSx - 1) < EPS && Math.abs(curSy - 1) < EPS) {
      islandEl.style.removeProperty("translate");
      islandEl.style.removeProperty("scale");
      islandEl.style.removeProperty("transform-origin");
      return;
    }
    islandEl.style.setProperty("transform-origin", "50% 0");
    islandEl.style.setProperty("translate", `${curX.toFixed(2)}px ${curY.toFixed(2)}px`);
    islandEl.style.setProperty("scale", `${curSx.toFixed(4)} ${curSy.toFixed(4)}`);
  }

  function frame(): void {
    raf = 0;
    const t = target();
    curX += (t.x - curX) * EASE;
    curY += (t.y - curY) * EASE;
    curSx += (t.sx - curSx) * EASE;
    curSy += (t.sy - curSy) * EASE;
    const settled = Math.abs(t.x - curX) < 0.01 && Math.abs(t.y - curY) < 0.01
      && Math.abs(t.sx - curSx) < EPS && Math.abs(t.sy - curSy) < EPS;
    if (settled) { curX = t.x; curY = t.y; curSx = t.sx; curSy = t.sy; }
    paint();
    if (!settled) raf = requestAnimationFrame(frame);
  }
  const kick = (): void => { if (!raf) raf = requestAnimationFrame(frame); };

  // GLASS-ELASTIC-DRAG: no hover effect. Press the left button on the island and keep holding: the stretch follows the cursor (also when it leaves the
  // island while held); release (or the window losing focus) lets it spring back.
  islandEl.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0) return;
    mx = ev.clientX; my = ev.clientY; inside = true; kick();
  });
  window.addEventListener("mousemove", (ev) => { if (!inside) return; mx = ev.clientX; my = ev.clientY; kick(); }, { passive: true });
  const release = (): void => { if (inside) { inside = false; kick(); } };
  window.addEventListener("mouseup", release);
  window.addEventListener("blur", release);
  document.addEventListener("dragstart", release);
  // Theme / mode change: drop the stretch at once instead of leaving a stale one behind.
  new MutationObserver(kick).observe(islandEl, { attributes: true, attributeFilter: ["data-theme", "data-mode"] });
}
