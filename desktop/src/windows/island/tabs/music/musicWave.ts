// Music background wave (Riff style): a pure black card with a slow ribbon of the album's colours drifting behind the player.
//
// ONE small canvas (160 x 90, stretched smooth over the island by CSS): 4 cover colours, each drawn as a row of 6 soft
// radial blobs that sit on a sine ribbon ("lighter" blend over transparent, the black comes from the layer under it).
// No CSS blur / filter (eco.css strips them and the GPU is small): the softness is in the radial gradients.
//
//  - drifts: every ribbon moves with a whole number of cycles per LOOP_S (24 s), so the loop closes without a jump;
//  - colours: topColours() (coverPalette.ts), cross-faded over FADE_MS (600 ms) when the song changes;
//  - paused = frozen (the loop ends, the last frame stays on the canvas);
//  - the loop only runs while the Music tab is active AND the window is really visible AND the wave is allowed;
//    Eco mode and game mode = no wave (plain black, music.ts keeps the black base), ~30 fps is enough for this slow drift.
//
// Off switch: MUSIC_WAVE_ON = false -> music.ts keeps the old album aurora (nothing else changes).

import { isReallyVisible, onVisibilityChange } from "../../../../shared/core/visibility";
import { isEco, onEcoChange } from "../../../../shared/core/eco";
import { topColours } from "./coverPalette";
import { GREY_WAVE } from "./waveColours";
import "./musicWave.css";

import { MUSIC_WAVE_ON } from "./waveFlag";
export { MUSIC_WAVE_ON };   // (the switch lives in waveFlag.ts)

const W = 160, H = 90;           // canvas pixels
const LOOP_S = 14;               // one full drift loop (was 24 s: too slow to notice, user 2026-11-27 "its not moving")
const FADE_MS = 600;             // colour cross-fade on a song change
const DRAW_MS = 33;              // ~30 fps
const RIBBONS = 4;               // number of cover colours asked for (the glow uses the first two)

type C = [number, number, number];
const parse = (s: string): C => { const p = s.split(",").map(Number); return [p[0] | 0, p[1] | 0, p[2] | 0]; };
const GREY: C[] = GREY_WAVE.map((c) => [c[0], c[1], c[2]] as C);

// claude 2026-11-30 (GLOW-FLOW, user: "the glow should flow from the small player into the big player"): the small player / pill glow (islandWave.ts, `.iw`)
// and the big player's glow are two instances of this wave. Each had its OWN clock, so at the small -> big morph the two glows sat in different places and the
// light jumped instead of flowing. ONE clock for all instances: the first one that draws in a frame moves it, the others read the same value, so every wave
// is always in the same phase and the cross-fade looks like ONE glow growing with the island. Restore = a private `tSec` per instance (see git history).
let clockT = 0, clockAt = 0;
function sharedClock(now: number, playing: boolean): number {
  if (now > clockAt) {
    const dt = Math.min(0.1, Math.max(0, (now - clockAt) / 1000));
    clockAt = now;
    if (playing) clockT = (clockT + dt) % (LOOP_S * 4);       // x4: multiples of the loop, so the wrap never jumps
  }
  return clockT;
}

export interface MusicWave {
  /** The layer to put into the Music view (after the .lm-bg layers). */
  el: HTMLElement;
  /** The cover whose colours the wave takes (null = no wave). */
  setCover(url: string | null): void;
  setPlaying(on: boolean): void;
  /** The Music tab is on screen (true) / left or the island closed (false). */
  setActive(on: boolean): void;
  /** Re-check eco / game mode / "allowed" now. */
  refresh(): void;
}

