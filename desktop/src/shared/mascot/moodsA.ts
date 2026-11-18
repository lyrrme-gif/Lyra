// Mood layer, part A: the Cloud, the Fox and the Cat. Each gets its OWN way of Idle, Thinking, Talking,
// Listening and Surprised (see MoodStyle in characters.ts and moodsKit.ts for the shared bits):
//   Cloud: a baby cloud drifts round it, static sparks while it thinks, word-puffs, a flash and a "!" when startled.
//   Fox:   ear flicks and twitching whiskers, scratches its chin, yips, ears and tail shoot up when startled.
//   Cat:   loaf-squish and kitten eyes, bats a ball of yarn, meows, shock lines and a "!" when startled.

import { CHAR_DEFS, type Look } from "./characters";
import { TAU, quiet, restOf, talkOf, spike, faceX, habit, sparkle, exclaim, eyeShine, mouth, incoming, outgoing, shockLines } from "./moodsKit";

// ── Cloud ───────────────────────────────────────────────────────────────────────
function babyCloud(l: Look, front: boolean): void {
  const a = restOf(l);
  if (a < 0.03 || quiet(l)) return;
  const { x, R, rx, ry, t } = l;
  const ph = t * 0.5;
  if ((Math.sin(ph) >= 0) !== front) return;                       // passes behind the body, then in front of it
  const k = R * (0.9 + 0.15 * Math.sin(ph));
  x.save();
  x.globalAlpha = a;
  x.translate(Math.cos(ph) * rx * 1.08, -ry * 0.88 + Math.sin(ph) * R * 0.2 + Math.sin(t * 2) * R * 0.02);
  x.fillStyle = "#f6f7fb"; x.strokeStyle = "rgba(110,118,150,.4)"; x.lineWidth = R * 0.025;
  for (const [dx, dy, r] of [[-0.11, 0.03, 0.09], [0, -0.03, 0.125], [0.11, 0.03, 0.09]] as const) {
    x.beginPath(); x.arc(dx * k, dy * k, r * k, 0, TAU); x.fill(); x.stroke();
  }
  x.restore();
}

CHAR_DEFS.cloud.mood = {
  move({ t, rest, talk, think, listen, surprise }) {
    const puff = habit(t, 7.3, 1.4) * rest;                         // now and then it puffs up and lets the air out
    const br = Math.sin(t * 1.7);
    return {
      sy: 0.014 * br * rest + 0.05 * puff + 0.06 * surprise,
      sx: -0.008 * br * rest + 0.05 * puff + 0.08 * surprise + 0.03 * listen * (0.5 + 0.5 * Math.sin(t * 4)),
      tilt: Math.sin(t * 0.6) * 0.02 * rest + Math.sin(t * 5) * 0.04 * talk + (0.07 + 0.025 * Math.sin(t * 2.4)) * listen + Math.sin(t * 2.2) * 0.025 * think,
      oy: -0.012 * talk * Math.abs(Math.sin(t * 9)),
      es: 0.1 * listen + 0.22 * surprise,
    };
  },
  behind(l) {
    if (quiet(l)) return;
    babyCloud(l, false);
    const sp = spike(l);
    if (sp > 0.03) {                                                // a flash of light behind it
      const { x, R } = l, GR = R * 1.38, g = x.createRadialGradient(0, 0.05 * R, R * 0.35, 0, 0.05 * R, GR);
      g.addColorStop(0, `rgba(255,240,150,${(0.6 * sp).toFixed(3)})`); g.addColorStop(1, "rgba(255,240,150,0)");
      x.fillStyle = g; x.beginPath(); x.arc(0, 0.05 * R, GR, 0, TAU); x.fill();
    }
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, sp = spike(l);
    babyCloud(l, true);
    eyeShine(l, "star", Math.max(r * 0.9, l.listen * 0.9, sp), "#ffffff");
    if (th > 0.05) {                                                // static: a storm is brewing in its head
      x.save(); x.lineCap = "round"; x.lineJoin = "round";
      for (let k = 0; k < 3; k++) {
        const f = Math.max(0, Math.sin(t * (7 + k * 3.3) + k * 2.1)) ** 8;
        if (f < 0.05) continue;
        const bx = (k - 1) * R * 0.55, by = -R * (0.98 - (k === 1 ? 0 : 0.12));
        const pts: Array<[number, number]> = [[0, 0], [0.09, -0.14], [-0.05, -0.2], [0.07, -0.36], [-0.02, -0.42]];
        for (const [w, col] of [[0.07, `rgba(255,226,90,${(f * th).toFixed(3)})`], [0.025, `rgba(255,255,255,${(f * th).toFixed(3)})`]] as Array<[number, string]>) {
          x.strokeStyle = col; x.lineWidth = R * w;
          x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(bx + a * R, by + b * R) : x.moveTo(bx + a * R, by + b * R))); x.stroke();
        }
      }
      x.restore();
    }
    if (tk > 0.05) {                                                // it speaks: a little mouth and puffs of word
      mouth(l, tk, "#2a2236", 0.52, 0.1);
      for (let i = 0; i < 2; i++) {
        const ph = (t * 1.5 + i * 0.5) % 1, al = (1 - ph) * Math.min(1, tk * 2) * 0.85;
        x.save();
        x.fillStyle = `rgba(255,255,255,${al.toFixed(3)})`; x.strokeStyle = `rgba(150,160,205,${(al * 0.7).toFixed(3)})`; x.lineWidth = R * 0.02;
        x.beginPath(); x.arc(faceX(l) + R * (0.3 + ph * 0.9), R * (0.52 - ph * 0.3), R * (0.05 + 0.07 * ph), 0, TAU); x.fill(); x.stroke();
        x.restore();
      }
    }
    if (sp > 0.05) exclaim(x, rx * 0.62, -ry * 0.9 - R * (0.45 + 0.1 * (1 - sp)), R * 0.62 * Math.min(1, sp * 1.25), "#ffd84d", "#c98a00");
  },
};

