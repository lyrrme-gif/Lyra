// Peek tier for Music, Weather, Recognize and Stats: the tab first opens as a slightly bigger small island
// (sizes in core/layout.ts PEEK_SIZES) showing just what you glance at, like the previews in Settings →
// Features. A tap grows it to the full tab; the little arrow in the full tab shrinks it back.

import { visiblePoll, type VisiblePoll } from "../../../shared/core/visiblePoll";
import "./peek.css";
import "../tabs/music/musicButtons.css";   // claude 2026-11-29 (MUSIC-ONE-UI): the same button look in every Music stage
import { h, svg } from "../../../shared/views/dom";
import { ICONS } from "../../../shared/views/icons";
import { State, readExtras, writeExtras } from "../../../shared/core/state";
import { nowPlaying, onNowPlaying } from "../../../shared/core/nowPlaying";
import { SpotifyFeed } from "../../../shared/spotify/feed";
import { coloursForCover, cachedColours, themeForCover, cachedTheme } from "../tabs/music/musicTheme";
import { MUSIC_WAVE_ON, ISLAND_WAVE_ON } from "../tabs/music/waveFlag";
import { tintIsland } from "../tabs/music/musicTint";
import { switchMusicTheme } from "../tabs/music/musicSwitchFx";
import { registerMorphParts } from "../tabs/music/musicMorph";
import { paintSourceBadge } from "../tabs/music/musicBadge";   // mrsohaib 2026-11-27 (Music upgrade phase 1): badge = Spotify logo or the playing app's icon
import { getLyricNow, onLyricNow, replaySwap } from "../tabs/music/lyricNow";   // flippy 2026-11-27: the line being sung replaces the artist under the song name
import { attachCoverTilt } from "../tabs/music/coverTilt";   // gamer 2026-11-27: the cover tilts toward the cursor on the small card too (same as the big player)
import { recognizeMusic } from "../../../shared/lyra/client";
import { clock, recCall, recLine, type Status as RecStatus } from "../tabs/record/recordCore";
import { getWeather, onWeather, refreshWeather, weatherGlyph } from "../tabs/weather/weather";
import type { ViewHost } from "./views";

/** Keeps a button's click from also counting as a tap on the peek (which would grow it). */
const keep = (b: HTMLElement) => { b.dataset.pkIgnore = "1"; return b; };

