/** coverTilt — the big player's album cover tilts toward the mouse cursor and a soft glare follows it (flippy 2026-11-27, user: "a moving album art
 *  that interacts with the cursor").
 *
 *  Only the PICTURE inside `.lm-art` moves (img + placeholder + the `.lm-glare` span, see coverTilt.css): the button itself is left alone because
 *  musicMorph.ts animates its `transform`. The part of the cover nearest the cursor sinks away from you, like a card being pressed; the glare
 *  slides to the cursor. One rAF loop, smoothed; it STOPS once the cover is back at rest (so it costs nothing when you are not moving the mouse)
 *  and when the island is hidden, Eco, game mode or "reduce motion" is on. Only CSS variables are written (no layout), the `.ct-live` class
 *  that switches the 3D transform on is removed again at rest. Off switch: COVER_TILT_ON = false. */
import { isReallyVisible } from "../../../../shared/core/visibility";
import { isEco } from "../../../../shared/core/eco";
import "./coverTilt.css";

export const COVER_TILT_ON = true;

const MAX_DEG = 26;        // tilt when the cursor is at the edge of its reach (was 15: too faint on a 58 px cover, user: "not only the light")
const REACH = 2.3;         // how far the cursor still tilts the cover, in cover widths (smaller = the same mouse move turns it more)
const LIFT = 1.08;         // the cover grows a little while the cursor is ON it
const GLARE_NEAR = 0.55;   // glare strength with the cursor on the cover
const GLARE_FAR = 0.16;    // ... and with the cursor somewhere in reach
const TAU_FOLLOW = 85;     // ms: how fast it follows the cursor
const TAU_REST = 220;      // ms: how softly it settles when the cursor leaves
const EPS = 0.02;          // "settled" threshold

interface Pose { x: number; y: number; s: number; gx: number; gy: number; ga: number; tx: number; ty: number }
const REST: Pose = { x: 0, y: 0, s: 1, gx: 50, gy: 50, ga: 0, tx: 0, ty: 0 };

const reduceMotion = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
const gameMode = (): boolean => !!document.getElementById("island")?.classList.contains("game-mode");
const allowed = (): boolean => COVER_TILT_ON && !isEco() && !gameMode() && !reduceMotion() && isReallyVisible();

/** @param root the player's root element (pointer events), @param art its cover button (gets the CSS variables + `.ct-live`), @param glareHost where the glare span goes (default: `art`; the small card passes its inner `.pk-tilt` layer, see peek.ts) */
export function attachCoverTilt(root: HTMLElement, art: HTMLElement, glareHost: HTMLElement = art): void {
  if (!COVER_TILT_ON) return;
  const glare = document.createElement("span");
  glare.className = "lm-glare";
  glare.setAttribute("aria-hidden", "true");
  glareHost.appendChild(glare);

  const cur: Pose = { ...REST };
  let target: Pose = { ...REST };
  let raf = 0;
  let last = 0;
  let live = false;

  const write = () => {
    const st = art.style;
    st.setProperty("--ct-x", `${cur.x.toFixed(2)}deg`);
    st.setProperty("--ct-y", `${cur.y.toFixed(2)}deg`);
    st.setProperty("--ct-s", cur.s.toFixed(4));
    st.setProperty("--ct-gx", `${cur.gx.toFixed(1)}%`);
    st.setProperty("--ct-gy", `${cur.gy.toFixed(1)}%`);
    st.setProperty("--ct-ga", cur.ga.toFixed(3));
  };
  const setLive = (v: boolean) => { if (v !== live) { live = v; art.classList.toggle("ct-live", v); } };
  const settled = () => (Object.keys(REST) as (keyof Pose)[]).every((k) => Math.abs(cur[k] - target[k]) < EPS);

  const frame = (now: number) => {
    raf = 0;
    const dt = Math.min(64, now - (last || now - 16));
    last = now;
    const atRest = target === REST;
    const a = 1 - Math.exp(-dt / (atRest ? TAU_REST : TAU_FOLLOW));
    for (const k of Object.keys(REST) as (keyof Pose)[]) cur[k] += (target[k] - cur[k]) * a;
    if (settled()) {
      Object.assign(cur, target);
      write();
      if (atRest) { setLive(false); art.style.removeProperty("--ct-x"); last = 0; return; }   // back at rest: free the layer, stop the loop
      last = 0;
      return;                                                                                  // holding a pose: the next pointermove wakes the loop
    }
    write();
    raf = requestAnimationFrame(frame);
  };
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const release = () => { target = REST; if (live) wake(); };

  root.addEventListener("pointermove", (e: PointerEvent) => {
    if (!allowed()) { if (live) release(); return; }
    const r = art.getBoundingClientRect();
    if (r.width < 8) { release(); return; }                       // not laid out (hidden view)
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const reach = r.width * REACH;
    // unit vector toward the cursor, clamped to the reach (so the far corner of the island is not a huge angle)
    let dx = (e.clientX - cx) / reach, dy = (e.clientY - cy) / reach;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    target = {
      x: -dy * MAX_DEG,
      y: dx * MAX_DEG,
      s: over ? LIFT : 1,
      gx: Math.min(100, Math.max(0, 50 + ((e.clientX - cx) / r.width) * 100)),
      gy: Math.min(100, Math.max(0, 50 + ((e.clientY - cy) / r.height) * 100)),
      ga: over ? GLARE_NEAR : GLARE_FAR * (1 - Math.min(1, len)),
    };
    setLive(true);
    wake();
  }, { passive: true });

  root.addEventListener("pointerleave", release, { passive: true });
  // the island closes / the tab changes / the app hides: let go at once, without waiting for the loop
  document.addEventListener("visibilitychange", () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; Object.assign(cur, REST); target = REST; setLive(false); } });
}
