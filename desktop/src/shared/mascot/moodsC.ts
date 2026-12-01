// Mood layer, part C: the two Hollow Knight Mochis (see moodsA.ts / moodsKit.ts for the idea). They wear masks and have
// no mouth, so each one does Talking in its own way instead:
//   Knight:  quiet. Soul motes rise from him, he gathers a soul orb to think, soul ripples spread when he "speaks".
//   Grimm:   embers rise, a ring of flame turns while he thinks, the flames flare with his voice and burst when startled.

import { CHAR_DEFS, type Look } from "./characters";
import { TAU, quiet, restOf, talkOf, spike, habit, exclaim, eyeShine, incoming, shockLines } from "./moodsKit";

/** A soft round glow. `rgb` = "r,g,b". Keep r <= ~1.5 R so it fades out inside the canvas. */
function glow(l: Look, cx: number, cy: number, r: number, rgb: string, a: number): void {
  if (a < 0.02 || r < 1) return;
  const { x } = l;
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, `rgba(${rgb},${Math.min(1, a).toFixed(3)})`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill();
}

/** A bright mote with a soft halo. */
function mote(l: Look, cx: number, cy: number, r: number, rgb: string, a: number): void {
  if (a < 0.02) return;
  glow(l, cx, cy, r * 3, rgb, a * 0.55);
  l.x.fillStyle = `rgba(255,255,255,${Math.min(1, a).toFixed(3)})`;
  l.x.beginPath(); l.x.arc(cx, cy, r, 0, TAU); l.x.fill();
}

/** `n` flame tongues along the top of the head, `h` tall (in R). */
function tongues(l: Look, n: number, h: number, rgbOuter: string, rgbInner: string, a: number): void {
  if (a < 0.02 || h < 0.02) return;
  const { x, R, rx, ry, t } = l;
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI * 0.98 + (Math.PI * 0.96 * i) / Math.max(1, n - 1);
    const hh = R * h * (0.75 + 0.25 * Math.sin(t * 9 + i * 2.3)), w = R * 0.13, sway = Math.sin(t * 6 + i * 1.7) * w;
    for (const [sc, rgb] of [[1, rgbOuter], [0.55, rgbInner]] as Array<[number, string]>) {
      x.save();
      x.translate(Math.cos(ang) * rx * 0.94, Math.sin(ang) * ry * 0.94);
      x.rotate(ang + Math.PI / 2);
      x.beginPath();
      x.moveTo(-w * sc, 0); x.quadraticCurveTo(-w * 1.1 * sc, -hh * 0.5 * sc, sway * sc, -hh * sc); x.quadraticCurveTo(w * 1.1 * sc, -hh * 0.5 * sc, w * sc, 0);
      x.closePath(); x.fillStyle = `rgba(${rgb},${Math.min(1, a).toFixed(3)})`; x.fill();
      x.restore();
    }
  }
}

// ── Knight ──────────────────────────────────────────────────────────────────────
const SOUL = "190,215,255";
CHAR_DEFS.knight.mood = {
  move({ t, rest, talk, listen, surprise }) {
    return {
      sy: 0.01 * Math.sin(t * 1.3) * rest + 0.012 * talk * Math.sin(t * 8) + 0.08 * surprise,
      sx: -0.005 * Math.sin(t * 1.3) * rest - 0.04 * surprise,
      tilt: 0.035 * habit(t, 9, 1.6, 2) * rest - 0.07 * listen,       // a slight, formal bow now and then
      es: 0.08 * listen + 0.18 * surprise,
    };
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, ls = l.listen, sp = spike(l);
    eyeShine(l, "dot", Math.max(ls * 0.8, sp), "#d8e6ff");
    if (r > 0.03) for (let i = 0; i < 3; i++) {                     // soul motes rise slowly from his head
      const ph = (t / 5 + i / 3) % 1;
      mote(l, Math.sin(ph * 6 + i * 2) * R * 0.5 + (i - 1) * R * 0.45, -ry * 0.9 - ph * R * 1.0, R * 0.03, SOUL, r * Math.sin(ph * Math.PI) * 0.9);
    }
    if (th > 0.05) {                                                // thinking: he gathers a soul orb above his head
      const oy = -ry * 1.55, pr = R * (0.13 + 0.04 * Math.sin(t * 4));
      glow(l, 0, oy, pr * 4, SOUL, 0.5 * th);
      mote(l, 0, oy, pr, SOUL, th);
      for (let i = 0; i < 4; i++) {
        const ph = (t * 0.8 + i / 4) % 1, a = (i / 4) * TAU + t * 0.4;
        mote(l, Math.cos(a) * R * (1.2 - ph) * 1.1, oy + Math.sin(a) * R * (1.2 - ph) * 0.5, R * 0.025, SOUL, th * Math.sin(ph * Math.PI));
      }
    }
    if (tk > 0.05) {                                                // he cannot speak: soul ripples spread from the mask
      x.save(); x.lineWidth = R * 0.04;
      for (let i = 0; i < 3; i++) {
        const ph = (t * 1.4 + i / 3) % 1;
        x.strokeStyle = `rgba(${SOUL},${((1 - ph) * Math.min(1, tk * 1.6) * 0.8).toFixed(3)})`;
        x.beginPath(); x.ellipse(0, 0, rx * (1.0 + ph * 0.45), ry * (1.0 + ph * 0.45), 0, 0, TAU); x.stroke();
      }
      x.restore();
    }
    incoming(l, SOUL, ls);
    if (sp > 0.05) {
      glow(l, 0, 0, R * 1.35, SOUL, 0.35 * sp);
      shockLines(l, sp, SOUL, [-1.2, -0.9, -0.6, -0.3, 0.05, Math.PI - 0.05, Math.PI + 0.3, Math.PI + 0.6, Math.PI + 0.9, Math.PI + 1.2]);
      exclaim(x, rx * 1.15, -ry * 1.05, R * 0.6 * Math.min(1, sp * 1.25), "#f3f2f8", "#0d0d14");
    }
  },
};

