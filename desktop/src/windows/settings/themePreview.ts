// One island theme as a little card picture: the island on the blue desktop, with a live Mochi and a bar in the
// theme's accent colour. The setup ("Pick your Lyra look") and Settings -> General -> Island theme both use it, so
// the two always look the same.

import "./themePreview.css";
import { h } from "../../shared/views/dom";
import type { Character } from "../../shared/mascot/character";
import { mochiIn } from "../island/tabs/mochi/settings/mochiLive";

export interface ThemeLook { id: string; name: string; note: string; bg: string; accent: string }

export const THEME_LOOKS: ThemeLook[] = [
  { id: "pure-black", name: "Black", note: "Absolute black", bg: "#000", accent: "#fff" },
  { id: "frost", name: "Frost", note: "Black fading into glass", bg: "linear-gradient(180deg,#000 0%,#000 46%,rgba(70,58,48,.78) 100%)", accent: "#3b82f6" },
  { id: "glass", name: "Glass", note: "Frosted translucent glass", bg: "radial-gradient(120% 140% at 10% -10%,rgba(255,255,255,.30),rgba(255,255,255,0) 62%),linear-gradient(180deg,rgba(255,255,255,.20),rgba(255,255,255,.06) 52%,rgba(255,255,255,.12)),rgba(16,24,44,.30)", accent: "#a8c0ff" },
];

/** The picture. `mochi` is the character the caller should destroy when the picture goes away. */
/** `_shape` is ignored: the previews always show the cloud Mochi (live, pinned), whatever character is chosen. */
export function themePreview(t: Pick<ThemeLook, "bg" | "accent">, _shape: string): { el: HTMLElement; mochi: Character } {
  const m = h("span", { class: "tp-mochi" });
  m.style.width = "26px";
  const isl = h("div", { class: "tp-isl", style: `background:${t.bg};--acc:${t.accent}` }, m, h("i", { class: "tp-bar" }));
  const el = h("div", { class: "tp-stage" }, isl);
  return { el, mochi: mochiIn(m, "cloud", true) };
}
