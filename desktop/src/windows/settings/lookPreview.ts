// Settings > Look > Shape / Material tiles. Built from scratch (replaces islandScene() there): a BIG island on a Windows-style white-blue
// wallpaper (a blue "bloom" behind the island), with a slim taskbar strip at the bottom. The island shows ONLY the Mochi, centred (like the
// tab-navigation tiles), so the shape and the material can be told apart at a glance.
//
//   lookPreview({ shape: "island" | "notch", material: "black" | "frost" | "clear" })
//
// Pure DOM + CSS (lookPreview.css), decorative (aria-hidden), no backend, no animation. The island is drawn in "cqw" (1% of the tile's width),
// so it keeps its proportions at any tile size. The wallpaper has a deep-blue patch and a white patch right behind the island on purpose:
// Frost and Clear are see-through, and on a plain picture they looked the same as Black.

import "./lookPreview.css";
import { h } from "../../shared/views/dom";
import { staticMochi } from "../island/tabs/mochi/settings/mochiPic";

export type LookShape = "island" | "notch";
export type LookMaterial = "black" | "frost" | "clear" | "glass" | "glass2";

export function lookPreview(o: { shape?: LookShape; material?: LookMaterial } = {}): HTMLElement {
  const shape = o.shape ?? "island";
  const material = o.material ?? "black";
  const mochi = h("i", { class: "lp-mochi" });
  const isl = h("div", { class: "lp-isl" }, mochi);   // Mochi only (no search text, no mic)
  staticMochi(mochi, "cloud", true);
  // a slim Windows-style taskbar: the start logo (4 panes) and a few app dots (delete this element to go back to a bare wallpaper)
  const bar = h("i", { class: "lp-bar" },
    h("b", { class: "lp-win" }, h("s"), h("s"), h("s"), h("s")),
    h("s", { class: "lp-ic" }), h("s", { class: "lp-ic" }), h("s", { class: "lp-ic" }),
  );
  return h(
    "div",
    { class: `lp ${shape} ${material}`, "aria-hidden": "true" },
    h("i", { class: "lp-blob a" }), h("i", { class: "lp-blob b" }), h("i", { class: "lp-blob c" }),
    bar,
    isl,
  );
}
