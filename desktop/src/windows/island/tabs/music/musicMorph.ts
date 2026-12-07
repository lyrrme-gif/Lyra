/** Music morph (Houman, user 2026-11-23: "from the small pill to the small music player we got the same album art, name, wave ... why not use the same
 *  and get a smooth animation, like them getting bigger and moving; same from the small player into the big one and from the big one into the lyrics").
 *
 *  The four Music stages (small pill -> small player "peek" -> big player -> lyrics) show the SAME things: cover, song name, artist, equaliser wave,
 *  progress line, buttons. They are separate DOM trees (the pill is part of the island, the peek and the player are views), so instead of swapping
 *  them the island FLIPs them: just BEFORE a change `morphBegin(stage)` measures where each part is; right AFTER the new stage is on screen
 *  `morphEnd()` slides + scales the NEW stage's real element from the old place back to its own (Web Animations, transform only). Parts the old stage
 *  did not have (the progress line, more buttons) grow out of the play button / fade in; parts the new stage does not have are simply gone.
 *
 *  Why it works: the open tab is laid out at the island's FINAL size and the island's shape springs around it (islandGeometry.ts applyPins), so
 *  a part's place measured from the island's centre-top line is the same during the whole resize.
 *  Wiring: music.ts (`full` parts + the lyrics toggle), views/peek.ts (`peek` parts), islandCompactMusic.ts (`pill` parts), island.ts (`setPeek`,
 *  `setMode` start, `syncDom` end). Everything is OFF with MORPH_ON = false (the old hard swap comes back). CSS: musicMorph.css. */
import "./musicMorph.css";
import { State } from "../../../../shared/core/state";

/** false = no morph anywhere (the old hard swap between the stages). */
export const MORPH_ON = true;

export type MorphStage = "pill" | "peek" | "full";
export type MorphRole = "art" | "title" | "sub" | "wave" | "prev" | "toggle" | "next" | "shuffle" | "lyr" | "progress" | "vol";
export type MorphParts = Partial<Record<MorphRole, HTMLElement | null | undefined>>;

/** Duration + curve of a morph that makes the island bigger / smaller. claude 2026-11-29 (MUSIC-ONE-UI, user recording 2026-11-29_12-06-25.mp4: "the buttons are still moving after
 *  the island stopped"): the old fixed GROW_MS = 440 outlasted the shell. Now the parts use the SHELL'S OWN motion (islandGeometry.ts animateGeometry + shared/core/anim.ts Spring):
 *   - grow, a BIG change (the small player -> the player: > 170 px wide or > 80 px high): spring response 0.32 s, damping 0.9;
 *   - grow, a SMALL change (the lyrics toggle, pill -> small player): response 0.4 s, damping 1 (critically damped);
 *   - shrink inside an open island: 340 ms on the cubic-bezier(.45, 0, .2, 1) close curve (the same as CLOSE_EASE below).
 *  The spring is sampled into a CSS `linear()` easing + the time it needs to rest (springCurve), so a part and the island arrive in the same frame. */
const SHRINK_MS = 340;
const GROW_FALLBACK_MS = 300;
const GROW_FALLBACK_EASE = "cubic-bezier(.22, 1, .36, 1)";
const SHRINK_EASE = "cubic-bezier(.45, 0, .2, 1)";

