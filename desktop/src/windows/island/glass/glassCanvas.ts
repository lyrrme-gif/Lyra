// glassCanvas.ts: the "Glass" island theme, page side (G2).
//
// Port of Lucent's liquid glass (MIT, github.com/Ayoub-Yone/Lucent, src/components/LiquidGlassCanvas.tsx), cut down to what the island needs.
// The Rust side (src-tauri/src/glassdxgi.rs) takes a live picture of the screen behind the WHOLE island window (the island itself is
// excluded from it) and serves it as raw BGRA at http://glass.localhost/capture (custom scheme "glass"); the event "glass:frame" says
// "a new picture is ready". This file blurs that picture and draws it, bent at the edges, inside the island's pill shape.
//
// Geometry: the capture rectangle == the island window == this canvas, so a canvas pixel and a capture pixel are the same place:
// texture uv = canvas uv, no offset maths. The pill is read from the #island element (getBoundingClientRect + computed corner radii)
// on every animation frame; a frame is only DRAWN when the pill moved or resized, or a new capture arrived, so a still island on a
// still desktop costs no GPU work (the rAF loop itself only reads a rectangle).
//
// Pipeline: upload BGRA (flipped, so every texture is y-up like the canvas) -> dual-Kawase blur pyramid -> half-res Gaussian ->
// composite: curved meniscus (rays bend inward near the rim), prism rim, vibrancy, adaptive veil, Fresnel edge, top lip, sheen, caustic,
// inner shadow, drop shadow. One signed-distance shape drives all of them, so rim, bevel and shadow stay cohesive.
//
// This file must not pull in the Tauri packages directly (tauriGuard.test.mjs): Tauri is reached through shared/core/tauriGuard only.

import { invoke, listen } from "../../../shared/core/tauriGuard";

const CAPTURE_URL = "http://glass.localhost/capture";

/** Look of the glass. Tuned for a small dark-UI pill (white text on top): clear, a thin dark veil, a strong rim. */
const PRESET = {
  /** Kawase pyramid depth and sample offset: the blur radius (GLASS-BETTER: levels 2 / offset 1.2 is about 5 css px, was 3 / 1.5 = 12). */
  levels: 2,
  offset: 1.2,
  /** Sigma (in taps) of the half-resolution Gaussian that irons out Kawase diamonds (was 3). */
  gauss: 1.6,
  /** Veil colour + base opacity (was 0.5). */
  tintRgb: [0.04, 0.05, 0.07] as [number, number, number],
  tint: 0.3,
  /** Inward ray bend at the rim, css px (was 30). */
  refraction: 46,
  /** Share of the barely blurred desktop seen through the rim (0..1) (was 0.6). */
  clarity: 0.82,
  /** Specular strength. */
  rim: 1.0,
  /** Saturation boost (luminance preserving) (was 1.3). */
  vibrancy: 1.38,
};

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const KAWASE_DOWN = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_tex;
uniform vec2 u_halfpixel;
uniform float u_offset;
uniform float u_bgra;   // 1.0 for the raw capture (BGRA byte order), 0.0 afterwards
void main() {
  vec2 hp = u_halfpixel * u_offset;
  vec4 sum = texture(u_tex, v_uv) * 4.0;
  sum += texture(u_tex, v_uv - hp);
  sum += texture(u_tex, v_uv + hp);
  sum += texture(u_tex, v_uv + vec2(hp.x, -hp.y));
  sum += texture(u_tex, v_uv - vec2(hp.x, -hp.y));
  sum /= 8.0;
  o = vec4(mix(sum.rgb, sum.bgr, u_bgra), 1.0);
}`;

const KAWASE_UP = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_tex;
uniform vec2 u_halfpixel;
uniform float u_offset;
void main() {
  vec2 hp = u_halfpixel * u_offset;
  vec4 sum = texture(u_tex, v_uv + vec2(-hp.x * 2.0, 0.0));
  sum += texture(u_tex, v_uv + vec2(-hp.x, hp.y)) * 2.0;
  sum += texture(u_tex, v_uv + vec2(0.0, hp.y * 2.0));
  sum += texture(u_tex, v_uv + vec2(hp.x, hp.y)) * 2.0;
  sum += texture(u_tex, v_uv + vec2(hp.x * 2.0, 0.0));
  sum += texture(u_tex, v_uv + vec2(hp.x, -hp.y)) * 2.0;
  sum += texture(u_tex, v_uv + vec2(0.0, -hp.y * 2.0));
  sum += texture(u_tex, v_uv + vec2(-hp.x, -hp.y)) * 2.0;
  o = sum / 12.0;
}`;

