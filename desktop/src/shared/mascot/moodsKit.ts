// Shared drawing bits for the mood layer (moodsA/B/C.ts): the little things every character builds its own
// Idle / Thinking / Talking / Listening / Surprised from. All of it draws in "body space" like characters.ts
// (origin = middle of the body, R = body unit, +y down) and fades with the amounts on Look (rest, talk,
// think, listen, surprise), so nothing here ever needs a state of its own.

import type { Look } from "./characters";

export const TAU = Math.PI * 2;

/** The mood layer stays out of the way while the Mochi is angry, dizzy or saying hello. */
export const quiet = (l: Look): boolean => (l.rage ?? 0) > 0.08 || (l.dizzy ?? 0) > 0.05 || (l.hello ?? 0) > 0.01;
export const restOf = (l: Look): number => l.rest ?? 0;
export const talkOf = (l: Look): number => l.talk ?? 0;
/** 1 right at the gasp, back to 0 once it has settled (the Surprised mood itself keeps a low ~0.4 level). */
export const spike = (l: Look): number => Math.min(1, Math.max(0, ((l.surprise ?? 0) - 0.35) / 0.65));
/** x of the nose / mouth: it turns with the face. */
export const faceX = (l: Look): number => Math.sin(l.yaw) * l.rx * 0.72;

/** A habit: 0 most of the time, then a smooth 0..1..0 bump of `len` seconds once every `every` seconds. */
export function habit(t: number, every: number, len: number, off = 0): number {
  const p = (t + off) % every;
  return p < len ? Math.sin((p / len) * Math.PI) : 0;
}

/** A four-point sparkle. */
export function sparkle(x: CanvasRenderingContext2D, px: number, py: number, s: number): void {
  x.beginPath();
  x.moveTo(px, py - s); x.quadraticCurveTo(px + s * 0.12, py - s * 0.12, px + s, py);
  x.quadraticCurveTo(px + s * 0.12, py + s * 0.12, px, py + s); x.quadraticCurveTo(px - s * 0.12, py + s * 0.12, px - s, py);
  x.quadraticCurveTo(px - s * 0.12, py - s * 0.12, px, py - s);
  x.fill();
}

/** A "!" drawn from paths (never a font). `s` = height in px, it is centred on (px, py). */
export function exclaim(x: CanvasRenderingContext2D, px: number, py: number, s: number, fill: string, edge: string): void {
  if (s < 1) return;
  x.save();
  x.translate(px, py); x.scale(s / 1.4, s / 1.4);
  x.lineJoin = "round"; x.lineWidth = 0.1; x.strokeStyle = edge; x.fillStyle = fill;
  x.beginPath();
  x.moveTo(-0.17, -0.62); x.quadraticCurveTo(0, -0.78, 0.17, -0.62); x.lineTo(0.1, 0.1); x.quadraticCurveTo(0, 0.2, -0.1, 0.1);
  x.closePath(); x.stroke(); x.fill();
  x.beginPath(); x.arc(0, 0.42, 0.12, 0, TAU); x.stroke(); x.fill();
  x.restore();
}

/** Highlights in the eyes, so a resting / listening / startled Mochi looks alive and not just two dots.
 *  kind: "star" (twinkles), "dot", "double" (a big and a small one, kitten eyes) or "oval". */
export function eyeShine(l: Look, kind: "star" | "dot" | "double" | "oval", a: number, col = "#ffffff"): void {
  if (a < 0.03) return;
  const { x, R, t } = l;
  x.save();
  x.globalAlpha = Math.min(1, a);
  x.fillStyle = col;
  for (const e of l.eyes ?? []) {
    const ox = e.ex + R * 0.1 * e.fx, oy = e.ey - R * 0.13 * e.fy;
    if (kind === "star") sparkle(x, ox, oy, R * 0.1 * (0.8 + 0.3 * Math.sin(t * 3 + e.sd)));
    else if (kind === "dot") { x.beginPath(); x.arc(ox, oy, R * 0.065, 0, TAU); x.fill(); }
    else if (kind === "oval") { x.beginPath(); x.ellipse(ox, oy, R * 0.06, R * 0.095, 0, 0, TAU); x.fill(); }
    else {
      x.beginPath(); x.arc(ox, oy, R * 0.085, 0, TAU); x.fill();
      x.beginPath(); x.arc(e.ex - R * 0.08 * e.fx, e.ey + R * 0.12 * e.fy, R * 0.036, 0, TAU); x.fill();
    }
  }
  x.restore();
}

