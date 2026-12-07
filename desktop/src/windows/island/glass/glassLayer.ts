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

  // GLASS-ELASTIC-EDGE: the library puts its elastic move / stretch (`translate(calc(-50% + x), calc(-50% + y)) scaleX() scaleY()`) on every
  // piece in .lg-host, but the veil + live desktop canvas sit in .lg-clip at the fixed island rect, so while the glass shrank / shifted
  // they stayed behind as a dark strip at the SIDES. Copy the same move / stretch onto .lg-clip (centre-based, so without the -50%).
  const TERM = String.raw`(?:calc\(\s*-50%\s*([+-])\s*([\d.]+(?:e[+-]?\d+)?)px\s*\)|-50%)`;
  const ELASTIC_RE = new RegExp(String.raw`^translate\(\s*${TERM}\s*,\s*${TERM}\s*\)\s*(.*)$`, "i");
  const px = (sign: string | undefined, num: string | undefined): number => (num ? (sign === "-" ? -1 : 1) * parseFloat(num) : 0);
  function mirrorElastic(): void {
    const piece = host.querySelector<HTMLElement>(":scope > span");
    const m = piece ? ELASTIC_RE.exec(piece.style.transform) : null;
    clip.style.transform = m ? `translate(${px(m[1], m[2])}px, ${px(m[3], m[4])}px) ${m[5]}` : "";
  }
  new MutationObserver(mirrorElastic).observe(host, { attributes: true, attributeFilter: ["style"], subtree: true, childList: true });

  const isGlass = () => islandEl.dataset.theme === "glass";
  /** Expanded island = the "card" values, everything else (the resting pill, side pills) = the "button" values. */
  const current = (): GlassSettings => (islandEl.dataset.mode === "expanded" ? GLASS_EXPANDED : GLASS_PILL);

  function render(): void {
    layer.style.display = isGlass() ? "block" : "none";
    capture.sync();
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
          elasticity: s.elasticity,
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

  new ResizeObserver(() => remountSoon()).observe(islandEl);
  new MutationObserver(() => { render(); remountSoon(); }).observe(islandEl, { attributes: true, attributeFilter: ["data-theme", "data-mode"] });

  render();
  remountSoon();
}
