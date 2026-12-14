// Peek tier for Weather, Recognize and Stats: the tab first opens as a slightly bigger small island
// (sizes in core/layout.ts PEEK_SIZES) showing just what you glance at, like the previews in Settings →
// Features. A tap grows it to the full tab; the little arrow in the full tab shrinks it back.

import { visiblePoll, type VisiblePoll } from "../../../shared/core/visiblePoll";
import "./peek.css";
import { h, svg } from "../../../shared/views/dom";
import { ICONS } from "../../../shared/views/icons";
import { State } from "../../../shared/core/state";
import { registerMorphParts } from "../tabs/music/musicMorph";
import { recognizeMusic } from "../../../shared/lyra/client";
import { clock, recCall, recLine, type Status as RecStatus } from "../tabs/record/recordCore";
import { getWeather, onWeather, refreshWeather, weatherGlyph } from "../tabs/weather/weather";
import type { ViewHost } from "./views";

/** Keeps a button's click from also counting as a tap on the peek (which would grow it). */
const keep = (b: HTMLElement) => { b.dataset.pkIgnore = "1"; return b; };

// ── Weather: glyph, temperature, condition ───────────────────────────────────
export function peekWeather(): ViewHost {
  const glyph = h("div", { class: "pk-glyph" });
  const temp = h("div", { class: "pk-temp" });
  const t1 = h("div", { class: "pk-t1" });
  const t2 = h("div", { class: "pk-t2" });
  const el = h("div", { class: "pk pk-weather" }, glyph, temp, h("div", { class: "pk-copy" }, t1, t2));
  // Weather morph (claude 2026-11-29, MUSIC-ONE-UI, engine in tabs/music/musicMorph.ts): where the small card's glyph / temperature / city / condition are, so they fly into the big tab's and back.
  registerMorphParts("peek", () => ({ art: glyph, wave: temp, title: t1, sub: t2 }), "weather");
  const sync = () => {
    const w = getWeather();
    el.classList.toggle("idle", !w.ok);
    glyph.replaceChildren(w.ok ? weatherGlyph(w.kind || "clear", !!w.night, 34) : svg(ICONS.cloudFill, 28));
    temp.textContent = w.ok && w.temp != null ? `${Math.round(w.temp)}°` : "–";
    t1.textContent = w.ok ? (w.city || "Weather") : "Weather";
    t2.textContent = w.ok ? [w.condition, w.hi != null && w.lo != null ? `H:${Math.round(w.hi)}° L:${Math.round(w.lo)}°` : ""].filter(Boolean).join(" · ") : "Fetching…";
  };
  onWeather(sync);
  sync();
  return { el, sync, setActive(on) { if (on) void refreshWeather(); } };
}

// ── Recognize: the orb listens right here; tapping anywhere else grows the island ──
export function peekRecognition(): ViewHost {
  const orb = keep(h("button", { class: "pk-orb", type: "button", title: "Identify music", "aria-label": "Identify music" },
    h("i", { class: "pk-orb-ring" }), svg(ICONS.waveform, 18, { stroke: 2.2 }))) as HTMLButtonElement;
  const t1 = h("div", { class: "pk-t1", text: "Identify music" });
  const t2 = h("div", { class: "pk-t2", text: "Tap the button to listen" });
  const el = h("div", { class: "pk pk-reco" }, orb, h("div", { class: "pk-copy" }, t1, t2));
  // Shazam morph (claude 2026-11-28, engine in tabs/music/musicMorph.ts): where the small card's orb / name / hint are, so they fly into the big tab's and back.
  registerMorphParts("peek", () => ({ art: orb, title: t1, sub: t2 }), "recognition");
  let busy = false;
  const listening = () => {
    busy = true; State.recognitionBusy = true;
    orb.classList.add("busy"); orb.disabled = true; resetOrb();
    t1.textContent = "Listening…"; t2.textContent = "Checking a short sample of your system audio";
  };
  const orbIcon = () => orb.querySelector("svg, img.pk-orb-art");
  let foundTimer = 0;
  const done = (r: { ok?: boolean; title?: string; artist?: string; artwork_url?: string } | null) => {
    busy = false; State.recognitionBusy = false;
    orb.classList.remove("busy"); orb.disabled = false;
    if (r?.ok) {
      t1.textContent = r.title || "Unknown title"; t2.textContent = r.artist || "Unknown artist";
      // The found animation, inside this small card (claude 2026-11-28): the orb pops with rings and shows the cover, the text slides in.
      if (r.artwork_url) {
        const img = h("img", { class: "pk-orb-art", alt: "", src: String(r.artwork_url) }) as HTMLImageElement;
        img.addEventListener("error", () => img.remove(), { once: true });
        orbIcon()?.replaceWith(img);
      }
      el.classList.remove("pk-found"); void el.offsetWidth; el.classList.add("pk-found");
      window.clearTimeout(foundTimer);
      foundTimer = window.setTimeout(() => el.classList.remove("pk-found"), 1500);
    }
    else { t1.textContent = "No match found"; t2.textContent = "Tap the button to try again"; }
  };
  orb.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (busy) return;
    listening();
    done(await recognizeMusic(true));
  });
  // Started by voice ("what song is this?"): show it here too.
  window.addEventListener("lyra:music-recognition-activity", (ev) => {
    const d = (ev as CustomEvent<{ kind?: string; phase?: string }>).detail || {};
    if (d.kind === "music_recognition" && d.phase === "start" && !busy) listening();
  });
  window.addEventListener("lyra:music-recognition-result", (ev) => { const d = (ev as CustomEvent).detail; if (d) done(d); });
  const resetOrb = () => { el.classList.remove("pk-found"); const a = orb.querySelector("img.pk-orb-art"); if (a) a.replaceWith(svg(ICONS.waveform, 18, { stroke: 2.2 })); };
  return { el, sync() {}, setActive(on) { if (on && !busy) { resetOrb(); t1.textContent = "Identify music"; t2.textContent = "Tap the button to listen"; } } };
}