/** The step response of anim.ts's Spring (omega = 2 pi / response, zeta = damping) as a CSS `linear()` easing, and the time (ms) until it is within 0.5 % of its target. null = this browser has no linear(). */
function springCurve(response: number, damping: number): { ms: number; ease: string } | null {
  try {
    if (typeof CSS === "undefined" || !CSS.supports?.("animation-timing-function", "linear(0, 1)")) return null;
  } catch { return null; }
  const w = (2 * Math.PI) / response;
  const z = damping;
  const step = (t: number): number => {
    if (z >= 1) return 1 - (1 + w * t) * Math.exp(-w * t);
    const wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
  };
  let rest = 0;
  for (let t = 0; t < 1.5; t += 0.004) if (Math.abs(1 - step(t)) > 0.005) rest = t;
  rest += 0.004;
  const N = 28;
  const pts: string[] = [];
  for (let i = 0; i <= N; i++) pts.push(i === 0 ? "0" : i === N ? "1" : step((rest * i) / N).toFixed(4));
  return { ms: Math.round(rest * 1000), ease: `linear(${pts.join(", ")})` };
}
const GROW_BIG = springCurve(0.32, 0.9) ?? { ms: GROW_FALLBACK_MS, ease: GROW_FALLBACK_EASE };
const GROW_SMALL = springCurve(0.4, 1) ?? { ms: GROW_FALLBACK_MS + 60, ease: GROW_FALLBACK_EASE };
/** Same test as islandGeometry.ts animateGeometry (`small`): without a target size (the lyrics toggle) the change is a small one. */
function growCurve(snap: Snap, targetSize: (() => { w: number; h: number; r?: number }) | undefined): { ms: number; ease: string } {
  const t = targetSize?.();
  const small = t ? Math.abs(t.w - snap.w) <= 170 && Math.abs(t.h - snap.h) <= 80 : true;
  return small ? GROW_SMALL : GROW_BIG;
}
/** Parts that appear from nothing wait this long (ms) so the shared parts lead the move. */
const EMERGE_DELAY_MS = 70;
const PROGRESS_DELAY_MS = 110;
/** Closing INTO the small pill (claude 2026-11-28, user: "small player -> pill looks weird"): the island's shell collapses in 220 ms on the cubic-bezier(.45,0,.2,1)
 *  close curve (islandGeometry.ts NUSA_CLOSE_MS + anim.ts closeCurve), so every part moves with exactly that time + curve (the old 330 ms fast-start curve
 *  made the parts rush ahead of the shell). Keep in sync with those two. */
const CLOSE_MS = 220;
const CLOSE_EASE = "cubic-bezier(.45, 0, .2, 1)";
const CLOSE_EMERGE_DELAY_MS = 40;
/** Parts of the old stage the pill does not have: they are cloned before the change ("ghosts") and animated out, instead of vanishing in one frame. */
const LEAVING: readonly MorphRole[] = ["title", "sub", "prev", "toggle", "next", "shuffle", "progress", "vol"];

const ROLES: readonly MorphRole[] = ["art", "title", "sub", "wave", "prev", "toggle", "next", "shuffle", "lyr", "progress", "vol"];
/** Moved + scaled from the old place when the old stage had them too. `vol` (the slider changes shape) only fades in. */
const SHARED: ReadonlySet<MorphRole> = new Set<MorphRole>(["art", "title", "sub", "wave", "prev", "toggle", "next", "shuffle", "lyr", "progress"]);
const TEXT: ReadonlySet<MorphRole> = new Set<MorphRole>(["title", "sub"]);
const BUTTONS: ReadonlySet<MorphRole> = new Set<MorphRole>(["prev", "toggle", "next", "shuffle", "lyr"]);
const RANK: Record<MorphStage, number> = { pill: 0, peek: 1, full: 2 };

/** A part's place, in client pixels. For text (title, sub) x is where the TEXT starts (not the box), so centred and left-aligned text line up. */
interface Box { x: number; y: number; w: number; h: number; ox: number }
interface Snap { stage: MorphStage; view: MorphView; cx: number; top: number; w: number; h: number; boxes: Partial<Record<MorphRole, Box>>; at: number }   // w / h = the island's size when measured (growCurve)
/** A clone of a part that is about to leave (closing to the pill). x / y are relative to the island's centre-top line, like the rest of the engine. */
interface Ghost { role: MorphRole; node: HTMLElement; x: number; y: number; w: number; h: number }

const providers: Record<string, () => MorphParts | null> = {};
/** Each stage tells where its parts are (called at measuring time, never earlier). The latest registration wins.
 *  `view` (claude 2026-11-28): "music" (default) or "recognition" - the small Shazam -> big Shazam morph reuses this engine with its own parts (orb = art, name = title, hint = sub). */
export function registerMorphParts(stage: MorphStage, fn: () => MorphParts | null, view: MorphView = "music"): void {
  providers[`${view}:${stage}`] = fn;
}
export type MorphView = "music" | "recognition" | "record" | "weather";   // record (claude 2026-11-28): the small Record card <-> the big Record tab, same engine as Shazam (orb = the red button, name = title, hint = sub). weather (claude 2026-11-29, MUSIC-ONE-UI): the small Weather card <-> the big Weather tab: glyph = art, temperature = wave, city = title, condition = sub, the high / low line = progress and the hourly row = vol (the last two only fade in)

let pending: Snap | null = null;
let pendingGhosts: Ghost[] = [];
let ghostLayer: HTMLElement | null = null;
let staleTimer = 0;
let runToken = 0;

