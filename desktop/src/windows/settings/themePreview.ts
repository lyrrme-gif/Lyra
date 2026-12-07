// One island theme as a little card picture: the island on the blue desktop, with a live Mochi and a bar in the
// theme's accent colour. The setup ("Pick your Lyra look") and Settings -> General -> Island theme both use it, so
// the two always look the same.

import "./themePreview.css";
import { h } from "../../shared/views/dom";
import type { Character } from "../../shared/mascot/character";
import { mochiIn } from "../island/tabs/mochi/settings/mochiLive";

export interface ThemeLook { id: string; name: string; note: string; bg: string; accent: string; edge?: string }   // edge = an optional box-shadow (Glass: its 1px rim)

export const THEME_LOOKS: ThemeLook[] = [
  { id: "pure-black", name: "Black", note: "Absolute black", bg: "#000", accent: "#fff" },
  { id: "frost", name: "Frost", note: "Black fading into glass", bg: "linear-gradient(180deg,#000 0%,#000 46%,rgba(70,58,48,.78) 100%)", accent: "#3b82f6" },
  { id: "clear", name: "Clear", note: "Light see-through, easy on the PC", bg: "linear-gradient(180deg,rgba(255,255,255,.15) 0%,rgba(255,255,255,.04) 50%,rgba(255,255,255,0) 100%),rgba(0,0,0,.34)", accent: "#b6f3e4", edge: "inset 0 0 0 1px rgba(255,255,255,.22), inset 0 1px 0 rgba(255,255,255,.34), 0 2px 8px rgba(0,0,0,.30)" },
  { id: "glass", name: "Glass", note: "Liquid glass that bends the desktop", bg: "linear-gradient(135deg,rgba(255,255,255,.30) 0%,rgba(255,255,255,.07) 55%,rgba(255,255,255,.16) 100%)", accent: "#a8c0ff", edge: "inset 0 0 0 1px rgba(255,255,255,.38), inset 0 1px 0 rgba(255,255,255,.55), 0 2px 8px rgba(0,0,0,.30)" },
];

/** The picture. `mochi` is the character the caller should destroy when the picture goes away. */
/** `_shape` is ignored: the previews always show the cloud Mochi (live, pinned), whatever character is chosen. */
export function themePreview(t: Pick<ThemeLook, "bg" | "accent" | "edge">, _shape: string): { el: HTMLElement; mochi: Character } {
  const m = h("span", { class: "tp-mochi" });
  m.style.width = "26px";
  const isl = h("div", { class: "tp-isl", style: `background:${t.bg};--acc:${t.accent}${t.edge ? `;box-shadow:${t.edge}` : ""}` }, m, h("i", { class: "tp-bar" }));
  const el = h("div", { class: "tp-stage" }, isl);
  return { el, mochi: mochiIn(m, "cloud", true) };
}
