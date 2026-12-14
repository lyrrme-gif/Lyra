// glass2Capture.ts: the live desktop picture BEHIND the island for the "Glass 2" theme, and the lens that bends it.
//
// GLASS2-RLG (2026-12-10): uses the SAME light capture as the Glass theme (src-tauri/src/glassdxgi.rs): the Rust side takes a picture of
// the screen behind the whole island window (the island itself is excluded), serves it as raw BGRA at http://glass.localhost/capture,
// and says "glass:frame" when a new one is ready. Nothing is polled while the desktop is still.
// GLASS2-LIGHT / GLASS2-WEBGL-LENS / GLASS2-EXACTBLUR / GLASS2-GLASSLENS: no JavaScript pixel work and no SVG filter. Per NEW picture:
//   1. the raw BGRA bytes go into a WebGL texture,
//   2. two small passes (horizontal + vertical gaussian, sigma BLUR_PX css px = what liquid-glass-react's blur(4px) did) turn it into the
//      blurred RGBA texture (the first pass also swaps BGRA -> RGBA),
//   3. one Kawase tap pass makes the barely blurred "sharp" level (half size) = the Glass theme's u_sharp,
//   4. a tiny pass averages the blurred picture into a LUM_W x LUM_H grid that is read back (mean luminance behind the island).
// Per redraw (new picture, or the layer moved / resized): ONE pass over canvas.lg-cap (the canvas under the glass rim rings) that does
// the lens of the Glass theme (glass/glassCanvas.ts COMPOSITE: curved meniscus, inward ray bend, prism rim, blur / sharp clarity mix that
// adapts to the desktop's brightness, vibrancy, antialiased pill edge). The veil, rim light and shadow stay Glass 2's own (library + css).
// While the island is expanded the lens covers many more pixels, so pictures are taken less often there (FRAME_EXPANDED_MS).
//
// Only runs while theme "glass2" is on (sync() starts / stops it). In the Settings preview (no Tauri) it does nothing.
// This file must not pull in the Tauri packages directly (tauriGuard.test.mjs): Tauri is reached through shared/core/tauriGuard only.

import { inPreview, invoke, listen } from "../../../shared/core/tauriGuard";
import { State } from "../../../shared/core/state";
import { GLASS2_BEND_MARGIN, GLASS2_EXPANDED, GLASS2_PILL } from "./glass2Settings";

const CAPTURE_URL = "http://glass.localhost/capture";
/** The lens covers the island: new pictures at most ~60 / s on the pill, ~30 / s expanded (GLASS2-FPS test, was 30 / 12; the Rust side MAX_FPS in glassdxgi.rs must allow it). */
const FRAME_PILL_MS = 16;
const FRAME_EXPANDED_MS = 33;
/** Sigma of the gaussian blur of the picture before the lens, in css px (liquid-glass-react used blur(4px)). 0 = (almost) sharp. */
const BLUR_PX = 4;
/** The blur shader loops over -24..24 taps: sigma (in capture pixels) is clamped so 3 * sigma fits. */
const MAX_SIGMA = 8;
/** The Glass theme's lens numbers (glass/glassCanvas.ts PRESET + COMPOSITE), css px where it says px. */
const LENS = {
  /** Inward ray bend at the rim. */
  refraction: 46,
  /** Share of the barely blurred desktop seen through the rim (0..1). */
  clarity: 0.82,
  /** Saturation boost (luminance preserving). */
  vibrancy: 1.38,
  /** Kawase sample offset of the sharp level. */
  kawaseOffset: 1.2,
};
/** Luminance grid (mean brightness behind the island): cells across / down the whole window. */
const LUM_W = 32;
const LUM_H = 18;
/** GLASS2-WATER: water ripples that follow the cursor over the island. A "drop" is spawned every `step` css px the cursor travels
 *  (at most every `minMs`); each one sends expanding rings through the lens for `life` s (the shader fades them out by 1.7 s: keep them
 *  equal) and bends the picture by up to `px` css px. The lens is redrawn every frame only while a drop is alive. on = false: no water. */
const RIPPLE = { on: true, step: 16, minMs: 45, life: 1.7, px: 10 };
/** Drops alive at once (the shader's drops[8]). */
const DROPS = 8;
/** GLASS2-LUCENT: the cursor bulge. The island swells toward the cursor when it is inside OR within `reach` css px of the island
 *  (magnified picture, thicker meniscus; no drawn ring). The strength follows the cursor with time constants `tauK` (swell in / out)
 *  and `tauPos` (position), in s. The lens is redrawn every frame only while the bulge is still moving. */