const island = (): HTMLElement | null => document.getElementById("island");
const calm = (): boolean => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function measure(el: HTMLElement, text: boolean): Box | null {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;       // display:none / not laid out: the stage does not have this part right now
  let x = r.left;
  let w = r.width;
  if (text && el.textContent) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const t = range.getBoundingClientRect();
      if (t.width > 0.5) { x = Math.max(r.left, t.left); w = Math.min(t.width, r.width); }
    } catch { /* keep the box */ }
  }
  return { x, y: r.top, w, h: r.height, ox: x - r.left };
}

function snapshot(stage: MorphStage, view: MorphView, parts: MorphParts, isl: HTMLElement): Snap | null {
  const o = isl.getBoundingClientRect();
  const boxes: Partial<Record<MorphRole, Box>> = {};
  for (const role of ROLES) {
    const el = parts[role];
    if (!el) continue;
    const b = measure(el, TEXT.has(role));
    if (b) boxes[role] = b;
  }
  if (!Object.keys(boxes).length) return null;
  return { stage, view, cx: o.left + o.width / 2, top: o.top, w: o.width, h: o.height, boxes, at: performance.now() };
}

function cancelMorph(el: HTMLElement | null | undefined): void {
  if (!el || typeof el.getAnimations !== "function") return;
  for (const a of el.getAnimations()) if (a.id === "mm") a.cancel();
}

function endMorph(isl: HTMLElement | null): void {
  if (!isl) return;
  clearGhosts(isl);
  isl.classList.remove("music-morph", "music-morph-pin");
  isl.style.removeProperty("--mm-w");
  isl.style.removeProperty("--mm-h");
}

/** Closing to the pill: removes the ghost layer + the clip-path animation on the pill layer (the final look needs neither). */
function clearGhosts(isl: HTMLElement): void {
  if (ghostLayer) { ghostLayer.remove(); ghostLayer = null; }
  const pill = isl.querySelector<HTMLElement>("#spotify-compact");
  if (pill && typeof pill.getAnimations === "function") for (const a of pill.getAnimations()) if (a.id === "mm-clip") a.cancel();
}

/** Copies the computed style onto a clone (the clone is going to live under #island, where the stage's own CSS rules (`#peek .name`, ...) no longer match). */
function inlineStyle(src: Element, dst: Element): void {
  const cs = getComputedStyle(src);
  const s = (dst as HTMLElement | SVGElement).style;
  if (s) {
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (p.startsWith("animation") || p.startsWith("transition")) continue;
      s.setProperty(p, cs.getPropertyValue(p));
    }
  }
  const a = src.children;
  const b = dst.children;
  for (let i = 0; i < a.length && i < b.length; i++) inlineStyle(a[i], b[i]);
}

/** Clones the parts the pill will not have, BEFORE the state change (the old stage is still on screen and styled). */
function makeGhosts(parts: MorphParts, cx: number, top: number): Ghost[] {
  const out: Ghost[] = [];
  for (const role of LEAVING) {
    const el = parts[role];
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    try {
      const node = el.cloneNode(true) as HTMLElement;
      inlineStyle(el, node);
      node.removeAttribute("id");
      out.push({ role, node, x: r.left - cx, y: r.top - top, w: r.width, h: r.height });
    } catch { /* this part just vanishes, as before */ }
  }
  return out;
}

/** Call BEFORE the state changes (the DOM still shows `stage`): remembers where its parts are.
 *  `leave` (claude 2026-11-28): the change is a close to the small pill, so also clone the parts the pill will not have and let them animate out (run()). */
export function morphBegin(stage: MorphStage, view: MorphView = "music", leave = false): void {
  window.clearTimeout(staleTimer);
  runToken++;                                          // an older morph's clean-up must not end this one
  pending = null;
  pendingGhosts = [];
  const isl = island();
  if (isl) clearGhosts(isl);
  if (!MORPH_ON || !isl || calm()) { endMorph(isl); return; }
  const parts = providers[`${view}:${stage}`]?.();
  const snap = parts ? snapshot(stage, view, parts, isl) : null;
  if (!snap) { endMorph(isl); return; }
  pending = snap;
  if (leave && parts) pendingGhosts = makeGhosts(parts, snap.cx, snap.top);
  isl.classList.add("music-morph");                    // from now on no view / content fade may start (musicMorph.css)
  staleTimer = window.setTimeout(() => {               // the state change never came: let go
    if (pending === snap) { pending = null; pendingGhosts = []; endMorph(isl); }
  }, 900);
}

