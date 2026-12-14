// Settings > Look: the "Your island" card (shape, material, size, tab navigation) and the behaviour cards "Opening & hiding" / "Screen" / "Chat" (auto-close, auto-hide, pointer dodge, display, keep chat).
// Tidy 4 A6: moved out of main.ts, text unchanged. `displayCards` and `islandCards` are exported because main.ts still builds the Look page from them.
// The tile helpers (`previewTile`, `radioTiles`) and the two small icons were only used by `displayCards`, so they live here too.
// (test_autohide.py reads this file for the Auto-hide row and the `for (const m of AUTOHIDE_MODES)` loop.)

import { h, clear } from "../../../shared/views/dom";
import { DEFAULT_EXTRAS, DEFAULT_SETTINGS, readExtras, writeExtras, type Settings, type UiExtras } from "../../../shared/core/state";
import { AUTOHIDE_HINT, AUTOHIDE_MODES, normalizeAutoHide } from "../../../shared/core/autohide";
import { readIslandPosition, writeIslandPosition } from "../islandPrefs";
import { lookPreview } from "../lookPreview";
import type { IslandStage } from "../livePreview";
import { flashSaved, toggle, item, card } from "../pageKit";
import { settings, save } from "../settingsStore";

/** The island behaviour cards, grouped by topic: Opening & hiding | Screen | Chat. `extra` = more rows to append to the last card. */
export function islandCards(extra: HTMLElement[] = []): HTMLElement[] {
  const autoClose = h("input", {
    type: "number",
    min: "3",
    max: "60",
    value: String(settings.autoCloseInterval),
    style: "width:4rem",
  }) as HTMLInputElement;
  autoClose.addEventListener("change", () => {
    settings.autoCloseInterval = Math.max(3, Number(autoClose.value) || DEFAULT_SETTINGS.autoCloseInterval);
    void save();
  });

  // How long the small island stays on screen before it hides (state "petit" -> "hidden" in the island's state machine). 1-60 s, same range the settings loader clamps to.
  const compactHide = h("input", {
    type: "number",
    min: "1",
    max: "60",
    value: String(settings.compactAutoHideInterval),
    style: "width:4rem",
  }) as HTMLInputElement;
  compactHide.addEventListener("change", () => {
    const n = Math.round(Number(compactHide.value));
    settings.compactAutoHideInterval = Number.isFinite(n) && n > 0 ? Math.min(60, Math.max(1, n)) : DEFAULT_SETTINGS.compactAutoHideInterval;
    compactHide.value = String(settings.compactAutoHideInterval);
    void save();
  });

  const screen = h("select", {}) as HTMLSelectElement;
  screen.append(
    h("option", { value: "primary", text: "Main display" }),
    h("option", { value: "cursor", text: "Display under the cursor" }),
  );
  screen.value = settings.screen;
  // With two or more screens, each one can be picked by name (the list is Windows' own order).
  void (async () => {
    try {
      const { availableMonitors } = await import("@tauri-apps/api/window");
      const mons = await availableMonitors();
      if (mons.length < 2) return;
      mons.forEach((m, i) => screen.append(h("option", {
        value: `display:${i + 1}`,
        text: `Screen ${i + 1}${m.position.x === 0 && m.position.y === 0 ? " (main)" : ""} · ${m.size.width}×${m.size.height}`,
      })));
      screen.value = settings.screen;   // the saved choice may be one of the screens just added
    } catch { /* not running inside Lyra: the two basic choices stay */ }
  })();
  screen.addEventListener("change", () => {
    settings.screen = screen.value as Settings["screen"];
    void save();
  });

  const autoHide = h("select", {}) as HTMLSelectElement;
  for (const m of AUTOHIDE_MODES) autoHide.append(h("option", { value: m.id, text: m.label }));
  autoHide.value = normalizeAutoHide(settings.islandAutoHide);
  autoHide.addEventListener("change", () => {
    settings.islandAutoHide = normalizeAutoHide(autoHide.value);
    void save();
  });

  // ── Position picker (moved from the in-island settings tab) ───────────────
  let currentPosition = readIslandPosition();
  const posFloating = h("button", {
    class: currentPosition === "floating" ? "theme-chip on" : "theme-chip",
    type: "button",
    text: "Floating",
  });
  const posAttached = h("button", {
    class: currentPosition === "attached" ? "theme-chip on" : "theme-chip",
    type: "button",
    text: "Top attached",
  });
  const setPos = (p: "floating" | "attached") => {
    currentPosition = p;
    writeIslandPosition(p);
    posFloating.classList.toggle("on", p === "floating");
    posAttached.classList.toggle("on", p === "attached");
    flashSaved();
  };
  posFloating.addEventListener("click", () => setPos("floating"));
  posAttached.addEventListener("click", () => setPos("attached"));
  return [
    card(
      "Opening & hiding",
      item("Auto-close", "How long the expanded island stays open after you leave it.", autoClose, h("span", { class: "hint", text: "seconds" })),
      item("Small island hides after", "How long the small island stays on screen when nothing is happening, before it hides.", compactHide, h("span", { class: "hint", text: "seconds" })),
      item("Auto-hide", `${AUTOHIDE_HINT} When the island is hidden, rest the pointer on the top centre of the screen for a moment and it comes back.`, autoHide),
      item("Pointer dodge", "The small island steps aside when the pointer touches it while an app window is open, so you can click what is behind it. Hold the pointer there for a moment and it comes back. On the desktop it stays where it is. Turn it off to keep the island where it is everywhere.", toggle(readExtras().pointerDodge, (v) => writeExtras({ pointerDodge: v }))),
    ),
    card(
      "Screen",
      item("Island lives on", "Which display the island appears on.", screen),
    ),
    card(
      "Chat",
      item("Keep chat after reconnect", "When the island reconnects to Lyra, put back the conversation you were having in the Chat tab instead of starting it empty.", toggle(readExtras().keepChat, (v) => writeExtras({ keepChat: v }))),
      ...extra,
    ),
  ];
}

