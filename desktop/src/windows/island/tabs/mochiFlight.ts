/** Mochi flight (user 2026-12-06: "going from the home tab into the chat tab got the same Mochi, add an animation of the Mochi transition like we're doing on the
 *  music player tab, and do this on all the other tabs"; then: "the Mochi lags and does not stay in the state it was in, it gets a reset").
 *
 *  Three tabs show the SAME little Mochi: the Mochi tab (big, `.hx-mochi-host`), the Chat tab (small, in the left gutter, `.ap-mochi`) and the WhatsApp tab
 *  (small, top left of the chat list, `.ap-mochi`). It is ONE live Character (tabs/mochi/sharedMochi.ts): its element is moved from one tab's host into the
 *  other's, so its anger, reaction, groove and character are exactly what they were. The first version flew a frozen COPY (a canvas snapshot) and then showed a
 *  second, calm Mochi: that was the "lag" and the "reset".
 *
 *   - just BEFORE the tab changes `mochiFlightBegin()` notes where the live Mochi is and holds it (the tabs' claims are only noted);
 *   - right AFTER the new tab is on screen `mochiFlightEnd()` leaves an invisible spacer of the same size in both hosts (so neither tab's layout jumps), takes the
 *     live element out into a layer over the tab (inside `#island-clip`, anchored to the island's centre-top line like every other morph) and flies it from the
 *     old place + size to the new spacer's place + size (rAF, grow 420 ms / shrink 340 ms, same families as tabHeaderMorph.ts). The target is read from the
 *     new spacer on EVERY frame, so whatever the tab parts around it are still doing (fade, translate, zoom) the Mochi lands exactly on it; then the element goes
 *     into the host the new tab claimed and the spacers + layer are removed in the same task (no pop, no 1 px jump). It keeps drawing the whole way.
 *
 *  Only when the old tab shows the Mochi AND the new tab claims it (Mochi / Chat / WhatsApp list); otherwise it simply moves into the new tab's host.
 *  Wiring: island.ts `setView` (begin) and `syncDom` (end, next to headerMorphEnd). Off with MOCHI_FLIGHT_ON = false (the Mochi still moves, without the flight). */
import { isEco } from "../../../shared/core/eco";
import { holdMochi, mochiEl, mochiWantedHost, releaseMochi } from "./mochi/sharedMochi";

/** false = no flight (the one Mochi is just put into the new tab's host). */
export const MOCHI_FLIGHT_ON = true;

const GROW_MS = 420;
const SHRINK_MS = 340;
/** The tab parts around the new Mochi finish their own fade / zoom by ~410 ms: the Mochi keeps following its place until then, so it can never land early. */
const MIN_FOLLOW_MS = 440;
const FAILSAFE_MS = 1100;

interface Snap {
  oldHost: HTMLElement;
  /** The island's size when the Mochi was measured. */
  w: number; h: number;
  /** The Mochi's centre relative to the island's centre-top line, and its size. */
  rx: number; ry: number; mw: number; mh: number;
  at: number;
}

let pending: Snap | null = null;
let runToken = 0;
let layer: HTMLElement | null = null;
let spacers: HTMLElement[] = [];
let lastHost: HTMLElement | null = null;
let failTimer = 0;
let pendTimer = 0;

const island = (): HTMLElement | null => document.getElementById("island");
const calm = (): boolean => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The rect of a Mochi host that is really drawn in the tab on screen (null = not: another tab, hidden, not laid out ...). */
function shown(host: HTMLElement | null): DOMRect | null {
  if (!host || !host.isConnected || !host.closest("#island .view.on")) return null;
  const r = host.getBoundingClientRect();
  if (r.width < 8 || r.height < 6) return null;
  if (Number.parseFloat(getComputedStyle(host).opacity) < 0.5) return null;
  return r;
}

/** An invisible box that takes the Mochi's place in a host while the Mochi is away (same width, same aspect ratio), so the tab's layout does not move. */
function spacerFor(el: HTMLElement): HTMLElement {
  const s = document.createElement("div");
  s.setAttribute("aria-hidden", "true");
  s.style.cssText = `width:100%;aspect-ratio:${el.style.aspectRatio || "84 / 66"};pointer-events:none;visibility:hidden;`;
  return s;
}

/** Let go of everything a flight switched on: the Mochi goes into the host the tab on screen claimed, the spacers and the layer are gone. */
function finish(): void {
  runToken++;
  window.clearTimeout(failTimer);
  window.clearTimeout(pendTimer);
  const el = mochiEl();
  releaseMochi();                                               // the live element leaves the layer for the claimed host
  if (el && layer?.contains(el) && lastHost) lastHost.insertBefore(el, lastHost.firstChild);   // nobody claimed a host: back where it came from (never lost with the layer)
  for (const s of spacers) s.remove();
  spacers = [];
  layer?.remove();
  layer = null;
}