/** Which stage is on screen right now (null = not a stage of `view`). The Shazam view has only the small card and the full tab (no pill). */
function stageNow(isl: HTMLElement, view: MorphView): MorphStage | null {
  if (view === "recognition" || view === "record" || view === "weather") return State.mode === "expanded" && State.view === view ? (State.peek ? "peek" : "full") : null;
  if (State.mode === "compact") return isl.querySelector("#spotify-compact.on") ? "pill" : null;
  if (State.mode === "expanded" && State.view === "music") return State.peek ? "peek" : "full";
  return null;
}

/** Call AFTER the new stage is in the DOM (island.ts syncDom, or right after a class toggle). `targetSize`: the island's final size (needed when the
 *  pill is the new stage: it is pinned to that size while the shape shrinks). `to` / `grow`: only for a change inside one stage (the lyrics toggle). */
export function morphEnd(targetSize?: () => { w: number; h: number; r?: number }, to?: MorphStage, grow?: boolean): void {
  const snap = pending;
  if (!snap) return;
  pending = null;
  window.clearTimeout(staleTimer);
  const isl = island();
  if (!isl) return;
  const dest = to ?? stageNow(isl, snap.view);
  if (!dest || (!to && dest === snap.stage) || performance.now() - snap.at > 800) { endMorph(isl); return; }
  run(snap, dest, isl, targetSize, grow ?? RANK[dest] > RANK[snap.stage]);
}