// Separable Gaussian over 1 + 2x12 taps; u_dir = texel step along one axis.
const GAUSS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_tex;
uniform vec2 u_dir;
uniform float u_sigma;  // in taps
void main() {
  vec4 sum = texture(u_tex, v_uv);
  float wsum = 1.0;
  float k = -0.5 / (u_sigma * u_sigma);
  for (int i = 1; i <= 12; i++) {
    float x = float(i);
    float w = exp(k * x * x);
    sum += (texture(u_tex, v_uv + u_dir * x) + texture(u_tex, v_uv - u_dir * x)) * w;
    wsum += 2.0 * w;
  }
  o = sum / wsum;
}`;

// Everything is y-up (v_uv, the pill centre, the normals) and every texture is y-up too (the capture is uploaded flipped).
const COMPOSITE = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_blur;     // frosted desktop
uniform sampler2D u_sharp;    // first pyramid level: barely blurred desktop, seen through the rim
uniform vec2 u_size;          // canvas size, device px
uniform vec2 u_center;        // pill centre, device px, y-up
uniform vec2 u_half;          // pill half extents, device px
uniform vec4 u_radii;         // corner radii, device px: (top-right, bottom-right, top-left, bottom-left)
uniform float u_dpr;
uniform vec4 u_tint;          // veil colour + base opacity
uniform float u_refract;      // inward rim displacement, device px
uniform float u_clarity;      // 0..1, sharp desktop share at the rim
uniform float u_rim;          // specular strength
uniform float u_vibrancy;     // saturation boost
uniform float u_lum;          // mean luminance behind the pill, 0..1

float sdRoundBox(vec2 p, vec2 b, vec4 r) {
  r.xy = (p.x > 0.0) ? r.xy : r.zw;
  r.x = (p.y > 0.0) ? r.x : r.y;
  vec2 q = abs(p) - b + r.x;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r.x;
}

float sdPill(vec2 p) { return sdRoundBox(p, u_half, u_radii); }

void main() {
  vec2 p = v_uv * u_size - u_center;
  float d = sdPill(p);

  // Outward unit normal from the SDF gradient.
  vec2 e = vec2(1.0, 0.0);
  vec2 n = vec2(sdPill(p + e.xy) - sdPill(p - e.xy), sdPill(p + e.yx) - sdPill(p - e.yx));
  n = normalize(n + 1e-6);

  // Curved meniscus: glass height rises from 0 at the rim to 1 on the flat, 22px in.
  // GLASS-BETTER: lens 26px wide (was 22) and a softer falloff (1.5, was 1.85) so the bend reaches further in = more liquid.
  float s = clamp(-d / (26.0 * u_dpr), 0.0, 1.0);
  float h = sqrt(max(0.0, 1.0 - (1.0 - s) * (1.0 - s)));
  float rimF = 1.0 - h;
  float bend = pow(rimF, 1.5);

  // Rays through the tilted rim bend inward, so the rim shows the desktop further inside the pill.
  vec2 uv = v_uv - n * bend * u_refract / u_size;

  // Prism rim: R and B pulled apart along the normal, only in the outermost 2px.
  // GLASS-BETTER: wider and stronger colour split (3.5px zone, 2.2px pull; was 2px / 1.2px).
  float bevel2 = smoothstep(-3.5 * u_dpr, 0.0, d);
  vec2 disp = n * 2.2 * u_dpr * bevel2 / u_size;

  // The flat centre also reads part of the barely blurred level; over bright desktops it goes back to the frost so text behind
  // the glass does not compete with the island's own text. The rim keeps its crisp refraction.
  float centreSharp = 0.55 * (1.0 - smoothstep(0.4, 0.8, u_lum));
  float sharpMix = u_clarity * mix(centreSharp, 1.0, pow(rimF, 0.8));
  vec3 col;
  col.r = mix(texture(u_blur, uv + disp).r, texture(u_sharp, uv + disp).r, sharpMix);
  col.g = mix(texture(u_blur, uv).g, texture(u_sharp, uv).g, sharpMix);
  col.b = mix(texture(u_blur, uv - disp).b, texture(u_sharp, uv - disp).b, sharpMix);

  // Vibrancy: luminance-preserving saturation boost.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(luma), col, u_vibrancy), 0.0);

  // Adaptive veil: thicker over bright desktops so white text stays legible; a faint white lift keeps the pane visible on black.
  // GLASS-BETTER: the base veil follows the lower tint; the bright-desktop term is a bit stronger (0.10, was 0.07) so white text stays legible now that the glass is clearer.
  float veil = clamp(0.26 * u_tint.a + 0.10 * smoothstep(0.35, 0.95, u_lum) + 0.05 * smoothstep(0.55, 0.98, luma), 0.0, 0.9);
  col = mix(col, u_tint.rgb, veil);
  col = mix(col, vec3(1.0), 0.02 + 0.2 * u_tint.a);

  // Soft inner shadow, heavier along the bottom.
  float inner = smoothstep(-16.0 * u_dpr, 0.0, d);
  col *= 1.0 - 0.07 * inner * inner * (0.55 + 0.45 * clamp(-n.y, 0.0, 1.0));

  vec3 hl = vec3(1.0);
  float top = smoothstep(0.0, 0.95, n.y);
  float bottom = smoothstep(0.25, 0.9, -n.y);
  // Crisp 1px Fresnel reflection on the outer edge, brightest on top.
  float fresnel = smoothstep(-1.0 * u_dpr, 0.0, d) * (1.0 - smoothstep(0.0, 0.6 * u_dpr, d));
  col = mix(col, hl, fresnel * u_rim * (0.18 + 0.34 * top + 0.12 * bottom));
  // Definition line just inside the rim over bright desktops, so a white window does not swallow the outline.
  float defLine = smoothstep(-2.4 * u_dpr, -1.6 * u_dpr, d) * (1.0 - smoothstep(-1.2 * u_dpr, -0.8 * u_dpr, d));
  col *= 1.0 - defLine * 0.2 * smoothstep(0.45, 0.95, u_lum);
  // Thick-glass top lip lit from above.
  col = mix(col, hl, pow(rimF, 1.3) * top * (1.0 - fresnel) * 0.34 * u_rim);
  // Polished sheen over the upper glass.
  col = mix(col, hl, smoothstep(0.05, 1.0, p.y / u_half.y) * (1.0 - fresnel) * 0.11 * u_rim);
  // Wet-crystal reflection: a soft slanted band plus a thin companion.
  float slant = p.x + 0.9 * u_half.x - 1.3 * p.y;
  float wide = 14.0 * u_dpr;
  float thin = 4.0 * u_dpr;
  float gap = slant - 26.0 * u_dpr;
  float diag = 0.07 * exp(-0.5 * slant * slant / (wide * wide)) + 0.05 * exp(-0.5 * gap * gap / (thin * thin));
  col = mix(col, hl, diag * step(d, 0.0) * (1.0 - fresnel) * u_rim);
  // Caustic: light gathers along the bottom inside edge.
  col = mix(col, hl, pow(rimF, 1.6) * bottom * (1.0 - fresnel) * 0.14 * u_rim);

  float alpha = 1.0 - smoothstep(-0.75 * u_dpr, 0.75 * u_dpr, d);
  // Drop shadow from the same shape (light from above): a tight contact shadow plus a wide faint penumbra.
  float ds = sdPill(p + vec2(0.0, 2.0 * u_dpr));
  float dsw = sdPill(p + vec2(0.0, 5.0 * u_dpr));
  float contact = 0.13 * (1.0 - smoothstep(-1.0 * u_dpr, 5.0 * u_dpr, ds));
  float penumbra = 1.0 - smoothstep(-4.0 * u_dpr, 16.0 * u_dpr, dsw);
  float shadow = contact + 0.1 * penumbra * penumbra - contact * 0.1 * penumbra * penumbra;
  o = vec4(clamp(col, 0.0, 1.0) * alpha, alpha + (1.0 - alpha) * shadow);
}`;

interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("createShader failed");
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader compile failed");
  return shader;
}

function program(gl: WebGL2RenderingContext, frag: string): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error("createProgram failed");
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.bindAttribLocation(p, 0, "a_pos");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link failed");
  return p;
}

function makeTexture(gl: WebGL2RenderingContext, w: number, h: number): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error("createTexture failed");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return tex;
}

function makeTarget(gl: WebGL2RenderingContext, w: number, h: number): Target {
  const tex = makeTexture(gl, w, h);
  const fb = gl.createFramebuffer();
  if (!fb) throw new Error("createFramebuffer failed");
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fb, tex, w, h };
}

/** The pill in canvas device pixels, y-up. */
interface Pill {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  /** top-right, bottom-right, top-left, bottom-left. */
  radii: [number, number, number, number];
}

class GlassRenderer {
  private gl: WebGL2RenderingContext;
  private down: WebGLProgram;
  private up: WebGLProgram;
  private gauss: WebGLProgram;
  private comp: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private source: WebGLTexture | null = null;
  private srcW = 0;
  private srcH = 0;
  private chain: Target[] = [];
  private chainKey = "";
  private blurred: WebGLTexture | null = null;
  private blurredFor = -1;
  private frameSeq = 0;
  private uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  /** Quarter-size pyramid level read back once per capture, for the mean luminance under the pill. */
  private lumBuf = new Uint8Array(0);
  private lumW = 0;
  private lumH = 0;
  private lumFor = -1;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false, alpha: true, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.down = program(gl, KAWASE_DOWN);
    this.up = program(gl, KAWASE_UP);
    this.gauss = program(gl, GAUSS);
    this.comp = program(gl, COMPOSITE);
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error("buffer allocation failed");
    this.vao = vao;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    // One oversized triangle covering clip space.
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  private loc(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    let m = this.uniforms.get(p);
    if (!m) {
      m = new Map();
      this.uniforms.set(p, m);
    }
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(p, name));
    return m.get(name) ?? null;
  }

  /** `pixels` is the capture's raw BGRA buffer; the first blur pass swizzles it. */
  upload(width: number, height: number, pixels: Uint8Array): void {
    const gl = this.gl;
    if (!this.source || width !== this.srcW || height !== this.srcH) {
      if (this.source) gl.deleteTexture(this.source);
      this.source = makeTexture(gl, width, height);
      this.srcW = width;
      this.srcH = height;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.frameSeq++;
  }

  private ensureChain(levels: number): void {
    const key = `${this.srcW}x${this.srcH}x${levels}`;
    if (key === this.chainKey) return;
    for (const t of this.chain) {
      this.gl.deleteFramebuffer(t.fb);
      this.gl.deleteTexture(t.tex);
    }
    const size = (level: number): [number, number] => [Math.max(1, Math.round(this.srcW / 2 ** level)), Math.max(1, Math.round(this.srcH / 2 ** level))];
    const downs = Array.from({ length: levels }, (_, i) => size(i + 1));
    const ups = Array.from({ length: levels - 1 }, (_, i) => size(levels - 1 - i));
    const half = size(1);
    this.chain = [...downs, ...ups, half, half].map(([w, h]) => makeTarget(this.gl, w, h));
    this.chainKey = key;
    this.blurredFor = -1;
  }

  private pass(prog: WebGLProgram, input: WebGLTexture, inW: number, inH: number, target: Target, offset: number, bgra: boolean): void {
    const gl = this.gl;
    gl.useProgram(prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, input);
    gl.uniform1i(this.loc(prog, "u_tex"), 0);
    gl.uniform2f(this.loc(prog, "u_halfpixel"), 0.5 / inW, 0.5 / inH);
    gl.uniform1f(this.loc(prog, "u_offset"), offset);
    if (prog === this.down) gl.uniform1f(this.loc(prog, "u_bgra"), bgra ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** True once a capture has been uploaded. */
  hasPicture(): boolean {
    return this.source !== null;
  }

  /** Blur the newest capture (once per capture). False until a capture has been uploaded. */
  prepare(): boolean {
    if (!this.source) return false;
    if (this.blurred && this.blurredFor === this.frameSeq) return true;
    const gl = this.gl;
    const levels = Math.max(2, Math.min(6, Math.round(PRESET.levels)));
    this.ensureChain(levels);
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);

    // Down the pyramid...
    let input = this.source;
    let inW = this.srcW;
    let inH = this.srcH;
    for (let i = 0; i < levels; i++) {
      const target = this.chain[i];
      this.pass(this.down, input, inW, inH, target, PRESET.offset, i === 0);
      input = target.tex;
      inW = target.w;
      inH = target.h;
    }
    // ...and back up to half resolution.
    const pyramid = 2 * levels - 1;
    for (let i = levels; i < pyramid; i++) {
      const target = this.chain[i];
      this.pass(this.up, input, inW, inH, target, PRESET.offset, false);
      input = target.tex;
      inW = target.w;
      inH = target.h;
    }
    // Separable Gaussian (horizontal, then vertical) at half resolution.
    const stride = 1.5;
    for (const [k, horizontal] of [[pyramid, true], [pyramid + 1, false]] as const) {
      const target = this.chain[k];
      gl.useProgram(this.gauss);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.viewport(0, 0, target.w, target.h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.uniform1i(this.loc(this.gauss, "u_tex"), 0);
      gl.uniform2f(this.loc(this.gauss, "u_dir"), horizontal ? stride / inW : 0, horizontal ? 0 : stride / inH);
      gl.uniform1f(this.loc(this.gauss, "u_sigma"), Math.max(0.5, PRESET.gauss));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      input = target.tex;
      inW = target.w;
      inH = target.h;
    }
    this.blurred = input;
    this.blurredFor = this.frameSeq;
    return true;
  }

  /** Mean luminance (0..1) of the capture under the pill, from the second pyramid level (one small readback per capture). */
  private luminance(pill: Pill, canvasW: number, canvasH: number): number {
    const t = this.chain[1];
    if (!t) return 0;
    const gl = this.gl;
    if (this.lumFor !== this.frameSeq) {
      const size = t.w * t.h * 4;
      if (this.lumBuf.length !== size) this.lumBuf = new Uint8Array(size);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, this.lumBuf);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.lumW = t.w;
      this.lumH = t.h;
      this.lumFor = this.frameSeq;
    }
    // Rows run bottom-up (y-up), like the pill.
    const x0 = Math.max(0, Math.floor(((pill.cx - pill.hw) / canvasW) * this.lumW));
    const x1 = Math.min(this.lumW, Math.max(x0 + 1, Math.ceil(((pill.cx + pill.hw) / canvasW) * this.lumW)));
    const y0 = Math.max(0, Math.floor(((pill.cy - pill.hh) / canvasH) * this.lumH));
    const y1 = Math.min(this.lumH, Math.max(y0 + 1, Math.ceil(((pill.cy + pill.hh) / canvasH) * this.lumH)));
    let sum = 0;
    let count = 0;
    const b = this.lumBuf;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * this.lumW + x) * 4;
        sum += 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
        count++;
      }
    }
    return count ? sum / count / 255 : 0;
  }

  /** Draw the glass pill. False when there is nothing to draw yet. */
  composite(pill: Pill, dpr: number): boolean {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!this.blurred || this.chain.length === 0 || w === 0 || h === 0) return false;
    const lum = this.luminance(pill, w, h);
    const u = (name: string): WebGLUniformLocation | null => this.loc(this.comp, name);
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.useProgram(this.comp);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blurred);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.chain[0].tex);
    gl.uniform1i(u("u_blur"), 0);
    gl.uniform1i(u("u_sharp"), 1);
    gl.uniform2f(u("u_size"), w, h);
    gl.uniform2f(u("u_center"), pill.cx, pill.cy);
    gl.uniform2f(u("u_half"), pill.hw, pill.hh);
    gl.uniform4f(u("u_radii"), pill.radii[0], pill.radii[1], pill.radii[2], pill.radii[3]);
    gl.uniform1f(u("u_dpr"), dpr);
    gl.uniform4f(u("u_tint"), PRESET.tintRgb[0], PRESET.tintRgb[1], PRESET.tintRgb[2], PRESET.tint);
    gl.uniform1f(u("u_refract"), PRESET.refraction * dpr);
    gl.uniform1f(u("u_clarity"), PRESET.clarity);
    gl.uniform1f(u("u_rim"), PRESET.rim);
    gl.uniform1f(u("u_vibrancy"), PRESET.vibrancy);
    gl.uniform1f(u("u_lum"), lum);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    return true;
  }

  clear(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Free the GPU resources. */
  dispose(): void {
    const gl = this.gl;
    for (const t of this.chain) {
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }
    this.chain = [];
    this.chainKey = "";
    if (this.source) gl.deleteTexture(this.source);
    this.source = null;
    this.blurred = null;
    gl.deleteProgram(this.down);
    gl.deleteProgram(this.up);
    gl.deleteProgram(this.gauss);
    gl.deleteProgram(this.comp);
    gl.deleteVertexArray(this.vao);
  }
}

