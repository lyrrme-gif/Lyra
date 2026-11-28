// Peek tier for Music, Weather, Recognize and Stats: the tab first opens as a slightly bigger small island
// (sizes in core/layout.ts PEEK_SIZES) showing just what you glance at, like the previews in Settings →
// Features. A tap grows it to the full tab; the little arrow in the full tab shrinks it back.

import { visiblePoll, type VisiblePoll } from "../../../shared/core/visiblePoll";
import "./peek.css";
import { h, svg } from "../../../shared/views/dom";
import { ICONS } from "../../../shared/views/icons";
import { State, readExtras, writeExtras } from "../../../shared/core/state";
import { nowPlaying, onNowPlaying } from "../../../shared/core/nowPlaying";
import { SpotifyFeed } from "../../../shared/spotify/feed";
import { themeForCover, cachedTheme } from "../tabs/music/musicTheme";
import { tintIsland } from "../tabs/music/musicTint";
import { switchMusicTheme } from "../tabs/music/musicSwitchFx";
import { recognizeMusic } from "../../../shared/lyra/client";
import { getWeather, onWeather, refreshWeather, weatherGlyph } from "../tabs/weather/weather";
import type { ViewHost } from "./views";

/** Keeps a button's click from also counting as a tap on the peek (which would grow it). */
const keep = (b: HTMLElement) => { b.dataset.pkIgnore = "1"; return b; };

function round(icon: string, label: string, size: number, onClick: () => void): HTMLButtonElement {
  const b = keep(h("button", { class: "pk-btn", type: "button", title: label, "aria-label": label }, svg(icon, size))) as HTMLButtonElement;
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  return b;
}

