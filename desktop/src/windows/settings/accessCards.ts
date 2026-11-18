// Settings → Features: the things that can act on, or read from, your PC.
//   • Screen guide: what Lyra may do (point only / ask before each click / whole task).
// (There are no on/off switches for features any more: they are always on.)

import { h } from "../../shared/views/dom";

type PrefVal = boolean | number | string;
export interface AccessDeps {
  prefs: { data: Record<string, PrefVal>; set: (key: string, value: PrefVal) => void; flush: () => Promise<boolean> };
  card: (title: string | null, ...children: Array<Node | string | null | undefined | false>) => HTMLElement;
  item: (label: string, hint: string | HTMLElement | null, ...controls: Array<Node | string | null | undefined | false>) => HTMLElement;
  lyra: string; // backend base URL
}

const LEVELS: Array<[string, string]> = [
  ["look", "Show only — she points, never clicks"],
  ["step", "One step at a time — she asks before each click"],
  ["auto", "Whole task — one go-ahead, then she does it"],
];

function guideCard({ prefs, card, item }: AccessDeps): HTMLElement {
  const sel = h("select", {}) as HTMLSelectElement;
  for (const [v, label] of LEVELS) sel.append(h("option", { value: v, text: label }));
  const cur = String(prefs.data.guide_level ?? "look");
  sel.value = LEVELS.some(([v]) => v === cur) ? cur : "look";
  sel.addEventListener("change", () => prefs.set("guide_level", sel.value));
  return card("Screen guide — what Lyra may do",
    item("Level", "Then say “how do I … in Chrome”, followed by “do it for me”, or “open the Privacy tab for me on screen”. She finds buttons by their name, shows her cursor, and re-checks the screen after every click.", sel),
  );
}

export function accessCards(deps: AccessDeps): HTMLElement[] {
  return [guideCard(deps)];
}