/** `kind` (claude 2026-11-29, MUSIC-ONE-UI): "mu-main" = play / pause, "mu-skip" = prev / next: the shared button look of every Music stage (tabs/music/musicButtons.css). */
function round(icon: string, label: string, size: number, onClick: () => void, kind: "mu-main" | "mu-skip" = "mu-skip"): HTMLButtonElement {
  const b = keep(h("button", { class: `pk-btn mu-btn ${kind}`, type: "button", title: label, "aria-label": label }, svg(icon, size))) as HTMLButtonElement;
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

  // gamer 2026-11-27 (cover tilt): an inner picture layer is what tilts, NOT the button (musicMorph.ts animates the button's transform). Painted only while `.ct-live` (coverTilt.css).
  const tilt = h("span", { class: "pk-tilt", "aria-hidden": "true" });
  // Art is a button: click toggles album colours only — must not grow the island.
  const art = keep(h("button", {
    class: "pk-art",
    type: "button",
    title: "Toggle album colours",
    "aria-label": "Toggle album cover colours",
  }, tilt, spBadge)) as HTMLButtonElement;
  // mousedown also opens/grows elsewhere — block it on the cover only.
  art.addEventListener("mousedown", (e) => { e.stopPropagation(); });

  const title = h("div", { class: "pk-t1" });
  const sub = h("div", { class: "pk-t2" });
  const eq = h("div", { class: "pk-eq", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
  const playIcon = svg(ICONS.play, 17), pauseIcon = svg(ICONS.pause, 17);
  const toggle = round(ICONS.play, "Play / pause", 17, () => void SpotifyFeed.control("toggle"), "mu-main");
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
  // Music morph (tabs/music/musicMorph.ts): where the small player's parts are, so they can slide into / out of the big player's parts.
  registerMorphParts("peek", () => ({ art, title, sub, wave: eq, toggle, next }));
  attachCoverTilt(el, art, tilt);   // gamer 2026-11-27: pointer events on the whole small card, the cover tilts toward the cursor + glare (off in Eco / game mode / reduce-motion)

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
    // MUSIC-PILL-THEME (claude 2026-12-06): the SAME theme source as the big player, the pill and the other tabs. While the wave is on (MUSIC_WAVE_ON + ISLAND_WAVE_ON) that is the
    // black base: the album colour comes from the island's wave layer (islandWave.ts) and `tintIsland` gets black, exactly like music.ts. The coloured gradient (no black base,
    // PEEK-COLOUR) is only the fallback when the wave is switched off, because then nothing else would carry the colour.
    const waveBase = MUSIC_WAVE_ON && ISLAND_WAVE_ON;
    const cached = (waveBase ? cachedTheme : cachedColours)(url);
    if (cached) {
      paint(cached.bgA, cached.bgB, cached.vars);
      return;
    }
    void (waveBase ? themeForCover : coloursForCover)(url).then((t) => {
      if (!t || nowPlaying.artUrl !== url || readExtras().musicTheme === "island") return;
      paint(t.bgA, t.bgB, t.vars);
    });
  };

  // flippy 2026-11-27 (user: lyrics under the song name instead of the artist): the line being sung (lyricNow.ts) replaces the artist; a song without lyrics keeps the artist.
  // Own small function (not sync): a new line every few seconds must not repaint the theme.
  let shownSub = "";
  const paintSub = () => {
    const live = nowPlaying.running && !!nowPlaying.title;
    const lyric = live ? getLyricNow() : "";
    const text = live ? (lyric || nowPlaying.artist) : "Play something to see it here";
    const key = (lyric ? "L" : "A") + text;
    if (key === shownSub) return;
    shownSub = key;
    sub.textContent = text;
    sub.title = text;
    sub.classList.toggle("lyric", !!lyric);
    if (lyric) replaySwap(sub);
  };
  onLyricNow(paintSub);

  const sync = () => {
    const live = nowPlaying.running && !!nowPlaying.title;
    const playing = live && nowPlaying.status === "playing";
    const fromSpotify = live && /spotify/i.test(nowPlaying.source || "");
    title.textContent = live ? nowPlaying.title : "Nothing playing";
    paintSub();
    art.style.backgroundImage = live && nowPlaying.artUrl ? `url("${nowPlaying.artUrl}")` : "";
    if (live && nowPlaying.artUrl) art.style.setProperty("--pk-art", `url("${nowPlaying.artUrl}")`); else art.style.removeProperty("--pk-art");   // the tilt layer paints the same cover (coverTilt.css)
    art.classList.toggle("from-spotify", fromSpotify);
    paintSourceBadge(spBadge, live ? (nowPlaying.source || "") : "", nowPlaying.title || "", live && !!nowPlaying.artUrl);   // mrsohaib: Spotify logo / the playing app's icon / none (data-sb)
    eq.classList.toggle("paused", !playing);
    el.classList.toggle("idle", !live);
    toggle.replaceChildren((playing ? pauseIcon : playIcon).cloneNode(true));
    // ETU (Music upgrade phase 1, step 4): hide only what the media session cannot do (a browser video may have no "next"); never fake a button.
    toggle.disabled = live && !nowPlaying.canToggle; toggle.style.visibility = toggle.disabled ? "hidden" : "";
    next.disabled = live && !nowPlaying.canNext; next.style.visibility = next.disabled ? "hidden" : "";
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
/** Luffy (user 2026-11-23: "remove this small tab" = the small Music card with cover / title / pause / next): false = Music opens straight into the FULL player, the small card is never shown.
 *  true = the old behaviour back. The old files are in `revert\` (*.before_music_peek_removal.ts). `peekMusic()` stays in this file, unused.
 *  Lyrr (user 2026-11-23: "make the island open on the small music player again"): back to TRUE, the small Music card opens first again. */
export const MUSIC_PEEK_ON = true;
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
