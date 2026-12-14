// glass.ts: draws the Glass and Frost themes. The island is see-through: behind it we draw the live picture of the desktop (sent by Rust, see glassdxgi.rs), blurred and bent like a lens, and the island's own shape cuts it out.
//
// In plain words:
//   1. The page tells Rust which rectangle of the screen to copy (a strip at the top, around the island): glass_set_region.
//   2. Rust sends the event "glass:frame" when the picture behind the island changed. We fetch the raw pixels from http://glass.localhost/capture and put them on the graphics card as a texture.
//   3. A small program on the graphics card (the "shader" below) blurs that texture and bends it near the island's edge. For Frost it blurs more, adds a milky tint, and only the BOTTOM part gets the bend.
//   4. The canvas is cut to the island's current shape with clip-path, copied from the shape's animated outline every frame, so the glass glides together with the island.

// invoke calls a Rust command, listen hears a message from Rust.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// The two glass themes.
type GlassTheme = "glass" | "frost";

// The vertex program: it only covers the whole canvas with two triangles and tells the fragment program where in the picture each dot is (uv: 0,0 = top-left, 1,1 = bottom-right).
const VERTEX = `
attribute vec2 a;
varying vec2 uv;
void main() {
  // The picture's top row must be the top of the canvas, so the y is flipped here.
  uv = vec2(a.x * 0.5 + 0.5, 0.5 - a.y * 0.5);
  gl_Position = vec4(a, 0.0, 1.0);
}`;