const BULGE = { reach: 56, tauK: 0.09, tauPos: 0.06 };
/** GLASS2-BEND: the glass EDGE bends outward toward the cursor (the silhouette itself, like a drop): up to `px` css px at the cursor, 
 *  a gaussian `sigma` css px wide along the edge. The canvas has a `margin` css px transparent border so the bump has room. */
const BEND = { margin: GLASS2_BEND_MARGIN, px: 16, sigma: 40 };

// Lens pass: draws into the canvas (y flipped so the picture is upright).
const VERT = `attribute vec2 a;
varying vec2 v;
void main() { v = a; gl_Position = vec4(a.x * 2.0 - 1.0, 1.0 - a.y * 2.0, 0.0, 1.0); }`;
// Blur / sharp / luminance passes: draw into a framebuffer texture (no flip: texture row t = a.y).
const VERT_FBO = `attribute vec2 a;
varying vec2 v;
void main() { v = a; gl_Position = vec4(a * 2.0 - 1.0, 0.0, 1.0); }`;

const PRECISION = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

// One direction of the gaussian. swz = 1 on the first pass: the capture is BGRA, so .bgr puts it right.
const FRAG_BLUR = `${PRECISION}uniform sampler2D src;
uniform vec2 dir;
uniform float sigma;
uniform float swz;
varying vec2 v;
void main() {
  vec3 s = vec3(0.0);
  float ws = 0.0;
  for (int i = -24; i <= 24; i++) {
    float f = float(i);
    if (abs(f) > 3.0 * sigma + 1.0) continue;
    float w = exp(-f * f / (2.0 * sigma * sigma));
    vec3 c = texture2D(src, v + dir * f).rgb;
    s += w * (swz > 0.5 ? c.bgr : c);
    ws += w;
  }
  gl_FragColor = vec4(s / ws, 1.0);
}`;

// The Glass theme's first Kawase level (KAWASE_DOWN): 5 taps at half size, also swaps BGRA -> RGBA. hp = half texel * offset.
const FRAG_SHARP = `${PRECISION}uniform sampler2D src;
uniform vec2 hp;
varying vec2 v;
void main() {
  vec3 s = texture2D(src, v).rgb * 4.0;
  s += texture2D(src, v - hp).rgb;
  s += texture2D(src, v + hp).rgb;
  s += texture2D(src, v + vec2(hp.x, -hp.y)).rgb;
  s += texture2D(src, v - vec2(hp.x, -hp.y)).rgb;
  gl_FragColor = vec4((s / 8.0).bgr, 1.0);
}`;

// Average colour of each cell of a LUM_W x LUM_H grid (8 x 8 taps per cell) of the blurred picture. cell = one grid cell in uv.
const FRAG_LUM = `${PRECISION}uniform sampler2D src;
uniform vec2 cell;
varying vec2 v;
void main() {
  vec3 s = vec3(0.0);
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      vec2 o = (vec2(float(i), float(j)) + 0.5) / 8.0 - 0.5;
      s += texture2D(src, v + o * cell).rgb;
    }
  }
  gl_FragColor = vec4(s / 64.0, 1.0);
}`;

