// musicLine.ts: draws the time line of the Music tab on a canvas, once per screen frame (60 times a second), so it flows smoothly.
// The old line was a CSS picture whose width was refreshed only 5 times a second, so it stepped and the wave never moved.

const ON = "#fff"; // colour of the played part
const OFF = "rgba(255, 255, 255, 0.2)"; // colour of the part still to come

// What the tab hands over on every frame.
export interface LineInput {
  progress: number; // how far the song is, from 0 (start) to 1 (end)
  playing: boolean; // true = animate, false = settle down quietly
  style: string; // which look: bar, dot, wavy, pixels, song, dots, ticks, pulse
  seed: string; // the song name: gives every song its own "song shape"
  time: number; // the browser's frame time in milliseconds (drives all the movement)
}

type Ctx = CanvasRenderingContext2D; // short name

// Everything a look needs to know about the line's place on the canvas.
interface Geo {
  x0: number; // left end of the line
  x1: number; // right end of the line
  px: number; // where the song is right now (between x0 and x1)
  cy: number; // vertical middle
  w: number; // canvas width
  h: number; // canvas height
  amp: number; // how lively it is: 1 while playing, eases to 0 when paused
  t: number; // frame time in milliseconds
  p: number; // progress 0..1
  seed: number; // number made from the song name
}

const smooth = (v: number) => { const c = Math.min(1, Math.max(0, v)); return c * c * (3 - 2 * c); }; // soft 0..1 ramp (no hard corner)

function hash(text: string): number { // turns a song name into one number, the same name always gives the same number
  let n = 2166136261; // start value
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619); // mix in every letter
  return n >>> 0; // keep it positive
}

function rand(seed: number, i: number): number { // a repeatable "random" number from 0 to 1 for bar number i of this song
  let t = (seed + Math.imul(i + 1, 0x6d2b79f5)) | 0; // mix seed and position
  t = Math.imul(t ^ (t >>> 15), t | 1); // scramble
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61); // scramble more
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // squeeze into 0..1
}

function stroke(c: Ctx, x0: number, x1: number, y: number, width: number, colour: string): void { // one straight line with round ends
  c.beginPath(); // new path
  c.moveTo(x0, y); // start
  c.lineTo(x1, y); // end
  c.lineWidth = width; // thickness
  c.lineCap = "round"; // soft ends, never square
  c.strokeStyle = colour; // colour
  c.stroke(); // draw it
}

function pill(c: Ctx, x: number, y: number, w: number, h: number, r: number, colour: string): void { // a filled rounded box
  c.beginPath(); // new path
  c.roundRect(x, y, w, h, r); // box with round corners
  c.fillStyle = colour; // colour
  c.fill(); // draw it
}

function circle(c: Ctx, x: number, y: number, r: number, colour: string): void { // a filled circle
  c.beginPath(); // new path
  c.arc(x, y, r, 0, Math.PI * 2); // full circle
  c.fillStyle = colour; // colour
  c.fill(); // draw it
}

function track(c: Ctx, g: Geo, width: number): void { // the empty part of a smooth line: from the song position to the end
  stroke(c, g.px, g.x1, g.cy, width, OFF); // dim line
}

// ---------- the looks ----------

function bar(c: Ctx, g: Geo, knob: boolean): void { // plain rounded bar, optionally with a round knob
  stroke(c, g.x0, g.x1, g.cy, 4, OFF); // whole track
  stroke(c, g.x0, g.px, g.cy, 4, ON); // played part on top
  if (knob) circle(c, g.px, g.cy, 5.5, ON); // the knob
}

function wavy(c: Ctx, g: Geo): void { // a sine wave that flows to the right, calms down at both ends, ends in a pill (like NotchPixel)
  track(c, g, 3); // straight dim line after the song position
  c.beginPath(); // the wave is one long path
  const k = (Math.PI * 2) / 17; // wave length is 17 px
  const phase = (g.t / 1000) * 6.5; // the wave slides along with time
  for (let x = g.x0; x <= g.px; x += 1) { // every pixel from the start to the song position
    const env = smooth((x - g.x0) / 10) * smooth((g.px - x) / 16); // wave is flat at the start and flat at the thumb
    const y = g.cy + Math.sin(x * k - phase) * 3.4 * g.amp * env; // up and down
    if (x === g.x0) c.moveTo(x, y); else c.lineTo(x, y); // start the path, then continue it
  }
  c.lineWidth = 3; // thickness
  c.lineCap = "round"; // soft ends
  c.lineJoin = "round"; // soft bends
  c.strokeStyle = ON; // colour
  c.stroke(); // draw the wave
  pill(c, g.px - 2, g.cy - 8, 4, 16, 2, ON); // the thumb
}

