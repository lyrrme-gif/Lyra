// music.ts: the Music tab. Player on the left; the Lyrics button widens the island and shows the lyrics on the right.
import type { Tab } from "./tabs"; // what a tab must provide
import { musicNow } from "../popups/music"; // the song playing now (shared with the music pill)
import { invoke } from "@tauri-apps/api/core"; // calls a Rust function
import { listen } from "@tauri-apps/api/event"; // hears the messages Rust sends (here the sound level)
import { setOpenExtraWidth } from "../notch"; // makes the open island wider
import { getSetting } from "../settingsStore"; // reads a saved setting
import { createLine } from "./musicLine"; // draws the time line on a canvas every frame
import { createWave } from "./musicWave"; // draws the white wave along the bottom edge (optional effect)

const LYRICS_WIDTH = 240; // extra pixels while the lyrics are shown
const GLIDE_MS = 300; // how long the lyrics glide takes (faster than the island's usual 400)
let glideEnd = 0; // the timer that tidies up after a glide
const svg = (d: string) => `<svg viewBox="0 0 20 20" fill="currentColor"><path d="${d}"/></svg>`; // one icon from one path
const PLAY = svg("M6 4.500c0-1 1-1.500 1.800-1l8 5.400c.700.500.700 1.700 0 2.200l-8 5.400c-.800.500-1.800 0-1.800-1z"); // rounded triangle
const PAUSE = svg("M6 3h1a1.500 1.500 0 011.500 1.500v11A1.500 1.500 0 017 17H6a1.500 1.500 0 01-1.500-1.500v-11A1.500 1.500 0 016 3zm7 0h1a1.500 1.500 0 011.500 1.500v11A1.500 1.500 0 0114 17h-1a1.500 1.500 0 01-1.500-1.500v-11A1.500 1.500 0 0113 3z"); // two soft bars
const PREV = svg("M9.500 6v8c0 .800-.800 1.200-1.400.800l-6-4c-.500-.400-.500-1.200 0-1.600l6-4c.600-.400 1.400 0 1.400.800zm8.500 0v8c0 .800-.800 1.200-1.400.800l-6-4c-.500-.400-.500-1.200 0-1.600l6-4c.600-.400 1.400 0 1.400.800z"); // two triangles left
const NEXT = svg("M10.500 6v8c0 .800.800 1.200 1.400.800l6-4c.500-.400.500-1.200 0-1.600l-6-4c-.600-.400-1.400 0-1.400.800zM2 6v8c0 .800.800 1.200 1.400.800l6-4c.500-.400.500-1.200 0-1.600l-6-4C2.800 4.800 2 5.200 2 6z"); // two triangles right
const LYRICS = svg("M3 4h14v2H3zM3 9h10v2H3zM3 14h12v2H3z"); // three text lines
const loop = (inner: string) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"><path d="M4.500 9.500V8.500A3 3 0 017.500 5.500H15.500M13.500 3.500l2 2-2 2M15.500 10.500v1A3 3 0 0112.500 14.500H4.500M6.500 12.500l-2 2 2 2"/>${inner}</svg>`; // two arrows chasing each other (round ends = soft edges), with optional extra marks inside
const REPEAT = loop(""); // repeat the list
const REPEAT_ONE = loop('<path d="M9.200 8.800l1.300-.800v4.600"/>'); // the same loop with a small 1: repeat this song

const page = document.createElement("div"); // the tab's page
page.className = "music-tab"; // for music.css
page.innerHTML = `<canvas class="mt-wave"></canvas><div class="mt-player">
<div class="mt-head"><div class="mt-tilt"><div class="mt-art" data-keep-open><i class="mt-disc"></i><img alt=""><i class="mt-arm"></i></div><span class="mt-glare"></span></div><div class="mt-names"><b></b><span></span></div></div>
<div class="mt-seek"><span></span><div class="mt-line" data-keep-open><canvas></canvas></div><span></span></div>
<div class="mt-buttons"><button class="mt-lyrics-button" title="Lyrics">${LYRICS}</button><button data-do="previous" title="Previous">${PREV}</button><button data-do="toggle" title="Play or pause"></button><button data-do="next" title="Next">${NEXT}</button><button class="mt-repeat-button" title="Repeat">${REPEAT}</button></div>
</div><div class="mt-lyrics" data-keep-open></div>`; // background, header, seek row, buttons (lyrics on the left, repeat on the right), lyrics
const find = <T extends HTMLElement = HTMLElement>(q: string) => page.querySelector<T>(q)!; // shortcut to find a part
const art = find<HTMLImageElement>(".mt-art img"); // the cover
const title = find(".mt-names b"); // song name
const artist = find(".mt-names span"); // artist name
const line = find(".mt-line"); // the seek line
const drawLine = createLine(find<HTMLCanvasElement>(".mt-line canvas")); // draws the line on its canvas, called every frame
const drawWave = createWave(find<HTMLCanvasElement>(".mt-wave")); // draws the white wave along the bottom edge, called every frame (only when it is switched on)
const times = page.querySelectorAll<HTMLElement>(".mt-seek > span"); // passed and total time
const toggle = find('[data-do="toggle"]'); // play / pause button
const lyricsBox = find(".mt-lyrics"); // lyrics column
const repeatButton = find(".mt-repeat-button"); // repeat button (right end of the buttons)