// ── page side: canvas, capture fetching, the animation-frame watcher ────────────────────────────────────────────────

/** A corner radius from a computed style value ("18px", "50%", "18px 12px"): css px. */
function cornerPx(value: string, width: number, height: number): number {
  const first = value.trim().split(/\s+/)[0] ?? "0";
  const n = parseFloat(first);
  if (!Number.isFinite(n)) return 0;
  return first.endsWith("%") ? (n / 100) * Math.min(width, height) : n;
}

interface Session {
  island: HTMLElement;
  canvas: HTMLCanvasElement;
  renderer: GlassRenderer;
  raf: number;
  unlisten: (() => void) | null;
  /** A capture must be uploaded / the picture redrawn. */
  dirty: boolean;
  fetching: boolean;
  refetch: boolean;
  /** What the Rust side was last told (true = capturing). */
  capturing: boolean;
  lastKey: string;
  dead: boolean;
  onLost: (e: Event) => void;
  onRestored: () => void;
  onResize: () => void;
}

let session: Session | null = null;
let lastPoll = 0;

function setCapturing(s: Session, on: boolean): void {
  if (s.capturing === on) return;
  s.capturing = on;
  void invoke("glass_set_enabled", { on });
}

/** Ask the Rust side for the newest capture and upload it. One request at a time; an event that arrives meanwhile re-asks. */
async function fetchFrame(s: Session): Promise<void> {
  if (s.fetching) {
    s.refetch = true;
    return;
  }
  s.fetching = true;
  try {
    do {
      s.refetch = false;
      const res = await fetch(CAPTURE_URL, { cache: "no-store" });
      if (res.status !== 200 || s.dead) continue;
      const width = Number(res.headers.get("X-Width"));
      const height = Number(res.headers.get("X-Height"));
      const pixels = new Uint8Array(await res.arrayBuffer());
      if (width > 0 && height > 0 && pixels.length >= width * height * 4 && !s.dead) {
        s.renderer.upload(width, height, pixels);
        s.dirty = true;
      }
    } while (s.refetch && !s.dead);
  } catch {
    // The capture is not reachable (preview, old build): the island simply shows no glass body.
  } finally {
    s.fetching = false;
  }
}