// ── Record: the red button starts / stops a screen recording right here; tapping anywhere else grows the island to the big tab (the old recordings) ──
export function peekRecord(): ViewHost {
  const btn = keep(h("button", { class: "pk-rec", type: "button", title: "Start recording", "aria-label": "Start recording" }, h("i", { class: "pk-rec-dot" }))) as HTMLButtonElement;
  const t1 = h("div", { class: "pk-t1", text: "Record" });
  const t2 = h("div", { class: "pk-t2", text: "Tap the button to start" });
  const el = h("div", { class: "pk pk-record" }, btn, h("div", { class: "pk-copy" }, t1, t2));
  // Record morph (claude 2026-11-28, engine in tabs/music/musicMorph.ts): where the small card's button / name / hint are, so they fly into the big tab's and back.
  registerMorphParts("peek", () => ({ art: btn, title: t1, sub: t2 }), "record");
  let rec = false, paused = false, busy = false, active = false;
  let baseSeconds = 0, baseAt = 0;                       // the backend's recorded seconds, and when we heard it
  let poller: VisiblePoll | null = null, ticker = 0;
  const seconds = () => (rec && !paused ? baseSeconds + Math.floor((performance.now() - baseAt) / 1000) : baseSeconds);
  const stopTicker = () => { if (ticker) { window.clearInterval(ticker); ticker = 0; } };
  const syncTicker = () => {
    if (active && State.peek && rec && !paused) {
      if (!ticker) ticker = window.setInterval(() => { if (!document.hidden) t1.textContent = clock(seconds()); }, 1000);
    } else stopTicker();
  };
  const paint = (s: RecStatus | null) => {
    const l = recLine(s);
    rec = l.rec; paused = l.paused;
    baseSeconds = s?.seconds ?? 0; baseAt = performance.now();
    el.classList.toggle("recording", rec);
    el.classList.toggle("paused", paused);
    btn.title = rec ? "Stop recording" : "Start recording";
    btn.setAttribute("aria-label", btn.title);
    t1.textContent = l.t1 === "Ready" ? "Record" : l.t1;                              // the resting name of the tab
    t2.textContent = l.t2 === "Tap to start" ? "Tap the button to start" : l.t2;
    syncTicker();
  };
  const poll = async () => { if (!busy && State.peek) paint(await recCall("/record/status")); };
  btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (busy) return;
    const wasRec = rec;
    busy = true; btn.disabled = true;
    t2.textContent = wasRec ? "Saving" : "Starting";
    paint(await recCall(wasRec ? "/record/stop" : "/record/start", true));
    busy = false; btn.disabled = false;
  });
  // The status is asked only while the SMALL card is what is on screen (the big tab polls for itself): withPeek calls sync() on every change.
  const syncPoll = () => {
    const want = active && State.peek;
    if (want && !poller) poller = visiblePoll(() => poll(), { ms: 3000 });   // runs at once; cleared while the window is hidden
    else if (!want && poller) { poller.stop(); poller = null; stopTicker(); }
    else syncTicker();
  };
  return { el, sync() { syncPoll(); }, setActive(on) { active = on; syncPoll(); } };
}

