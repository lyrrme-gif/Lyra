// GLASS-PORT: a live picture of the desktop BEHIND the island, painted on a canvas under the glass component.
//
// Same mechanism as the test app D:\Projects\glass-test (Electron): the glass window is excluded from screen capture, the screen
// under it is copied ~30 times a second and drawn behind liquid-glass-react, so the library has something real to bend.
// The Rust side (src-tauri/src/glasscap.rs) does the exclusion and the copy:
//   glass_exclude(on)           -> the island window is left out of every capture (so the copy never contains the island itself)
//   glass_frame(x, y, w, h)     -> [w u32 LE][h u32 LE][w*h*4 RGBA bytes] of the screen under that window rectangle (physical px)
// Only runs while the Glass theme is on (sync() starts / stops it). In the Settings preview (no Tauri) it does nothing.

import { inPreview, invoke } from "../../../shared/core/tauriGuard";

// GLASS-PORT-2: no fixed frame rate any more. One frame costs ~1.3 ms in Rust (DXGI Desktop Duplication), so the loop asks for the next frame as soon as the previous one is drawn, at most once per display refresh (requestAnimationFrame).
const GIVE_UP_AFTER = 30;   // consecutive empty / failed frames before the capture stops and the dark veil comes back
// GLASS-GPU: every new frame makes the browser redo the glass lens (SVG displacement filter) over the whole island, which is what costs GPU, not the 1.3 ms copy. Running at the display refresh took ~27 % GPU, so the loop is capped again (~30 fps).
const FRAME_MS = 33;
let lastGrab = 0;

export interface GlassCapture {
  /** Call whenever the theme may have changed: starts the capture when Glass is on, stops it when it is off. */
  sync(): void;
}

export function createGlassCapture(layer: HTMLElement, islandEl: HTMLElement): GlassCapture {
  const canvas = document.createElement("canvas");
  canvas.className = "lg-cap";
  (layer.querySelector(".lg-clip") ?? layer).prepend(canvas);
  const ctx = canvas.getContext("2d", { alpha: false });

  let running = false;
  let starting = false;
  let inFlight = false;
  let failures = 0;
  let raf = 0;

  const wantOn = () => islandEl.dataset.theme === "glass" && !document.hidden && !inPreview();

  function stop(): void {
    const was = running || starting;
    running = false;
    starting = false;
    window.cancelAnimationFrame(raf);
    delete layer.dataset.cap;
    if (was) void invoke<boolean>("glass_exclude", { on: false }).catch(() => {});
  }

  async function grab(): Promise<void> {
    if (inFlight || !ctx) return;
    const r = layer.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const x = Math.round(r.left * dpr);
    const y = Math.round(r.top * dpr);
    const w = Math.round(r.width * dpr);
    const h = Math.round(r.height * dpr);
    if (w < 2 || h < 2) return;
    inFlight = true;
    try {
      const res = await invoke<ArrayBuffer | number[] | null>("glass_frame", { x, y, w, h });
      const buf = res instanceof ArrayBuffer ? res : res ? new Uint8Array(res).buffer : null;
      if (!buf || buf.byteLength < 8) { failures += 1; return; }
      const head = new DataView(buf);
      const fw = head.getUint32(0, true);
      const fh = head.getUint32(4, true);
      if (!fw || !fh || buf.byteLength < 8 + fw * fh * 4) { failures += 1; return; }
      if (canvas.width !== fw || canvas.height !== fh) { canvas.width = fw; canvas.height = fh; }
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, fw * fh * 4), fw, fh), 0, 0);
      failures = 0;
      layer.dataset.cap = "1";
    } catch {
      failures += 1;
    } finally {
      inFlight = false;
    }
  }

  function tick(): void {
    if (!running) return;
    if (failures >= GIVE_UP_AFTER) { stop(); return; }
    const now = performance.now();
    if (!inFlight && now - lastGrab >= FRAME_MS) { lastGrab = now; void grab(); }
    raf = window.requestAnimationFrame(tick);
  }

  function start(): void {
    if (running || starting) return;
    starting = true;
    failures = 0;
    void invoke<boolean>("glass_exclude", { on: true })
      .then((ok) => {
        if (!starting) { if (ok) void invoke("glass_exclude", { on: false }).catch(() => {}); return; }
        starting = false;
        if (!ok) return;                 // exclusion refused: keep the plain veil, never show a capture that contains the island
        running = true;
        raf = window.requestAnimationFrame(tick);
      })
      .catch(() => { starting = false; });
  }

  document.addEventListener("visibilitychange", () => { if (wantOn()) start(); else stop(); });

  return {
    sync(): void { if (wantOn()) start(); else stop(); },
  };
}