// ── Display shape / outline / Live Activities (System Settings style previews) ──

/** A tiny "desktop" scene with the island drawn on it; the tile is the radio button. */
const SPEAKER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18.5v-13L7.6 9.5H4z" fill="currentColor" stroke="none"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6"/><path d="M18 6.6a7.6 7.6 0 0 1 0 10.8"/></svg>`;


/** `onPlay`: adds a small speaker button to the tile (Live Activities: hear the real sound and see the light again). */
function previewTile(label: string, on: boolean, scene: HTMLElement, onPick: () => void, sub = "", onPlay?: () => void): HTMLButtonElement {
  let snd: HTMLElement | null = null;
  if (onPlay) {
    snd = h("span", { class: "ptile-snd", role: "button", tabindex: "0", title: "Play its sound", "aria-label": `Play the sound of ${label}` });
    snd.innerHTML = SPEAKER_ICON;
    const go = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
      onPlay();
      snd!.classList.add("playing");
      window.setTimeout(() => snd!.classList.remove("playing"), 1800);
    };
    snd.addEventListener("click", go);
    snd.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") go(e); });
  }
  const b = h("button", { class: on ? "ptile on" : "ptile", type: "button", "aria-pressed": on },
    h("span", { class: "ptile-scene" }, scene, snd),
    h("span", { class: "ptile-label", text: label }),
    sub ? h("span", { class: "ptile-sub", text: sub }) : null,
  ) as HTMLButtonElement;
  b.addEventListener("click", onPick);
  return b;
}

function radioTiles(options: Array<[string, string]>, current: string, onPick: (v: string) => void, kind: (v: string) => HTMLElement): HTMLElement {
  const wrap = h("div", { class: "ptiles" });
  const render = (cur: string) => {
    clear(wrap);
    for (const [v, label] of options) {
      wrap.append(previewTile(label, v === cur, kind(v), () => { onPick(v); render(v); }));
    }
  };
  render(current);
  return wrap;
}

/** The Look cards (shape, material, size, tab navigation), plus the two rows that used to be its own "Behaviour" card (merged into "Island behaviour"). */

export function displayCards(stage: IslandStage): { look: HTMLElement; behaviour: HTMLElement[] } {
  // Every choice below plays on the island bar at the top of the page (livePreview.ts): the small island for what you see at rest,
  // the open island for what only shows once it is open (open size, tab navigation).
  const showSmall = (): void => stage.restLook();
  const showOpen = (): void => stage.homeLook();
  const ex = readExtras();
  let shape = ex.shapeNotchless as "notch" | "island";
  let material = ex.compactStyle as string;
  type Mat = "black" | "frost" | "clear" | "glass" | "glass2";
  const notchless = radioTiles([["notch", "Notch"], ["island", "Dynamic Island"]], shape, (v) => {
    shape = v as "notch" | "island";
    writeExtras({ shapeNotchless: shape });
    // Windows screens have no hardware notch, so this is the shape that is actually drawn.
    writeIslandPosition(v === "notch" ? "attached" : "floating");
    showSmall();
  }, (v) => lookPreview({ shape: v as "notch" | "island", material: material as Mat }));

  const compactScene = (v: string): HTMLElement => lookPreview({ shape, material: v as Mat });
  // GLASS2-LUCENT: what the Glass 2 material does with the cursor. Only shown while the material is Glass 2 (the island reads UiExtras.glass2Effect live).
  const fxSel = h("select", {}) as HTMLSelectElement;
  fxSel.append(
    h("option", { value: "lucent", text: "Bulge: the glass swells toward the cursor" }),
    h("option", { value: "water", text: "Water: ripples follow the cursor" }),
    h("option", { value: "off", text: "None: just the lens" }),
  );
  fxSel.value = ex.glass2Effect;
  fxSel.addEventListener("change", () => {
    writeExtras({ glass2Effect: fxSel.value as UiExtras["glass2Effect"] });
    flashSaved();
    showSmall();
  });
  const fxItem = item("Glass 2 effect", "Only for the Glass 2 material. Bulge swells the glass toward your cursor (also at the sides), Water sends ripples from it.", fxSel);
  fxItem.style.display = material === "glass2" ? "" : "none";
  const compactStyle = radioTiles([["black", "Black"], ["frost", "Frost"], ["clear", "Clear"], ["glass", "Glass"], ["glass2", "Glass 2"]], material, (v) => {
    material = v;
    fxItem.style.display = v === "glass2" ? "" : "none";
    writeExtras({ compactStyle: v as Mat });
    showSmall();
  }, compactScene);
  // Size control: ONE setting for the whole island (pill, open card, text). SIZE-ONE (2026-11-30): the separate "Open size" row is gone.
  // Dense tabs (Music + lyrics, Calendar, Stats…) have their own floors so they never get too small.
  const scaleRow = (label: string, hint: string, def: number): HTMLElement => {
    const cur = Math.round((Number(readExtras().islandScale) || def) * 100);
    const val = h("span", { class: "val", text: `${cur}%` });
    const el = h("input", {
      type: "range",
      min: "80",
      max: "120",
      step: "5",
      value: String(Math.min(120, Math.max(80, cur))),
    }) as HTMLInputElement;
    el.addEventListener("input", () => { val.textContent = `${el.value}%`; });
    el.addEventListener("change", () => {
      writeExtras({ islandScale: Number(el.value) / 100 });
      flashSaved();
      showSmall();
    });
    return item(label, hint, el, val);
  };
  const sizeItem = scaleRow(
    "Size",
    "The pill, the open card and its text scale together. You can also hold Ctrl and turn the mouse wheel over the island. Dense tabs (Music with lyrics, Calendar, Stats…) stop shrinking a little earlier so their layout stays readable.",
    DEFAULT_EXTRAS.islandScale,
  );

  const smallBtn = h("button", { class: "btn", type: "button", text: "Small island", "aria-label": "Show the small island above" });
  smallBtn.addEventListener("click", showSmall);
  const openBtn = h("button", { class: "btn", type: "button", text: "Open island", "aria-label": "Show the open island above" });
  openBtn.addEventListener("click", showOpen);

  return {
    look: card("Your island",
      item("Preview", "Shows your real island on the bar at the top of this page, and follows every choice below.", smallBtn, openBtn),
      item("Shape", "Windows screens have no hardware notch, so this is the shape Lyra draws.", notchless),
      item("Material", "Black, Frost or Clear (Clear is the light see-through one): the small island and the open island always use the same material.", compactStyle),
      fxItem,
      sizeItem,
    ),
    behaviour: [],
  };
}