// ── Stats: four bars (CPU, RAM, GPU, NET), like the Settings preview ──────────
export function peekStats(): ViewHost {
  const BASE = "http://127.0.0.1:8765";
  const cols = ["CPU", "RAM", "GPU", "NET"].map((label) => {
    const val = h("div", { class: "pk-sv", text: "–" });
    const fill = h("i");
    const name = h("em", { text: label });
    return { el: h("div", { class: "pk-sc" }, val, h("div", { class: "pk-st" }, fill), name), val, fill };
  });
  const el = h("div", { class: "pk pk-stats" }, ...cols.map((c) => c.el));
  const set = (i: number, pct: number | null, text: string) => {
    cols[i].fill.style.transform = `scaleY(${pct == null ? 0.04 : Math.max(0.04, Math.min(1, pct / 100))})`;
    cols[i].val.textContent = text;
  };
  const rate = (bps: number) => (bps >= 1048576 ? `${(bps / 1048576).toFixed(1)} MB/s` : `${Math.round(bps / 1024)} KB/s`);
  type Snap = { ok?: boolean; cpu?: { pct: number } | null; ram?: { pct: number } | null; gpu?: { pct: number } | null; net?: { down_bps: number; up_bps: number } | null };
  const paint = (s: Snap) => {
    set(0, s.cpu ? s.cpu.pct : null, s.cpu ? `${Math.round(s.cpu.pct)}%` : "–");
    set(1, s.ram ? s.ram.pct : null, s.ram ? `${Math.round(s.ram.pct)}%` : "–");
    set(2, s.gpu ? s.gpu.pct : null, s.gpu ? `${Math.round(s.gpu.pct)}%` : "–");
    const bps = s.net ? s.net.down_bps + s.net.up_bps : 0;
    set(3, s.net ? Math.min(100, (bps / (4 * 1048576)) * 100) : null, s.net ? rate(bps) : "–");   // full bar = 4 MB/s
  };
  let timer: VisiblePoll | null = null;
  const poll = async () => {
    try {
      const d = (await (await fetch(`${BASE}/stats`)).json()) as Snap;
      if (d && d.ok !== false) paint(d);
    } catch { /* backend not reachable: keep the last values */ }
  };
  return {
    el,
    sync() {},
    setActive(on) {
      timer?.stop(); timer = null;
      if (on) timer = visiblePoll(() => poll(), { ms: 1500 });   // runs at once; cleared while the window is hidden
    },
  };
}

// ── Wrapper: the same .view element, with the peek as an extra child ─────────
/** `canGrow`: return false to keep the tab on its small peek card (a tap no longer grows it to the full tab). */
export function withPeek(full: ViewHost, peek: ViewHost, setPeek: (on: boolean) => void, canGrow: () => boolean = () => true): ViewHost {
  const el = full.el;
  const peekEl = h("div", { class: "pk-peek" }, peek.el);
  peekEl.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-pk-ignore]")) return;
    // The same click that opened the island lands here a moment later (mousedown opens, click follows).
    if (performance.now() - State.openedAt < 450) return;
    if (!canGrow()) return;
    setPeek(false);
  });
  const shrink = h("button", { class: "pk-shrink", type: "button", title: "Smaller", "aria-label": "Make smaller" }, svg(ICONS.arrowUp, 12, { stroke: 2.4 }));
  shrink.addEventListener("click", (e) => { e.stopPropagation(); setPeek(true); });
  el.append(peekEl, shrink);

  let active = false, shown: boolean | null = null;
  const apply = () => {
    el.classList.toggle("pk-nogrow", !canGrow());
    // The source changed to one that must stay small while the full tab was open: fall back to the peek card.
    if (!canGrow() && !State.peek) setPeek(true);
    const p = State.peek;
    el.classList.toggle("pk-is-peek", p);
    if (p !== shown) { shown = p; full.setActive?.(active && !p); }
  };
  apply();
  return {
    el,
    sync() { apply(); full.sync(); peek.sync(); },
    focus: full.focus,
    tick(now) { peek.tick?.(now); if (!State.peek) full.tick?.(now); },
    setActive(on) { active = on; peek.setActive?.(on); full.setActive?.(on && !State.peek); },
    warm() { peek.warm?.(); full.warm?.(); },
  };
}