// The fragment program: it decides the colour of every dot of the canvas.
const FRAGMENT = `
precision mediump float;
varying vec2 uv;
// The desktop picture (blue and red are swapped, we fix that below).
uniform sampler2D tex;
// The canvas size in CSS pixels (the same area as the captured rectangle).
uniform vec2 size;
// The island box: its centre x, its top y, its width, its height (CSS pixels).
uniform vec4 box;
// x = bottom corner roundness, y = shoulder size (attached look only), z = 1 when attached (flat top with shoulders), 0 when floating (all corners round).
uniform vec3 shape;
// The smoothed cursor: x, y in canvas CSS pixels, z = how strongly the glass swells toward it (0 to 1).
uniform vec3 bul;
// 0 = glass, 1 = frost (black island, only the bottom part is glass).
uniform float frost;
// The dock under the open island: its centre x, its top y, its width, its height (CSS pixels, a round-ended capsule).
uniform vec4 dock;
// The lens that comes out of the dock when it is pressed: its centre x, its centre y, its width, its height.
uniform vec4 lens;
// x = how visible the dock is (0 to 1), y = how visible the lens is (0 to 1).
uniform vec2 dk;

// Distance from a point to the island's body (a box with round corners): negative inside, positive outside.
float sdBody(vec2 p) {
  // Position relative to the box centre.
  vec2 c = vec2(box.x, box.y + box.w * 0.5);
  vec2 q = p - c;
  // Corner roundness: the top corners are round only when floating.
  float rr = (q.y < 0.0) ? shape.x * (1.0 - shape.z) : shape.x;
  vec2 d = abs(q) - vec2(box.z * 0.5 - rr, box.w * 0.5 - rr);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - rr;
}

// The flared shoulder piece at the top corner (a little square with a quarter circle cut out of it). It is drawn for the right side; the left side is its mirror. Positive outside, negative inside.
float sdShoulder(vec2 p) {
  float s = shape.y;
  // Mirror so only the right shoulder has to be described; y counted from the top of the island.
  vec2 a = vec2(abs(p.x - box.x), p.y - box.y);
  // The little square next to the body. It reaches one shoulder INTO the body, so no false edge appears where the two meet.
  vec2 bc = vec2(box.z * 0.5, s * 0.5);
  vec2 bd = abs(a - bc) - vec2(s, s * 0.5);
  float sb = length(max(bd, 0.0)) + min(max(bd.x, bd.y), 0.0);
  // The quarter circle that is cut out of it: we keep what is outside the circle.
  float disc = s - length(a - vec2(box.z * 0.5 + s, s));
  return max(sb, disc);
}

// The whole island outline: the body plus, when attached, the two flared shoulders.
float sdShape(vec2 p) {
  float m = sdBody(p);
  if (shape.z > 0.5 && shape.y > 0.5) m = min(m, sdShoulder(p));
  return m;
}

// The outline with the cursor pull. The body's edge swells OUT toward the cursor like a drop (up to 16 px, spread about 40 px). Each shoulder is NOT bent: it is moved sideways as one fixed piece by the pull measured at its own middle, so it keeps its exact shape and follows the pull.
float sdBent(vec2 p) {
  vec2 dd = p - bul.xy;
  float d = sdBody(p) - bul.z * 16.0 * exp(-dot(dd, dd) / (2.0 * 40.0 * 40.0));
  if (shape.z > 0.5 && shape.y > 0.5) {
    // Which side this dot is on (-1 = left shoulder, 1 = right shoulder).
    float side = (p.x < box.x) ? -1.0 : 1.0;
    // The middle of that shoulder, and how strong the pull is there.
    vec2 anchor = vec2(box.x + side * (box.z * 0.5 + shape.y * 0.5), box.y + shape.y * 0.5);
    vec2 ad = anchor - bul.xy;
    float pull = bul.z * 16.0 * exp(-dot(ad, ad) / (2.0 * 40.0 * 40.0));
    // Slide the whole shoulder outward by that pull (the same for every dot of it).
    d = min(d, sdShoulder(p - vec2(side * pull, 0.0)));
  }
  return d;
}

// One plain look at the desktop picture at a spot given in 0..1 picture units, with blue / red fixed (used by the dock and the lens below).
vec3 lookB(vec2 at) {
  return texture2D(tex, clamp(at, 0.0, 1.0)).bgr;
}

// Distance from a point to a capsule (a bar with half-circle ends): c = its centre, hs = half its width and half its height. Negative inside.
float sdCap(vec2 p, vec2 c, vec2 hs) {
  float r = hs.y;
  vec2 q = abs(p - c);
  return length(vec2(max(q.x - (hs.x - r), 0.0), q.y)) - r;
}
// The dock's capsule and the lens' capsule.
float sdDock(vec2 p) {
  return sdCap(p, vec2(dock.x, dock.y + dock.w * 0.5), dock.zw * 0.5);
}
float sdLensCap(vec2 p) {
  return sdCap(p, lens.xy, lens.zw * 0.5);
}

// A blurred look: 17 looks in two rings around a spot (the spot in 0..1 picture units, the radius in pixels).
vec3 blurAt(vec2 at, float radiusPx) {
  vec3 sum = lookB(at);
  float n = 1.0;
  for (int i = 0; i < 8; i++) {
    float a = 6.2831853 * float(i) / 8.0;
    vec2 dir = vec2(cos(a), sin(a));
    sum += lookB(at + dir * radiusPx / size);
    sum += lookB(at + dir * radiusPx * 0.5 / size);
    n += 2.0;
  }
  return sum / n;
}

// The colour of the dock glass at a dot (d = its distance to the capsule edge). It is EXACTLY the island's glass (user, 2026-12-11): the same numbers as the island code in main() below, only measured from the dock's capsule instead of the island's outline.
vec3 dockColor(vec2 p, float d) {
  // The direction pointing out of the capsule.
  vec2 g = normalize(vec2(sdDock(p + vec2(1.0, 0.0)) - d, sdDock(p + vec2(0.0, 1.0)) - d) + 1e-5);
  // The curved border, like the island's: within 24 px of the edge the picture is pulled inward, up to 18 px, curved with the power 1.5.
  float rim = pow(smoothstep(-24.0, 0.0, d), 1.5);
  // The island's little blur (3 px rings) at the pulled spot.
  vec3 col = blurAt((p - g * rim * 18.0) / size, 3.0);
  // The desktop's own colour: no tint, no brightening, no sheen (the island has none either). Only the island's faint light rim along the edge (within 3 px).
  col += smoothstep(-3.0, 0.0, d) * 0.12;
  return col;
}

// The colour of the lens at a dot: the desktop magnified 18 percent around the lens' middle, bent hard at the edge, with the colours split a little (red, green, blue bend by different amounts: the rainbow fringe), brighter, with a bright rim.
vec3 lensColor(vec2 p, float d) {
  vec2 c = lens.xy;
  // The direction pointing out of the lens.
  vec2 g = normalize(vec2(sdLensCap(p + vec2(1.0, 0.0)) - d, sdLensCap(p + vec2(0.0, 1.0)) - d) + 1e-5);
  // How close to the edge this dot is (within 18 px), curved.
  float rim = pow(smoothstep(-18.0, 0.0, d), 1.4);
  // Magnify around the middle, then push the look toward the middle near the edge.
  vec2 base = c + (p - c) / 1.18;
  vec2 sh = -g * rim * 14.0;
  // Each colour bends a different amount, so the edge shows a thin rainbow.
  vec3 col;
  col.r = blurAt((base + sh) / size, 2.5).r;
  col.g = blurAt((base + sh * 1.2) / size, 2.5).g;
  col.b = blurAt((base + sh * 1.4) / size, 2.5).b;
  // Brighter than the dock around it.
  col = col * 1.1 + 0.05;
  // A rainbow glow along the edge: the hue follows the angle around the lens.
  vec3 rb = 0.5 + 0.5 * cos(atan(g.y, g.x) + vec3(0.0, 2.1, 4.2));
  col += rb * smoothstep(-6.0, 0.0, d) * 0.22;
  // The bright rim and a sheen along the top.
  col += smoothstep(-2.0, 0.0, d) * 0.28;
  col += (1.0 - smoothstep(0.0, 14.0, p.y - (lens.y - lens.w * 0.5))) * 0.07;
  return col;
}

// One look at the desktop picture, with blue / red fixed.
vec3 look(vec2 at) {
  return texture2D(tex, clamp(at, 0.0, 1.0)).bgr;
}

void main() {
  // This dot in CSS pixels.
  vec2 p = uv * size;
  // THE DOCK AND ITS LENS (under the open island). They are drawn first and on top: where the dock or the lens is, that is the colour, and the island code below is skipped.
  if (dk.x > 0.01 || dk.y > 0.01) {
    // Distance to each capsule (far away when it is not visible).
    float dD = dk.x > 0.01 ? sdDock(p) : 1e4;
    float dL = dk.y > 0.01 ? sdLensCap(p) : 1e4;
    // How much of this dot belongs to each (soft one-pixel edge, times how visible it is).
    float aD = (1.0 - smoothstep(-0.6, 0.6, dD)) * dk.x;
    float aL = (1.0 - smoothstep(-0.6, 0.6, dL)) * dk.y;
    if (aD > 0.0 || aL > 0.0) {
      // Premultiplied colour: the dock first, the lens on top of it.
      vec4 res = vec4(0.0);
      if (aD > 0.0) res = vec4(dockColor(p, dD) * aD, aD);
      if (aL > 0.0) res = vec4(lensColor(p, dL) * aL, aL) + res * (1.0 - aL);
      gl_FragColor = res;
      return;
    }
  }
  // How far this dot is from the (bent) island edge: negative inside.
  float d = sdBent(p);
  // The island itself: fully there inside, a soft one-pixel edge, nothing outside.
  float alpha = 1.0 - smoothstep(-0.6, 0.6, d);
  if (alpha <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  // The direction pointing OUT of the island at this dot.
  vec2 g = normalize(vec2(sdBent(p + vec2(1.0, 0.0)) - d, sdBent(p + vec2(0.0, 1.0)) - d) + 1e-5);
  // How much the glass swells here: strongest at the cursor, fading over about 60 px.
  vec2 cd = p - bul.xy;
  float f = bul.z * exp(-dot(cd, cd) / (2.0 * 60.0 * 60.0));
  // Frost: 0 at the top part (black), 1 at the bottom part (glass). Glass: 1 everywhere.
  float bottom = smoothstep(box.y + box.w * 0.55, box.y + box.w * 0.9, p.y);
  float zone = mix(1.0, bottom, frost);
  // The curved border: it bends the picture inward near the edge, wider where the glass swells.
  float edge = 24.0 * (1.0 + 0.7 * f);
  float rimF = smoothstep(-edge, 0.0, d);
  float lens = pow(rimF, 1.5);
  vec2 shift = -g * lens * 18.0 * (1.0 + 0.7 * f);
  // The swell magnifies the picture around the cursor.
  vec2 at = (p + shift - cd * 0.22 * f) / size;
  // A little blur: rings of looks around the spot.
  float radiusPx = 3.0;
  vec3 sum = look(at);
  float n = 1.0;
  for (int i = 0; i < 8; i++) {
    float a = 6.2831853 * float(i) / 8.0;
    sum += look(at + vec2(cos(a), sin(a)) * radiusPx / size);
    sum += look(at + vec2(cos(a), sin(a)) * radiusPx * 0.5 / size);
    n += 2.0;
  }
  vec3 col = sum / n;
  // The colour is the desktop's own colour: no tint and no darkening (user, 2026-12-10).
  // A faint light rim along the edge, but NOT along the flat top of the attached island (that edge is the screen edge).
  float rimOn = (shape.z > 0.5) ? smoothstep(box.y + 1.0, box.y + 5.0, p.y) : 1.0;
  col += smoothstep(-3.0, 0.0, d) * 0.12 * rimOn;
  // Frost: the top part is plain black, only the bottom shows glass.
  col = mix(vec3(0.0), col, zone);
  // Premultiplied colour (the canvas has see-through parts).
  gl_FragColor = vec4(col * alpha, alpha);
}`;

