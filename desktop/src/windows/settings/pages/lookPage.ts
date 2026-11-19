// Settings > Look: the "Your island" card (shape, material, size, tab navigation) and the "Island behaviour" card (auto-close, auto-hide, pointer dodge, display...).
// Tidy 4 A6: moved out of main.ts, text unchanged. `displayCards` and `islandCard` are exported because main.ts still builds the Look page from them.
// The tile helpers (`previewTile`, `radioTiles`) and the two small icons were only used by `displayCards`, so they live here too.
// (test_autohide.py reads this file for the Auto-hide row and the `for (const m of AUTOHIDE_MODES)` loop.)

import { h, clear } from "../../../shared/views/dom";
import { DEFAULT_EXTRAS, DEFAULT_SETTINGS, readExtras, writeExtras, type Settings } from "../../../shared/core/state";
import { AUTOHIDE_HINT, AUTOHIDE_MODES, normalizeAutoHide } from "../../../shared/core/autohide";
import { readIslandPosition, writeIslandPosition } from "../islandPrefs";
import { navScene as navScreen } from "../screenPreview";
import { lookPreview } from "../lookPreview";
import type { IslandStage } from "../livePreview";
import { flashSaved, toggle, item, card } from "../pageKit";
import { settings, save } from "../settingsStore";

/** "Island behaviour": everything about how the island opens, hides and pops up. `extra` = more rows to append (clipboard, music). */
export function islandCard(extra: HTMLElement[] = []): HTMLElement {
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
  return card(
    "Island behaviour",
    item("Auto-close", "How long the expanded island stays open after you leave it.", autoClose, h("span", { class: "hint", text: "seconds" })),
    item("Small island hides after", "How long the small island stays on screen when nothing is happening, before it hides.", compactHide, h("span", { class: "hint", text: "seconds" })),
    item("Auto-hide", `${AUTOHIDE_HINT} When the island is hidden, rest the pointer on the top centre of the screen for a moment and it comes back.`, autoHide),
    item("Pointer dodge", "The small island steps aside when the pointer touches it, so you can click what is behind it. Hold the pointer there for a moment and it comes back. Turn it off to keep the island where it is.", toggle(readExtras().pointerDodge, (v) => writeExtras({ pointerDodge: v }))),
    item("Island lives on", "Which display the island appears on.", screen),
    item("Keep chat after reconnect", "When the island reconnects to Lyra, put back the conversation you were having in the Chat tab instead of starting it empty.", toggle(readExtras().keepChat, (v) => writeExtras({ keepChat: v }))),
    ...extra,
  );
}

// ── Display shape / outline / Live Activities (System Settings style previews) ──

/** A tiny "desktop" scene with the island drawn on it; the tile is the radio button. */
const SPEAKER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18.5v-13L7.6 9.5H4z" fill="currentColor" stroke="none"/><path d="M15.4 9.2a4 4 0 0 1 0 5.6"/><path d="M18 6.6a7.6 7.6 0 0 1 0 10.8"/></svg>`;

const GLOW_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2l1.9 5.2 5.2 1.9-5.2 1.9L12 17.4l-1.9-5.2L4.9 10.3l5.2-1.9z" fill="currentColor" stroke="none"/><path d="M18.6 15.6l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z" fill="currentColor" stroke="none"/><path class="glow-slash" d="M4 4l16 16"/></svg>`;