function readPill(s: Session, dpr: number, canvasH: number): { pill: Pill; key: string } | null {
  const r = s.island.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  const cs = getComputedStyle(s.island);
  const tl = cornerPx(cs.borderTopLeftRadius, r.width, r.height);
  const tr = cornerPx(cs.borderTopRightRadius, r.width, r.height);
  const br = cornerPx(cs.borderBottomRightRadius, r.width, r.height);
  const bl = cornerPx(cs.borderBottomLeftRadius, r.width, r.height);
  const hw = (r.width * dpr) / 2;
  const hh = (r.height * dpr) / 2;
  const cap = Math.min(hw, hh);
  const px = (v: number): number => Math.max(0, Math.min(v * dpr, cap));
  const pill: Pill = {
    cx: (r.left + r.width / 2) * dpr,
    cy: canvasH - (r.top + r.height / 2) * dpr,
    hw,
    hh,
    radii: [px(tr), px(br), px(tl), px(bl)],
  };
  return { pill, key: `${pill.cx}|${pill.cy}|${hw}|${hh}|${pill.radii.join(",")}` };
}

/** One animation-frame step: size the canvas, follow the island, redraw only when something changed. */
function tick(s: Session): void {
  if (s.dead) return;
  s.raf = requestAnimationFrame(() => tick(s));
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(window.innerWidth * dpr));
  const h = Math.max(1, Math.round(window.innerHeight * dpr));
  if (s.canvas.width !== w || s.canvas.height !== h) {
    s.canvas.width = w;
    s.canvas.height = h;
    s.dirty = true;
    void invoke("glass_refresh");
  }
  const hidden = s.island.dataset.mode === "hidden" || document.visibilityState === "hidden";
  setCapturing(s, !hidden);
  // Until the first picture is in, ask for it twice a second (the "glass:frame" event can be missed, e.g. sent before we listened).
  if (!hidden && !s.renderer.hasPicture() && performance.now() - lastPoll > 500) {
    lastPoll = performance.now();
    void fetchFrame(s);
  }
  const found = hidden ? null : readPill(s, dpr, h);
  const key = found ? found.key : "none";
  if (key === s.lastKey && !s.dirty) return;
  s.lastKey = key;
  s.dirty = false;
  if (!found || !s.renderer.prepare()) {
    s.renderer.clear();
    // Nothing drawn (no picture yet, or the island is hidden): keep / bring back the CSS frosted look, never an empty box.
    document.documentElement.classList.remove("glass-on");
    return;
  }
  if (s.renderer.composite(found.pill, dpr)) document.documentElement.classList.add("glass-on");
}