// The things we keep between frames.
let wrapper: HTMLDivElement | null = null;
let canvas: HTMLCanvasElement | null = null;
let gl: WebGLRenderingContext | null = null;
let program: WebGLProgram | null = null;
let texture: WebGLTexture | null = null;
// The uniform "slots" of the fragment program (where we write the numbers).
const slot: Record<string, WebGLUniformLocation | null> = {};
// Which theme is drawn now (null = none, the loop is stopped).
let active: GlassTheme | null = null;
// The animation loop's id, so it can be stopped.
let loopId = 0;
// True when a new picture should be fetched, and true while a fetch is running (so two never run at once).
let wantPicture = false;
let fetching = false;
// Speed fix (2026-12-13): the glass is only DRAWN again when something it shows changed (a new desktop picture, the island's size or place, the cursor swell, the dock or lens). Before, it was drawn 60 times a second even when nothing moved, which kept the graphics card and Windows' window manager busy for nothing. "lastKey" is the text of the numbers of the last drawing; "pictureDirty" is true when a new picture (or a resized canvas) needs a drawing.
let lastKey = "";
// Swell throttle (2026-12-13, GPU load): the numbers of the cursor swell (position + strength) of the last drawing, and when the last drawing happened. While ONLY the swell changes (the mouse moves over the island), the glass is drawn at most every SWELL_MIN_MS, not on every display frame.
let lastSwellKey = "";
let lastDrawTime = 0;
// The shortest time between two drawings that only follow the cursor swell (33 ms = 30 drawings a second; the swell is soft, so it looks the same).
const SWELL_MIN_MS = 33;
let pictureDirty = true;
// True once at least one picture has been loaded.
let hasPicture = false;
// The size of the captured rectangle in CSS pixels.
let regionW = 0;
let regionH = 0;
// The island's shape outline and box, read each frame.
let shapePath: SVGPathElement | null = null;
let islandEl: HTMLElement | null = null;
// Stops the "listen" calls when the theme leaves glass.
let unlisten: (() => void) | null = null;
let unlistenCursor: (() => void) | null = null;
// The real cursor in window CSS pixels (Rust sends it as "cursor-pos", because the island window is click-through and gets no mouse events itself).
let mouseX = -9999;
let mouseY = -9999;
// The smoothed swell toward the cursor: position and strength (0 to 1), and the time of the last frame.
let bulgeX = 0;
let bulgeY = 0;
let bulgeK = 0;
let lastFrame = 0;
// How far outside the island (CSS pixels) the cursor still makes the glass swell.
const BULGE_REACH = 56;
// How far the island's edge swells out toward the cursor at most (CSS pixels) and how wide that swell is (the "16.0" and "40.0" inside sdBent in the shader above: keep them the same). musicWave.ts uses them so the white wave follows the swelling edge.
export const SWELL_PX = 16;
export const SWELL_SPREAD = 40;