// The lens: the Glass theme's COMPOSITE optics in ONE pass over the layer. tex = blurred RGBA picture, sharp = barely blurred level.
// v = position inside the layer (0..1, y down); r = the layer's rectangle in texture uv (y down). The Glass shader works y-up, so p and the
// normal n are y-up here too, and every uv offset flips its y when it is added to the (y-down) texture uv. Offsets are in WINDOW device px
// (wsz), like the Glass canvas that covers the whole window.
const FRAG_LENS = `${PRECISION}uniform sampler2D tex;
uniform sampler2D sharp;
uniform vec4 r;
uniform vec2 sz;
uniform vec2 wsz;
uniform vec4 radii;
uniform float dpr;
uniform float refr;
uniform float clarity;
uniform float vibrancy;
uniform float lum;
uniform vec4 drops[8];
uniform float ripple;
uniform float lucent;
uniform vec3 bul;
uniform vec2 pillh;
varying vec2 v;

float sdRoundBox(vec2 p, vec2 b, vec4 rr) {
  rr.xy = (p.x > 0.0) ? rr.xy : rr.zw;
  rr.x = (p.y > 0.0) ? rr.x : rr.y;
  vec2 q = abs(p) - b + rr.x;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr.x;
}
float sdPill(vec2 p) { return sdRoundBox(p, pillh, radii); }
// GLASS2-BEND: the edge bulges outward around the smoothed cursor (bul = x, y in canvas device px y-down, strength).
float sdShape(vec2 p) {
  vec2 c = vec2(bul.x - 0.5 * sz.x, 0.5 * sz.y - bul.y);
  vec2 dd = p - c;
  float sgb = ${BEND.sigma.toFixed(1)} * dpr;
  return sdPill(p) - lucent * bul.z * ${BEND.px.toFixed(1)} * dpr * exp(-dot(dd, dd) / (2.0 * sgb * sgb));
}

void main() {
  vec2 p = vec2(v.x - 0.5, 0.5 - v.y) * sz;
  float d = sdShape(p);
  float alpha = 1.0 - smoothstep(-0.75 * dpr, 0.75 * dpr, d);
  if (alpha <= 0.0) { gl_FragColor = vec4(0.0); return; }

  // Outward unit normal from the SDF gradient (y up).
  vec2 e = vec2(1.0, 0.0);
  vec2 n = normalize(vec2(sdShape(p + e.xy) - sdShape(p - e.xy), sdShape(p + e.yx) - sdShape(p - e.yx)) + 1e-6);
  vec2 dn = vec2(n.x, -n.y);

  // Lucent cursor bulge (GLASS2-LUCENT): bul = cursor x, y in layer device px (y down), strength 0..1 (smoothed in JS). f = how much the glass
  // swells HERE: a gaussian around the cursor, so the island sides nearest an outside cursor swell too. It widens the meniscus, bends the
  // rays harder and magnifies the picture toward the cursor.
  vec2 cp = vec2(bul.x - 0.5 * sz.x, 0.5 * sz.y - bul.y);
  float cd = length(p - cp);
  float sg = 48.0 * dpr;
  float f = lucent * bul.z * exp(-cd * cd / (2.0 * sg * sg));

  // Curved meniscus: glass height rises from 0 at the rim to 1 on the flat, 26 px in (wider where it swells); rays bend inward near the rim.
  float s = clamp(-d / (26.0 * dpr * (1.0 + 0.9 * f)), 0.0, 1.0);
  float h = sqrt(max(0.0, 1.0 - (1.0 - s) * (1.0 - s)));
  float rimF = 1.0 - h;
  float bend = pow(rimF, 1.5);
  vec2 base = mix(r.xy, r.zw, v) - dn * bend * refr * (1.0 + 0.7 * f) / wsz;
  vec2 mo = (cp - p) * 0.30 * f;
  base += vec2(mo.x, -mo.y) / wsz;

  // Water (GLASS2-WATER): expanding rings from the recent cursor drops. drops[i] = x, y in layer device px (y down), age in s,
  // amplitude (0 = unused). The picture is bent along each ring's slope (radial), the height shades crests / troughs below.
  vec2 fp = v * sz;
  vec2 g = vec2(0.0);
  float hgt = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 dr = drops[i];
    if (dr.w > 0.0) {
      vec2 dv = fp - dr.xy;
      float dist = length(dv) + 0.001;
      float x = dist - dr.z * 150.0 * dpr;
      float env = exp(-x * x / (512.0 * dpr * dpr));
      float ph = x / (5.0 * dpr);
      float amp = dr.w * exp(-dist / (170.0 * dpr)) * (1.0 - smoothstep(0.7, 1.7, dr.z));
      g += (dv / dist) * (-sin(ph) * env * amp);
      hgt += cos(ph) * env * amp;
    }
  }
  base += g * ripple / wsz;

  // Prism rim: R and B pulled apart along the normal, only in the outermost 3.5 px.
  float bevel2 = smoothstep(-3.5 * dpr, 0.0, d);
  vec2 disp = dn * 2.2 * dpr * bevel2 / wsz;

  // The flat centre also reads part of the barely blurred level; over bright desktops it goes back to the frost.
  float centreSharp = 0.55 * (1.0 - smoothstep(0.4, 0.8, lum));
  float sharpMix = clarity * mix(centreSharp, 1.0, pow(rimF, 0.8));
  vec2 ur = base + disp;
  vec2 ub = base - disp;
  vec3 col;
  col.r = mix(texture2D(tex, ur).r, texture2D(sharp, ur).r, sharpMix);
  col.g = mix(texture2D(tex, base).g, texture2D(sharp, base).g, sharpMix);
  col.b = mix(texture2D(tex, ub).b, texture2D(sharp, ub).b, sharpMix);

  // Vibrancy: luminance-preserving saturation boost.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(luma), col, vibrancy), 0.0);
  if (lucent > 0.5) {
    // GLASS2-SOFTRIM: a quiet rim along the (bent) edge: a very faint 1 px line, a little stronger on the upper edge, plus a wide soft inner glow.
    // Meant to be felt, not seen; raise the three numbers to make it stronger.
    float line = smoothstep(-1.4 * dpr, -0.4 * dpr, d) * (1.0 - smoothstep(-0.4 * dpr, 0.4 * dpr, d));
    float glow = pow(1.0 - smoothstep(-9.0 * dpr, 0.0, d), 2.0);
    col = mix(col, vec3(1.0), line * (0.07 + 0.07 * smoothstep(-0.3, 0.9, n.y)) + glow * 0.025);
  }
  // Water shading: slopes facing up-left catch light, the others darken a little; crests are a touch brighter than troughs.
  float lit = dot(g, vec2(-0.7071, -0.7071));
  col = clamp(col + vec3(clamp(lit, 0.0, 1.0) * 0.20 + hgt * 0.05), 0.0, 1.0) * (1.0 - clamp(-lit, 0.0, 1.0) * 0.12);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}`;

