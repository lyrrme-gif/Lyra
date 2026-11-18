// Mood layer, part B: the Bunny and the Panda (see moodsA.ts / moodsKit.ts for the idea).
//   Bunny: hops on the spot, munches (cheeks pulse), nibbles a carrot while it thinks, perky ears-and-arcs when listening.
//   Panda: slow and sleepy: a bamboo leaf drifts past, dark pupils in its white eyes, cups a paw behind its ear to listen,
//          crunches bamboo bits while it thinks, tiny pupils and a white "!" when startled.

import { CHAR_DEFS, type Look } from "./characters";
import { TAU, quiet, restOf, talkOf, spike, faceX, habit, sparkle, exclaim, eyeShine, mouth, incoming, outgoing } from "./moodsKit";

// ── Bunny ───────────────────────────────────────────────────────────────────────
CHAR_DEFS.bunny.mood = {
  move({ t, rest, talk, think, listen, surprise }) {
    const hop = habit(t, 5.6, 0.6, 1) * rest;                       // a little hop on the spot every few seconds
    return {
      sy: 0.012 * Math.sin(t * 2.4) * rest + 0.05 * hop + 0.1 * surprise,
      sx: -0.03 * hop - 0.05 * surprise,
      tilt: Math.sin(t * 0.9) * 0.02 * rest + Math.sin(t * 7) * 0.04 * talk - 0.06 * listen + Math.sin(t * 1.8) * 0.03 * think,
      oy: -0.08 * hop - 0.02 * talk * Math.abs(Math.sin(t * 9)) - 0.05 * surprise,
      es: 0.12 * listen + 0.2 * surprise,
    };
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, sp = spike(l);
    eyeShine(l, "oval", Math.max(r * 0.95, l.listen * 0.95, sp));
    const munch = Math.max(habit(t, 6.2, 1.5, 2) * r, th * 0.8);    // idle: now and then it munches; thinking: it nibbles all the time
    if (munch > 0.03) {                                             // cheeks pulse as it chews
      const k = 0.5 + 0.5 * Math.sin(t * 11), dx = faceX(l);
      x.save(); x.fillStyle = `rgba(255,140,170,${(0.28 * munch).toFixed(3)})`;
      for (const sd of [-1, 1]) { x.beginPath(); x.ellipse(dx + sd * R * 0.78, R * 0.42, R * (0.2 + 0.05 * k * munch), R * (0.12 + 0.03 * k * munch), 0, 0, TAU); x.fill(); }
      x.restore();
    }
    if (th > 0.05) {                                                // a carrot it nibbles on
      const bob = Math.abs(Math.sin(t * 8)) * R * 0.025 * th;
      x.save(); x.globalAlpha = Math.min(1, th * 1.5);
      x.translate(faceX(l) * 0.9 + R * 0.12, R * 0.74 - bob); x.rotate(-0.55);
      x.fillStyle = "#ff8a2b"; x.strokeStyle = "#c4601a"; x.lineWidth = R * 0.025; x.lineJoin = "round";
      x.beginPath(); x.moveTo(-R * 0.3, 0); x.lineTo(R * 0.24, -R * 0.1); x.lineTo(R * 0.24, R * 0.1); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = "#5fd16a";
      x.beginPath(); x.ellipse(R * 0.32, -R * 0.05, R * 0.11, R * 0.045, -0.5, 0, TAU); x.ellipse(R * 0.32, R * 0.05, R * 0.11, R * 0.045, 0.5, 0, TAU); x.fill();
      x.restore();
    }
    if (tk > 0.05) { mouth(l, tk, "#a63d58", 0.52, 0.09); outgoing(l, "239,125,159", tk, rx * 0.72, R * 0.3); }
    incoming(l, "239,125,159", l.listen);
    if (sp > 0.05) exclaim(x, rx * 1.25, -ry * 0.95, R * 0.6 * Math.min(1, sp * 1.25), "#ff6f9c", "#a63d58");
  },
};

// ── Panda ───────────────────────────────────────────────────────────────────────
const PANDA_INK = "#23232b";