// Where the island's edge is swelling toward the cursor right now, in WINDOW CSS pixels (x, y of the cursor spot) and how strong it is (k, 0 to 1). null = no glass theme is drawn or nothing swells. Only reads numbers, changes nothing.
export function glassSwell(): { x: number; y: number; k: number } | null {
  if (!active) return demoSwell(); // no glass theme: the black theme's own water edge (blackSwell.ts) may be swelling
  if (!hasPicture || bulgeK <= 0) return null; // no picture yet, or no swell: nothing to follow
  return { x: bulgeX + (window.innerWidth - regionW) / 2, y: bulgeY, k: bulgeK }; // bulgeX is measured from the canvas' left side, so the canvas offset is added back to get window pixels
}

// The black theme's water edge (task 50, blackSwell.ts), so the wave can follow it there too.
import { demoSwell } from "./blackSwell";
// Make one shader (a program part) from its text, or null when it fails to compile.
function compile(type: number, source: string): WebGLShader | null {
  const shader = gl!.createShader(type)!;
  gl!.shaderSource(shader, source);
  gl!.compileShader(shader);
  if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
    console.error("glass shader:", gl!.getShaderInfoLog(shader));
    return null;
  }
  return shader;
}

// Build the wrapper, the canvas and the graphics program once.
function build(): boolean {
  if (gl) return true;
  // The wrapper sits where the island's shape sits (its top-middle corner), and is cut to the shape by clip-path.
  wrapper = document.createElement("div");
  wrapper.id = "glass";
  canvas = document.createElement("canvas");
  wrapper.appendChild(canvas);
  // Put it BEFORE the shape in the page, so the shape's see-through tint is drawn on top of the glass.
  const app = document.getElementById("app")!;
  app.insertBefore(wrapper, app.firstChild);
  shapePath = document.querySelector<SVGPathElement>("#notch-shape path");
  islandEl = document.getElementById("notch");
  // Ask for a graphics context.
  gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return false;
  const vs = compile(gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vs || !fs) return false;
  program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.useProgram(program);
  // Two triangles that cover the whole canvas.
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  // The texture that will hold the desktop picture.
  texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  for (const name of ["tex", "size", "box", "shape", "bul", "frost", "dock", "lens", "dk"]) slot[name] = gl.getUniformLocation(program, name);
  gl.uniform1i(slot.tex, 0);
  return true;
}