/** `onPlay`: adds a small speaker button to the tile (Live Activities: hear the real sound and see the light again). */
function previewTile(label: string, on: boolean, scene: HTMLElement, onPick: () => void, sub = "", onPlay?: () => void,
  glow?: { on: boolean; onChange: (v: boolean) => void }): HTMLButtonElement {
  let snd: HTMLElement | null = null;
  let glowBtn: HTMLElement | null = null;
  if (glow) {
    let gOn = glow.on;
    glowBtn = h("span", { class: `ptile-glow${gOn ? "" : " off"}`, role: "switch", tabindex: "0" });
    const paint = () => {
      glowBtn!.classList.toggle("off", !gOn);
      glowBtn!.setAttribute("aria-checked", String(gOn));
      glowBtn!.title = gOn ? "Glow on: click to turn the light effect off" : "Glow off: click to turn the light effect on";
      glowBtn!.setAttribute("aria-label", `Glow effect of ${label}`);
    };
    glowBtn.innerHTML = GLOW_ICON;
    paint();
    const flip = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
      gOn = !gOn;
      paint();
      glow.onChange(gOn);
    };
    glowBtn.addEventListener("click", flip);
    glowBtn.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") flip(e); });
  }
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
    h("span", { class: "ptile-scene" }, scene, glowBtn, snd),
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
  type Mat = "black" | "frost" | "glass";
  const notchless = radioTiles([["notch", "Notch"], ["island", "Dynamic Island"]], shape, (v) => {
    shape = v as "notch" | "island";
    writeExtras({ shapeNotchless: shape });
    // Windows screens have no hardware notch, so this is the shape that is actually drawn.
    writeIslandPosition(v === "notch" ? "attached" : "floating");
    showSmall();
  }, (v) => lookPreview({ shape: v as "notch" | "island", material: material as Mat }));

  const compactScene = (v: string): HTMLElement => lookPreview({ shape, material: v as Mat });
  const compactStyle = radioTiles([["black", "Black"], ["frost", "Frost"], ["glass", "Glass"]], material, (v) => {
    material = v;
    writeExtras({ compactStyle: v as "black" | "frost" | "glass" });
    showSmall();
  }, compactScene);
  // Tab navigation: the wheel (with the Mochi · Music · Chat dock) or a scroller that shows three tabs at a time.
  const navStyle = radioTiles([["wheel", "Tab wheel"], ["scroller", "Scroller"], ["both", "Both"]], ex.navStyle, (v) => {
    writeExtras({ navStyle: v as "wheel" | "scroller" | "both" });
    showOpen();
  }, (v) => navScreen(v as "wheel" | "scroller" | "both"));
  // Size controls — overall scale of the pill/card/text, plus a separate scale for the open card.
  // Dense tabs (Music + lyrics, Calendar, Stats…) have their own floors so they never get too small.
  const scaleRow = (key: "islandScale" | "openScale", label: string, hint: string, def: number): HTMLElement => {
    const cur = Math.round((Number(readExtras()[key]) || def) * 100);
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
      writeExtras({ [key]: Number(el.value) / 100 });
      flashSaved();
      if (key === "openScale") showOpen(); else showSmall();
    });
    return item(label, hint, el, val);
  };
  const sizeItem = scaleRow(
    "islandScale",
    "Size",
    "The pill, the card and its text scale together. Dense tabs (Music with lyrics, Calendar, Stats…) stop shrinking a little earlier so their layout stays readable.",
    DEFAULT_EXTRAS.islandScale,
  );
  const openSizeItem = scaleRow(
    "openScale",
    "Open size",
    "How big the island grows when it opens. The resting pill stays the same; the open card, its text and controls scale with this.",
    DEFAULT_EXTRAS.openScale,
  );

  const smallBtn = h("button", { class: "btn", type: "button", text: "Small island", "aria-label": "Show the small island above" });
  smallBtn.addEventListener("click", showSmall);
  const openBtn = h("button", { class: "btn", type: "button", text: "Open island", "aria-label": "Show the open island above" });
  openBtn.addEventListener("click", showOpen);

  return {
    look: card("Your island",
      item("Preview", "Shows your real island on the bar at the top of this page, and follows every choice below.", smallBtn, openBtn),
      item("Shape", "Windows screens have no hardware notch, so this is the shape Lyra draws.", notchless),
      item("Material", "Black, Frost or Glass: the small island and the open island always use the same material.", compactStyle),
      sizeItem,
      openSizeItem,
      item("Tab navigation", "Tab wheel: everything on the wheel. Scroller: three tab icons at a time that you scroll through. Both: the scroller, and the wheel still opens with Ctrl+CapsLock, right-click or your voice.", navStyle),
    ),
    behaviour: [],
  };
}