let open = false; // are the lyrics shown
let active = false; // is the tab on screen
let timer = 0; // the repeating redraw
let drawnLyrics = ""; // which lyrics are already built
let sungIndex = -1; // the line being sung (only moves forward, except for a real seek, see drawLyrics)
let shownLines: { t: number; words?: { t: number }[] | null }[] = []; // timed lines from the last redraw (the frame loop reads these instead of asking again)
let scratch: { a: number; pos: number } | null = null; // set while the record is held with the mouse: the pointer's last angle (degrees) and the song place it points at (ms)
let scratchHold: { pos: number; since: number; until: number } | null = null; // after letting go: keep drawing the chosen place (since = when we let go) for a moment, until the player has really jumped there
function shownPosition(position: number): number { // the song place to draw: the scratched place while the record is held (and just after), else the player's real place
  if (scratch) return scratch.pos; // held: follow the hand
  if (scratchHold) { // just let go
    if (performance.now() > scratchHold.until || (position > scratchHold.pos - 1200 && position < scratchHold.pos + (performance.now() - scratchHold.since) + 1200)) scratchHold = null; // the player caught up (it is at the chosen place, a little further if time has passed) or it took too long: trust it again
    else return scratchHold.pos; // still waiting for the jump: do not let the line fly back to the old place
  }
  return position; // normal
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`; // 83000 -> 1:23

function draw(): void { // copy the current song onto the page
  const now = musicNow(open); // ask for lyrics only while they are shown
  shownLines = now?.lines ?? []; // keep them for the frame loop
  page.dataset.art = String(getSetting("musicArtStyle")); // same art style as the pill
  page.dataset.buttons = String(getSetting("tabMusicButtons")); // chosen button style
  page.dataset.line = String(getSetting("tabMusicLine")); // chosen line style
  page.dataset.wave = String(getSetting("tabMusicWave")); // wave along the bottom edge: on or off (music.css hides the canvas and the extra room when off)
  syncWatch(); // start or stop the sound level reading to match the setting
  page.dataset.playing = String(now?.playing ?? false); // stops the spinning when paused
  title.textContent = now?.title ?? "Nothing is playing"; // song name or a hint
  artist.textContent = now?.artist ?? ""; // artist
  if (art.getAttribute("src") !== (now?.art || null)) { // only touch the picture when it changes
    if (now?.art) art.src = now.art; else art.removeAttribute("src"); // new cover or none
    page.style.setProperty("--mt-cover", now?.art ? `url("${now.art.replace(/["\\]/g, "\\$&")}")` : "none"); // the same picture for the label in the middle of the record (music.css, record style); quotes in the address are escaped so the url() stays whole
  }
  const toggleIcon = now?.playing ? "pause" : "play"; // which icon fits
  if (toggle.dataset.icon !== toggleIcon) { toggle.dataset.icon = toggleIcon; toggle.innerHTML = now?.playing ? PAUSE : PLAY; } // swap only on change
  const repeatMode = now?.repeat ?? "none"; // off, all, one, or none (player has no repeat)
  if (repeatButton.dataset.mode !== repeatMode) { // only touch the button when the mode changes
    repeatButton.dataset.mode = repeatMode; // music.css lights it when it is all or one, dims it when none
    repeatButton.innerHTML = repeatMode === "one" ? REPEAT_ONE : REPEAT; // the loop with a 1 for "this song"
    repeatButton.title = repeatMode === "one" ? "Repeat: this song" : repeatMode === "all" ? "Repeat: all" : "Repeat"; // tooltip names the mode
  }
  const position = now ? Math.min(shownPosition(now.position), now.duration) : 0; // never past the end (while the record is scratched this is the scratched place)
  times[0].textContent = clock(position); // passed
  times[1].textContent = "-" + clock((now?.duration ?? 0) - position); // time left
  drawLyrics(now); // right column
}