/** `allowed`: the caller's own gate (music.ts: the cover colours are followed, i.e. not the "island" theme). */
/** `cls`: extra class on the layer (islandWave.ts uses "iw" for the island-wide layer). */
export function createMusicWave(allowed: () => boolean, cls = ""): MusicWave {
  const canvas = document.createElement("canvas");
  canvas.className = "lm-wavecv";
  canvas.width = W;
  canvas.height = H;
  const box = document.createElement("div");
  box.className = cls ? `lm-wavebox ${cls}` : "lm-wavebox";
  box.setAttribute("aria-hidden", "true");
  box.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let active = false, playing = false, hasColours = false;
  let coverUrl: string | null = null;
  let token = 0, raf = 0, lastDraw = 0, tSec = 0, fadeStart = 0;
  let cur: C[] = GREY.slice(0, RIBBONS), from: C[] = cur, to: C[] = cur;
  let unVis: (() => void) | null = null, unEco: (() => void) | null = null;

  const gameMode = (): boolean => !!document.getElementById("island")?.classList.contains("game-mode");
  const canRun = (): boolean => MUSIC_WAVE_ON && !isEco() && !gameMode() && allowed();
  const shouldRun = (): boolean => !!ctx && hasColours && active && isReallyVisible() && canRun();

  function draw(): void {
    if (!ctx) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    const P = (tSec / LOOP_S) * Math.PI * 2;
    // flippy 2026-11-27 (user's Arcane screenshot: "EXACTLY LIKE THIS"): NOT ribbons any more. ONE big soft glow in the main cover
    // colour that sits right of the middle and leans down to the right, a lighter core inside it, a smaller glow of the 2nd colour
    // low on the right. Left edge, top corners and the bottom stay BLACK. Each glow is an ellipse (radial gradient under a scale).
    // Every move is a whole number of cycles per LOOP_S, so the loop closes without a jump.
    // flippy 2026-11-27 (user screenshot: black-and-white cover = the glow burnt out to pure WHITE, lyrics unreadable): the "lighter" blend ADDS the
    // overlapping glows, so a light / grey colour reached 255. Now every colour is capped in brightness (tone), a grey cover (saturation < 0.2) gets a
    // dim soft grey glow (colour x 0.5, strength x 0.65) and no white core. Vivid covers (Arcane blue) are untouched (their lum is below the cap).
    const sat = (c: C): number => { const mx = Math.max(c[0], c[1], c[2]); return mx ? (mx - Math.min(c[0], c[1], c[2])) / mx : 0; };
    const lumOf = (c: C): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const tone = (c: C, cap: number, mul: number): C => {
      const l = lumOf(c);
      const m = (l > cap ? cap / l : 1) * mul;
      return [c[0] * m, c[1] * m, c[2] * m];
    };
    const isGrey = sat(cur[0]) < 0.2;
    // user 2026-11-29 (white cover = a soft grey glow, orange cover = a hard bright blob: "same softness for all colours, but not that soft"):
    // grey covers stay as they were (colour x0.5, strength x0.65); vivid covers now get a middle setting (colour x0.78, strength x0.82,
    // a less bright core). Before: x1 / x1 / core +28 % towards white.
    const aK = isGrey ? 0.65 : 0.82;
    const mulK = isGrey ? 0.5 : 0.78;
    const c0 = tone(cur[0], 150, mulK);
    const c1 = tone(cur[1 % cur.length], 150, mulK);
    const core: C = isGrey ? c0 : tone([c0[0] + (255 - c0[0]) * 0.18, c0[1] + (255 - c0[1]) * 0.18, c0[2] + (255 - c0[2]) * 0.18], 175, 1);
    const glow = (x: number, y: number, rx: number, ry: number, c: C, a: number): void => {
      a *= aK;                                    // grey covers: softer
      const rgb = `${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])}`;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx / ry, 1);                      // circle -> ellipse (wider than high)
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
      g.addColorStop(0, `rgba(${rgb},${a})`);
      g.addColorStop(0.4, `rgba(${rgb},${a * 0.62})`);
      g.addColorStop(0.75, `rgba(${rgb},${a * 0.2})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(-ry, -ry, ry * 2, ry * 2);
      ctx.restore();
    };
    // flippy 2026-11-27 (user: "its not moving"): the first drift was only 3-6 % of the canvas = invisible. Now each glow travels 9-18 % on its own
    // path (different directions / speeds, whole cycles per LOOP_S so the loop still closes) and breathes a little (radius +-10 %).
    const s1 = Math.sin(P), c1s = Math.cos(P), s2 = Math.sin(2 * P + 1.3), c2 = Math.cos(2 * P + 0.6), sm = Math.sin(-P + 2.1);
    // the big body of the glow: a diagonal chain of 3 overlapping glows (upper middle -> lower right)
    // user 2026-11-29 (lyrics view screenshot: "the colour is focused on the lyrics side, make it in the middle, a bit to the left"): every x
    // below moved left by ~0.18 (was body 0.50 / 0.64 / 0.78, core 0.62, accent 0.84 = centre ~0.65; now centre ~0.45). y, sizes, drift unchanged.
    glow(W * (0.32 + 0.10 * s1), H * (0.22 + 0.14 * c1s), W * (0.30 + 0.03 * s2), H * (0.62 + 0.06 * c2), c0, 0.78);
    glow(W * (0.46 + 0.09 * c1s), H * (0.46 + 0.16 * s1), W * (0.34 + 0.03 * c2), H * (0.70 + 0.06 * s2), c0, 0.9);
    glow(W * (0.60 + 0.08 * s2), H * (0.70 + 0.14 * sm), W * (0.26 + 0.03 * s1), H * (0.52 + 0.05 * c1s), c0, 0.62);
    // brighter core, like the lit-up area round the current lyric line
    glow(W * (0.44 + 0.12 * sm), H * (0.44 + 0.18 * c2), W * (0.20 + 0.02 * s1), H * (0.42 + 0.04 * c2), core, 0.55);
    // small accent of the 2nd colour, low on the right (the faint second blob in the screenshot)
    glow(W * (0.66 + 0.08 * c1s), H * (0.88 + 0.08 * s2), W * 0.18, H * 0.34, c1, 0.34);
  }

  function frame(now: number): void {
    raf = 0;
    if (!shouldRun()) { sync(); return; }                       // not allowed any more (eco / game / hidden): fade out + stop; sync() restarts it when it may run again
    if (now - lastDraw >= DRAW_MS) {
      lastDraw = now;
      tSec = sharedClock(now, playing);                         // the shared clock (see sharedClock): every wave is in the same phase
      if (fadeStart > 0) {
        const k = Math.min(1, (now - fadeStart) / FADE_MS);
        const e = k * k * (3 - 2 * k);
        cur = to.map((t, i) => {
          const f = from[i % from.length];
          return [f[0] + (t[0] - f[0]) * e, f[1] + (t[1] - f[1]) * e, f[2] + (t[2] - f[2]) * e] as C;
        });
        if (k >= 1) { fadeStart = 0; cur = to.map((t) => [t[0], t[1], t[2]] as C); }
      }
      draw();
    }
    // claude 2026-11-29 (paused wave kept the OLD song's colour): keep looping while a fade is pending (fadeStart > 0), not only while it is
    // inside FADE_MS. A fade whose time had already passed (colours resolved while the tab was hidden) used to end the loop on the first,
    // throttled frame, so a paused wave never reached its new colours until play. The draw branch above clears fadeStart when it is done.
    if (playing || fadeStart > 0) raf = requestAnimationFrame(frame);
  }

  function start(): void {
    if (raf) return;
    lastDraw = performance.now();
    tSec = clockT;                                               // join the shared clock at once (the first frame already matches the other wave)
    draw();                                                      // the frozen frame is always there, even while paused
    if (playing || fadeStart > 0) raf = requestAnimationFrame(frame);
  }
  function stop(): void {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  function sync(): void {
    const run = shouldRun();
    box.classList.toggle("on", run);
    if (run) start(); else stop();
  }

  function setColours(cols: C[]): void {
    const first = !hasColours;
    from = first ? cols : cur.map((c) => [c[0], c[1], c[2]] as C);
    to = cols;
    if (first) cur = cols.map((c) => [c[0], c[1], c[2]] as C);
    fadeStart = first ? 0 : performance.now();
    hasColours = true;
    stop();                                                      // restart so a paused wave still fades to the new colours
    sync();
  }

  return {
    el: box,
    setCover(url) {
      if (url === coverUrl && (hasColours || url === null)) return;   // same cover again (updateTheme runs often): no new fade
      coverUrl = url;
      const mine = ++token;
      if (!url) { hasColours = false; fadeStart = 0; sync(); return; }
      void topColours(url, RIBBONS).then((cols) => {
        if (mine !== token) return;                              // a newer song already asked
        setColours((cols && cols.length ? cols.map(parse) : GREY.slice(0, RIBBONS)));
      });
    },
    setPlaying(on) {
      if (on === playing) return;
      playing = on;
      if (on) { stop(); sync(); }                                // resume: restart the loop (lastNow reset, no time jump)
    },
    setActive(on) {
      if (on === active) return;
      active = on;
      if (on) {
        unVis = onVisibilityChange(() => sync());
        unEco = onEcoChange(() => sync());
      } else {
        unVis?.(); unVis = null;
        unEco?.(); unEco = null;
      }
      sync();
    },
    refresh() { sync(); },
  };
}