function pixels(c: Ctx, g: Geo): void { // a row of little squares that fill up, the newest one blinks and the squares behind it hop in steps
  const size = 5, gap = 2, step = size + gap; // square size, space, distance between two
  const n = Math.max(1, Math.floor((g.x1 - g.x0 + gap) / step)); // how many squares fit
  const filled = g.p * n; // how many are filled (with a fraction)
  const head = Math.min(n - 1, Math.floor(filled)); // the square being filled now
  for (let k = 0; k < n; k++) { // every square
    const x = g.x0 + k * step; // its left side
    const behind = head - k; // how far it is behind the head (negative = ahead)
    let y = g.cy - size / 2; // its top
    if (behind > 0 && behind < 6) y -= Math.round(Math.sin(g.t / 200 - k * 0.8) * 1.5 * g.amp * (1 - behind / 6)); // a few squares hop up and down in whole steps (pixel feel)
    c.globalAlpha = k === head ? 0.55 + 0.45 * (g.amp ? Math.abs(Math.sin(g.t / 260)) : 1) : 1; // the head blinks while playing
    pill(c, x, y, size, size, 1.2, k <= head ? ON : OFF); // draw the square (tiny round corners = soft edge)
  }
  c.globalAlpha = 1; // back to normal
}

function song(c: Ctx, g: Geo): void { // bars like the shape of a sound wave, different for every song, bars at the song position bounce
  const bw = 3, gap = 2, step = bw + gap; // bar width, space, distance between two
  const n = Math.max(1, Math.floor((g.x1 - g.x0 + gap) / step)); // how many bars fit
  const played = g.p * n; // how many bars are played (with a fraction)
  const phaseA = rand(g.seed, 9001) * 6.28, phaseB = rand(g.seed, 9002) * 6.28; // two song-specific slow curves
  for (let k = 0; k < n; k++) { // every bar
    const slow = 0.5 + 0.5 * Math.sin(k * 0.16 + phaseA) * Math.sin(k * 0.05 + phaseB); // slow swells, like verses and choruses
    const level = Math.min(1, 0.18 + 0.82 * (0.55 * rand(g.seed, k) + 0.45 * slow)); // bar height 0..1
    let height = level * (g.h - 2); // in pixels
    const near = Math.abs(k - played); // distance to the song position, in bars
    if (near < 6) height *= 1 + 0.3 * g.amp * (1 - near / 6) * Math.sin(g.t / 110 + k * 1.3); // bars close to the position bounce
    height = Math.min(g.h - 1, Math.max(3, height)); // never taller than the canvas, never thinner than a dot
    pill(c, g.x0 + k * step, g.cy - height / 2, bw, height, 1.5, k < played ? ON : OFF); // draw the bar
  }
}

function dots(c: Ctx, g: Geo): void { // a row of small dots, the song position is a bigger breathing dot
  const step = 8; // distance between dots
  const n = Math.max(1, Math.floor((g.x1 - g.x0) / step) + 1); // how many fit
  const head = Math.min(n - 1, Math.round(g.p * (n - 1))); // the dot at the song position
  for (let k = 0; k < n; k++) { // every dot
    const x = g.x0 + k * step; // its place
    if (k === head) circle(c, x, g.cy, 3.6 + 0.8 * g.amp * Math.sin(g.t / 300), ON); // the big dot breathes
    else circle(c, x, g.cy, 1.8, k < head ? ON : OFF); // small dot
  }
}