function build(island: HTMLElement): Session | null {
  const canvas = document.createElement("canvas");
  canvas.className = "glass-canvas";
  canvas.setAttribute("aria-hidden", "true");
  let renderer: GlassRenderer;
  try {
    renderer = new GlassRenderer(canvas);
  } catch (err) {
    console.warn("glass: WebGL2 is not available, the island keeps its plain look", err);
    return null;
  }
  // Behind the island: same parent, placed just before it (glass.css gives it z-index 0 and no pointer events).
  island.parentElement?.insertBefore(canvas, island);
  const s: Session = {
    island,
    canvas,
    renderer,
    raf: 0,
    unlisten: null,
    dirty: true,
    fetching: false,
    refetch: false,
    capturing: false,
    lastKey: "",
    dead: false,
    onLost: (e: Event): void => e.preventDefault(),
    onRestored: (): void => {
      // The GPU context was reset: start over on the same island.
      const keep = s.island;
      stopGlass();
      startGlass(keep);
    },
    onResize: (): void => {
      s.dirty = true;
    },
  };
  canvas.addEventListener("webglcontextlost", s.onLost);
  canvas.addEventListener("webglcontextrestored", s.onRestored);
  window.addEventListener("resize", s.onResize);
  // html.glass-on (island box see-through) is added by tick() only once the canvas has really drawn the glass.
  void listen<number>("glass:frame", () => void fetchFrame(s)).then((un) => {
    if (s.dead) un();
    else {
      s.unlisten = un;
      // A picture may have been announced before the listener existed (a still desktop sends no second event): ask once now.
      void fetchFrame(s);
    }
  });
  s.raf = requestAnimationFrame(() => tick(s));
  return s;
}

/** Switch the Glass look on for `island` (#island). Safe to call again: it does nothing while already running on that element. */
export function startGlass(island: HTMLElement): void {
  if (session && session.island === island && !session.dead) return;
  stopGlass();
  session = build(island);
}

/** Switch the Glass look off: stops the capture on the Rust side and frees the canvas and the GPU memory. */
export function stopGlass(): void {
  const s = session;
  if (!s) return;
  session = null;
  s.dead = true;
  cancelAnimationFrame(s.raf);
  s.unlisten?.();
  window.removeEventListener("resize", s.onResize);
  s.canvas.removeEventListener("webglcontextlost", s.onLost);
  s.canvas.removeEventListener("webglcontextrestored", s.onRestored);
  setCapturing(s, false);
  s.renderer.dispose();
  s.canvas.remove();
  document.documentElement.classList.remove("glass-on");
}

export function glassRunning(): boolean {
  return session !== null && !session.dead;
}
