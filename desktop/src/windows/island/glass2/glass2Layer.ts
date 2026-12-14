// The Glass 2 look = the OLD Glass: the liquid-glass-react component (rdev/liquid-glass-react) drawn as the first child of #island, over a live
// picture of the real desktop. Deleted on 2026-12-08 (GLASS-DELETE), brought back on 2026-12-10 (GLASS2-RLG) as a second Glass: same component
// and values, but the desktop picture now comes from the light capture of the Glass theme (glass2Capture.ts -> glassdxgi.rs).
// The values are fixed (glass2Settings.ts), one set for the small pill and one for the expanded island; there is no Settings page for them.
// No JSX on purpose: the project has no React plugin / jsx setting, so the component is built with React.createElement.
// The CSS (glass2.css) is imported by main.ts / preview.ts.

import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import LiquidGlass from "liquid-glass-react";
import { GLASS2_BEND_MARGIN, GLASS2_EXPANDED, GLASS2_PILL, type Glass2Settings } from "./glass2Settings";
import { createGlass2Capture } from "./glass2Capture";

const SETTLE_MS = 140;   // the island animates its size: re-create the glass (it measures itself once at mount) when it stopped

export function mountGlass2Layer(islandEl: HTMLElement): void {
  const layer = document.createElement("div");
  layer.id = "lg-layer";
  const veil = document.createElement("div");
  veil.className = "lg-veil";
  const host = document.createElement("div");
  host.className = "lg-host";
  const clip = document.createElement("div");   // veil + live desktop canvas stay inside the island shape, the glass itself may stretch outside
  clip.className = "lg-clip";
  clip.append(veil);
  layer.append(clip, host);
  islandEl.prepend(layer);
  const capture = createGlass2Capture(layer, islandEl);

  const root: Root = createRoot(host);
  const STILL_POS = { x: 0, y: 0 };
  let key = 0;
  let settleTimer = 0;

  const isGlass2 = (): boolean => islandEl.dataset.theme === "glass2";
  /** Expanded island = the "card" values, everything else (the resting pill, side pills) = the "button" values. */
  const current = (): Glass2Settings => (islandEl.dataset.mode === "expanded" ? GLASS2_EXPANDED : GLASS2_PILL);

  // The lens needs REAL (square) pixels around the island corners (it samples a little past them), so the layer content stays square and
  // only the final picture is cut to the island's rounded shape with a clip-path (overflow:hidden / a rounded canvas cut the lens INPUT too = black bits).
  // Expanded island only (the pill keeps its elastic stretch past the edge). The radii follow the island's animated border-radius.
  function syncClip(): void {
    if (!isGlass2() || islandEl.dataset.mode !== "expanded") {
      layer.style.clipPath = "";
      return;
    }
    const cs = getComputedStyle(islandEl);
    const m = GLASS2_BEND_MARGIN;   // GLASS2-BEND: the clip leaves room for the edge to bend out toward the cursor
    const v = (s: string): string => `${Math.max(0, parseFloat(s) || 0) + m}px`;
    layer.style.clipPath = `inset(-${m}px round ${v(cs.borderTopLeftRadius)} ${v(cs.borderTopRightRadius)} ${v(cs.borderBottomRightRadius)} ${v(cs.borderBottomLeftRadius)})`;
  }

  function render(): void {
    const on = isGlass2();
    layer.style.display = on ? "block" : "none";
    document.documentElement.classList.toggle("glass2-on", on);   // glass2.css: the island box is see-through only while this layer draws it
    capture.sync();
    syncClip();
    if (!on) {
      root.render(null);
      return;
    }
    const s = current();
    // The library measures its size once, but the island animates. glass2.css forces every piece of the component (glass body, warp,
    // both rim rings, overlays) to 100% of #lg-layer, so they follow the island live; only the SVG displacement map keeps the mount
    // size until the next remount (remountSoon).
    const filler: ReactElement = createElement("div", { style: { width: "100%", height: "100%" } });
    root.render(
      createElement(
        LiquidGlass,
        {
          key,
          mode: s.mode,
          displacementScale: s.displacementScale,
          blurAmount: s.blurAmount,
          saturation: s.saturation,
          aberrationIntensity: s.aberrationIntensity,
          elasticity: 0,   // the stretch is driven on the whole #island by ../elastic.ts, not on the glass piece alone
          cornerRadius: s.cornerRadius,
          overLight: s.overLight,
          padding: "0px",
          // GLASS2-MOUSE: fixed values = the library adds NO mousemove listener (it did 2 setState per mouse event = a full React render +
          // repaint of the two blend-mode rim rings, whose light followed the cursor). The rim light stays still now.
          globalMousePos: STILL_POS,
          mouseOffset: STILL_POS,
          style: { position: "absolute", top: "50%", left: "50%" },
          children: filler,
        },
      ),
    );
  }

  /** Re-create the glass (new key) once the island stopped changing size / theme / mode. */
  function remountSoon(): void {
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      key += 1;
      render();
    }, SETTLE_MS);
  }

  new ResizeObserver(() => {
    syncClip();
    remountSoon();
  }).observe(islandEl);
  new MutationObserver(() => {
    render();
    remountSoon();
  }).observe(islandEl, { attributes: true, attributeFilter: ["data-theme", "data-mode"] });

  render();
  remountSoon();
}