// ── Grimm ───────────────────────────────────────────────────────────────────────
const EMBER = "255,80,90";
CHAR_DEFS.grimm.mood = {
  move({ t, rest, talk, listen, surprise }) {
    return {
      sy: 0.012 * Math.sin(t * 1.5) * rest + 0.012 * talk * Math.sin(t * 10) + 0.08 * surprise,
      sx: -0.05 * surprise,
      tilt: Math.sin(t * 0.8) * 0.02 * rest - 0.06 * listen,
      es: 0.1 * listen + 0.2 * surprise,
    };
  },
  behind(l) {
    if (quiet(l)) return;
    const tk = talkOf(l), sp = spike(l);
    tongues(l, 9, 0.12 + 0.5 * tk + 0.8 * sp, "235,50,70", "255,190,90", Math.min(1, 0.9 * Math.max(tk * 1.5, sp)));   // flames flare with his voice, burst when startled
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, ls = l.listen, sp = spike(l);
    eyeShine(l, "dot", Math.max(ls * 0.8, sp, r * 0.5), "#ffd0d6");
    if (r > 0.03) for (let i = 0; i < 4; i++) {                     // embers drift up from the flames
      const ph = (t / 4 + i / 4) % 1;
      mote(l, Math.sin(ph * 5 + i * 1.7) * rx * 0.8, -ry * 0.8 - ph * R * 1.1, R * 0.03, EMBER, r * Math.sin(ph * Math.PI));
    }
    if (th > 0.05) {                                                // thinking: a ring of little flames turns round his feet (the ritual)
      for (let i = 0; i < 6; i++) {
        const a = t * 1.6 + (i / 6) * TAU, px = Math.cos(a) * rx * 1.0, py = ry * 0.95 + Math.sin(a) * R * 0.2;
        if (Math.sin(a) < 0) continue;                              // only the half that passes in front of him
        const f = 1 + 0.2 * Math.sin(t * 12 + i);
        x.save(); x.globalAlpha = Math.min(1, th * 1.4); x.translate(px, py); x.scale(f, f);
        x.fillStyle = "rgba(235,50,70,.95)"; x.beginPath();
        x.moveTo(-R * 0.07, R * 0.04); x.quadraticCurveTo(-R * 0.09, -R * 0.08, 0, -R * 0.24); x.quadraticCurveTo(R * 0.09, -R * 0.08, R * 0.07, R * 0.04); x.closePath(); x.fill();
        x.fillStyle = "rgba(255,190,90,.95)"; x.beginPath(); x.ellipse(0, 0, R * 0.03, R * 0.07, 0, 0, TAU); x.fill();
        x.restore();
      }
    }
    if (tk > 0.05) {                                                // the voice: dark-red rings
      x.save(); x.lineWidth = R * 0.045;
      for (let i = 0; i < 2; i++) {
        const ph = (t * 1.8 + i * 0.5) % 1;
        x.strokeStyle = `rgba(${EMBER},${((1 - ph) * Math.min(1, tk * 1.6) * 0.8).toFixed(3)})`;
        x.beginPath(); x.ellipse(0, 0, rx * (1.0 + ph * 0.4), ry * (1.0 + ph * 0.4), 0, 0, TAU); x.stroke();
      }
      x.restore();
    }
    incoming(l, EMBER, ls);
    if (sp > 0.05) {
      glow(l, 0, 0, R * 1.4, "255,40,60", 0.4 * sp);
      exclaim(x, rx * 1.15, -ry * 1.05, R * 0.6 * Math.min(1, sp * 1.25), "#ff4d5f", "#f2eef4");
    }
  },
};