function ticks(c: Ctx, g: Geo): void { // thin ruler marks, every fifth one taller, the position is a tall mark
  const step = 5; // distance between marks
  const n = Math.max(1, Math.floor((g.x1 - g.x0) / step) + 1); // how many fit
  const head = Math.min(n - 1, Math.round(g.p * (n - 1))); // the mark at the song position
  for (let k = 0; k < n; k++) { // every mark
    const tall = k % 5 === 0; // every fifth is taller
    const height = k === head ? g.h - 2 : tall ? 13 : 8; // the position mark is the tallest
    pill(c, g.x0 + k * step - 1, g.cy - height / 2, 2, height, 1, k <= head ? ON : OFF); // draw the mark
  }
}

function pulse(c: Ctx, g: Geo): void { // a heartbeat line (like a heart monitor) that scrolls along the played part
  const shape: [number, number][] = [[0, 0], [0.28, 0], [0.34, -0.18], [0.42, 0], [0.48, 1], [0.56, -0.7], [0.62, 0], [0.72, -0.25], [0.8, 0], [1, 0]]; // one heartbeat, from 0 to 1 along its length (height from -1 to 1)
  const beat = (u: number): number => { // height of the heartbeat at place u
    for (let i = 1; i < shape.length; i++) { // find the two points u lies between
      if (u <= shape[i][0]) { const [ua, va] = shape[i - 1], [ub, vb] = shape[i]; return va + ((u - ua) / (ub - ua)) * (vb - va); } // straight piece between them
    }
    return 0; // after the last point: flat
  };
  track(c, g, 3); // straight dim line after the position
  c.beginPath(); // the heartbeat is one long path
  const length = 46; // one heartbeat is 46 px long
  for (let x = g.x0; x <= g.px; x += 1) { // every pixel up to the song position
    const u = ((((x - g.t * 0.05) % length) + length) % length) / length; // place inside the heartbeat, moving to the right with time
    const env = smooth((x - g.x0) / 10) * smooth((g.px - x) / 14); // calm at both ends
    const y = g.cy - beat(u) * (g.h * 0.42) * g.amp * env; // up and down
    if (x === g.x0) c.moveTo(x, y); else c.lineTo(x, y); // build the path
  }
  c.lineWidth = 2.4; // thickness
  c.lineCap = "round"; // soft ends
  c.lineJoin = "round"; // soft bends
  c.strokeStyle = ON; // colour
  c.stroke(); // draw it
  circle(c, g.px, g.cy, 3.6, ON); // a small round head
}

// Make a drawing function for one canvas. Call the returned function on every frame.
export function createLine(canvas: HTMLCanvasElement): (input: LineInput) => void {
  const c = canvas.getContext("2d")!; // the drawing tool
  let amp = 0; // how lively (eases between 0 and 1)
  let last = 0; // time of the previous frame
  return (input: LineInput): void => { // the per-frame drawing
    const dpr = window.devicePixelRatio || 1; // screen scaling (125 percent etc.): drawing sharp at any scaling
    const w = canvas.clientWidth, h = canvas.clientHeight; // size on screen, in CSS pixels
    if (w < 8 || h < 4) return; // not laid out yet: nothing to draw
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr); // size of the real picture
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; } // resize it only when needed
    c.setTransform(dpr, 0, 0, dpr, 0, 0); // draw in CSS pixels
    c.clearRect(0, 0, w, h); // wipe the last frame
    const dt = Math.min(50, Math.max(0, input.time - last)); // time since the last frame
    last = input.time; // remember
    amp += ((input.playing ? 1 : 0) - amp) * (1 - Math.exp(-dt / 180)); // ease toward lively or calm (no jump when pausing)
    const pad = 6; // room at both ends so knobs and thumbs are not cut off
    const p = Math.min(1, Math.max(0, input.progress)); // keep progress inside 0..1
    const g: Geo = { x0: pad, x1: w - pad, px: pad + (w - 2 * pad) * p, cy: h / 2, w, h, amp, t: input.time, p, seed: hash(input.seed) }; // all the facts in one box
    switch (input.style) { // pick the look
      case "wavy": wavy(c, g); break; // flowing wave
      case "pixels": pixels(c, g); break; // little squares
      case "song": song(c, g); break; // sound-wave bars
      case "dots": dots(c, g); break; // row of dots
      case "ticks": ticks(c, g); break; // ruler marks
      case "pulse": pulse(c, g); break; // heartbeat
      case "dot": bar(c, g, true); break; // bar with a knob
      default: bar(c, g, false); // plain bar
    }
  };
}
