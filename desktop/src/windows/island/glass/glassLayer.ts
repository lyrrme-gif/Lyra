// The Glass look: the liquid-glass-react component (rdev/liquid-glass-react) drawn as the first child of #island, over a neutral dark veil
// so the REAL desktop shows through (GLASS-FIX). GLASS-FIXED (2026-12-07): the values are fixed (shared/core/glassSettings.ts), one set
// for the small pill and one for the expanded island; there is no Settings page for them.
// No JSX on purpose: the project has no React plugin / jsx setting, so the component is built with React.createElement.

import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import LiquidGlass from "liquid-glass-react";
import { GLASS_EXPANDED, GLASS_PILL, type GlassSettings } from "../../../shared/core/glassSettings";
import { createGlassCapture } from "./glassCapture";
import "./glass.css";

const SETTLE_MS = 140;   // the island animates its size: re-create the glass (it measures itself once at mount) when it stopped

export function mountGlassLayer(islandEl: HTMLElement, _screen: unknown): void {
  const layer = document.createElement("div");
  layer.id = "lg-layer";
  const veil = document.createElement("div");
  veil.className = "lg-veil";
  const host = document.createElement("div");
  host.className = "lg-host";
  const clip = document.createElement("div");   // GLASS-PORT-2: veil + live desktop canvas stay inside the island shape, the glass itself may stretch outside
  clip.className = "lg-clip";
  clip.append(veil);
  layer.append(clip, host);
  islandEl.prepend(layer);
  const capture = createGlassCapture(layer, islandEl);   // GLASS-PORT: live desktop picture under the glass (Glass theme only)

  const root: Root = createRoot(host);
  const mouseContainer = { current: islandEl as HTMLElement | null };
  let key = 0;
  let settleTimer = 0;

  const isGlass = () => islandEl.dataset.theme === "glass";
  /** Expanded island = the "card" values, everything else (the resting pill, side pills) = the "button" values. */
  const current = (): GlassSettings => (islandEl.dataset.mode === "expanded" ? GLASS_EXPANDED : GLASS_PILL);

  // GLASS-CORNER-3: the lens needs REAL (square) pixels around the island corners (it samples a little past them), so the layer content stays square and
  // only the final picture is cut to the island's rounded shape with a clip-path (verified in headless Chrome: no corner patches). overflow:hidden / a rounded
  // canvas cut the lens INPUT too = empty corners = black bits. Expanded island only (the pill keeps its elastic stretch past the edge). The radii follow the
  // island's animated border-radius (attached = square top, rounded bottom), so this runs on every island resize.
  function syncClip(): void {
    if (!isGlass() || islandEl.dataset.mode !== "expanded") { layer.style.clipPath = ""; return; }
    const cs = getComputedStyle(islandEl);
    const v = (s: string) => `${Math.max(0, parseFloat(s) || 0)}px`;
    layer.style.clipPath = `inset(0 round ${v(cs.borderTopLeftRadius)} ${v(cs.borderTopRightRadius)} ${v(cs.borderBottomRightRadius)} ${v(cs.borderBottomLeftRadius)})`;
  }

  function render(): void {
    layer.style.display = isGlass() ? "block" : "none";
    capture.sync();
    syncClip();
    if (!isGlass()) { root.render(null); return; }
    const s = current();
    // GLASS-FIX: the library measures its size once, but the island animates. glass.css forces every piece of the component
    // (glass body, warp, both rim rings, overlays) to 100% of #lg-layer, so they follow the island live; only the SVG
    // displacement map keeps the mount size until the next remount (remountSoon).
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
          elasticity: 0,   // GLASS-ELASTIC-ISLAND: the stretch is driven on the whole #island by ../elastic.ts (strengths still in glassSettings.ts), not on the glass piece alone
          cornerRadius: s.cornerRadius,
          overLight: s.overLight,
          padding: "0px",
          mouseContainer,
          style: { position: "absolute", top: "50%", left: "50%" },
          children: filler,
        },
      ),
    );
  }

  /** Re-create the glass (new key) once the island stopped changing size / theme / mode. */
  function remountSoon(): void {
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => { key += 1; render(); }, SETTLE_MS);
  }

  new ResizeObserver(() => { syncClip(); remountSoon(); }).observe(islandEl);
  new MutationObserver(() => { render(); remountSoon(); }).observe(islandEl, { attributes: true, attributeFilter: ["data-theme", "data-mode"] });

  render();
  remountSoon();
}