function drawLyrics(now: ReturnType<typeof musicNow>): void { // build and follow the lyrics
  if (!open) return; // hidden, nothing to do
  const lines = now?.lines ?? []; // timed lines
  const style = String(getSetting("musicLyricStyle")); // line, grow or the dim whole line
  lyricsBox.dataset.style = style; // music.css reads it
  const key = `${now?.title}|${lines.length}|${style}`; // changes with the song or when lyrics arrive
  let fresh = false; // true when the lines were just built (then we jump to the sung line, no scrolling from the top)
  if (key !== drawnLyrics) { // rebuild only then
    fresh = true; // just built
    drawnLyrics = key; // remember
    sungIndex = -1; // the new paragraphs have no sung line yet
    lyricsBox.replaceChildren(...(lines.length ? lines.map((l) => { // one paragraph per line
      const p = document.createElement("p"); // the line
      if (style !== "line" && l.words) p.append(...l.words.map((w) => Object.assign(document.createElement("span"), { textContent: w.text }))); // one box per word
      else p.textContent = l.text; // whole line
      p.addEventListener("click", () => send("seek", l.t)); // click a line to jump there
      return p; // done
    }) : [Object.assign(document.createElement("p"), { textContent: "No lyrics yet" })]));
    lyricsBox.scrollTop = 0; // start at the top
  }
  const pos = now?.position ?? 0; // where the song is
  const raw = lines.filter((l) => l.t <= pos + 150).length - 1; // the line the position points at right now
  if (raw > sungIndex || (raw < sungIndex && pos < (lines[sungIndex]?.t ?? 0) - 800)) sungIndex = raw; // go forward at once; go back only for a real seek (more than 0.8 s before the line), because the reported position wobbles a little around a line change and used to light the old line up again (the flash)
  const index = sungIndex; // the line being sung
  const sung = lyricsBox.children[index] as HTMLElement | undefined; // its paragraph
  if (!sung || sung.classList.contains("sung")) return; // unchanged
  const finished = lyricsBox.querySelector(".sung"); // the line that was being sung
  finished?.querySelectorAll("span").forEach((s) => { s.classList.add("on"); s.classList.remove("now"); }); // it is over: every word counts as sung and the glow lets go, so the line just fades and does not flash
  finished?.classList.remove("sung"); // dim the old one
  sung.classList.add("sung"); // light the new one
  lyricsBox.scrollTo({ top: sung.offsetTop - lyricsBox.clientHeight / 2 + sung.offsetHeight / 2, behavior: fresh ? "instant" : "smooth" }); // keep it in the middle (just built: start right there, no scroll from the top)
}

function send(action: string, positionMs = 0): void { // tell the player what to do
  const now = musicNow(false); // which app is playing
  if (now) invoke("media_control", { app: now.app, action, positionMs }).catch(() => {}); // ignored in a plain browser
}

