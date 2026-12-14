// One island theme as a little card picture: the island on the blue desktop, with a live Mochi and a bar in the
// theme's accent colour. The setup ("Pick your Lyra look") and Settings -> General -> Island theme both use it, so
// the two always look the same.

import "./themePreview.css";
import { h } from "../../shared/views/dom";
import type { Character } from "../../shared/mascot/character";
import { mochiIn } from "../island/tabs/mochi/settings/mochiLive";

export interface ThemeLook { id: string; name: string; note: string; bg: string; accent: string; edge?: string }   // edge = an optional box-shadow (Clear: its 1px rim)

export const THEME_LOOKS: ThemeLook[] = [
  { id: "pure-black", name: "Black", note: "Absolute black", bg: "#000", accent: "#fff" },
  { id: "frost", name: "Frost", note: "Black fading into glass", bg: "linear-gradient(180deg,#000 0%,#000 46%,rgba(70,58,48,.78) 100%)", accent: "#3b82f6" },
  { id: "clear", name: "Clear", note: "Light see-through, easy on the PC", bg: "linear-gradient(180deg,rgba(255,255,255,.15) 0%,rgba(255,255,255,.04) 50%,rgba(255,255,255,0) 100%),rgba(0,0,0,.34)", accent: "#b6f3e4", edge: "inset 0 0 0 1px rgba(255,255,255,.22), inset 0 1px 0 rgba(255,255,255,.34), 0 2px 8px rgba(0,0,0,.30)" },
  { id: "glass", name: "Glass", note: "Live liquid glass: your desktop, blurred and bent", bg: "linear-gradient(180deg,rgba(255,255,255,.26) 0%,rgba(255,255,255,.10) 55%,rgba(255,255,255,.04) 100%),rgba(60,80,120,.32)", accent: "#9aaeff", edge: "inset 0 0 0 1px rgba(255,255,255,.38), inset 0 1.5px 0 rgba(255,255,255,.6), inset 0 -1px 0 rgba(255,255,255,.18), 0 3px 10px rgba(0,0,0,.30)" },
  { id: "glass2", name: "Glass 2", note: "The classic liquid glass lens over your live desktop", bg: "linear-gradient(180deg,rgba(255,255,255,.20) 0%,rgba(255,255,255,.06) 60%,rgba(255,255,255,.02) 100%),rgba(40,50,66,.26)", accent: "#9aaeff", edge: "inset 0 0 0 1px rgba(255,255,255,.46), inset 0 0 0 3px rgba(255,255,255,.08), inset 0 1px 3px rgba(255,255,255,.45), 0 3px 10px rgba(0,0,0,.26)" },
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
