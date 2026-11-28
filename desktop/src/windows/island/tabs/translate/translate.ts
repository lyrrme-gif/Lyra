// Translate tab: your text on the LEFT, the translation on the RIGHT (side by side). The language is detected, pick the
// target. The last target language is remembered.
//
// Voice ("translate hello to French"): a short result is the black pill from Settings -> Features (source -> translation on
// one row). The pill grows to hold the WHOLE text, up to PILL.maxW; a longer one opens this tab instead, so nothing is ever
// cut with "...". While Lyra talks, island.ts grows the island by her voice strip at the TOP (lyraStatus.ts), the same for every tab.

import "./translate.css";
import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import { Bridge } from "../../../../shared/core/bridge";

import type { ViewHost } from "../../views/views";
import { buildTabHeader } from "../tabHeader";

const BASE = "http://127.0.0.1:8765";
const LANGS = ["English", "French", "Spanish", "Arabic", "German", "Italian", "Portuguese", "Dutch", "Russian", "Turkish", "Japanese", "Korean", "Chinese", "Hindi"];
const KEY = "lyra-translate-to";

function savedTarget(): string {
  try { const v = localStorage.getItem(KEY); if (v && LANGS.includes(v)) return v; } catch { /* storage unavailable */ }
  return "English";
}

/** A translation Lyra made by voice ("translate hello to French"): the tab shows it when it opens. */
export interface TranslatePrefill { src: string; dst: string; text: string; result: string }
let prefill: TranslatePrefill | null = null;

// ── Voice result = the Settings → Features preview, 1:1 ─────────────────────────────────────────
// A short voice translation shows the same black pill as the preview (settings/screenPreview.ts, `translate`):
// source, arrow, translation on one row. Every preview measure is multiplied by PILL_SCALE
// (island px = preview px × 2), so the layout, spacing and type keep the preview's proportions.
const PILL_SCALE = 2;
const PILL = {
  minW: 112 * PILL_SCALE, minH: 24 * PILL_SCALE, maxW: 520,   // maxW = the limit: wider than this and the tab opens instead
  padX: 9 * PILL_SCALE, gap: 6 * PILL_SCALE,
  arrow: 10 * PILL_SCALE, font: 10 * PILL_SCALE, radius: 13 * PILL_SCALE,
};
/** The tab itself: input on the left, the translation on the right. */
const TAB = { w: 560, h: 232, r: 34 };
let voiceMode = false;      // the pill is showing
let voiceResult = false;    // this visit to the tab is a voice translation (the pill, or the tab itself for a long one)
let voiceSrc = "", voiceRes = "";
let resizeCb: (() => void) | null = null;

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(t: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return t.length * PILL.font * 0.6;
  const fam = getComputedStyle(document.documentElement).getPropertyValue("--font").trim() || "system-ui, sans-serif";
  measureCtx.font = `700 ${PILL.font}px ${fam}`;
  return measureCtx.measureText(t).width;
}
/** Width (island px) the pill needs to show the whole text on one row. */
function pillWidth(src: string, res: string): number {
  const text = src ? textWidth(src) + PILL.gap + PILL.arrow + PILL.gap + textWidth(res) : textWidth(res);
  return Math.ceil(text + 2 * PILL.padX + 6);
}
/** True when the whole text fits the pill's limit on one row. Longer text opens the tab instead. */
function pillFits(src: string, res: string): boolean {
  return !!res && !/\n/.test(src + res) && pillWidth(src, res) <= PILL.maxW;
}

/** Island size for the Translate view: the pill, or the tab. Lyra's voice strip is added on top of it by islandGeometry.ts while she talks. */
export function translateSize(): { w: number; h: number; r: number } {
  if (voiceMode) {
    const hh = PILL.minH;
    return { w: Math.max(PILL.minW, pillWidth(voiceSrc, voiceRes)), h: hh, r: Math.min(PILL.radius, Math.round(hh / 2) + 2) };
  }
  return { w: TAB.w, h: TAB.h, r: TAB.r };
}

export function setTranslatePrefill(p: TranslatePrefill): void {
  prefill = p;
  voiceResult = true;
  voiceSrc = p.text.trim(); voiceRes = p.result.trim();
  voiceMode = pillFits(voiceSrc, voiceRes);   // set now so the island's first size is already the right one (pill, or the tab)
  resizeCb?.();                               // the tab may already be open on another size
}