// ── Music: art, title, equaliser, play/pause + next ──────────────────────────
export function peekMusic(): ViewHost {
  // Spotify badge on the cover (same mark as the full music tab).
  const spIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  spIcon.setAttribute("viewBox", "0 0 24 24");
  spIcon.setAttribute("width", "100%");
  spIcon.setAttribute("height", "100%");
  spIcon.setAttribute("aria-hidden", "true");
  const spCircle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  spCircle.setAttribute("cx", "12");
  spCircle.setAttribute("cy", "12");
  spCircle.setAttribute("r", "12");
  spCircle.setAttribute("fill", "#1ED760");
  const spWaves = document.createElementNS("http://www.w3.org/2000/svg", "path");
  spWaves.setAttribute("fill", "none");
  spWaves.setAttribute("stroke", "#000");
  spWaves.setAttribute("stroke-width", "2.2");
  spWaves.setAttribute("stroke-linecap", "round");
  spWaves.setAttribute("d", "M7.5 15.2c2.8-1.2 6.2-1.2 9.2.2M6.6 12.1c3.5-1.6 7.9-1.6 11.6.3M5.8 8.9c4.1-1.9 9.3-1.9 13.6.4");
  spIcon.append(spCircle, spWaves);
  const spBadge = h("span", { class: "pk-sp-badge", "aria-hidden": "true" }, spIcon);

  // Art is a button: click toggles album colours only — must not grow the island.
  const art = keep(h("button", {
    class: "pk-art",
    type: "button",
    title: "Toggle album colours",
    "aria-label": "Toggle album cover colours",
  }, spBadge)) as HTMLButtonElement;
  // mousedown also opens/grows elsewhere — block it on the cover only.
  art.addEventListener("mousedown", (e) => { e.stopPropagation(); });

  const title = h("div", { class: "pk-t1" });
  const sub = h("div", { class: "pk-t2" });
  const eq = h("div", { class: "pk-eq", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
  const playIcon = svg(ICONS.play, 17), pauseIcon = svg(ICONS.pause, 17);
  const toggle = round(ICONS.play, "Play / pause", 17, () => void SpotifyFeed.control("toggle"));
  const next = round(ICONS.next, "Next", 15, () => void SpotifyFeed.control("next"));

  // Two gradient layers: new theme fades in on top (same idea as the full music player).
  const FADE_MS = 700;
  const bgLayer = () => h("div", { class: "pk-bg", "aria-hidden": "true" });
  const bgA = bgLayer();
  const bgB = bgLayer();
  let front: HTMLElement = bgA;
  let fadeTimer: number | undefined;
  let themeToken = 0;

  const body = h("div", { class: "pk-body" }, art, h("div", { class: "pk-copy" }, title, sub), eq, toggle, next);
  const el = h("div", { class: "pk pk-music" }, bgA, bgB, body);

  const THEME_VARS = ["--cv-rgb", "--cv-light-rgb", "--cv-dark-rgb", "--cv-hi-rgb", "--cv-bg-a", "--cv-bg-b", "--cv-glow-rgb", "--cv-glow-a"];

  const applyTheme = () => {
    const followCover = readExtras().musicTheme !== "island";
    art.title = followCover
      ? "Using album colours — click for island theme"
      : "Using island theme — click for album colours";
    const url = nowPlaying.artUrl;
    const token = ++themeToken;
    window.clearTimeout(fadeTimer);

    const paint = (bgARgb: string | null, bgBRgb: string | null, vars: Record<string, string> | null) => {
      if (token !== themeToken) return;
      if (!bgARgb || !bgBRgb || !vars) {
        // Fade cover theme out → island default shows through.
        el.classList.remove("cover-themed");
        tintIsland(null, null);
        for (const k of THEME_VARS) el.style.removeProperty(k);
        bgA.classList.remove("on", "top");
        bgB.classList.remove("on", "top");
        return;
      }
      for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
      el.classList.add("cover-themed");
      tintIsland(bgARgb, bgBRgb);                      // the island's base wears the same gradient (no black edge while it opens)
      const back = front === bgA ? bgB : bgA;
      back.style.setProperty("--pk-bg-a", bgARgb);
      back.style.setProperty("--pk-bg-b", bgBRgb);
      back.classList.add("on", "top");
      front.classList.remove("top");
      front = back;
      fadeTimer = window.setTimeout(() => (front === bgA ? bgB : bgA).classList.remove("on"), FADE_MS);
    };

    if (!followCover || !url) {
      paint(null, null, null);
      return;
    }
    const cached = cachedTheme(url);
    if (cached) {
      paint(cached.bgA, cached.bgB, cached.vars);
      return;
    }
    void themeForCover(url).then((t) => {
      if (!t || nowPlaying.artUrl !== url || readExtras().musicTheme === "island") return;
      paint(t.bgA, t.bgB, t.vars);
    });
  };

  const sync = () => {
    const live = nowPlaying.running && !!nowPlaying.title;
    const playing = live && nowPlaying.status === "playing";
    const fromSpotify = live && /spotify/i.test(nowPlaying.source || "");
    title.textContent = live ? nowPlaying.title : "Nothing playing";
    sub.textContent = live ? nowPlaying.artist : "Play something to see it here";
    art.style.backgroundImage = live && nowPlaying.artUrl ? `url("${nowPlaying.artUrl}")` : "";
    art.classList.toggle("from-spotify", fromSpotify);
    eq.classList.toggle("paused", !playing);
    el.classList.toggle("idle", !live);
    toggle.replaceChildren((playing ? pauseIcon : playIcon).cloneNode(true));
    applyTheme();
  };

  art.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    switchMusicTheme(art, nowPlaying.artUrl || null, () => {
      const nextTheme = readExtras().musicTheme === "island" ? "music" : "island";
      writeExtras({ musicTheme: nextTheme });
      State.extras = readExtras();
      window.dispatchEvent(new CustomEvent("lyra:music-theme", { detail: nextTheme }));
      applyTheme();
    });
  });
  // Stay in sync when the full player or compact notch toggles the theme.
  window.addEventListener("lyra:music-theme", () => applyTheme());
  window.addEventListener("storage", (e) => {
    if (e.key === "lyra-ui-extras") applyTheme();
  });

  onNowPlaying(sync);
  sync();
  return { el, sync };
}

// ── Weather: glyph, temperature, condition ───────────────────────────────────
export function peekWeather(): ViewHost {
  const glyph = h("div", { class: "pk-glyph" });
  const temp = h("div", { class: "pk-temp" });
  const t1 = h("div", { class: "pk-t1" });
  const t2 = h("div", { class: "pk-t2" });
  const el = h("div", { class: "pk pk-weather" }, glyph, temp, h("div", { class: "pk-copy" }, t1, t2));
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
  let busy = false;
  const listening = () => {
    busy = true; State.recognitionBusy = true;
    orb.classList.add("busy"); orb.disabled = true;
    t1.textContent = "Listening…"; t2.textContent = "Checking a short sample of your system audio";
  };
  const done = (r: { ok?: boolean; title?: string; artist?: string } | null) => {
    busy = false; State.recognitionBusy = false;
    orb.classList.remove("busy"); orb.disabled = false;
    if (r?.ok) { t1.textContent = r.title || "Unknown title"; t2.textContent = r.artist || "Unknown artist"; }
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
  return { el, sync() {}, setActive(on) { if (on && !busy) { t1.textContent = "Identify music"; t2.textContent = "Tap the button to listen"; } } };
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
  };
}