/** A small speaking mouth at height `y` (in R) under the eyes, as open as `open` (0..1). */
export function mouth(l: Look, open: number, col: string, y: number, w = 0.1, tongue = "#ff8fa3"): void {
  if (open < 0.06) return;
  const { x, R } = l;
  const o = Math.min(1, open);
  x.save();
  x.translate(faceX(l) * 1.25, R * y);
  x.fillStyle = col;
  x.beginPath(); x.ellipse(0, R * 0.03 * o, R * (w * 0.8 + w * 0.5 * o), R * (0.02 + 0.11 * o), 0, 0, TAU); x.fill();
  if (o > 0.5) { x.fillStyle = tongue; x.beginPath(); x.ellipse(0, R * (0.07 * o + 0.02), R * w * 0.5, R * 0.035 * o, 0, 0, TAU); x.fill(); }
  x.restore();
}

/** Sound arriving: arcs that close in on both sides of the head (Listening). `rgb` = "r,g,b". */
export function incoming(l: Look, rgb: string, a: number): void {
  if (a < 0.04) return;
  const { x, R, t } = l;
  x.save();
  x.lineCap = "round"; x.lineWidth = R * 0.05;
  for (const sd of [-1, 1]) for (let i = 0; i < 2; i++) {
    const ph = (t * 1.1 + i * 0.5 + (sd > 0 ? 0 : 0.25)) % 1;
    const al = (ph < 0.25 ? ph / 0.25 : 1 - (ph - 0.25) / 0.75) * a;
    x.strokeStyle = `rgba(${rgb},${(al * 0.85).toFixed(3)})`;
    const r = R * (1.95 - 0.6 * ph);
    x.beginPath();
    if (sd > 0) x.arc(0, -R * 0.05, r, -0.5, 0.5); else x.arc(0, -R * 0.05, r, Math.PI - 0.5, Math.PI + 0.5);
    x.stroke();
  }
  x.restore();
}

/** Sound leaving: arcs that spread out from the mouth, to the right (Talking). */
export function outgoing(l: Look, rgb: string, a: number, cx: number, cy: number): void {
  if (a < 0.08) return;
  const { x, R, t } = l;
  x.save();
  x.lineCap = "round"; x.lineWidth = R * 0.05;
  for (let i = 0; i < 2; i++) {
    const ph = (t * 2.2 + i * 0.5) % 1;
    x.strokeStyle = `rgba(${rgb},${((1 - ph) * Math.min(1, a * 1.6) * 0.8).toFixed(3)})`;
    x.beginPath(); x.arc(cx, cy, R * (0.25 + 0.45 * ph), -0.7, 0.7); x.stroke();
  }
  x.restore();
}

/** Manga "shock" lines around the head at the given angles (radians, 0 = right, -PI/2 = up). */
export function shockLines(l: Look, a: number, rgb: string, angles: number[]): void {
  if (a < 0.05) return;
  const { x, R, rx, ry } = l;
  x.save();
  x.lineCap = "round"; x.lineWidth = R * 0.055; x.strokeStyle = `rgba(${rgb},${Math.min(1, a).toFixed(3)})`;
  const len = R * (0.14 + 0.2 * a), gap = 1.12 + 0.1 * (1 - a);
  for (const ang of angles) {
    const c = Math.cos(ang), s = Math.sin(ang);
    x.beginPath(); x.moveTo(c * rx * gap, s * ry * gap); x.lineTo(c * (rx * gap + len), s * (ry * gap + len)); x.stroke();
  }
  x.restore();
}