/** Dark pupils in the white eyes (`r` in R: big = calm / curious, tiny = startled). */
function pupils(l: Look, r: number, a: number): void {
  if (a < 0.03) return;
  const { x, R } = l;
  x.save(); x.globalAlpha = Math.min(1, a); x.fillStyle = PANDA_INK;
  for (const e of l.eyes ?? []) { x.beginPath(); x.arc(e.ex + Math.sin(l.yaw) * R * 0.05, e.ey + R * 0.02, R * r * Math.max(0.5, e.fx), 0, TAU); x.fill(); }
  x.restore();
}

CHAR_DEFS.panda.mood = {
  move({ t, rest, talk, think, listen, surprise }) {
    return {
      sy: 0.022 * Math.sin(t * 1.1) * rest + 0.07 * surprise,                         // a big, slow breath
      sx: -0.012 * Math.sin(t * 1.1) * rest - 0.04 * surprise,
      tilt: Math.sin(t * 0.5) * 0.03 * rest + Math.sin(t * 3) * 0.05 * talk + 0.08 * listen + Math.sin(t * 1.2) * 0.03 * think,
      oy: -0.01 * talk * Math.abs(Math.sin(t * 6)),
      es: 0.08 * listen + 0.2 * surprise,
    };
  },
  behind(l) {
    if (quiet(l)) return;
    const a = restOf(l);
    if (a < 0.03) return;
    const { x, R, rx, ry, t } = l;
    const ph = (t / 6) % 1;                                         // a bamboo leaf drifts down past it, once every 6 s
    x.save();
    x.globalAlpha = a * Math.sin(ph * Math.PI);
    x.translate(rx * 1.25 + Math.sin(ph * 9) * R * 0.18, -ry * 1.3 + ph * R * 2.9);
    x.rotate(Math.sin(ph * 9 + 1) * 0.9);
    x.fillStyle = "#6fcf6a"; x.strokeStyle = "#2f7d3a"; x.lineWidth = R * 0.02;
    x.beginPath(); x.moveTo(-R * 0.18, 0); x.quadraticCurveTo(0, -R * 0.1, R * 0.18, 0); x.quadraticCurveTo(0, R * 0.1, -R * 0.18, 0); x.fill(); x.stroke();
    x.restore();
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, ls = l.listen, sp = spike(l);
    pupils(l, 0.1, Math.max(r * 0.9, ls, th * 0.6) * (1 - sp));
    pupils(l, 0.045, sp);                                           // startled: tiny pupils in huge white eyes
    if (r > 0.03) {                                                 // idle: a little glint of sleepiness, a sparkle when it wakes up to it
      const tw = habit(t, 8.3, 1.2, 4) * r;
      if (tw > 0.03) { x.save(); x.fillStyle = `rgba(190,255,200,${tw.toFixed(3)})`; sparkle(x, -rx * 0.85, -ry * 0.2 - tw * R * 0.1, R * 0.09 * tw + R * 0.03); x.restore(); }
    }
    if (th > 0.05) {                                                // crumbs of bamboo fly from its chewing
      for (let i = 0; i < 3; i++) {
        const ph = (t * 1.3 + i / 3) % 1;
        x.save(); x.globalAlpha = (1 - ph) * Math.min(1, th * 1.5); x.fillStyle = "#7fbf5a";
        x.beginPath(); x.arc(faceX(l) * 0.9 + (i - 1) * R * 0.18 * (0.5 + ph), R * 0.58 + ph * R * 0.45, R * 0.035, 0, TAU); x.fill();
        x.restore();
      }
    }
    if (tk > 0.05) { mouth(l, tk, PANDA_INK, 0.56, 0.11); outgoing(l, "190,190,230", tk, rx * 0.72, R * 0.32); }
    if (ls > 0.05) {                                                // listening: a paw cupped behind the ear
      const k = Math.min(1, ls * 1.5), tw = Math.sin(t * 2.2) * R * 0.015;
      x.save(); x.globalAlpha = k;
      x.translate(rx * 0.98, -ry * 0.12 + tw); x.rotate(0.35);
      x.fillStyle = PANDA_INK; x.strokeStyle = "rgba(190,190,230,.45)"; x.lineWidth = R * 0.03;
      x.beginPath(); x.ellipse(0, 0, R * 0.2, R * 0.28, 0, 0, TAU); x.fill(); x.stroke();
      x.restore();
      incoming(l, "190,190,230", ls);
    }
    if (sp > 0.05) exclaim(x, rx * 1.1, -ry * 1.05, R * 0.6 * Math.min(1, sp * 1.25), "#ffffff", PANDA_INK);
  },
};