// How the captured strip follows the island (2026-12-13, GPU load): it is only as big as the island (and the dock under it) plus a margin, instead of always the whole screen width x 480. Every picture Rust copies and every canvas repaint that Windows' window manager (DWM) has to redo is then much smaller.
// The margin around the island on the left / right and under it (CSS pixels), so the swell, the shoulders and the dock never reach the strip's edge.
const REGION_MARGIN_X = 140;
const REGION_MARGIN_Y = 120;
// The strip's size is rounded up to whole steps of this many CSS pixels.
const REGION_STEP = 100;
// When the strip has to GROW (the island opens) it grows by this much extra, so the several steps of the opening animation do not each cause their own resize.
const REGION_HEADROOM_X = 300;
const REGION_HEADROOM_Y = 120;
// The strip only SHRINKS after the island has been smaller than it for this many milliseconds (so a short close does not make it jump back and forth).
const REGION_SHRINK_DELAY = 1500;
// The time when the island first looked small enough to shrink the strip (0 = not waiting).
let shrinkSince = 0;

// The biggest strip allowed: the whole window width (never more than 2600 px so a 4K screen does not copy too much) and 480 px tall.
function maxRegion(): { w: number; h: number } {
  return { w: Math.min(window.innerWidth, 2600), h: Math.min(window.innerHeight, 480) };
}

