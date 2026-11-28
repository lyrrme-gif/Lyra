/**
 * Shimmer probe (FlIpPy, diagnostic, safe to delete: remove the import + the one call in islandGeometry.ts applyGeometry).
 *
 * User report: "things change place, then change place once more", on the whole island, also the cover and the equaliser.
 * This watches #island: whenever its size changes it samples the box (left / top / width / height) of every visible text,
 * icon, image and canvas element on each animation frame for ~1.4 s, finds the frame where the ISLAND stopped changing size,
 * and writes ONE trace line (tag "shimmer", visible in ui.log / the backend terminal) naming every element whose box still
 * moved AFTER that frame, by how much and how many ms later. Nothing is logged when nothing moved. Costs nothing while idle
 * (a ResizeObserver only). Text is never logged: elements are described by tag / id / class, not their content.
 * Reading the line: "moved after stop" = a LAYOUT change (a class or a pin released, a late re-measure). "no layout movement"
 * means every rect stayed put, so a visible snap is paint-only (re-rasterising on a layer); `frac` = the fractional device
 * pixel of the element's top-left at the end, a value far from 0 means it sits between two device pixels.
 */
import { describe } from "../../shared/core/trace";

/** One line to the backend's ui.log as "[probe] ..." (engine route /ui-probe, always on). Never throws. */
function emit(text: string): void {
  try {
    void fetch("http://127.0.0.1:8765/ui-probe", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }), keepalive: true,
    }).catch(() => { /* backend offline: ignore */ });
  } catch { /* ignore */ }
}

interface Box { l: number; t: number; w: number; h: number }
interface Frame { at: number; iw: number; ih: number; boxes: Map<Element, Box>; anims: Set<string> }

const WINDOW_MS = 1400;
const EPS = 0.02;
const MAX_ELEMENTS = 120;

let installed = false;

function hasOwnText(el: Element): boolean {
  for (const n of Array.from(el.childNodes)) if (n.nodeType === 3 && (n.textContent || "").trim()) return true;
  return false;
}

function measurable(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === "svg" || tag === "img" || tag === "canvas") return true;
  if (el instanceof SVGElement) return false;   // paths inside an svg: the svg itself is enough
  if (el.id === "spotify-compact-art-wrap" || el.id === "spotify-compact-eq") return true;
  return hasOwnText(el);
}