export interface Glass2Capture {
  /** Call whenever the theme / mode may have changed: starts the capture when Glass 2 is on, stops it when it is off. */
  sync(): void;
}

interface Target {
  t: WebGLTexture;
  f: WebGLFramebuffer;
}

/** A corner radius from a computed style value ("18px", "50%", "18px 12px"): css px. */
function cornerPx(value: string, width: number, height: number): number {
  const first = value.trim().split(/\s+/)[0] ?? "0";
  const n = parseFloat(first);
  if (!Number.isFinite(n)) return 0;
  return first.endsWith("%") ? (n / 100) * Math.min(width, height) : n;
}

export function createGlass2Capture(layer: HTMLElement, islandEl: HTMLElement): Glass2Capture {
  const canvas = document.createElement("canvas");
  canvas.className = "lg-cap";
  // GLASS2-BEND: a transparent margin around the island (the shader bends the edge out into it).
  canvas.style.inset = `-${BEND.margin}px`;
  canvas.style.width = `calc(100% + ${2 * BEND.margin}px)`;
  canvas.style.height = `calc(100% + ${2 * BEND.margin}px)`;
  (layer.querySelector(".lg-clip") ?? layer).prepend(canvas);

  let gl: WebGLRenderingContext | null = null;
  let lensProg: WebGLProgram | null = null;
  let blurProg: WebGLProgram | null = null;
  let sharpProg: WebGLProgram | null = null;
  let lumProg: WebGLProgram | null = null;
  const locs = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  let tex: WebGLTexture | null = null;       // the raw BGRA picture
  let tgA: Target | null = null;             // after the horizontal pass
  let tgB: Target | null = null;             // after the vertical pass = the blurred RGBA picture the lens reads
  let tgS: Target | null = null;             // the barely blurred half-size level (u_sharp)
  let tgL: Target | null = null;             // the luminance grid
  let fboW = 0;
  let fboH = 0;
  const lumBuf = new Uint8Array(LUM_W * LUM_H * 4);
  let hasLum = false;
  // GLASS2-WATER: the recent cursor drops (window css px, birth time in ms, amplitude; amplitude 0 = unused slot).
  const dropX = new Float32Array(DROPS);
  const dropY = new Float32Array(DROPS);
  const dropT = new Float64Array(DROPS);
  const dropA = new Float32Array(DROPS);
  const dropData = new Float32Array(DROPS * 4);
  let dropNext = 0;
  let wasInside = false;
  let spawnX = 0;
  let spawnY = 0;
  let spawnT = 0;
  let rippleLive = false;
  // GLASS2-LUCENT: the smoothed cursor bulge (window css px, strength 0..1) and the time of the last frame.
  let bulgeK = 0;
  let bulgeX = 0;
  let bulgeY = 0;
  let lastFrameT = 0;
  let fxMode: "lucent" | "water" | "off" = "lucent";
  let texW = 0;
  let texH = 0;

  let running = false;
  let gen = 0;
  let fetching = false;
  let refetch = false;
  let lastFetch = 0;
  let lastPoll = 0;
  let fetchTimer = 0;
  let hasPicture = false;
  let dirty = false;
  let lastKey = "";
  let raf = 0;
  let unlisten: (() => void) | null = null;

  function program(vs: string, fs: string, name: string): WebGLProgram | null {
    if (!gl) return null;
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl!.createShader(type)!;
      gl!.shaderSource(s, src);
      gl!.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(prog, 0, "a");   // one quad buffer for all programs
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn(`glass2 ${name} shader failed:`, gl.getProgramInfoLog(prog));
      return null;
    }
    return prog;
  }

  function loc(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    let m = locs.get(p);
    if (!m) {
      m = new Map();
      locs.set(p, m);
    }
    if (!m.has(name)) m.set(name, gl ? gl.getUniformLocation(p, name) : null);
    return m.get(name) ?? null;
  }

  function texture(): WebGLTexture | null {
    if (!gl) return null;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function initGl(): void {
    gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true }) as WebGLRenderingContext | null;
    if (!gl) return;
    locs.clear();
    lensProg = program(VERT, FRAG_LENS, "lens");
    blurProg = program(VERT_FBO, FRAG_BLUR, "blur");
    sharpProg = program(VERT_FBO, FRAG_SHARP, "sharp");
    lumProg = program(VERT_FBO, FRAG_LUM, "luminance");
    if (!lensProg || !blurProg || !sharpProg || !lumProg) {
      gl = null;
      return;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(lensProg);
    gl.uniform1i(loc(lensProg, "tex"), 0);
    gl.uniform1i(loc(lensProg, "sharp"), 1);
    for (const p of [blurProg, sharpProg, lumProg]) {
      gl.useProgram(p);
      gl.uniform1i(loc(p, "src"), 0);
    }
    gl.useProgram(lensProg);
    gl.activeTexture(gl.TEXTURE0);
    tex = texture();
    tgA = null;
    tgB = null;
    tgS = null;
    tgL = null;
    fboW = 0;
    fboH = 0;
    texW = 0;
    texH = 0;
    hasLum = false;
  }
  initGl();
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    gl = null;
    hasPicture = false;
    delete layer.dataset.cap;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    initGl();
    lastKey = "";
    if (running) void fetchFrame();
  });

  const wantOn = (): boolean => islandEl.dataset.theme === "glass2" && islandEl.dataset.mode !== "hidden" && !document.hidden && !inPreview();
  const frameMs = (): number => (islandEl.dataset.mode === "expanded" ? FRAME_EXPANDED_MS : FRAME_PILL_MS);

  /** A texture + framebuffer of the given size (RGBA, empty). */
  function makeTarget(w: number, h: number): Target | null {
    if (!gl) return null;
    const t = texture();
    const f = gl.createFramebuffer();
    if (!t || !f) return null;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f };
  }
  function freeTarget(tg: Target | null): void {
    if (!gl || !tg) return;
    gl.deleteTexture(tg.t);
    gl.deleteFramebuffer(tg.f);
  }

  /** The blur / sharp / luminance targets (made again only when the picture's size changes). */
  function ensureFbos(w: number, h: number): boolean {
    if (!gl) return false;
    if (fboW === w && fboH === h && tgA && tgB && tgS && tgL) return true;
    freeTarget(tgA);
    freeTarget(tgB);
    freeTarget(tgS);
    freeTarget(tgL);
    tgA = makeTarget(w, h);
    tgB = makeTarget(w, h);
    tgS = makeTarget(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    tgL = makeTarget(LUM_W, LUM_H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    fboW = w;
    fboH = h;
    return !!(tgA && tgB && tgS && tgL);
  }

  /** Raw BGRA texture -> blurred RGBA (tgB), the barely blurred half-size level (tgS) and the luminance grid. */
  function blur(w: number, h: number): void {
    if (!gl || !blurProg || !sharpProg || !lumProg || !lensProg) return;
    gl.activeTexture(gl.TEXTURE0);
    if (!ensureFbos(w, h) || !tgA || !tgB || !tgS || !tgL) return;
    const sigma = Math.min(MAX_SIGMA, Math.max(0.3, (BLUR_PX * w) / Math.max(1, window.innerWidth)));
    gl.useProgram(blurProg);
    gl.viewport(0, 0, w, h);
    gl.uniform1f(loc(blurProg, "sigma"), sigma);
    // pass 1: raw -> A, horizontal, swap BGRA -> RGBA
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgA.f);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform2f(loc(blurProg, "dir"), 1 / w, 0);
    gl.uniform1f(loc(blurProg, "swz"), 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // pass 2: A -> B, vertical
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgB.f);
    gl.bindTexture(gl.TEXTURE_2D, tgA.t);
    gl.uniform2f(loc(blurProg, "dir"), 0, 1 / h);
    gl.uniform1f(loc(blurProg, "swz"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // sharp level: raw -> S (half size), one Kawase tap pattern, swap BGRA -> RGBA
    gl.useProgram(sharpProg);
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgS.f);
    gl.viewport(0, 0, Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform2f(loc(sharpProg, "hp"), (0.5 * LENS.kawaseOffset) / w, (0.5 * LENS.kawaseOffset) / h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // luminance grid: B -> L, read back (row 0 = top of the window)
    gl.useProgram(lumProg);
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgL.f);
    gl.viewport(0, 0, LUM_W, LUM_H);
    gl.bindTexture(gl.TEXTURE_2D, tgB.t);
    gl.uniform2f(loc(lumProg, "cell"), 1 / LUM_W, 1 / LUM_H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.readPixels(0, 0, LUM_W, LUM_H, gl.RGBA, gl.UNSIGNED_BYTE, lumBuf);
    hasLum = true;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(lensProg);
  }

  /** Mean luminance (0..1) of the blurred picture under the layer's rectangle (window css px), from the luminance grid. */
  function meanLum(r: DOMRect, iw: number, ih: number): number {
    if (!hasLum) return 0;
    const x0 = Math.min(LUM_W - 1, Math.max(0, Math.floor((r.left / iw) * LUM_W)));
    const x1 = Math.min(LUM_W, Math.max(x0 + 1, Math.ceil(((r.left + r.width) / iw) * LUM_W)));
    const y0 = Math.min(LUM_H - 1, Math.max(0, Math.floor((r.top / ih) * LUM_H)));
    const y1 = Math.min(LUM_H, Math.max(y0 + 1, Math.ceil(((r.top + r.height) / ih) * LUM_H)));
    let sum = 0;
    let count = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * LUM_W + x) * 4;
        sum += 0.2126 * lumBuf[i] + 0.7152 * lumBuf[i + 1] + 0.0722 * lumBuf[i + 2];
        count++;
      }
    }
    return count ? sum / count / 255 : 0;
  }

  function spawnDrop(x: number, y: number, amp: number, now: number): void {
    dropX[dropNext] = x;
    dropY[dropNext] = y;
    dropT[dropNext] = now;
    dropA[dropNext] = amp;
    dropNext = (dropNext + 1) % DROPS;
    spawnX = x;
    spawnY = y;
    spawnT = now;
  }

  /** GLASS2-WATER: the cursor (State.mouse, window css px, fed by Rust so it also works while the window is click-through) moves over the
   *  island: a drop every RIPPLE.step px of travel, harder when it moves faster; one splash when it enters. */
  function followCursor(r: DOMRect, now: number): void {
    const m = State.mouse;
    const inside = m.x >= r.left && m.x <= r.left + r.width && m.y >= r.top && m.y <= r.top + r.height;
    if (!inside) {
      wasInside = false;
      return;
    }
    if (!wasInside) {
      wasInside = true;
      spawnDrop(m.x, m.y, 0.7, now);
      return;
    }
    const d = Math.hypot(m.x - spawnX, m.y - spawnY);
    if (d < RIPPLE.step || now - spawnT < RIPPLE.minMs) return;
    const speed = d / Math.max(0.016, (now - spawnT) / 1000);   // css px / s
    spawnDrop(m.x, m.y, Math.min(1, 0.45 + speed / 1500), now);
  }

  /** GLASS2-LUCENT: ease the bulge toward the cursor. Target strength 1 with the cursor inside the island, fading to 0 at BULGE.reach css px
   *  outside it. Returns true while it is still moving (the lens must redraw this frame). */
  function followBulge(r: DOMRect, now: number): boolean {
    const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameT) / 1000));
    const m = State.mouse;
    const dx = Math.max(r.left - m.x, 0, m.x - (r.left + r.width));
    const dy = Math.max(r.top - m.y, 0, m.y - (r.top + r.height));
    const out = Math.hypot(dx, dy);
    const target = out >= BULGE.reach ? 0 : 1 - out / BULGE.reach;
    if (bulgeK < 0.01 && target > 0) {
      bulgeX = m.x;   // swelling in from nothing: start under the cursor, do not slide in from the old spot
      bulgeY = m.y;
    }
    const kStep = 1 - Math.exp(-dt / BULGE.tauK);
    const pStep = 1 - Math.exp(-dt / BULGE.tauPos);
    const nk = bulgeK + (target - bulgeK) * kStep;
    const nx = bulgeX + (m.x - bulgeX) * pStep;
    const ny = bulgeY + (m.y - bulgeY) * pStep;
    const moving = Math.abs(nk - bulgeK) > 0.002 || (nk > 0.01 && Math.hypot(nx - bulgeX, ny - bulgeY) > 0.15);
    bulgeK = nk < 0.003 && target === 0 ? 0 : nk;
    if (bulgeK > 0) {
      bulgeX = nx;
      bulgeY = ny;
    }
    return moving;
  }

  function ripplesAlive(now: number): boolean {
    for (let i = 0; i < DROPS; i++) if (dropA[i] > 0 && now - dropT[i] < RIPPLE.life * 1000) return true;
    return false;
  }

  /** Upload the raw BGRA picture, then blur it (once per new picture). */
  function upload(w: number, h: number, bytes: Uint8Array): void {
    if (!gl || !tex) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const view = bytes.length === w * h * 4 ? bytes : bytes.subarray(0, w * h * 4);
    if (w !== texW || h !== texH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, view);
      texW = w;
      texH = h;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, view);
    }
    blur(w, h);
    hasPicture = true;
    dirty = true;
  }

  async function fetchFrame(): Promise<void> {
    if (fetching) {
      refetch = true;
      return;
    }
    fetching = true;
    try {
      do {
        refetch = false;
        lastFetch = performance.now();
        const res = await fetch(CAPTURE_URL, { cache: "no-store" });
        if (res.status !== 200 || !running) continue;
        const w = Number(res.headers.get("X-Width"));
        const h = Number(res.headers.get("X-Height"));
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (w > 0 && h > 0 && bytes.length >= w * h * 4 && running) upload(w, h, bytes);
        // A capture that came while this one was loading: wait out the frame budget, then take it.
        if (refetch && running) await new Promise<void>((r) => window.setTimeout(r, Math.max(0, frameMs() - (performance.now() - lastFetch))));
      } while (refetch && running);
    } catch {
      // The capture is not reachable (preview, old build): the island simply shows no live picture.
    } finally {
      fetching = false;
    }
  }

  /** "glass:frame" arrived: fetch it, but not more often than every frameMs(). */
  function queueFetch(): void {
    if (!running) return;
    const wait = frameMs() - (performance.now() - lastFetch);
    if (wait > 4 && !fetching) {
      if (!fetchTimer) {
        fetchTimer = window.setTimeout(() => {
          fetchTimer = 0;
          void fetchFrame();
        }, wait);
      }
      return;
    }
    void fetchFrame();
  }

  /** Draw the part of the window picture that lies under the layer, bent by the Glass lens, into canvas.lg-cap (device pixels of the layer). */
  function draw(): void {
    if (!gl || !hasPicture || texW < 2 || !tgB || !tgS || !lensProg) return;
    const r = layer.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(2, Math.round((r.width + 2 * BEND.margin) * dpr));
    const ch = Math.max(2, Math.round((r.height + 2 * BEND.margin) * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const iw = Math.max(1, window.innerWidth);
    const ih = Math.max(1, window.innerHeight);
    gl.useProgram(lensProg);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tgS.t);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tgB.t);
    gl.viewport(0, 0, cw, ch);
    const bm = BEND.margin;   // the canvas reaches bm css px past the layer on every side
    gl.uniform4f(loc(lensProg, "r"), (r.left - bm) / iw, (r.top - bm) / ih, (r.left + r.width + bm) / iw, (r.top + r.height + bm) / ih);
    gl.uniform2f(loc(lensProg, "pillh"), (r.width * dpr) / 2, (r.height * dpr) / 2);
    // The island's own animated corner radii shape the lens (top-right, bottom-right, top-left, bottom-left), device px, y up.
    const cs = getComputedStyle(islandEl);
    const cap = (Math.min(r.width, r.height) * dpr) / 2;
    const px = (v: number): number => Math.max(0, Math.min(v * dpr, cap));
    let rad = [cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderTopLeftRadius, cs.borderBottomLeftRadius].map((v) => cornerPx(v, r.width, r.height));
    if (!rad.some((v) => v > 0)) {
      const s = islandEl.dataset.mode === "expanded" ? GLASS2_EXPANDED : GLASS2_PILL;
      rad = [s.cornerRadius, s.cornerRadius, s.cornerRadius, s.cornerRadius];
    }
    gl.uniform2f(loc(lensProg, "sz"), cw, ch);
    gl.uniform2f(loc(lensProg, "wsz"), iw * dpr, ih * dpr);
    gl.uniform4f(loc(lensProg, "radii"), px(rad[0]), px(rad[1]), px(rad[2]), px(rad[3]));
    gl.uniform1f(loc(lensProg, "dpr"), dpr);
    gl.uniform1f(loc(lensProg, "refr"), LENS.refraction * dpr);
    gl.uniform1f(loc(lensProg, "clarity"), LENS.clarity);
    gl.uniform1f(loc(lensProg, "vibrancy"), LENS.vibrancy);
    gl.uniform1f(loc(lensProg, "lum"), meanLum(r, iw, ih));
    const water = fxMode === "water" && RIPPLE.on;
    // Water drops: position in layer device px (y down), age in s, amplitude (0 = unused or expired).
    const nowMs = performance.now();
    for (let i = 0; i < DROPS; i++) {
      const age = (nowMs - dropT[i]) / 1000;
      dropData[i * 4] = (dropX[i] - r.left + bm) * dpr;
      dropData[i * 4 + 1] = (dropY[i] - r.top + bm) * dpr;
      dropData[i * 4 + 2] = age;
      dropData[i * 4 + 3] = water && dropA[i] > 0 && age < RIPPLE.life ? dropA[i] : 0;
    }
    gl.uniform4fv(loc(lensProg, "drops"), dropData);
    gl.uniform1f(loc(lensProg, "ripple"), water ? RIPPLE.px * dpr : 0);
    // Lucent: look on / off and the smoothed cursor bulge (layer device px, y down; strength 0..1).
    gl.uniform1f(loc(lensProg, "lucent"), fxMode === "lucent" ? 1 : 0);
    gl.uniform3f(loc(lensProg, "bul"), (bulgeX - r.left + bm) * dpr, (bulgeY - r.top + bm) * dpr, fxMode === "lucent" ? bulgeK : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    layer.dataset.cap = "1";
  }

  function tick(): void {
    if (!running) return;
    raf = window.requestAnimationFrame(tick);
    const now = performance.now();
    // Until the first picture is in, ask twice a second (the event may have been sent before we listened).
    if (!hasPicture && now - lastPoll > 500) {
      lastPoll = now;
      void fetchFrame();
    }
    const r = layer.getBoundingClientRect();
    const key = `${r.left}|${r.top}|${r.width}|${r.height}|${window.devicePixelRatio}`;
    const mode = State.extras.glass2Effect;
    if (mode !== fxMode) {
      // The Settings choice changed: redraw once with the new mode.
      fxMode = mode === "water" || mode === "off" ? mode : "lucent";
      layer.dataset.fx = fxMode;
      dropA.fill(0);
      wasInside = false;
      rippleLive = false;
      bulgeK = 0;
      dirty = true;
    }
    if (fxMode === "water") {
      // Water: follow the cursor; redraw every frame while a drop is alive (and once more when the last one has faded).
      followCursor(r, now);
      const alive = ripplesAlive(now);
      if (alive || rippleLive) dirty = true;
      rippleLive = alive;
    } else if (fxMode === "lucent" && followBulge(r, now)) {
      dirty = true;   // the bulge is still swelling / following the cursor
    }
    lastFrameT = now;
    if (!dirty && key === lastKey) return;
    lastKey = key;
    dirty = false;
    draw();
  }

  function start(): void {
    if (running) return;
    running = true;
    const mine = ++gen;
    dropA.fill(0);   // no old ripples from the last time Glass 2 was on
    wasInside = false;
    rippleLive = false;
    bulgeK = 0;
    lastFrameT = performance.now();
    fxMode = State.extras.glass2Effect === "water" || State.extras.glass2Effect === "off" ? State.extras.glass2Effect : "lucent";
    layer.dataset.fx = fxMode;
    hasPicture = false;
    dirty = false;
    lastKey = "";
    void invoke("glass_set_enabled", { on: true });
    void listen<number>("glass:frame", () => queueFetch()).then((un) => {
      if (!running || gen !== mine) un();
      else {
        unlisten = un;
        queueFetch();   // a picture may have been announced before the listener existed
      }
    });
    raf = window.requestAnimationFrame(tick);
  }

  function stop(): void {
    if (!running) return;
    running = false;
    gen++;
    window.cancelAnimationFrame(raf);
    window.clearTimeout(fetchTimer);
    fetchTimer = 0;
    unlisten?.();
    unlisten = null;
    hasPicture = false;
    delete layer.dataset.cap;
    // The Glass theme shares the same capture: when the island just switched TO it, it already turned the capture on and must keep it.
    if (islandEl.dataset.theme !== "glass") void invoke("glass_set_enabled", { on: false });
  }

  document.addEventListener("visibilitychange", () => {
    if (wantOn()) start();
    else stop();
  });

  return {
    sync(): void {
      if (wantOn()) start();
      else stop();
    },
  };
}
