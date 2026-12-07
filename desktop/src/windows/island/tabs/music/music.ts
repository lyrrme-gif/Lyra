// Music tab — Spotify controls inside the island (cover, title, progress, transport) and its Lyrics view.
//
// It shows what Rust reads from the Windows media session and sends clicks back
// through the same `spotify_control` command as the small pill. No account, no
// login: if Spotify's desktop app is closed there is nothing to show, and the tab
// says so and offers to open it. It never invents a track.
//
// Look ("Liner"): the whole tab takes its colours from the album cover (coverTheme.ts / musicTheme.ts, via the existing
// artColor()), the lyrics view is cover + controls on the left and large lyrics on the right. All styling is in
// musicLiner.css. Cost notes (the app is already GPU heavy): no blur, no backdrop-filter, only opacity/transform
// animate; the one rAF loop below runs only while the lyrics are visible AND playing AND the window is really on
// screen, and does no layout reads (line positions are read once per line change, not per frame).

import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import { IS_TAURI } from "../../../../shared/core/bridge";
import { inIslandPreview } from "../../../../shared/core/previewProtocol";   // claude 2026-11-28: the website / Settings preview plays a made-up song (windows/island/previewMusic.ts)
import { EXTRAS_KEY, State, readExtras, writeExtras } from "../../../../shared/core/state";
import { isReallyVisible, onVisibilityChange } from "../../../../shared/core/visibility";
import { isEco } from "../../../../shared/core/eco";
import { SpotifyFeed } from "../../../../shared/spotify/feed";
import { currentPosition, formatTime, labels, progressFraction } from "../../../../shared/spotify/model";
import { lineIndexAt, lyricEstimateOn } from "./lyricsLine";
import { isBrowserMedia, lyricsRequest, wantsLyrics } from "./lyricsGate";   // flippy 2026-11-27 (Music upgrade phase 2): which sessions get lyrics + the cleaned query
import { UNSUNG_ALPHA, type CoverTheme } from "./coverTheme";
import { cleanTimedWords, decodeEntities, estimateTimedWords, timedSpans, usableWordTiming, type TimedWord, type WordSpan } from "./lyricsFill";
import { cachedTheme, themeForCover } from "./musicTheme";
import { tintIsland } from "./musicTint";
import { cachedSoft, softCover } from "./coverBlur";
import { switchMusicTheme } from "./musicSwitchFx";
import { trace } from "../../../../shared/core/trace";
import type { ViewActions, ViewHost } from "../../views/views";
import { buildTabHeader } from "../tabHeader";
import { MUSIC_HEADER_ON } from "./musicHeaderFlag";   // gamer 2026-11-27: false = no header strip in the player (user: "remove this header")
import { morphBegin, morphEnd, registerMorphParts } from "./musicMorph";
import "./musicLiner.css";
import "./musicShoulders.css";
import { attachCoverTilt } from "./coverTilt";   // flippy 2026-11-27: the cover tilts toward the cursor (coverTilt.ts, switch COVER_TILT_ON)
import { MUSIC_WAVE_ON, createMusicWave } from "./musicWave";   // flippy 2026-11-27 (Music upgrade phase 3): black base + album-colour wave; its css loads after the two above
import { paintSourceBadge } from "./musicBadge";   // mrsohaib 2026-11-27 (Music upgrade phase 1): cover badge = Spotify logo or the playing app's icon; AFTER the css imports so musicBadge.css loads last
import { getLyricNow, onLyricNow, replaySwap, LYRIC_SUB_IN_LYRICS_VIEW } from "./lyricNow";   // flippy 2026-11-27: the line being sung replaces the artist under the song name
import "./musicPaused.css";   // gamer 2026-11-27: paused = only the cover shows it (badge + darker cover), the rest stays bright; delete this line = the old whole-player dimming
import "./musicSweep.css";   // gamer 2026-11-27: Settings > "Lyrics in the player" = Sweep: a soft line moves through the word being sung (only with .lm-fill-sweep)
import "./musicHeader.css";   // flippy 2026-11-27: calmer Music header (arrow on the header row, more air); last, so it wins over musicLiner.css
import "./musicButtons.css";   // claude 2026-11-29 (MUSIC-ONE-UI): the small player's buttons in every stage (same circle + icon ratio), see the file

const LYRICS_BASE = "http://127.0.0.1:8765";
/** Resolves when no music morph is running on #island (musicMorph.ts keeps `.music-morph` on it while one plays), at most ~1 s. */
function morphIdle(): Promise<void> {
  return new Promise((resolve) => {
    const isl = document.getElementById("island");
    let n = 0;
    const tick = () => {
      if (!isl?.classList.contains("music-morph") || ++n > 60) resolve();
      else requestAnimationFrame(tick);
    };
    tick();
  });
}
/** Where (px from the top of the lyrics panel) the centre of the current line stays while the lyrics scroll. */
const LYR_ANCHOR_Y = 92;
/** Lines further than this from the current one all look the same (data-d is capped here). */
const DIST_CAP = 5;
/** Moving by at most this many lines only restyles the lines around the old and the new current line. */
const DIST_STEP = 6;
/** Cross-fade of the background gradient between two songs (CSS: .lm-bg transition 0.7 s) + a little. */
const FADE_MS = 800;
/** A word lights up this long before its sung start (its fade-in takes a moment): same value as the small pill (islandLyrics.ts). */
const LYR_WORD_LEAD_MS = 40;

interface LyricLine { t: number; text: string; words?: TimedWord[]; est?: TimedWord[] /* guessed timing, filled on first use (lyricsFill.estimateTimedWords) */ }
type LyricsView =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "offline" }
  | { kind: "instrumental" }
  | { kind: "synced"; lines: LyricLine[] }
  | { kind: "plain"; text: string };

// Only successful lookups are cached; "offline" is retried on the next open.
const lyricsCache = new Map<string, LyricsView>();

type Mode = "preview" | "loading" | "closed" | "idle" | "playing" | "paused";

/** Time-stamped lines from the backend, cleaned: numeric stamps only, in order. */
function cleanLines(raw: unknown): LyricLine[] {
  if (!Array.isArray(raw)) return [];
  const out: LyricLine[] = [];
  for (const l of raw) {
    const t = Number((l as LyricLine)?.t);
    if (!Number.isFinite(t)) continue;
    const text = decodeEntities(String((l as LyricLine).text ?? "")).trim();
    const words = usableWordTiming(cleanTimedWords((l as LyricLine).words), text);   // real word timing, when the service had it AND it is per word (else the guess is used)
    out.push({ t, text, ...(words ? { words } : {}) });
  }
  return out.sort((a, b) => a.t - b.t);
}