// ── Fox ─────────────────────────────────────────────────────────────────────────
const FOX_ORANGE = "rgb(235,117,46)", FOX_DARK = "#5b2d17";

CHAR_DEFS.fox.mood = {
  move({ t, rest, talk, think, listen, surprise }) {
    const hop = habit(t, 8.4, 0.55, 2) * rest;                      // a tiny hop of impatience
    return {
      sy: 0.012 * Math.sin(t * 2.1) * rest + 0.08 * surprise - 0.05 * hop,
      sx: -0.05 * surprise + 0.04 * hop,
      tilt: Math.sin(t * 0.8) * 0.02 * rest + Math.sin(t * 6) * 0.05 * talk - (0.1 + 0.02 * Math.sin(t * 2)) * listen + Math.sin(t * 1.5) * 0.05 * think,
      oy: -0.05 * hop - 0.015 * talk * Math.abs(Math.sin(t * 12)),
      es: 0.1 * listen + 0.22 * surprise,
    };
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, sp = spike(l);
    eyeShine(l, "dot", Math.max(r * 0.9, l.listen * 0.9, sp));
    if (r > 0.03) {                                                 // whiskers that twitch every few seconds
      const tw = habit(t, 5.1, 0.8, 1), dx = faceX(l);
      x.save(); x.globalAlpha = r; x.strokeStyle = "rgba(91,45,23,.5)"; x.lineWidth = R * 0.025; x.lineCap = "round";
      for (const sd of [-1, 1]) for (const k of [-1, 1]) {
        x.beginPath(); x.moveTo(dx + sd * R * 0.3, R * 0.36 + k * R * 0.03); x.lineTo(dx + sd * (R * 0.72 + tw * R * 0.05), R * 0.36 + k * R * 0.1 - tw * R * 0.04); x.stroke();
      }
      x.restore();
    }
    if (th > 0.05) {                                                // thinking: it scratches its chin with a socked paw
      const tap = Math.abs(Math.sin(t * 5)) * R * 0.04 * th;
      const sx = rx * 0.82, sy = ry * 0.66, ex = R * 0.36, ey = R * 0.66 - tap, mx = sx + (ex - sx) * 0.55, my = sy + (ey - sy) * 0.55;
      x.save(); x.globalAlpha = Math.min(1, th * 1.5); x.lineCap = "round";
      x.strokeStyle = FOX_ORANGE; x.lineWidth = R * 0.26;
      x.beginPath(); x.moveTo(sx, sy); x.lineTo(mx, my); x.stroke();
      x.strokeStyle = FOX_DARK; x.beginPath(); x.moveTo(mx, my); x.lineTo(ex, ey); x.stroke();
      x.restore();
    }
    if (tk > 0.05) { mouth(l, tk, "#4a2314", 0.5, 0.1); outgoing(l, "235,117,46", tk, rx * 0.72, R * 0.3); }   // a yip
    incoming(l, "235,117,46", l.listen);
    if (sp > 0.05) exclaim(x, 0, -ry * 1.9, R * 0.62 * Math.min(1, sp * 1.25), "#ff7a3d", "#8a3010");
  },
};