function run(snap: Snap, dest: MorphStage, isl: HTMLElement, targetSize: (() => { w: number; h: number; r?: number }) | undefined, grow: boolean): void {
  const parts = providers[`${snap.view}:${dest}`]?.();
  if (!parts) { endMorph(isl); return; }
  const token = ++runToken;
  const ghostsIn = pendingGhosts;                      // clones of the parts that leave (only filled for a close to the pill, see morphBegin)
  pendingGhosts = [];
  // Old morph animations first: the new place must be measured WITHOUT them.
  for (const role of ROLES) cancelMorph(parts[role]);
  isl.classList.add("music-morph");
  const toPill = dest === "pill";
  let pin: { w: number; h: number; r?: number } | null = null;
  if (toPill) {
    // The pill is laid out to fill the island AS IT IS NOW (still big): pin it to its final size, like the open tabs, so its parts are measured where they will end.
    const t = targetSize?.();
    if (!t || t.w < 2 || t.h < 2) { endMorph(isl); return; }
    pin = t;
    isl.style.setProperty("--mm-w", `${t.w}px`);
    isl.style.setProperty("--mm-h", `${t.h}px`);
    isl.classList.add("music-morph-pin");
  }
  const o = isl.getBoundingClientRect();
  const cx = o.left + o.width / 2;
  const top = o.top;
  // Closing to the pill: exactly the shell's own time + curve (see CLOSE_MS), so the parts and the island move as one.
  const gc = !toPill && grow ? growCurve(snap, targetSize) : null;   // claude 2026-11-29: a grow follows the shell's spring (see the top of this file)
  const ms = toPill ? CLOSE_MS : gc ? gc.ms : SHRINK_MS;
  const ease = toPill ? CLOSE_EASE : gc ? gc.ease : SHRINK_EASE;
  const emergeDelay = toPill ? CLOSE_EMERGE_DELAY_MS : EMERGE_DELAY_MS;
  // Measure everything first (one layout), then start the animations.
  const found: Array<{ role: MorphRole; el: HTMLElement; b: Box }> = [];
  for (const role of ROLES) {
    const el = parts[role];
    if (!el || typeof el.animate !== "function") continue;
    const b = measure(el, TEXT.has(role));
    if (b) found.push({ role, el, b });
  }
  const anchor = snap.boxes.toggle ?? snap.boxes.wave ?? snap.boxes.art;
  // claude 2026-12-01 (LYRICS-BTN-2, user video 2026-12-01_21-58-54.mp4: in the real app the outer transport buttons (lyrics + shuffle) ran ~5 px higher than prev / play / next early in the morph,
  // never in the preview): every transport button used its OWN measured top-left, so any difference in what was measured (a press scale, a mid-transition box, a rounded size) showed up as a
  // different vertical path. All the buttons sit on one centred row in every stage, so they now share ONE vertical centre path (the play button's old centre -> its new centre) and scale around
  // their own centre; only x (and the size) is per button. Only when the row really is a row (new: within 3 px of the play button's centre, old: within 8 px), else the old per-button path runs.
  let rowSync: { fromCy: number; toCy: number } | null = null;
  {
    const rowNew = found.find((x) => x.role === "toggle")?.b;
    const rowOld = snap.boxes.toggle;
    if (rowNew && rowOld) {
      const cyN = rowNew.y + rowNew.h / 2;
      const cyO = rowOld.y + rowOld.h / 2;
      const newOk = found.every((x) => !BUTTONS.has(x.role) || Math.abs(x.b.y + x.b.h / 2 - cyN) <= 3);
      let oldOk = true;
      for (const r of ROLES) {
        const ob = BUTTONS.has(r) ? snap.boxes[r] : undefined;
        if (ob && Math.abs(ob.y + ob.h / 2 - cyO) > 8) oldOk = false;
      }
      if (newOk && oldOk) rowSync = { fromCy: cyO - snap.top, toCy: cyN - top };
    }
  }
  const anims: Animation[] = [];
  for (const { role, el, b } of found) {
    const f = snap.boxes[role];
    let kf: Keyframe[];
    let opts: KeyframeAnimationOptions;
    if (f && SHARED.has(role)) {
      // Same part in both stages: start where it was (and as big as it was), end at home.
      let dx = f.x - snap.cx - (b.x - cx);
      let dy = f.y - snap.top - (b.y - top);
      let origin = `${b.ox}px 0px`;
      if (rowSync && BUTTONS.has(role)) {            // LYRICS-BTN-2: one shared vertical centre path for the whole transport row (see rowSync above)
        dx = f.x + f.w / 2 - snap.cx - (b.x + b.w / 2 - cx);
        dy = rowSync.fromCy - rowSync.toCy;
        origin = "50% 50%";
      }
      const sy = role === "progress" ? 1 : clamp(f.h / b.h, 0.2, 5);
      const sx = role === "progress" ? clamp(f.w / b.w, 0.2, 5) : sy;
      kf = [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: origin },
        { transform: "translate(0px, 0px) scale(1, 1)", transformOrigin: origin },
      ];
      if (TEXT.has(role) && grow && !toPill) {
        // claude 2026-11-29 (user recording: "Ba..." became the whole song name on the first frame): the new element has more room, so its text is not cut with an ellipsis any more.
        // Instead of popping, the new text is REVEALED: clipped at the right edge where the old (cut) text ended, and the clip opens with the same move. Only when the old text was
        // really shorter than the new one (inset > 1.5 px); a name that fitted before is not clipped. Room above / below / left (-6 px) so no glyph is ever cut.
        const inset = el.offsetWidth - (b.ox + f.w / Math.max(0.2, sx));
        if (inset > 1.5) {
          kf[0] = { ...kf[0], clipPath: `inset(-6px ${inset.toFixed(1)}px -6px -6px)` };
          kf[1] = { ...kf[1], clipPath: "inset(-6px 0px -6px -6px)" };
        }
      }
      opts = { duration: ms, easing: ease, fill: "backwards" };
    } else {
      // A part the old stage did not have: buttons grow out of the play button / the wave, the rest rises and fades in.
      let tx = 0;
      let ty = 8;
      let sc = 0.94;
      if (BUTTONS.has(role) && anchor) {
        tx = anchor.x + anchor.w / 2 - snap.cx - (b.x + b.w / 2 - cx);
        ty = anchor.y + anchor.h / 2 - snap.top - (b.y + b.h / 2 - top);
        sc = 0.5;
      }
      kf = [
        { opacity: 0, transform: `translate(${tx}px, ${ty}px) scale(${sc})`, transformOrigin: "50% 50%" },
        { opacity: 1, transform: "translate(0px, 0px) scale(1)", transformOrigin: "50% 50%" },
      ];
      const delay = !toPill && (role === "progress" || role === "vol") ? PROGRESS_DELAY_MS : emergeDelay;
      opts = { duration: Math.max(120, ms - delay), delay, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "backwards" };
    }
    try {
      // claude 2026-11-29 (MUSIC-SHIFT-FIX, user recording ScreenRecording_11-29-2026_12-36-02_1.mov: the cover badge + the speaker jump ~1 px right after the small player -> big player
      // morph): while a transform animation runs, Chrome draws the part on its OWN compositor layer at the exact fractional place; when the animation ends the layer is DROPPED and the part is
      // painted again into the page layer, snapped to the device pixel grid = a 1 device px jump (measured in headless Chrome at DPR 1 / 1.25 / 1.5 / 2, a different part each time).
      // `will-change: transform`, set BEFORE the animation starts and never removed, keeps the part on the same layer when the animation ends: nothing is re-rasterised or snapped, no pixel
      // moves, and the sharpness is the same. Parts keep it for good (a few small layers, the element is only a layer while its stage is on screen).
      el.style.willChange = "transform";
      const a = el.animate(kf, opts);
      a.id = "mm";
      anims.push(a);
    } catch { /* an element that cannot animate just appears */ }
  }
  if (toPill && pin) {
    // Closing to the pill (claude 2026-11-28): (1) the parts the pill does not have leave as animated clones, (2) both the pill layer and the clones are clipped
    // by a clip-path that follows the island's REAL size (the pill layer is pinned to the final 40 px, so its own overflow would cut the cover too early).
    const have = new Set<MorphRole>(found.map((f) => f.role));
    const ghosts = ghostsIn.filter((g) => !have.has(g.role));
    const dest0 = (found.find((f) => f.role === "wave") ?? found.find((f) => f.role === "art"))?.b;   // the buttons shrink into the wave (the cover if no wave)
    const dx = (o.width - pin.w) / 2;
    const dy = o.height - pin.h;
    const r0 = parseFloat(getComputedStyle(isl).borderTopLeftRadius) || 0;
    const r1 = pin.r ?? pin.h / 2;
    const clipKf: Keyframe[] = [
      { clipPath: `inset(0px ${-dx}px ${-dy}px ${-dx}px round ${r0}px)` },
      { clipPath: `inset(0px 0px 0px 0px round ${r1}px)` },
    ];
    const clipOpts: KeyframeAnimationOptions = { duration: ms, easing: ease, fill: "both" };
    const clipTargets: HTMLElement[] = [];
    const pillEl = isl.querySelector<HTMLElement>("#spotify-compact.on");
    if (pillEl && (dx > 0.5 || dy > 0.5)) clipTargets.push(pillEl);
    if (ghosts.length) {
      const layer = document.createElement("div");
      layer.className = "mm-ghost-layer";
      layer.style.width = `${pin.w}px`;
      layer.style.height = `${pin.h}px`;
      layer.style.marginLeft = `${-pin.w / 2}px`;
      for (const g of ghosts) {
        const n = g.node;
        n.style.setProperty("position", "absolute");
        n.style.setProperty("left", `${g.x + pin.w / 2}px`);
        n.style.setProperty("top", `${g.y}px`);
        n.style.setProperty("right", "auto");
        n.style.setProperty("bottom", "auto");
        n.style.setProperty("width", `${g.w}px`);
        n.style.setProperty("height", `${g.h}px`);
        n.style.setProperty("margin", "0");
        n.style.setProperty("box-sizing", "border-box");
        n.style.setProperty("transform", "none");
        n.style.setProperty("opacity", "1");
        n.style.setProperty("pointer-events", "none");
        layer.appendChild(n);
      }
      isl.appendChild(layer);
      ghostLayer = layer;
      if (dx > 0.5 || dy > 0.5) clipTargets.push(layer);
      for (const g of ghosts) {
        // Buttons shrink into the bars (the reverse of how they grow out of them when opening); the name / artist sink and fade.
        let tx = 0;
        let ty = 8;
        let sc = 0.94;
        if (BUTTONS.has(g.role) && dest0) {
          tx = dest0.x + dest0.w / 2 - cx - (g.x + g.w / 2);
          ty = dest0.y + dest0.h / 2 - top - (g.y + g.h / 2);
          sc = 0.5;
        }
        try {
          const a = g.node.animate(
            [
              { opacity: 1, transform: "translate(0px, 0px) scale(1)", transformOrigin: "50% 50%" },
              { opacity: 0, offset: 0.7 },
              { opacity: 0, transform: `translate(${tx}px, ${ty}px) scale(${sc})`, transformOrigin: "50% 50%" },
            ],
            { duration: ms, easing: ease, fill: "both" },
          );
          a.id = "mm-ghost";
          anims.push(a);
        } catch { /* a clone that cannot animate is just removed with the layer */ }
      }
    }
    for (const el of clipTargets) {
      try {
        const a = el.animate(clipKf, clipOpts);
        a.id = "mm-clip";
        anims.push(a);
      } catch { /* no clip: the pill layer's own overflow applies */ }
    }
  }
  if (!anims.length) { endMorph(isl); return; }
  void Promise.all(anims.map((a) => a.finished.then(() => 0, () => 0))).then(() => {
    if (token === runToken) endMorph(isl);
  });
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 1;
}