// The size the strip NEEDS right now: the island (and the dock when it is visible) plus the margin, rounded up to whole steps.
function neededRegion(): { w: number; h: number } {
  const max = maxRegion();
  // The island is not known yet: use the biggest strip.
  if (!islandEl) return max;
  // The strip is centred on the window, so the width is twice the distance from the window's middle to the island's farthest side.
  const mid = window.innerWidth / 2;
  const rect = islandEl.getBoundingClientRect();
  // 48 px extra on each side for the shoulders of the attached look.
  let half = Math.max(Math.abs(rect.left - mid), Math.abs(rect.right - mid)) + 48;
  let bottom = rect.bottom;
  // The dock under the open island counts too, but only while it is visible.
  const dockEl = document.getElementById("dock");
  if (dockEl && (parseFloat(getComputedStyle(dockEl).opacity) || 0) > 0.01) {
    const r = dockEl.getBoundingClientRect();
    half = Math.max(half, Math.abs(r.left - mid), Math.abs(r.right - mid));
    bottom = Math.max(bottom, r.bottom);
  }
  const w = Math.ceil((half * 2 + REGION_MARGIN_X * 2) / REGION_STEP) * REGION_STEP;
  const h = Math.ceil((bottom + REGION_MARGIN_Y) / REGION_STEP) * REGION_STEP;
  return { w: Math.min(w, max.w), h: Math.min(h, max.h) };
}

// The size the strip is SET to when it changes: what is needed plus the headroom, never more than the biggest strip.
function paddedRegion(): { w: number; h: number } {
  const need = neededRegion();
  const max = maxRegion();
  return { w: Math.min(need.w + REGION_HEADROOM_X, max.w), h: Math.min(need.h + REGION_HEADROOM_Y, max.h) };
}

// Choose the captured rectangle (a strip at the top, centred) and tell Rust. Also size the canvas to it. Without numbers it takes the padded size the island needs now.
function placeRegion(width?: number, height?: number): void {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const size = paddedRegion();
  regionW = width ?? size.w;
  regionH = height ?? size.h;
  // The canvas has one pixel per real screen dot, so the picture stays sharp.
  canvas.width = Math.round(regionW * dpr);
  canvas.height = Math.round(regionH * dpr);
  // Resizing clears the canvas, so it must be drawn again (the old picture is drawn until the new one arrives).
  lastKey = "";
  pictureDirty = true;
  shrinkSince = 0;
  canvas.style.width = `${regionW}px`;
  canvas.style.height = `${regionH}px`;
  // The canvas starts at the middle of the window minus half its width.
  canvas.style.left = `${-regionW / 2}px`;
  // Rust wants the rectangle in real dots from the window's top-left corner.
  const x = Math.round(((window.innerWidth - regionW) / 2) * dpr);
  invoke("glass_set_region", { x, y: 0, w: canvas.width, h: canvas.height }).catch(() => {});
}

// The window was resized: place the strip again from scratch (a named function with no arguments, because the browser would pass the resize event as the first argument of placeRegion).
function onResize(): void {
  placeRegion();
}

// Called every frame: grow the strip at once when the island no longer fits, shrink it only after the island stayed small for a while.
function followIsland(now: number): void {
  const need = neededRegion();
  // Does not fit any more: grow now (the island is opening).
  if (need.w > regionW || need.h > regionH) {
    placeRegion();
    return;
  }
  // Much smaller than the strip: wait, then shrink (the island closed).
  const padded = paddedRegion();
  if (padded.w <= regionW - 400 || padded.h <= regionH - 200) {
    if (!shrinkSince) shrinkSince = now;
    else if (now - shrinkSince > REGION_SHRINK_DELAY) placeRegion();
  } else {
    // About the right size: stop waiting.
    shrinkSince = 0;
  }
}

// Fetch the newest desktop picture from Rust and put it on the graphics card.
async function loadPicture(): Promise<void> {
  if (fetching || !gl) return;
  fetching = true;
  wantPicture = false;
  try {
    const response = await fetch("http://glass.localhost/capture", { cache: "no-store" });
    // 204 = no picture yet.
    if (response.status === 200) {
      const width = Number(response.headers.get("X-Width"));
      const height = Number(response.headers.get("X-Height"));
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (width > 0 && height > 0 && bytes.length === width * height * 4) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        hasPicture = true;
        // A new picture: the glass must be drawn again.
        pictureDirty = true;
      }
    }
  } catch {
    // Not inside the app (plain browser) or Rust is not ready: keep the old picture.
  }
  fetching = false;
  // Another picture came in while we were busy: fetch again.
  if (wantPicture) void loadPicture();
}