// ── Cat ─────────────────────────────────────────────────────────────────────────
CHAR_DEFS.cat.mood = {
  move({ t, rest, talk, think, listen, surprise }) {
    const loaf = habit(t, 9.2, 1.6, 3) * rest;                      // it settles into a loaf for a moment
    return {
      sy: 0.016 * Math.sin(t * 1.2) * rest - 0.045 * loaf + 0.11 * surprise,
      sx: 0.03 * loaf - 0.07 * surprise,
      tilt: Math.sin(t * 0.7) * 0.015 * rest + Math.sin(t * 7) * 0.04 * talk + (0.11 + 0.02 * Math.sin(t * 2.3)) * listen + 0.06 * think,
      oy: -0.012 * talk * Math.abs(Math.sin(t * 10)),
      es: 0.12 * listen + 0.2 * surprise,
    };
  },
  front(l) {
    if (quiet(l)) return;
    const { x, R, rx, ry, t } = l;
    const r = restOf(l), tk = talkOf(l), th = l.think, sp = spike(l);
    eyeShine(l, "double", Math.max(r * 0.95, l.listen * 0.95, sp));
    if (r > 0.03) {                                                 // a twinkle on the cheek now and then
      const tw = habit(t, 6.7, 1.1, 2) * r;
      if (tw > 0.03) { x.save(); x.fillStyle = `rgba(255,170,200,${tw.toFixed(3)})`; sparkle(x, rx * 0.7, R * 0.2 - tw * R * 0.1, R * 0.1 * tw + R * 0.03); x.restore(); }
    }
    if (th > 0.05) {                                                // thinking: it bats a ball of yarn about
      const bx = rx * 0.95 * Math.sin(t * 1.3), by = ry * 0.98, ang = t * 3 * Math.cos(t * 1.3);
      x.save(); x.globalAlpha = Math.min(1, th * 1.5); x.lineCap = "round";
      x.strokeStyle = "#e58aa6"; x.lineWidth = R * 0.03;
      x.beginPath(); x.moveTo(bx, by); x.quadraticCurveTo(bx - Math.sign(Math.cos(t * 1.3)) * R * 0.3, by + R * 0.28, bx - Math.sign(Math.cos(t * 1.3)) * R * 0.6, by + R * 0.12); x.stroke();
      x.translate(bx, by); x.rotate(ang);
      x.fillStyle = "#ff9fb5"; x.strokeStyle = "#d6607e"; x.lineWidth = R * 0.03;
      x.beginPath(); x.arc(0, 0, R * 0.2, 0, TAU); x.fill(); x.stroke();
      x.strokeStyle = "rgba(255,255,255,.7)";
      for (const o of [-0.08, 0.04, 0.13]) { x.beginPath(); x.arc(0, o * R, R * 0.15, 0.3, 2.7); x.stroke(); }
      x.restore();
    }
    if (tk > 0.05) { mouth(l, tk, "#a63d58", 0.5, 0.09); outgoing(l, "150,160,230", tk, rx * 0.7, R * 0.3); }   // a meow
    incoming(l, "150,160,230", l.listen);
    if (sp > 0.05) {
      shockLines(l, sp, "244,143,176", [-0.55, -0.25, 0.05, 0.35, Math.PI - 0.35, Math.PI - 0.05, Math.PI + 0.25, Math.PI + 0.55]);
      exclaim(x, rx * 1.3, -ry * 0.55, R * 0.58 * Math.min(1, sp * 1.25), "#ff8fb0", "#a63d58");
    }
  },
};