export function buildTranslate(onResize?: () => void): ViewHost {
  resizeCb = onResize ?? null;
  const from = h("span", { class: "tr-from", text: "Detect language" });
  const select = h("select", { class: "tr-to", "aria-label": "Translate into" }, ...LANGS.map((l) => h("option", { value: l, text: l }))) as HTMLSelectElement;
  select.value = savedTarget();
  const input = h("textarea", { class: "tr-in", placeholder: "Type or paste text to translate", spellcheck: "false", dir: "auto" }) as HTMLTextAreaElement;
  const out = h("div", { class: "tr-out" });
  const copy = h("button", { class: "tr-copy", type: "button", title: "Copy", "aria-label": "Copy translation" }, svg(ICONS.doc, 14)) as HTMLButtonElement;
  const paste = h("button", { class: "tr-paste", type: "button", text: "Paste" }) as HTMLButtonElement;
  // Side by side: [detected language · Paste] [→] [target language]  over  [your text] [the translation].
  const headL = h("div", { class: "tr-head tr-head-l" }, from, paste);
  const headR = h("div", { class: "tr-head tr-head-r" }, select);
  const mid = h("span", { class: "tr-mid", "aria-hidden": "true" }, svg(ICONS.chevronRight, 14, { stroke: 2.4 }));
  const result = h("div", { class: "tr-res" }, out, copy);
  const card = h("div", { class: "card tr-card" }, headL, mid, headR, input, result);
  // The preview's pill: [source] → [translation]. Same arrow glyph as the preview.
  const pSrc = h("span", { class: "tp-tx tp-src" });
  const pRes = h("span", { class: "tp-tx tp-res" });
  const pArrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  pArrow.setAttribute("class", "tp-arr");
  pArrow.setAttribute("viewBox", "0 0 24 24");
  pArrow.setAttribute("aria-hidden", "true");
  pArrow.innerHTML = '<path d="M5 12h14m-5-5l5 5-5 5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
  const pill = h("div", { class: "tp", title: "Click to edit" }, pSrc, pArrow, pRes);
  const hdr = buildTabHeader("Translate");   // shared Timer-style header; hidden while the voice pill shows
  const el = h("div", { class: "view tr-view tk" }, hdr.el, card, pill);

  /** Paint the pill from the current voice result (restarts the translation's fade-in). */
  const paintPill = () => {
    pSrc.textContent = voiceSrc;
    pRes.textContent = voiceRes;
    pSrc.dir = "auto"; pRes.dir = "auto";
    pRes.style.animation = "none"; void pRes.offsetWidth; pRes.style.animation = "";   // replay tp-in
  };
  const setVoice = (on: boolean, resize = true) => {
    voiceMode = on;
    el.classList.toggle("tr-voice", on);
    if (on) paintPill();
    if (resize) resizeCb?.();
  };

  let seq = 0, timer = 0;
  const show = (text: string, kind: "" | "busy" | "err" = "") => {
    out.textContent = text;
    out.className = `tr-out${kind ? ` ${kind}` : ""}`;
    result.classList.toggle("has", !!text && kind === "");
    out.dir = "auto";
  };
  show("Translation appears here");
  out.classList.add("hint");

  async function run() {
    const text = input.value.trim();
    const mine = ++seq;
    if (!text) { show("Translation appears here"); out.classList.add("hint"); from.textContent = "Detect language"; return; }
    show("Translating…", "busy");
    try {
      const r = await fetch(`${BASE}/translate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, to: select.value }) });
      const d = (await r.json()) as { ok?: boolean; src?: string; text?: string; error?: string };
      if (mine !== seq) return;   // a newer request is already running
      if (d.ok && d.text) { show(d.text); from.textContent = d.src ? d.src : "Detected"; }
      else show(d.error ? `Couldn't translate: ${d.error}` : "Couldn't translate that.", "err");
    } catch {
      if (mine === seq) show("Lyra's backend isn't running.", "err");
    }
  }

  input.addEventListener("input", () => { window.clearTimeout(timer); timer = window.setTimeout(() => void run(), 600); });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); window.clearTimeout(timer); void run(); }
  });
  select.addEventListener("change", () => {
    try { localStorage.setItem(KEY, select.value); } catch { /* ignore */ }
    if (input.value.trim()) void run();
  });
  copy.addEventListener("click", async (e) => {
    e.stopPropagation();
    const t = out.textContent || "";
    if (!t || out.classList.contains("hint") || out.classList.contains("err") || out.classList.contains("busy")) return;
    try { await navigator.clipboard.writeText(t); copy.classList.add("ok"); window.setTimeout(() => copy.classList.remove("ok"), 900); } catch { /* clipboard blocked */ }
  });
  paste.addEventListener("click", async (e) => {
    e.stopPropagation();
    try { input.value = await navigator.clipboard.readText(); window.clearTimeout(timer); void run(); } catch { input.focus(); }
  });
  el.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button, select, a")) return;
    if (voiceMode) { setVoice(false); void Bridge.focusWindow(true); window.setTimeout(() => input.focus(), 120); return; }   // pill -> the editable card
    void Bridge.focusWindow(true);
    window.setTimeout(() => input.focus(), 0);
  });

  function applyPrefill() {
    if (!prefill) return;
    const p = prefill; prefill = null;
    input.value = p.text;
    if (LANGS.includes(p.dst)) { select.value = p.dst; try { localStorage.setItem(KEY, p.dst); } catch { /* ignore */ } }
    from.textContent = p.src || "Detected";
    seq++;   // a voice result replaces whatever was in flight
    show(p.result);                    // the card behind the pill stays filled, for when it is clicked (or it is the tab itself, for a long text)
    setVoice(voiceMode, false);        // pill or tab was decided in setTranslatePrefill, which also asked for the geometry
  }

  return {
    el,
    sync() { applyPrefill(); },
    // Closed or left: the next manual visit is the normal card again.
    setActive(on: boolean) {
      hdr.active(on);
      if (on) return;
      voiceResult = false;
      if (voiceMode) setVoice(false, false);
    },
    focus() {
      if (voiceResult) return;   // a voice translation is being shown: do not steal the keyboard
      void Bridge.focusWindow(true);
      input.focus();
    },
  };
}