export function buildMusic(actions: Pick<ViewActions, "relayout">): ViewHost {
  // ── DOM ─────────────────────────────────────────────────────────────────────
  // Two background layers: a new song's gradient fades in on the idle one over the old one (opacity only).
  // Each background layer: the gradient itself + the cover melted into four drifting colour fields + a dark veil
  // (keeps white text readable). Only transform/opacity animate; the blur is baked into a tiny picture (coverBlur.ts).
  const bgLayer = () => h("div", { class: "lm-bg", "aria-hidden": "true" },
    h("i", { class: "lm-mesh a" }), h("i", { class: "lm-mesh b" }), h("i", { class: "lm-mesh c" }), h("i", { class: "lm-mesh d" }),
    h("i", { class: "lm-veil" }));
  const bgA = bgLayer();
  const bgB = bgLayer();
  let front = bgA;

  const img = h("img", { alt: "" }) as HTMLImageElement;
  img.draggable = false;
  img.decoding = "async";
  // Spotify badge: green circle + three black waves (official mark style).
  // Clicking the cover toggles Settings → Music player colours (album ↔ island theme).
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
  // Three wave arcs (black), matching the normal Spotify icon.
  const spWaves = document.createElementNS("http://www.w3.org/2000/svg", "path");
  spWaves.setAttribute("fill", "none");
  spWaves.setAttribute("stroke", "#000");
  spWaves.setAttribute("stroke-width", "2.2");
  spWaves.setAttribute("stroke-linecap", "round");
  spWaves.setAttribute("d", "M7.5 15.2c2.8-1.2 6.2-1.2 9.2.2M6.6 12.1c3.5-1.6 7.9-1.6 11.6.3M5.8 8.9c4.1-1.9 9.3-1.9 13.6.4");
  spIcon.append(spCircle, spWaves);
  const spBadge = h("span", { class: "lm-sp-badge", "aria-hidden": "true" }, spIcon);
  const art = h("button", {
    class: "lm-art",
    type: "button",
    title: "Toggle music colours (album / island theme)",
    "aria-label": "Toggle music colours between album cover and island theme",
  }, img, h("div", { class: "lm-ph" }, svg(ICONS.music, 30)), spBadge) as HTMLButtonElement;
  // A cover that fails to decode falls back to the placeholder.
  img.addEventListener("error", () => art.classList.remove("has-art"));
  if (readExtras().musicTheme === "island") art.classList.add("theme-island");

  const title = h("div", { class: "lm-title" });
  const artist = h("div", { class: "lm-artist" });
  // Small animated playback wave sits AFTER the title, never before it.
  const musicWave = h("div", { class: "lm-wave", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"));
  const titleLine = h("div", { class: "lm-titleline" }, title, musicWave);
  const text = h("div", { class: "lm-meta" }, titleLine, artist);

  // flippy 2026-11-27 (user: lyrics under the song name instead of the artist, big player too): the line being sung (lyricNow.ts) replaces the artist;
  // a song without lyrics keeps the artist. `baseArtist` = what render() would show without lyrics. With the lyrics panel open the panel shows the lines
  // already, so the artist stays there (LYRIC_SUB_IN_LYRICS_VIEW). Own small function: a new line every few seconds must not run the whole render().
  let baseArtist = "";
  let shownArtist = "";
  function paintArtist() {
    const m = el.dataset.mode;
    const lyric = (m === "playing" || m === "paused") && (!lyricsOn || LYRIC_SUB_IN_LYRICS_VIEW) ? getLyricNow() : "";
    const a = lyric || baseArtist;
    const key = (lyric ? "L" : "A") + a;
    if (key === shownArtist) return;
    shownArtist = key;
    artist.textContent = a;
    artist.title = a;
    artist.classList.toggle("lyric", !!lyric);
    if (lyric) replaySwap(artist);
  }
  onLyricNow(paintArtist);

  const cur = h("span");
  const dur = h("span");
  const fill = h("i");
  const bar = h("div", { class: "lm-bar", role: "slider", "aria-label": "Song position", tabindex: "0" }, fill);
  const progress = h("div", { class: "lm-progress" }, cur, bar, dur);

  // claude 2026-12-01 (LYRICS-BUTTON, user recording 2026-12-01_21-39-56.mp4: "change the lyrics icon to one that is clearly for lyrics, and its animation is not like the other icons"):
  // `mu-btn` = the same glass circle + hover as prev / play / next (musicButtons.css), and ICONS.lyrics is now a speech bubble with quote marks (a stroke icon, like shuffle). Was a bulleted list = looked like "queue".
  // claude 2026-12-01 (LYRICS-BTN-3, user video 2026-12-01_22-33-15.mp4: "give it exactly the same code as the other buttons"): lyrBtn is now built EXACTLY like prev / next (transport() below):
  // same classes (`lm-btn mu-btn mu-skip`, + `lyr` only for the show / hide + order rules), same size rules (no `side`), same icon size, same pointer handling (immediate, no rAF delay, no icon bounce).
  // Before: class `side` (38 / 32 px instead of 42 / 34), icon 18, press bounce on the svg, toggle delayed by 2 rAF. Restore = git history / docs/CHANGES.md (LYRICS-BTN-3).
  const lyrBtn = h(
    "button",
    { class: "lm-btn lyr mu-btn mu-skip", title: "Lyrics", "aria-label": "Lyrics", "aria-pressed": "false", type: "button" },
    svg(ICONS.lyrics, 20, { stroke: 1.9 }),
  ) as HTMLButtonElement;

  const transport = (label: string, path: string, size: number, action: "toggle" | "next" | "previous", extra = "") => {
    const b = h(
      "button",
      { class: `lm-btn ${extra}`.trim(), title: label, "aria-label": label, type: "button" },
      svg(path, size),
    ) as HTMLButtonElement;
    let pointerHandled = false;
    const activate = (event?: Event) => {
      event?.preventDefault();
      event?.stopPropagation();
      if (!b.disabled) void SpotifyFeed.control(action);
    };
    b.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      pointerHandled = true;
      activate(event);
      window.setTimeout(() => { pointerHandled = false; }, 450);
    }, { passive: false });
    b.addEventListener("click", (event) => {
      if (pointerHandled) { event.preventDefault(); event.stopPropagation(); return; }
      activate(event);
    });
    return b;
  };
  const shuffleBtn = h(
    "button",
    { class: "lm-btn shuffle mu-btn mu-skip", title: "Shuffle", "aria-label": "Shuffle", "aria-pressed": "false", type: "button" },
    svg(ICONS.shuffle, 17, { stroke: 2 }),
  ) as HTMLButtonElement;
  let shufflePointer = false;
  const activateShuffle = (event?: Event) => {
    event?.preventDefault(); event?.stopPropagation();
    shufflePointer = true;
    window.setTimeout(() => { shufflePointer = false; }, 450);
    if (shuffleBtn.disabled) return;
    // Quick press-and-bounce so the click always feels registered, even if the
    // player takes a moment to report the new shuffle state.
    shuffleBtn.style.willChange = "transform";   // SNAP-ALL: keep the layer after the bounce ends (no 1 device px re-snap of the icon)
    shuffleBtn.animate(
      [{ transform: "scale(1)" }, { transform: "scale(0.78)", offset: 0.3 }, { transform: "scale(1.12)", offset: 0.65 }, { transform: "scale(1)" }],
      { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
    void SpotifyFeed.control("shuffle");
  };
  shuffleBtn.addEventListener("pointerdown", (event) => activateShuffle(event), { passive:false });
  shuffleBtn.addEventListener("click", (event) => { if (shufflePointer) { event.preventDefault(); event.stopPropagation(); return; } activateShuffle(event); });
  // claude 2026-11-29 (MUSIC-ONE-UI): the SAME glyphs + classes as the small player's buttons (views/peek.ts round()): ICONS.prev / ICONS.next (was backFill / forwardFill), `mu-btn` look (tabs/music/musicButtons.css).
  const prevBtn = transport("Previous", ICONS.prev, 20, "previous", "mu-btn mu-skip");
  const toggleBtn = transport("Play / pause", ICONS.play, 23, "toggle", "main mu-btn mu-main");
  const nextBtn = transport("Next", ICONS.next, 20, "next", "mu-btn mu-skip");
  // Visual order (CSS `order`): Lyrics · Previous · Play · Next · Shuffle.
  // ── Spotify volume: a speaker button at the end of the row opens a small slider above it ──
  // Moves Spotify's own level in the Windows mixer (Rust: spotify/audio.rs). Spotify only has a mixer entry once it has
  // played sound, so before that the slider shows a hint instead of moving anything.
  let vol = 1;                       // 0..1, last known / chosen
  let volOpen = false;
  let volDragging = false;
  let volSendTimer: number | undefined;
  let volCloseTimer: number | undefined;
  let volHintTimer: number | undefined;
  const volBtn = h("button", { class: "lm-btn side vol", title: "Spotify volume", "aria-label": "Spotify volume", "aria-expanded": "false", type: "button" }) as HTMLButtonElement;
  const volRange = h("input", { class: "lm-vol-range", type: "range", min: "0", max: "100", step: "1", "aria-label": "Spotify volume" }) as HTMLInputElement;
  const volPct = h("span", { class: "lm-vol-pct" });
  const volPop = h("div", { class: "lm-vol-pop" }, volRange, volPct);
  const volWrap = h("div", { class: "lm-vol" }, volBtn, volPop);
  for (const ev of ["pointerdown", "mousedown"]) volWrap.addEventListener(ev, (e) => e.stopPropagation());

  const paintVol = () => {
    const pct = Math.round(vol * 100);
    volRange.value = String(pct);
    volRange.style.setProperty("--p", `${pct}%`);
    if (!volHintTimer) volPct.textContent = String(pct);
    volBtn.replaceChildren(svg(pct === 0 ? ICONS.volumeMute : ICONS.volumeWave, 20, { stroke: 1.8 }));
    volBtn.title = `Spotify volume: ${pct}%`;
    volBtn.setAttribute("aria-label", volBtn.title);
  };
  const refreshVol = async () => {
    if (volDragging) return;
    const v = await SpotifyFeed.volumeGet();
    if (v == null || volDragging) return;
    vol = v;
    paintVol();
  };
  const pushVol = () => {
    window.clearTimeout(volSendTimer);
    volSendTimer = window.setTimeout(() => {
      void SpotifyFeed.volumeSet(vol).then((ok) => {
        if (ok) return;
        volPct.textContent = "Play a song";           // Spotify has no mixer entry until it has made sound
        window.clearTimeout(volHintTimer);
        volHintTimer = window.setTimeout(() => { volHintTimer = undefined; paintVol(); }, 1800);
      });
    }, 40);
  };
  const volOutside = (e: Event) => { if (!volWrap.contains(e.target as Node)) setVolOpen(false); };
  function setVolOpen(on: boolean) {
    volOpen = on;
    volWrap.classList.toggle("open", on);
    volBtn.setAttribute("aria-expanded", String(on));
    window.clearTimeout(volCloseTimer);
    document.removeEventListener("pointerdown", volOutside, true);
    if (on) {
      document.addEventListener("pointerdown", volOutside, true);
      void refreshVol();
    }
  }
  const nudgeVol = (delta: number) => { vol = Math.max(0, Math.min(1, vol + delta)); paintVol(); pushVol(); };
  let volBeforeMute = 0.5;
  const toggleVolMute = () => {
    if (vol > 0) { volBeforeMute = vol; vol = 0; } else vol = volBeforeMute || 0.5;
    paintVol(); pushVol();
  };
  // Lyrics mode: the slider lives left of the album art (always visible), and the speaker mutes / unmutes. Otherwise the speaker sits at the right end of the cover / title row (under the shrink arrow, NOT in the controls row: a 6th button pushed Play off-centre) and the slider is a popover.
  const placeVol = (lyrics: boolean) => {
    setVolOpen(false);
    if (lyrics) artRow.append(volWrap); else left.append(volWrap);
  };
  volBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); if (volBtn.disabled) return; if (lyricsOn) toggleVolMute(); else setVolOpen(true); });   // claude 2026-11-29: click only OPENS (was a toggle): hovering already opens it, so a toggle would close it again; a tap outside / leaving closes it
  volRange.addEventListener("input", () => { vol = Number(volRange.value) / 100; paintVol(); pushVol(); });
  volRange.addEventListener("pointerdown", () => { volDragging = true; });
  // claude 2026-11-29 (user: "once you put the cursor on the sound icon it opens to adjust it and when you remove it it closes"): hover opens the slider popover, leaving closes it
  // after a SHORT grace (250 ms, was 1200 ms; it only has to bridge the 6 px gap between the speaker and the popover, coming back cancels it). Lyrics mode is unchanged (slider always visible).
  const volCloseSoon = () => { window.clearTimeout(volCloseTimer); volCloseTimer = window.setTimeout(() => setVolOpen(false), 250); };
  const volDragEnd = () => {
    if (!volDragging) return;
    volDragging = false;
    if (volOpen && !lyricsOn && !volWrap.matches(":hover")) volCloseSoon();   // the drag ended outside the popover: nothing else will fire pointerleave, so close now
  };
  volRange.addEventListener("pointerup", volDragEnd);
  volRange.addEventListener("pointercancel", volDragEnd);
  volRange.addEventListener("change", volDragEnd);
  volWrap.addEventListener("wheel", (e) => { e.preventDefault(); e.stopPropagation(); nudgeVol(e.deltaY < 0 ? 0.05 : -0.05); }, { passive: false });
  volWrap.addEventListener("pointerleave", () => { if (volOpen && !volDragging && !lyricsOn) volCloseSoon(); });
  volWrap.addEventListener("pointerenter", () => {
    window.clearTimeout(volCloseTimer);
    if (!lyricsOn && !volOpen && !volBtn.disabled) setVolOpen(true);
  });
  paintVol();

  const controls = h("div", { class: "lm-controls" }, shuffleBtn, prevBtn, toggleBtn, nextBtn, lyrBtn);

  const openBtn = h(
    "button",
    { class: "btn primary lm-open", type: "button", onclick: () => SpotifyFeed.launch() },
    h("span", { text: "Open Spotify" }),
  );

  // Lyrics panel: a synced column (moved with transform), a plain-text box, or a status message. CSS shows one.
  const track = h("div", { class: "lm-track" });
  const plainBox = h("div", { class: "lm-plain" });
  const msgBox = h("div", { class: "lm-msg" });
  const lyrics = h("div", { class: "lm-lyrics", title: "Lyrics from LRCLIB", "data-kind": "msg" }, track, plainBox, msgBox);
  const lyrClose = h("button", { class: "lm-close", type: "button", title: "Close lyrics", "aria-label": "Close lyrics" }, svg("M6 6l12 12M18 6 6 18", 14, { stroke: 2.2 })) as HTMLButtonElement;

  const artRow = h("div", { class: "lm-artrow" }, art);   // plain wrapper (display: contents) except in lyrics mode, where the volume slider sits beside the art
  const left = h("div", { class: "lm-left" }, artRow, text, progress, controls, volWrap, openBtn);
  const stage = h("div", { class: "lm-stage" }, left, lyrics, lyrClose);
  // Music is intentionally full-bleed. There is no inner .card surface in the DOM.
  const hdr = buildTabHeader("Music");   // shared Timer-style header strip (name left, battery + date + time right); hidden in lyrics mode, see musicLiner.css .lm-head
  hdr.el.classList.add("lm-head");
  // flippy 2026-11-27 (phase 3): the wave layer sits right after the two .lm-bg layers (css z-index 1, under the stage).
  const bgWave = createMusicWave(() => readExtras().musicTheme !== "island");
  const el = h("div", { class: "view music-view lm-view" }, bgA, bgB, bgWave.el, stage, ...(MUSIC_HEADER_ON ? [hdr.el] : []));   // gamer 2026-11-27: header only while MUSIC_HEADER_ON
  if (!MUSIC_HEADER_ON) el.classList.add("lm-headless");   // musicHeader.css: the stage gets the 30 px back
  el.style.setProperty("--lm-unsung", String(UNSUNG_ALPHA));
  // Music morph (musicMorph.ts): where the player's parts are, so the pill / the small player / the lyrics can slide into them.
  registerMorphParts("full", () => ({ art, title, sub: artist, wave: musicWave, prev: prevBtn, toggle: toggleBtn, next: nextBtn, shuffle: shuffleBtn, lyr: lyrBtn, progress, vol: volWrap }));
  attachCoverTilt(el, art);   // flippy 2026-11-27: cursor tilt + glare on the cover (only the picture inside `art` moves, so the morph above is not touched)

  // ── Flared top corners of the attached island ───────────────────────────────
  // The attached island's top corners flare outward into the screen edge. They sit outside #island-clip, so the moving
  // cover colours (clipped inside the island) never reached them and they wore the static album gradient: a flat patch
  // next to the moving background. While the tab is open, a strip on #island (CSS: musicShoulders.css, .lm-sh) holds a
  // mirror of the two background layers, shaped like the flares, so the corners show the same moving colours.
  const rigA = bgLayer();
  const rigB = bgLayer();
  const rigView = h("div", { class: "lm-view lm-rig" }, rigA, rigB);
  const shoulders = h("div", { class: "lm-sh", "aria-hidden": "true" }, rigView);
  let rigResize: ResizeObserver | null = null;
  let rigWatch: MutationObserver | null = null;
  let rigTimer: number | undefined;

  /** Copy the real layers' state (classes: on / top / lm-has-art / lm-fallback, and the --bg-* variables) onto the mirror. */
  function mirrorRig() {
    rigA.className = bgA.className;
    rigA.style.cssText = bgA.style.cssText;
    rigB.className = bgB.className;
    rigB.style.cssText = bgB.style.cssText;
    rigView.dataset.mode = el.dataset.mode ?? "";
    // The small "peek" card has no aurora layers of its own: there the strip steps aside and the normal corners (style.css) stay.
    shoulders.classList.toggle("peek", el.classList.contains("pk-is-peek"));
  }

  /** Give the mirror the real player's size and place inside #island (layout values, so the opening slide's transform is ignored). */
  function layoutRig() {
    const isl = shoulders.parentElement;
    if (!isl) return;
    const vw = el.offsetWidth;
    const vh = el.offsetHeight;
    if (vw < 2) return;
    let x = 0;
    let y = 0;
    let n: HTMLElement | null = el;
    while (n && n !== isl) {
      x += n.offsetLeft;
      y += n.offsetTop;
      n = n.offsetParent as HTMLElement | null;
    }
    if (n !== isl) { x = 0; y = 0; }
    const st = rigView.style;
    st.setProperty("--rx", `${x}px`);
    st.setProperty("--ry", `${y}px`);
    st.setProperty("--rw", `${vw}px`);
    st.setProperty("--rh", `${vh}px`);
  }

  /** Put the mirror's drifting fields on the same point of their loop as the real ones (both start together, this just guards against drift). */
  function syncRigClock() {
    const real = el.querySelectorAll(".lm-mesh");
    const copy = rigView.querySelectorAll(".lm-mesh");
    real.forEach((m, i) => {
      const a = m.getAnimations()[0];
      const b = copy[i]?.getAnimations()[0];
      if (!a || !b) return;
      if (a.playState === "running" && b.playState === "running" && a.startTime != null) b.startTime = a.startTime;
      else if (a.playState === "paused" && b.playState === "paused" && a.currentTime != null) b.currentTime = a.currentTime;
    });
  }

  function mountShoulders() {
    const isl = document.getElementById("island");
    if (!isl) return;
    if (shoulders.parentElement !== isl) isl.appendChild(shoulders);
    mirrorRig();
    layoutRig();
    if (!rigResize && typeof ResizeObserver === "function") rigResize = new ResizeObserver(() => layoutRig());
    rigResize?.observe(el);
    if (!rigWatch) rigWatch = new MutationObserver(() => mirrorRig());   // theme change, cross-fade end, play / pause
    const opts = { attributes: true, attributeFilter: ["class", "style", "data-mode"] };
    rigWatch.observe(bgA, opts);
    rigWatch.observe(bgB, opts);
    rigWatch.observe(el, opts);
    requestAnimationFrame(() => requestAnimationFrame(syncRigClock));
    window.clearInterval(rigTimer);
    rigTimer = window.setInterval(syncRigClock, 4000);
  }

  function unmountShoulders() {
    rigResize?.disconnect();
    rigWatch?.disconnect();
    window.clearInterval(rigTimer);
    rigTimer = undefined;
    shoulders.remove();
  }

  // ── Theme from the cover ────────────────────────────────────────────────────
  const THEME_VARS = ["--cv-rgb", "--cv-light-rgb", "--cv-dark-rgb", "--cv-hi-rgb", "--cv-bg-a", "--cv-bg-b", "--cv-glow-rgb", "--cv-glow-a"];
  let themed: CoverTheme | null = null;
  let themedArt: string | null = null;
  let themeToken = 0;
  let fadeTimer: number | undefined;

  function applyTheme(t: CoverTheme | null, art: string | null = null) {
    if (t === themed && art === themedArt) return;
    themed = t;
    themedArt = art;
    window.clearTimeout(fadeTimer);
    if (!t) {
      // No usable colour (or no cover): back to the island theme, gradient fades out.
      for (const k of THEME_VARS) el.style.removeProperty(k);
      el.classList.remove("lm-themed");
      tintIsland(null, null);
      // The island's own base (Frost: black top, glass bottom) is back at once, so the colour layers must go at once too:
      // their 0.7 s fade-out showed the album colour mixed with that base. The colour wipe (or nothing) covers the change.
      for (const l of [bgA, bgB]) { l.style.transition = "none"; l.classList.remove("on", "top", "lm-black"); }
      void bgA.offsetWidth;
      for (const l of [bgA, bgB]) l.style.transition = "";
      return;
    }
    for (const [k, v] of Object.entries(t.vars)) el.style.setProperty(k, v);
    el.classList.add("lm-themed");
    if (MUSIC_WAVE_ON) tintIsland("0, 0, 0", "0, 0, 0"); else tintIsland(t.bgA, t.bgB);   // phase 3: the island base is black like the card                           // the island's base wears the same gradient (no black edge while it opens)
    // Fade the new gradient in on the idle layer, on top of the old one; drop the old one once it is covered.
    const back = front === bgA ? bgB : bgA;
    back.style.setProperty("--bg-a", t.bgA);
    back.style.setProperty("--bg-b", t.bgB);
    back.style.setProperty("--bg-glow", t.glow);
    back.style.setProperty("--bg-glow-a", t.glowA);
    back.style.setProperty("--bg-glow-a2", t.glowA2);
    back.style.setProperty("--bg-art", art ? `url("${art}")` : "none");
    // Always show the moving layers; without a readable cover they fall back to colour blobs from the theme (CSS .lm-fallback).
    back.classList.add("lm-has-art");
    back.classList.toggle("lm-fallback", !art);
    trace("music", `aurora background: ${art ? "cover picture ready" : "cover unreadable -> theme-colour blobs"}`);
    for (const l of [bgA, bgB]) l.classList.toggle("lm-black", MUSIC_WAVE_ON);   // phase 3: pure black base (musicWave.css), the rig mirrors the class
    back.classList.add("on", "top");
    front.classList.remove("top");
    front = back;
    fadeTimer = window.setTimeout(() => (front === bgA ? bgB : bgA).classList.remove("on"), FADE_MS);
  }

  /** Called when the cover changes. Cached covers apply at once; a new one waits for ONE artColor() call. */
  let lastCover: string | null = null;
  /** Settings -> "Music player colours": "island" keeps the Music tab on the island theme and ignores the cover. */
  const followCover = () => readExtras().musicTheme !== "island";
  function updateTheme(url: string | null) {
    lastCover = url;
    const token = ++themeToken;
    if (!url || !followCover()) { bgWave.setCover(null); applyTheme(null); return; }
    bgWave.setCover(url);                              // phase 3: the wave takes the cover's colours (cached, no new fade for the same cover)
    const hit = cachedTheme(url);
    const hitArt = cachedSoft(url);
    if (hit !== undefined && hitArt !== undefined) { applyTheme(hit, hitArt); return; }
    // Until the colour (and the soft picture) are known the previous song's theme stays: no flash back to the default.
    void Promise.all([themeForCover(url), softCover(url)]).then(([t, a]) => { if (token === themeToken) applyTheme(t, a); });
  }

  // Re-apply when Settings or another music surface (peek / compact) changes the theme.
  const refreshThemeUi = () => {
    art.classList.toggle("theme-island", readExtras().musicTheme === "island");
    art.title = readExtras().musicTheme === "island"
      ? "Using island theme — click for album colours"
      : "Using album colours — click for island theme";
    updateTheme(lastCover);
  };
  window.addEventListener("storage", (e) => {
    if (e.key === EXTRAS_KEY) refreshThemeUi();
  });
  window.addEventListener("lyra:music-theme", () => refreshThemeUi());

  art.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    switchMusicTheme(art, lastCover, () => {
      const next = readExtras().musicTheme === "island" ? "music" : "island";
      writeExtras({ musicTheme: next });
      window.dispatchEvent(new CustomEvent("lyra:music-theme", { detail: next }));
      refreshThemeUi();
    });
  });

  // ── Rendering ───────────────────────────────────────────────────────────────
  bar.addEventListener("click", (event: MouseEvent) => {
    const rect = bar.getBoundingClientRect();
    const total = SpotifyFeed.state?.durationMs;
    if (!rect.width || !total || !Number.isFinite(total)) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    SpotifyFeed.seek(fraction * total);
  });
  bar.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.shiftKey ? 0.1 : 0.05;
    const state = SpotifyFeed.state;
    const total = state?.durationMs;
    const pos = state ? currentPosition(state, SpotifyFeed.receivedAt, performance.now()) : null;
    if (!total || pos == null) return;
    const next = Math.max(0, Math.min(total, pos + (event.key === "ArrowRight" ? step : -step) * total));
    SpotifyFeed.seek(next);
  });

  let shownArt: string | null = null;
  let lastTrack = "";
  let active = false;
  let unsubscribe: (() => void) | null = null;
  let unsubscribeVisibility: (() => void) | null = null;
  let ticker: number | undefined;

  // ── Lyrics ──────────────────────────────────────────────────────────────────
  let lyricsOn = false;
  let lyricsTrack = ""; // trackKey the panel currently shows / is loading
  let lyricsView: LyricsView = { kind: "loading" };

  // Synced state: one element per line (built once per song), the line being sung, and its words.
  let lineEls: HTMLElement[] = [];
  let lineWords: (HTMLElement[] | null)[] = [];   // spans of a line, built the first time it is the current one
  let curIdx = -2;                                 // -2 nothing painted yet, -1 before the first line
  let curSpans: WordSpan[] = [];
  let curWordEls: HTMLElement[] = [];
  let fillWhole = -1;                              // how many words of the current line are lit
  // gamer 2026-11-27 (user: Settings option for HOW a word lights up): "word" = the whole word turns bright at once (as before), "sweep" = a soft line moves through the
  // word from its left to its right while it is sung (NOT letter by letter). Settings > Live > Now Playing > "Lyrics in the player" (extras key `lyricFill`).
  let fillStyle: "word" | "sweep" = readExtras().lyricFill === "sweep" ? "sweep" : "word";
  let sweepIdx = -1;                               // the word the sweep is in right now (sweep style only)
  el.classList.toggle("lm-fill-sweep", fillStyle === "sweep");
  function applyFillStyle() {
    const next = readExtras().lyricFill === "sweep" ? "sweep" : "word";
    if (next === fillStyle) return;
    fillStyle = next;
    el.classList.toggle("lm-fill-sweep", next === "sweep");
    for (const w of curWordEls) { w.classList.remove("done", "sweep"); w.style.removeProperty("--p"); }   // repaint the line in the new style on the next frame
    fillWhole = -1;
    sweepIdx = -1;
  }
  window.addEventListener("storage", (e) => { if (e.key === EXTRAS_KEY) applyFillStyle(); });   // the Settings window changed it

  // Settings > Live > Now Playing > "Word-by-word for every song" (extras key `lyricEstimate`): when it changes, the lines are painted again
  // (paintLyrics rebuilds them and syncs the current one), so guessed word-by-word turns on or off at once. Real word timing is never affected.
  let estimateOn = lyricEstimateOn(true);
  function applyEstimate() {
    const next = lyricEstimateOn(true);
    if (next === estimateOn) return;
    estimateOn = next;
    paintLyrics();
  }
  window.addEventListener("storage", (e) => { if (e.key === EXTRAS_KEY) applyEstimate(); });

  function setKind(kind: "synced" | "plain" | "msg") {
    lyrics.dataset.kind = kind;
  }

  function resetSynced() {
    track.replaceChildren();
    track.style.transform = "";
    lineEls = [];
    lineWords = [];
    curIdx = -2;
    curSpans = [];
    curWordEls = [];
    fillWhole = -1;
    sweepIdx = -1;
  }

  function paintLyrics() {
    resetSynced();
    plainBox.textContent = "";
    msgBox.textContent = "";
    lyrics.scrollTop = 0;
    const v = lyricsView;
    if (v.kind === "synced") {
      setKind("synced");
      const frag = document.createDocumentFragment();
      for (const line of v.lines) {
        const d = h("div", { class: "lm-line", text: line.text || "\u266a" });
        // Click a line to seek the player to that lyric's timestamp.
        d.title = "Jump to this line";
        d.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!Number.isFinite(line.t)) return;
          SpotifyFeed.seek(line.t);
        });
        lineEls.push(d);
        lineWords.push(null);
        frag.append(d);
      }
      track.append(frag);
      syncLyricsLine(true);
    } else if (v.kind === "plain") {
      setKind("plain");
      plainBox.textContent = v.text;
    } else {
      setKind("msg");
      msgBox.textContent =
        v.kind === "loading" ? "Finding lyrics…"
        : v.kind === "instrumental" ? "Instrumental ♪"
        : v.kind === "offline" ? "Couldn't reach the lyrics service"
        : "No lyrics found for this song";
    }
    syncLoop();
  }

  /** Lines get a distance from the current one (data-d); CSS turns it into opacity + scale. */
  function setDistances(idx: number, prev: number) {
    const n = lineEls.length;
    let from = 0;
    let to = n - 1;
    if (prev >= -1 && Math.abs(idx - prev) <= DIST_STEP) {
      from = Math.max(0, Math.min(idx, prev) - DIST_CAP - 1);
      to = Math.min(n - 1, Math.max(idx, prev) + DIST_CAP + 1);
    }
    for (let i = from; i <= to; i++) {
      const v = String(Math.min(DIST_CAP, Math.abs(i - idx)));
      if (lineEls[i].dataset.d !== v) lineEls[i].dataset.d = v;
    }
  }

  /**
   * Makes line `idx` the current one.
   *  - The service gave REAL word timing for this line (NetEase "YRC"): the line is split into one span per timed word
   *    and fills word by word, exactly when each word is sung.
   *  - No word timing: the words are GUESSED (Riff-style weights, `estimateTimedWords` in lyricsFill.ts) so every song goes
   *    word by word; real timing always wins. With `LYRIC_ESTIMATE_ON = false` such a line is just the bright one (line by line).
   */
  function activateLine(lines: LyricLine[], idx: number) {
    if (curIdx >= 0) lineEls[curIdx]?.classList.remove("cur");
    curIdx = idx;
    curSpans = [];
    curWordEls = [];
    fillWhole = -1;
    sweepIdx = -1;
    if (idx < 0) return;
    const lineEl = lineEls[idx];
    let timed = lines[idx].words ?? null;   // real word timing always wins
    if (!timed && lyricEstimateOn()) {      // else the cached guess, else a new one (only while the Settings switch is on)
      timed = lines[idx].est ?? estimateTimedWords(lines[idx].text, lines[idx].t, lines[idx + 1]?.t ?? null);
      if (timed) lines[idx].est = timed;
    }
    if (!timed) {                                 // nothing to split (a ♪ line) or estimate off: line by line
      lineEl.classList.add("cur");
      return;
    }
    let words = lineWords[idx];
    if (!words) {
      lineEl.textContent = "";
      // One span per timed word (a word can be one syllable); its own trailing space stays as plain text.
      words = timed.map((tw) => {
        const body = tw.text.replace(/\s+$/, "");
        const sp = h("span", { class: "lm-w", text: body });
        lineEl.append(sp);
        if (body.length !== tw.text.length) lineEl.append(" ");
        return sp;
      });
      lineWords[idx] = words;
    } else {
      for (const w of words) { w.classList.remove("done", "sweep"); w.style.removeProperty("--p"); }
    }
    curWordEls = words;
    curSpans = timedSpans(timed);
    lineEl.classList.add("cur");
  }

  /** Moves the column so the line's centre sits at LYR_ANCHOR_Y. One layout read per LINE change, none per frame. */
  function scrollToLine(idx: number, snap: boolean) {
    const target = lineEls[Math.max(0, idx)];
    if (!target) return;
    const y = target.offsetTop + target.offsetHeight / 2 - LYR_ANCHOR_Y;
    if (snap) track.classList.add("snap");
    track.style.transform = `translate3d(0, ${-Math.round(y)}px, 0)`;
    if (snap) requestAnimationFrame(() => requestAnimationFrame(() => track.classList.remove("snap")));
  }

  /** Word by word, like the small pill: a word lights up WHOLE the moment it is sung (no letter-by-letter fill), from the
   *  service's real word timing (nothing when the line has none). Writes only when the number of lit words changes. */
  function paintFill(pos: number) {
    if (curIdx < 0 || !curWordEls.length) return;
    if (fillStyle === "sweep") {
      // Sweep: words already sung = solid (.done); the word being sung = a soft edge moving left to right (--p 0..1, written on that ONE word per frame).
      let doneN = 0;
      while (doneN < curSpans.length && curSpans[doneN].end <= pos) doneN++;
      const now = doneN < curSpans.length && pos >= curSpans[doneN].start ? doneN : -1;
      if (doneN !== fillWhole) {
        for (let i = 0; i < curWordEls.length; i++) curWordEls[i].classList.toggle("done", i < doneN);
        fillWhole = doneN;
      }
      if (now !== sweepIdx) {
        if (sweepIdx >= 0) { curWordEls[sweepIdx]?.classList.remove("sweep"); curWordEls[sweepIdx]?.style.removeProperty("--p"); }
        if (now >= 0) curWordEls[now]?.classList.add("sweep");
        sweepIdx = now;
      }
      if (now >= 0) {
        const sp = curSpans[now];
        curWordEls[now].style.setProperty("--p", Math.min(1, Math.max(0, (pos - sp.start) / Math.max(1, sp.end - sp.start))).toFixed(3));
      }
      return;
    }
    let n = 0;
    while (n < curSpans.length && curSpans[n].start <= pos + LYR_WORD_LEAD_MS) n++;
    if (n === fillWhole) return;
    for (let i = 0; i < curWordEls.length; i++) curWordEls[i].classList.toggle("done", i < n);
    fillWhole = n;
  }

  function currentPos(): number | null {
    const s = SpotifyFeed.state;
    return s ? currentPosition(s, SpotifyFeed.receivedAt, performance.now()) : null;
  }

  function syncLyricsLine(force = false) {
    if (!lyricsOn || lyricsView.kind !== "synced" || el.classList.contains("lm-lyrics-wait")) return;
    const pos = currentPos();
    const lines = lyricsView.lines;
    if (pos == null) {
      // The player reports no position: nothing to follow, but the lines must still be readable (first lines, top).
      if (curIdx === -2) { activateLine(lines, -1); setDistances(-1, -2); scrollToLine(-1, true); }
      return;
    }
    const idx = lineIndexAt(lines, pos);
    if (force || idx !== curIdx) {
      const prev = curIdx;
      const first = prev === -2;
      activateLine(lines, idx);
      setDistances(idx, prev);
      scrollToLine(idx, force || first);
    }
    paintFill(pos);
  }

  // The fill needs a steady clock; nothing else does. It runs ONLY while the lyrics are visible and the song plays.
  let raf = 0;
  function wantLoop(): boolean {
    return active && lyricsOn && lyricsView.kind === "synced" && SpotifyFeed.state?.status === "playing" && isReallyVisible();
  }
  let lastLyricsSync = 0;
  function loop(ts?: number) {
    raf = 0;
    if (!wantLoop()) return;
    // Eco: ~20 fps is enough for lyric highlighting; Normal keeps display rate.
    if (isEco() && ts !== undefined && ts - lastLyricsSync < 48) {
      raf = requestAnimationFrame(loop);
      return;
    }
    if (ts !== undefined) lastLyricsSync = ts;
    syncLyricsLine();
    raf = requestAnimationFrame(loop);
  }
  function syncLoop() {
    if (wantLoop()) {
      if (!raf) raf = requestAnimationFrame(loop);
    } else if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  let lyricsRetry: number | undefined;
  /** `attempt` > 0: the engine said word timing was still coming; ask again quietly (no "loading", no cache read). */
  async function loadLyrics(attempt = 0) {
    const s = SpotifyFeed.state;
    const key = s?.trackKey ?? "";
    if (!s || !key || !s.title) return;
    if (el.classList.contains("lm-lyrics-wait")) return;   // LYRICS-BTN-7: the opening morph is running; setLyrics() calls us again when it ends
    if (attempt === 0) window.clearTimeout(lyricsRetry);
    lyricsTrack = key;
    const req = lyricsRequest(s);                          // null = this session gets no lyrics (no artist, a YouTube video ...): no lookup, no message
    if (!req) { lyricsView = { kind: "none" }; paintLyrics(); return; }
    if (attempt === 0) {
      const cached = lyricsCache.get(key);
      if (cached) {
        lyricsView = cached;
        paintLyrics();
        return;
      }
      lyricsView = { kind: "loading" };
      paintLyrics();
    }
    const q = new URLSearchParams({ ...req });             // title / artist cleaned for non-Spotify players (lyricsGate.ts), Spotify as reported
    let view: LyricsView;
    let pending = false;                                   // line-by-line for now; word timing is still being fetched
    try {
      const r = await fetch(`${LYRICS_BASE}/lyrics?${q}`);
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      pending = d.words_pending === true;
      if (d.error) view = { kind: "offline" };
      else if (!d.found) view = { kind: "none" };
      else if (d.instrumental) view = { kind: "instrumental" };
      else {
        const lines = cleanLines(d.synced);
        const plain = decodeEntities(String(d.plain || "")).trim();
        if (lines.length) view = { kind: "synced", lines };
        else if (plain) view = { kind: "plain", text: plain };
        else view = { kind: "none" };
      }
    } catch {
      view = { kind: "offline" };
    }
    if (pending && view.kind === "none") view = { kind: "loading" };      // nothing yet, but a word-timed source may still turn it up
    if (view.kind !== "offline" && !pending) lyricsCache.set(key, view);
    if (lyricsTrack !== key) return; // the song changed while we were fetching
    if (pending) {                                         // no cap: ask every 7 s for as long as the engine's word search runs (it has no time limit); stops when the song changes or the lyrics close
      window.clearTimeout(lyricsRetry);
      lyricsRetry = window.setTimeout(() => { if (lyricsOn && lyricsTrack === key) void loadLyrics(attempt + 1); }, 7000);
    }
    if (attempt > 0 && pending) return;                    // nothing new yet: do not repaint (no jump)
    await morphIdle();                                     // claude 2026-12-01 (LYRICS-BTN-4, "sometimes smooth, sometimes jumps"): building every line takes one long main-thread task; the island's size spring runs on the main thread, so a fetch that finished MID-morph froze the shell while the buttons (compositor) kept moving. Wait for the morph to end.
    if (lyricsTrack !== key) return;
    lyricsView = view;
    paintLyrics();
  }

  let animTimer: number | undefined;
  function playToggleAnimation(on: boolean, morphed = false) {
    // (no bounce on the lyrics button any more: it behaves exactly like prev / next, LYRICS-BTN-3)
    // Panel: lyrics rise in when opening; the player rises back in when closing (not when its parts already slide back by themselves, see musicMorph.ts).
    if (morphed && !on) return;
    const cls = on ? "lm-anim-in" : "lm-anim-out";
    el.classList.remove("lm-anim-in", "lm-anim-out");
    void el.offsetWidth; // restart the CSS animations
    el.classList.add(cls);
    window.clearTimeout(animTimer);
    animTimer = window.setTimeout(() => el.classList.remove(cls), 600);
  }

  /** `relayout`: the island is open on this tab, so it must grow / shrink for the lyrics layout. */
  function setLyrics(on: boolean, animate = false, relayout = false) {
    // Music morph (musicMorph.ts): cover, name, wave, progress line and buttons slide to their places in the other layout instead of jumping.
    const morph = animate && on !== lyricsOn && State.mode === "expanded" && !State.peek;
    if (morph) morphBegin("full");
    if (animate && on !== lyricsOn && !(morph && on)) playToggleAnimation(on, morph);   // LYRICS-BTN-5: opening WITH a morph starts the panel's rise-in after the morph (below)
    const changed = on !== lyricsOn;
    // claude 2026-12-01 (LYRICS-BTN-7, user: "it only jumps when the lyrics are loaded"): the lines of the last open STAY in the DOM (`.lm-track`, display:none only hides the panel), so
    // opening with `lm-lyrics-on` made the browser lay out + paint the whole old column in the FIRST morph frame = one long task that froze the island's JS spring while the buttons
    // (compositor) kept moving. While the opening morph runs the panel is `content-visibility: hidden` (musicLiner.css), nothing inside it is laid out or painted; removed below.
    if (morph && on && changed) el.classList.add("lm-lyrics-wait");
    lyricsOn = on;
    State.lyricsOpen = on;
    el.classList.toggle("lm-lyrics-on", on);
    paintArtist();   // flippy: lyrics panel open = the artist under the name again (the panel shows the lines), closed = the line being sung
    placeVol(on);
    lyrBtn.classList.toggle("on", on);
    lyrBtn.setAttribute("aria-pressed", String(on));
    lyrBtn.title = on ? "Hide lyrics" : "Lyrics";
    if (changed && relayout && State.mode === "expanded") actions.relayout(!on);
    if (morph) morphEnd(undefined, "full", on);
    if (on) {
      // claude 2026-12-01 (LYRICS-BTN-5, plan step 1): while the buttons + the shell morph NOTHING else may touch the main thread (building every lyric line, the panel's rise-in, the scroll layout reads
      // = one long task that stalls the island's JS spring while the compositor buttons keep moving = the sometimes-jump). Opening with a morph: wait until it ends, then rise-in + build the lyrics.
      if (morph) void morphIdle().then(() => { el.classList.remove("lm-lyrics-wait"); if (!lyricsOn) return; playToggleAnimation(true, true); void loadLyrics(); });
      else void loadLyrics();
    } else { el.classList.remove("lm-lyrics-wait"); syncLoop(); }
  }

  function toggleLyrics() {
    setLyrics(!lyricsOn, true, true);
  }

  // Same handling as prev / next (transport()): the press acts at once, the click that follows a handled press is swallowed.
  let lyricsPointer = false;
  const activateLyrics = (event?: Event) => {
    event?.preventDefault();
    event?.stopPropagation();
    toggleLyrics();
  };
  lyrBtn.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    lyricsPointer = true;
    activateLyrics(event);
    window.setTimeout(() => { lyricsPointer = false; }, 450);
  }, { passive: false });
  lyrBtn.addEventListener("click", (event) => {
    if (lyricsPointer) { event.preventDefault(); event.stopPropagation(); return; }
    activateLyrics(event);
  });

  let lyricsClosePointer = false;
  const closeLyrics = (event?: Event) => {
    event?.preventDefault();
    event?.stopPropagation();
    (event as Event | undefined)?.stopImmediatePropagation?.();
    lyricsClosePointer = true;
    window.setTimeout(() => { lyricsClosePointer = false; }, 450);
    setLyrics(false, true, true);
  };
  // Capture the close interaction before any island drag/window handler can consume it.
  const onClosePointer = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    try { (event.currentTarget as HTMLElement).setPointerCapture?.((event as PointerEvent).pointerId); } catch {}
    closeLyrics(event);
  };
  lyrClose.addEventListener("pointerdown", onClosePointer, { passive: false, capture: true });
  lyrClose.addEventListener("mousedown", onClosePointer, { passive: false, capture: true });
  lyrClose.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (!lyricsClosePointer) closeLyrics(event);
  }, true);

  function mode(): Mode {
    // The website / Settings preview has no Tauri, but while it plays its made-up song (preview.ts feeds SpotifyFeed) the tab is the real player.
    if (!IS_TAURI && !(inIslandPreview() && SpotifyFeed.state?.running)) return "preview";
    const s = SpotifyFeed.state;
    if (!s) return "loading";
    return s.running ? s.status : "closed";
  }

  let shownCur = "";
  let shownDur = "";
  function renderProgress() {
    const s = SpotifyFeed.state;
    const pos = s ? currentPosition(s, SpotifyFeed.receivedAt, performance.now()) : null;
    const total = s?.durationMs ?? null;
    progress.classList.toggle("none", pos == null || total == null);
    let c = "";
    let d = "";
    if (pos == null || total == null) {
      // Nothing to measure: don't leave the previous song's time behind.
      fill.style.transform = "scaleX(0)";
    } else {
      fill.style.transform = `scaleX(${progressFraction(pos, total)})`;
      c = formatTime(pos);
      d = `-${formatTime(Math.max(0, total - pos))}`;   // time remaining ("-3:15"), like the Apple players
    }
    if (c !== shownCur) { shownCur = c; cur.textContent = c; }
    if (d !== shownDur) { shownDur = d; dur.textContent = d; }
  }

  function render() {
    const s = SpotifyFeed.state;
    const m = mode();
    el.dataset.mode = m;
    bgWave.setPlaying(m === "playing");                 // phase 3: paused = the wave stands still

    // Title / artist lines — never a made-up track.
    let t = "Spotify";
    let a = "";
    if (m === "preview") a = "Works inside the Lyra app";
    else if (m === "loading") a = "Looking for Spotify…";
    else if (m === "closed") {
      t = "Spotify isn't running";
      a = "Open it to control your music here";
    } else if (s) ({ title: t, artist: a } = labels(s));
    if (title.textContent !== t) { title.textContent = t; title.title = t; }
    baseArtist = a; paintArtist();   // flippy: the artist, or the line being sung when the song has lyrics (see paintArtist)

    const track = s?.trackKey ?? "";
    if (track !== lastTrack) {
      if (lastTrack !== "" && track !== "") {
        // Apple Music-style track change: artwork pops in, the title slides up and settles (opacity + transform only).
        const spring = "cubic-bezier(.34,1.56,.64,1)";
        art.style.willChange = "transform, scale, translate";   // SNAP-ALL: keep the layer after the pop ends (no 1 device px re-snap of the cover)
        text.style.willChange = "transform, scale, translate";
        art.animate([{ scale: "0.84", opacity: 0.35 }, { scale: "1", opacity: 1 }], { duration: 560, easing: spring });
        text.animate([{ opacity: 0, translate: "0 10px" }, { opacity: 1, translate: "0 0" }], { duration: 480, easing: "cubic-bezier(.22,1,.36,1)" });
      }
      lastTrack = track;
      if (lyricsOn) void loadLyrics();
    }

    // The lyrics button only makes sense while a song is loaded.
    const hasSong = m === "playing" || m === "paused";
    if (!hasSong && lyricsOn) setLyrics(false, false, true);
    // flippy (Music upgrade phase 2): a session that gets no lyrics (a YouTube video, no artist...) has no lyrics button and never shows "No lyrics found".
    const noLyricsHere = hasSong && !wantsLyrics(s);
    // claude 2026-12-06 (MUSIC-HIDE-BTNS): a plain browser / video session (YouTube, any website: not a music player) has no lyrics button and no shuffle button, like prev / next. Restore = delete `plainMedia`.
    const plainMedia = hasSong && isBrowserMedia(s);
    lyrBtn.style.visibility = noLyricsHere || plainMedia ? "hidden" : "";
    if ((noLyricsHere || plainMedia) && lyricsOn) setLyrics(false, false, true);

    // Cover: only touch the <img> when the picture actually changed. The theme follows the cover.
    const wanted = m === "closed" || m === "loading" || m === "preview" ? null : SpotifyFeed.art;
    if (wanted !== shownArt) {
      shownArt = wanted;
      if (wanted) {
        img.src = wanted;
        art.classList.add("has-art");
      } else {
        img.removeAttribute("src");
        art.classList.remove("has-art");
      }
      updateTheme(wanted);
    }
    paintSourceBadge(spBadge, s?.source ?? "", s?.title ?? "", !!shownArt);   // mrsohaib: Spotify logo / the playing app's icon / none (data-sb), see musicBadge.ts

    // Transport
    prevBtn.disabled = !s?.canPrev;
    nextBtn.disabled = !s?.canNext;
    toggleBtn.disabled = !s?.canToggle;
    // Fatiha (Music upgrade phase 1, step 4): with a song loaded, hide (visibility, the row keeps its shape) what the media session cannot do
    // (a browser video may have no "previous" / "next"); never fake a button. No song = the usual dimmed buttons.
    prevBtn.style.visibility = hasSong && !s?.canPrev ? "hidden" : "";
    nextBtn.style.visibility = hasSong && !s?.canNext ? "hidden" : "";
    toggleBtn.style.visibility = hasSong && !s?.canToggle ? "hidden" : "";
    const playing = s?.status === "playing";
    musicWave.classList.toggle("paused", !playing);
    toggleBtn.replaceChildren(svg(playing ? ICONS.pause : ICONS.play, 20));
    const verb = playing ? "Pause" : "Play";
    toggleBtn.title = verb;
    toggleBtn.setAttribute("aria-label", verb);

    // Shuffle: lit while on. If the player reports nothing about shuffle, the button
    // is dimmed (it still tries when clicked, and lights up if the player answers).
    const shuffleOn = s?.shuffle === true;
    const shuffleKnown = s?.shuffle != null || s?.canShuffle === true;
    shuffleBtn.disabled = !hasSong;
    shuffleBtn.style.visibility = plainMedia ? "hidden" : "";
    shuffleBtn.classList.toggle("on", shuffleOn);
    shuffleBtn.classList.toggle("unsupported", hasSong && !shuffleKnown);
    shuffleBtn.setAttribute("aria-pressed", String(shuffleOn));
    const shuffleLabel = shuffleOn
      ? "Shuffle: on"
      : hasSong && !shuffleKnown
        ? "Shuffle (this player doesn't report its shuffle state)"
        : "Shuffle: off";
    shuffleBtn.title = shuffleLabel;
    shuffleBtn.setAttribute("aria-label", shuffleLabel);
    volBtn.disabled = !hasSong;                     // nothing playing: nothing to turn down
    if (!hasSong && volOpen) setVolOpen(false);

    renderProgress();
    // A new position report (seek, pause, track change) re-aims the lyrics at once, even while paused.
    syncLyricsLine();
    syncLoop();
  }

  // ── Lifecycle: only talk to Rust while the tab is really on screen ──────────
  return {
    el,
    sync: render,
    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      if (MUSIC_HEADER_ON) hdr.active(on);   // no header = no clock / battery timers to run
      bgWave.setActive(on);                              // phase 3: the wave only runs while the Music tab is on screen
      if (on) {
        unsubscribe = SpotifyFeed.subscribe(render);
        unsubscribeVisibility = onVisibilityChange(() => syncLoop());
        void refreshVol();                            // pick up the level Spotify already has (the mixer or the app may have moved it)
        // Spotify reports on change only, so the bar is advanced locally (the lyric fill has its own rAF loop).
        // Eco Mode: 500 ms is still smooth enough for a progress bar; Normal stays at 250 ms.
        ticker = window.setInterval(() => {
          if (SpotifyFeed.state?.status === "playing" && isReallyVisible()) renderProgress();
        }, isEco() ? 500 : 250);
        render();
      } else {
        unsubscribe?.();
        unsubscribe = null;
        unsubscribeVisibility?.();
        unsubscribeVisibility = null;
        setVolOpen(false);
        window.clearInterval(ticker);
        ticker = undefined;
        syncLoop();                                   // stops the fill loop
        if (lyricsOn) setLyrics(false);               // always reopen on the normal controls (the island is closing / leaving the tab: it sizes itself)
        window.clearTimeout(fadeTimer);
      }
      if (on) mountShoulders(); else unmountShoulders();
      void SpotifyFeed.setActive(on);
    },
  };
}