export function installShimmerProbe(island: HTMLElement): void {
  if (installed || typeof ResizeObserver === "undefined") return;
  installed = true;
  let armedUntil = 0;
  let running = false;
  let frames: Frame[] = [];

  const sample = (): Frame => {
    const ir = island.getBoundingClientRect();
    const boxes = new Map<Element, Box>();
    const all = island.querySelectorAll("*");
    for (let k = 0; k < all.length && boxes.size < MAX_ELEMENTS; k++) {
      const el = all[k];
      if (!measurable(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 0.5 || r.height < 0.5) continue;
      boxes.set(el, { l: r.left, t: r.top, w: r.width, h: r.height });
    }
    // Mohamed: which CSS animations / transitions are running inside the island on this frame (a transform / opacity / scale animation that ENDS after the
    // island stopped makes Chromium drop its GPU layer and re-raster the text = a paint-only snap with no layout movement).
    const anims = new Set<string>();
    try {
      for (const a of island.getAnimations({ subtree: true })) {
        if (a.playState !== "running") continue;
        const tgt = (a.effect as KeyframeEffect | null)?.target as Element | null;
        if (!tgt) continue;
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "?";
        const kind = (a as CSSAnimation).animationName !== undefined ? "anim" : "transition";
        anims.add(`${describe(tgt).split(" < ")[0]} ${kind} ${name}`);
      }
    } catch { /* getAnimations not available */ }
    return { at: performance.now(), iw: ir.width, ih: ir.height, boxes, anims };
  };

  const analyse = () => {
    running = false;
    const fr = frames;
    frames = [];
    if (fr.length < 4) return;
    // the last frame where the island itself still changed size
    let stop = 0;
    for (let k = 1; k < fr.length; k++) {
      if (Math.abs(fr[k].iw - fr[k - 1].iw) > 0.005 || Math.abs(fr[k].ih - fr[k - 1].ih) > 0.005) stop = k;
    }
    if (stop >= fr.length - 2) return;   // still moving at the end of the window: not a settle, skip
    const t0 = fr[stop].at;
    // animations still running after the island stopped: name -> last offset (ms) it was seen
    const lateAnims = new Map<string, number>();
    for (let k = stop + 1; k < fr.length; k++) for (const s of fr[k].anims) lateAnims.set(s, Math.round(fr[k].at - t0));
    if (lateAnims.size) {
      const items = [...lateAnims].sort((a, b) => a[1] - b[1]).slice(0, 12).map(([s, ms]) => `${s} until +${ms}ms`);
      emit(`island settled ${fr[stop].iw.toFixed(2)}x${fr[stop].ih.toFixed(2)}: ${lateAnims.size} animation(s) still running AFTER the stop: ${items.join(" | ")}`);
    }
    const dpr = window.devicePixelRatio || 1;
    const moved: Array<{ el: Element; dx: number; dy: number; ms: number; dw: number; dh: number }> = [];
    const last = fr[fr.length - 1];
    for (const [el, a] of fr[stop].boxes) {
      let first = -1;
      for (let k = stop + 1; k < fr.length; k++) {
        const b = fr[k].boxes.get(el);
        if (!b) break;
        if (Math.abs(b.l - a.l) > EPS || Math.abs(b.t - a.t) > EPS || Math.abs(b.w - a.w) > EPS || Math.abs(b.h - a.h) > EPS) { first = k; break; }
      }
      if (first < 0) continue;
      const fin = last.boxes.get(el) ?? fr[first].boxes.get(el)!;
      moved.push({ el, dx: fin.l - a.l, dy: fin.t - a.t, dw: fin.w - a.w, dh: fin.h - a.h, ms: Math.round(fr[first].at - t0) });
    }
    const head = `island settled ${fr[stop].iw.toFixed(2)}x${fr[stop].ih.toFixed(2)} (dpr ${dpr})`;
    if (!moved.length) {
      const sampleFrac: string[] = [];
      for (const [el, b] of last.boxes) {
        if (sampleFrac.length >= 4) break;
        const fx = (b.l * dpr) % 1;
        const fy = (b.t * dpr) % 1;
        if (Math.min(fx, 1 - fx) > 0.05 || Math.min(fy, 1 - fy) > 0.05) sampleFrac.push(`${describe(el).split(" < ")[0]} frac ${fx.toFixed(2)},${fy.toFixed(2)}`);
      }
      emit(`${head}: no layout movement after stop (every rect steady)${sampleFrac.length ? `; between device pixels: ${sampleFrac.join(" | ")}` : ""}`);
      return;
    }
    moved.sort((a, b) => a.ms - b.ms);
    const list = moved.slice(0, 10).map((m) =>
      `${describe(m.el).split(" < ")[0]} moved ${m.dx.toFixed(2)},${m.dy.toFixed(2)}${m.dw || m.dh ? ` size ${m.dw.toFixed(2)},${m.dh.toFixed(2)}` : ""} at +${m.ms}ms`);
    emit(`${head}: ${moved.length} element(s) moved AFTER the island stopped: ${list.join(" | ")}`);
  };

  const tick = () => {
    frames.push(sample());
    if (performance.now() < armedUntil) requestAnimationFrame(tick);
    else analyse();
  };

  const ro = new ResizeObserver(() => {
    armedUntil = performance.now() + WINDOW_MS;
    if (running) return;
    running = true;
    frames = [];
    requestAnimationFrame(tick);
  });
  ro.observe(island);
}