/** Call BEFORE the tab changes (island.ts setView: the DOM still shows the old tab). */
export function mochiFlightBegin(): void {
  finish();
  pending = null;
  const isl = island();
  const el = mochiEl();
  if (!MOCHI_FLIGHT_ON || !isl || !el || calm() || isEco()) return;
  const host = el.parentElement;
  if (!shown(host)) return;                                     // the old tab does not show the Mochi: nothing to fly from
  const er = el.getBoundingClientRect();
  if (er.width < 8 || er.height < 6) return;
  const o = isl.getBoundingClientRect();
  const snap: Snap = {
    oldHost: host!,
    w: o.width, h: o.height,
    rx: er.left + er.width / 2 - (o.left + o.width / 2), ry: er.top + er.height / 2 - o.top,
    mw: er.width, mh: er.height,
    at: performance.now(),
  };
  pending = snap;
  holdMochi();                                                  // the tabs only note their claims until the flight puts the Mochi down
  // If the change never reaches mochiFlightEnd() (nothing synced), the Mochi must not stay held.
  pendTimer = window.setTimeout(() => { if (pending === snap) { pending = null; releaseMochi(); } }, 900);
}

/** Call AFTER the new tab is in the DOM (island.ts syncDom). `targetSize`: the island's final size, only to tell a grow from a shrink. Does nothing unless
 *  mochiFlightBegin() ran just before the change; if the new tab does not show the Mochi it just puts it where the tab on screen asked for it. */
export function mochiFlightEnd(targetSize?: () => { w: number; h: number }): void {
  const snap = pending;
  if (!snap) return;
  pending = null;
  window.clearTimeout(pendTimer);
  const isl = island();
  const clip = document.getElementById("island-clip");
  const el = mochiEl();
  const nuHost = mochiWantedHost();
  if (!isl || !clip || !el || performance.now() - snap.at > 800 || !nuHost || nuHost === el.parentElement || !shown(nuHost)) {
    releaseMochi();                                             // no flight: it goes straight into the claimed host (or stays, if the new tab has none)
    return;
  }
  const oldHost = el.parentElement ?? snap.oldHost;
  const tgt = targetSize?.();
  const grow = tgt ? tgt.w + tgt.h >= snap.w + snap.h : true;
  const dur = grow ? GROW_MS : SHRINK_MS;

  // Both hosts keep their layout while the Mochi is away: a spacer of its size takes its place (the new one is also the target the Mochi flies to).
  const oldSpacer = spacerFor(el);
  const nuSpacer = spacerFor(el);
  oldHost.insertBefore(oldSpacer, oldHost.firstChild);
  nuHost.insertBefore(nuSpacer, nuHost.firstChild);
  spacers = [oldSpacer, nuSpacer];
  lastHost = oldHost;

  const token = ++runToken;
  layer = document.createElement("div");
  layer.className = "mochi-flight";
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:absolute;left:50%;top:0;width:0;height:0;z-index:65;pointer-events:none;";
  const flyer = document.createElement("div");
  flyer.style.cssText = `position:absolute;left:0;top:0;width:${snap.mw}px;height:${snap.mh}px;transform-origin:50% 50%;will-change:transform;`;
  flyer.appendChild(el);                                        // the LIVE Mochi rides in the layer: it keeps animating, nothing is copied
  layer.appendChild(flyer);
  clip.appendChild(layer);
  failTimer = window.setTimeout(() => { if (token === runToken) finish(); }, FAILSAFE_MS);

  const t0 = performance.now();
  const place = (now: number): void => {
    if (token !== runToken || !layer) return;
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, grow ? 4 : 5);                // expo-like out: fast start, long soft landing
    const a = layer.getBoundingClientRect();                    // the island's centre-top line right now (the layer is anchored to it)
    const r = nuSpacer.getBoundingClientRect();                 // where the Mochi will sit: it settles to its rest place
    const tx = r.left + r.width / 2 - a.left;
    const ty = r.top + r.height / 2 - a.top;
    const x = snap.rx + (tx - snap.rx) * e;
    const y = snap.ry + (ty - snap.ry) * e;
    const s = 1 + ((snap.mw > 0 ? r.width / snap.mw : 1) - 1) * e;
    flyer.style.transform = `translate(${x - snap.mw / 2}px, ${y - snap.mh / 2}px) scale(${s})`;
    if (now - t0 >= Math.max(dur, MIN_FOLLOW_MS)) { finish(); return; }
    requestAnimationFrame(place);
  };
  place(t0);                                                    // first frame in this very frame: the Mochi stands where it was, no gap
  requestAnimationFrame(place);
}