// One animation frame: ease the cursor swell, then draw the island (shape, swell, bend) on the canvas.
function frame(now: number): void {
  loopId = requestAnimationFrame(frame);
  if (!gl || !wrapper || !active || !shapePath || !islandEl) return;
  // Hide the glass until the first picture arrived.
  wrapper.style.visibility = hasPicture ? "visible" : "hidden";
  if (!hasPicture) return;
  // Keep the captured strip the right size for the island (grow when it opens, shrink after it closed).
  followIsland(now);
  // The island's box in CSS pixels, relative to the canvas (the canvas starts at the top of the window, centred).
  const rect = islandEl.getBoundingClientRect();
  const offsetX = (window.innerWidth - regionW) / 2;
  const centerX = rect.left + rect.width / 2 - offsetX;
  const radius = Math.min(parseFloat(getComputedStyle(islandEl).borderBottomLeftRadius) || 0, rect.height / 2, rect.width / 2);
  // The shoulder size now (it glides too): the outline is wider than the body by one shoulder on each side.
  const attached = document.documentElement.dataset.look !== "floating";
  const shoulder = attached ? Math.max(0, (shapePath.getBBox().width - rect.width) / 2) : 0;
  // The swell: strength 1 with the cursor inside the island, fading to 0 at 56 px away. The strength and the position follow the cursor with a little delay, like Lyra's.
  const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0.016;
  lastFrame = now;
  const mx = mouseX - offsetX;
  const outX = Math.max(rect.left - offsetX - mx, 0, mx - (rect.right - offsetX));
  const outY = Math.max(rect.top - mouseY, 0, mouseY - rect.bottom);
  const out = Math.hypot(outX, outY);
  const target = document.documentElement.dataset.away === "true" || out >= BULGE_REACH ? 0 : 1 - out / BULGE_REACH;
  // Swelling in from nothing: start right under the cursor.
  if (bulgeK < 0.01 && target > 0) {
    bulgeX = mx;
    bulgeY = mouseY;
  }
  bulgeK += (target - bulgeK) * (1 - Math.exp(-dt / 0.09));
  if (bulgeK < 0.003 && target === 0) bulgeK = 0;
  if (bulgeK > 0) {
    bulgeX += (mx - bulgeX) * (1 - Math.exp(-dt / 0.06));
    bulgeY += (mouseY - bulgeY) * (1 - Math.exp(-dt / 0.06));
  }
  gl.viewport(0, 0, canvas!.width, canvas!.height);
  // The numbers of this drawing (collected below; compared with the last drawing's numbers before anything is drawn).
  const sig: number[] = [canvas!.width, canvas!.height];
  gl.uniform2f(slot.size, regionW, regionH);
  gl.uniform4f(slot.box, centerX, rect.top, rect.width, rect.height);
  gl.uniform3f(slot.shape, radius, shoulder, attached ? 1 : 0);
  gl.uniform3f(slot.bul, bulgeX, bulgeY, bulgeK);
  gl.uniform1f(slot.frost, active === "frost" ? 1 : 0);
  sig.push(regionW, regionH, centerX, rect.top, rect.width, rect.height, radius, shoulder, attached ? 1 : 0, active === "frost" ? 1 : 0);
  // THE DOCK AND ITS LENS: tell the shader where they are on screen and how visible they are. The rectangles come from the page (they include the dock's slide-in and the lens' growing), the visibility from the dock's fade and the lens' own number (tabs.ts writes it as data-k).
  const dockEl = document.getElementById("dock");
  const lensEl = document.getElementById("dock-lens");
  let dockOpacity = 0;
  let lensOpacity = 0;
  if (dockEl) {
    // How visible the dock is now (0 while the island is closed).
    dockOpacity = parseFloat(getComputedStyle(dockEl).opacity) || 0;
    // Its box in CSS pixels, relative to the canvas like the island's box.
    const r = dockEl.getBoundingClientRect();
    gl.uniform4f(slot.dock, r.left + r.width / 2 - offsetX, r.top, r.width, r.height);
    sig.push(r.left + r.width / 2 - offsetX, r.top, r.width, r.height);
  }
  if (lensEl) {
    // The lens is fully visible at k = 0.625 already (the same 1.6 factor tabs.ts uses for the magnified items).
    lensOpacity = Math.min(1, (parseFloat(lensEl.dataset.k ?? "0") || 0) * 1.6);
    // Its box (middle x, middle y, width, height).
    const r = lensEl.getBoundingClientRect();
    gl.uniform4f(slot.lens, r.left + r.width / 2 - offsetX, r.top + r.height / 2, r.width, r.height);
    sig.push(r.left + r.width / 2 - offsetX, r.top + r.height / 2, r.width, r.height);
  }
  gl.uniform2f(slot.dk, dockOpacity, lensOpacity);
  sig.push(dockOpacity, lensOpacity);
  // Nothing changed since the last drawing and no new picture: the canvas still shows the right image, so do not draw (this is what saves the graphics card). The cursor swell is kept apart from the other numbers (the island's box, the dock, the lens), so it can be throttled on its own.
  const key = sig.join(",");
  const swellKey = `${bulgeX},${bulgeY},${bulgeK}`;
  const sameShape = key === lastKey;
  if (sameShape && swellKey === lastSwellKey && !pictureDirty) return;
  // Only the cursor swell changed (the island itself did not move, no new picture): draw at most 30 times a second. The skipped drawing is not lost, the next frame sees the swell numbers still differ and draws then.
  if (sameShape && !pictureDirty && now - lastDrawTime < SWELL_MIN_MS) return;
  lastKey = key;
  lastSwellKey = swellKey;
  lastDrawTime = now;
  pictureDirty = false;
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

// Switch the glass on for a theme ("glass" or "frost"), or off ("default" = the black theme).
export function setGlassTheme(theme: "default" | GlassTheme): void {
  if (theme === "default") {
    // Stop everything and tell Rust to stop copying the screen.
    active = null;
    cancelAnimationFrame(loopId);
    loopId = 0;
    unlisten?.();
    unlisten = null;
    unlistenCursor?.();
    unlistenCursor = null;
    bulgeK = 0;
    hasPicture = false;
    window.removeEventListener("resize", onResize);
    if (wrapper) wrapper.style.visibility = "hidden";
    invoke("glass_set_enabled", { on: false }).catch(() => {});
    return;
  }
  if (!build()) {
    console.error("glass: WebGL is not available");
    return;
  }
  const wasActive = active !== null;
  active = theme;
  if (wasActive) return;
  // First switch-on: place the rectangle, start Rust's capture, listen for new pictures and start drawing.
  lastKey = "";
  pictureDirty = true;
  placeRegion();
  invoke("glass_set_enabled", { on: true }).catch(() => {});
  listen("glass:frame", () => {
    wantPicture = true;
    void loadPicture();
  })
    .then((stop) => {
      // If the theme was switched off while we were waiting, stop at once.
      if (active) unlisten = stop;
      else stop();
    })
    .catch(() => {});
  listen<[number, number]>("cursor-pos", (event) => {
    mouseX = event.payload[0];
    mouseY = event.payload[1];
  })
    .then((stop) => {
      if (active) unlistenCursor = stop;
      else stop();
    })
    .catch(() => {});
  window.addEventListener("resize", onResize);
  loopId = requestAnimationFrame(frame);
}

// While the island is away (full screen, "Desktop only") nobody sees the glass: stop copying the screen, so a game keeps its speed (task 112).
let copyPaused = false;
window.addEventListener("notch-reshaped", () => {
  // Is the island away now?
  const away = document.documentElement.dataset.away === "true";
  // Only with a glass theme on, and only when it changed.
  if (!active || away === copyPaused) return;
  // Remember it.
  copyPaused = away;
  // Tell Rust to stop or start the copying.
  invoke("glass_set_enabled", { on: !away }).catch(() => {});
});