page.querySelectorAll<HTMLElement>("[data-do]").forEach((b) => b.addEventListener("click", () => send(b.dataset.do!))); // previous, toggle, next
repeatButton.addEventListener("click", () => { if (repeatButton.dataset.mode !== "none") send("repeat"); }); // cycle off -> all -> one (Rust picks the next mode); nothing when the player has no repeat
line.addEventListener("click", (event) => { // click the line to jump
  const now = musicNow(false); // need the length
  const box = line.getBoundingClientRect(); // where the line is
  if (now?.duration) send("seek", Math.round(((event.clientX - box.left) / box.width) * now.duration)); // share of the length
});
find(".mt-lyrics-button").addEventListener("click", () => { // show or hide the lyrics
  const player = find(".mt-player"); // the left side
  if (!open && !page.style.getPropertyValue("--mt-full")) page.style.setProperty("--mt-full", `${player.offsetWidth}px`); // remember the full width in pixels before it shrinks
  if (!open && !page.style.getPropertyValue("--mt-lyric-w")) { // only from the settled closed size (not in the middle of a glide)
    const pad = parseFloat(getComputedStyle(page).paddingLeft) + parseFloat(getComputedStyle(page).paddingRight); // left + right space of the tab
    const finalLyricsWidth = page.clientWidth + LYRICS_WIDTH - pad - 230 - 14; // the tab's width after the glide, minus padding, the 230px player and the 14px gap = what the lyrics column will be
    page.style.setProperty("--mt-lyric-w", `${Math.floor(finalLyricsWidth)}px`); // lines get that width from the start, so they never re-wrap while the column grows (this was the 3-4 px jump)
  }
  void player.offsetWidth; // make the browser take that in before anything changes
  document.documentElement.style.setProperty("--notch-time", `${GLIDE_MS}ms`); // island, shape, dock and tab all glide at this speed
  open = !open; // flip
  page.dataset.lyrics = String(open); // music.css shows the column
  drawnLyrics = ""; // build them again
  setOpenExtraWidth(open ? LYRICS_WIDTH : 0); // the island glides
  draw(); // do not wait for the next tick
  window.clearTimeout(glideEnd); // a second click restarts the wait
  glideEnd = window.setTimeout(() => { // when the glide is over
    document.documentElement.style.removeProperty("--notch-time"); // the island gets its usual speed back
    if (!open) { page.style.removeProperty("--mt-full"); page.style.removeProperty("--mt-lyric-w"); } // closed: the player follows the island's width again, and the next open measures the width fresh (open: nothing to fix, the lines never re-wrapped, so no re-centring jump)
  }, GLIDE_MS + 60); // a little longer than the glide
});

const disc = find(".mt-art"); // the record or cover (it turns by itself while playing)
const tilt = find(".mt-tilt"); // the box around it that leans toward the mouse
let angle = 0; // how far the record has turned
let frame = 0; // the animation request
let last = 0; // time of the last frame
let soundLevel = 0; // how loud the sound is right now, 0..1 (filled by the "audio-level" messages from Rust)
let loudest = 0.15; // the loudest reading lately; the level is measured against it, so a quiet volume setting still moves the wave
listen<number>("audio-level", (event) => { // Rust sends the speaker's peak about 30 times a second while we asked for it
  const raw = Math.sqrt(Math.max(0, event.payload)); // the square root lifts quiet sounds, like our ears do
  loudest = Math.max(raw, loudest * 0.997, 0.12); // the reference falls very slowly (about 8 seconds to halve), never below 0.12 so silence stays silent
  soundLevel = Math.min(1, raw / loudest); // 1 = as loud as it has been lately
}).catch(() => {}); // ignored in a plain browser
let watching = false; // did we ask Rust for the sound level
function syncWatch(): void { // ask Rust for the level only while it is useful: tab on screen and the wave switched on
  const want = active && getSetting("tabMusicWave") !== "off"; // both must be true
  if (want === watching) return; // nothing changed
  watching = want; // remember
  invoke("audio_level_watch", { on: want }).catch(() => {}); // tell Rust (ignored in a plain browser)
  if (!want) soundLevel = 0; // stopped: no stale loudness for the next time
}

// ---- the cover leans toward the mouse and a soft glare follows it (idea from Lyra's coverTilt.ts) ----
const MAX_DEG = 26; // biggest lean, in degrees
const REACH = 2.3; // how far from the cover (in cover widths) the mouse still makes it lean
const LIFT = 1.08; // the cover grows a little while the mouse is on it
const GLARE_NEAR = 0.55; // glare strength with the mouse on the cover
const GLARE_FAR = 0.16; // glare strength with the mouse only close by
const TAU_FOLLOW = 85; // milliseconds it needs to follow the mouse
const TAU_REST = 220; // milliseconds it needs to settle back when the mouse leaves
interface Pose { x: number; y: number; s: number; gx: number; gy: number; ga: number } // lean up/down, lean left/right, size, glare spot x and y, glare strength
const REST: Pose = { x: 0, y: 0, s: 1, gx: 50, gy: 50, ga: 0 }; // lying flat, nothing lit
const cur: Pose = { ...REST }; // what is drawn right now
let target: Pose = REST; // where it is heading
let tiltBusy = false; // was it still moving at the last frame

function writeTilt(): void { // hand the pose to the CSS
  const st = tilt.style; // short name
  st.setProperty("--ct-x", `${cur.x.toFixed(2)}deg`); // lean up / down
  st.setProperty("--ct-y", `${cur.y.toFixed(2)}deg`); // lean left / right
  st.setProperty("--ct-s", cur.s.toFixed(4)); // size
  st.setProperty("--ct-gx", `${cur.gx.toFixed(1)}%`); // glare spot, left to right
  st.setProperty("--ct-gy", `${cur.gy.toFixed(1)}%`); // glare spot, top to bottom
  st.setProperty("--ct-ga", cur.ga.toFixed(3)); // glare strength
}
function resetTilt(): void { target = REST; Object.assign(cur, REST); tiltBusy = false; writeTilt(); } // flat at once (tab left or shown again)

page.addEventListener("pointermove", (e: PointerEvent) => { // the mouse moved over the tab
  if (getSetting("tabMusicTilt") === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { target = REST; return; } // switched off in Settings, or the person wants no motion
  const r = tilt.getBoundingClientRect(); // where the cover is
  if (r.width < 8) return; // tab not laid out
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2; // middle of the cover
  const reach = r.width * REACH; // distance that counts as "far"
  let dx = (e.clientX - cx) / reach, dy = (e.clientY - cy) / reach; // direction to the mouse, 1 = at the edge of the reach
  const len = Math.hypot(dx, dy); // how far away
  if (len > 1) { dx /= len; dy /= len; } // never lean more than the maximum
  const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; // mouse on the cover
  target = { // the new goal pose
    x: -dy * MAX_DEG, // mouse above: the top sinks away
    y: dx * MAX_DEG, // mouse to the right: the right side sinks away
    s: over ? LIFT : 1, // a little bigger when touched
    gx: Math.min(100, Math.max(0, 50 + ((e.clientX - cx) / r.width) * 100)), // glare follows the mouse sideways
    gy: Math.min(100, Math.max(0, 50 + ((e.clientY - cy) / r.height) * 100)), // and up / down
    ga: over ? GLARE_NEAR : GLARE_FAR * (1 - Math.min(1, len)), // brighter close by
  };
}, { passive: true });
page.addEventListener("pointerleave", () => { target = REST; }); // mouse left the tab: settle back

function tiltStep(dt: number): void { // move the pose a little toward the goal (called every frame)
  const a = 1 - Math.exp(-dt / (target === REST ? TAU_REST : TAU_FOLLOW)); // share of the way to go this frame
  let moving = false; // did anything still move
  for (const k of Object.keys(REST) as (keyof Pose)[]) { // every number of the pose
    const d = target[k] - cur[k]; // what is left
    if (Math.abs(d) > 0.02) { cur[k] += d * a; moving = true; } else cur[k] = target[k]; // step, or snap when close
  }
  if (!moving && !tiltBusy) return; // resting: write nothing
  tiltBusy = moving; // remember (one last write happens when it stops)
  writeTilt(); // show it
}

// ---- scratch: hold the record (only in the "cover with a record sliding out" style) and turn it to jump in the song (idea from Lyra's vinyl.ts) ----
const armPart = find(".mt-arm"); // the needle arm (leans further in as the song goes on)
const record = find(".mt-disc"); // the record that can be held
const MS_PER_TURN = 12000; // one full turn of the record = 12 seconds of song (the same as Lyra)
function pointerAngle(e: PointerEvent): number { // the angle (degrees) of the mouse as seen from the middle of the record
  const r = record.getBoundingClientRect(); // where the record is now
  return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI; // -180..180
}
record.addEventListener("pointerdown", (e: PointerEvent) => { // the mouse went down on the record
  if (page.dataset.art !== "sleeve") return; // only this art style can be scratched
  const now = musicNow(false); // the song
  if (!now?.duration) return; // nothing playing: nothing to jump in
  e.stopPropagation(); // the island does not treat it as a click on the tab
  record.setPointerCapture(e.pointerId); // keep hearing the mouse even when it leaves the record
  scratch = { a: pointerAngle(e), pos: shownPosition(now.position) }; // start from where the song is
  scratchHold = null; // forget an older jump
  page.dataset.scratch = "true"; // music.css lets the arm follow faster
});
record.addEventListener("pointermove", (e: PointerEvent) => { // the mouse moved while holding
  if (!scratch) return; // not holding
  const now = musicNow(false); // the song (for its length)
  const a = pointerAngle(e); // new angle
  const turned = ((a - scratch.a + 540) % 360) - 180; // how far it turned since the last move, folded into -180..180 so crossing the left side does not jump a whole turn
  scratch.a = a; // remember
  angle += turned; // the record turns with the hand
  scratch.pos = Math.max(0, Math.min(now?.duration ?? 0, scratch.pos + (turned * MS_PER_TURN) / 360)); // forward = later in the song, backward = earlier; never outside the song
});
function letGo(): void { // the mouse went up (or the touch was cancelled)
  if (!scratch) return; // was not holding
  const place = scratch.pos; // where the record points
  scratch = null; // not holding any more
  delete page.dataset.scratch; // the arm gets its normal speed back
  scratchHold = { pos: place, since: performance.now(), until: performance.now() + 1500 }; // keep drawing this place until the player has jumped
  send("seek", Math.round(place)); // tell the player
}
record.addEventListener("pointerup", letGo); // let go
record.addEventListener("pointercancel", letGo); // interrupted

function animate(time: number): void { // every frame while the tab is seen
  const now = musicNow(false); // song (cheap: no lyric lines)
  const style = page.dataset.art; // art style
  const dt = Math.min(50, time - last); // time since the last frame (capped)
  if (now?.playing && style !== "rounded" && !scratch) angle += dt * 0.09; // records turn by themselves (not while a hand holds the record: then the hand turns it)
  if (style === "rounded") angle = 0; // a square cover stays upright
  last = time; // remember
  const turning = style === "sleeve" ? find(".mt-disc") : disc; // sleeve: only the record turns
  turning.style.rotate = `${angle}deg`; // apply
  tiltStep(dt); // lean toward the mouse
  drawLine({ progress: now?.duration ? Math.min(shownPosition(now.position), now.duration) / now.duration : 0, playing: now?.playing ?? false, style: String(getSetting("tabMusicLine")), seed: now?.title ?? "", time }); // redraw the time line (60 times a second, so it flows); while the record is scratched it shows the scratched place
  if (style === "sleeve") { // the needle arm of the record style
    const share = now?.duration ? Math.min(1, shownPosition(now.position) / now.duration) : 0; // how far into the song, 0..1
    armPart.style.setProperty("--arm", `${(14 + share * 20).toFixed(2)}deg`); // leans from 14 to 34 degrees as the song goes on (music.css uses it while playing)
    if (scratch) { times[0].textContent = clock(scratch.pos); times[1].textContent = "-" + clock((now?.duration ?? 0) - scratch.pos); } // the times follow the hand at once (draw() only runs 5 times a second)
  }
  if (page.dataset.wave !== "off") drawWave({ time, playing: now?.playing ?? false, level: soundLevel }); // the bottom wave, only when it is switched on
  const words = shownLines[sungIndex]?.words; // words of the sung line (the same line drawLyrics chose, so a wobble in the position cannot light words of the wrong line)
  if (open && words) { // light the words one by one
    const spans = lyricsBox.querySelectorAll(".sung span"); // the word boxes of the sung line
    let newest = -1; // index of the newest word that is already sung
    spans.forEach((s, i) => { const lit = words[i]?.t <= now!.position + 40; s.classList.toggle("on", lit); if (lit) newest = i; }); // light the sung words and remember the newest one
    spans.forEach((s, i) => s.classList.toggle("now", i === newest)); // only the newest word gets the glow
  }
  frame = requestAnimationFrame(animate); // again
}

export const musicTab: Tab = { // what the tab system gets
  id: "music", // code name
  label: "Music", // tooltip
  icon: svg("M8 3h9v11a3 3 0 11-2-2.800V7h-5v9a3 3 0 11-2-2.800z"), // a note
  build: () => page, // the page made above
  setActive: (on) => { // shown or hidden
    if (on === active) return; // nothing changed
    active = on; // remember
    window.clearInterval(timer); // stop the old redraw
    cancelAnimationFrame(frame); // stop the animation
    resetTilt(); // lie flat again, a stale lean must not show when the tab comes back
    scratch = null; scratchHold = null; delete page.dataset.scratch; // a record that was held when the tab was left is let go (no jump)
    if (open) setOpenExtraWidth(on ? LYRICS_WIDTH : 0); // wide only while this tab shows
    if (on) { draw(); timer = window.setInterval(draw, 200); frame = requestAnimationFrame(animate); } // redraw 5 times a second, only while seen
    syncWatch(); // tab left: stop reading the sound level (shown: draw above already started it)
  },
};
