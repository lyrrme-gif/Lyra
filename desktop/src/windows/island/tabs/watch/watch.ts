// Watch tab: a YouTube video playing inside the island, with an "Open in YouTube" button.
//
// ONLY YouTube's official embedded player is used (the IFrame Player API, from youtube-nocookie.com). Nothing here
// downloads or extracts a stream, scrapes, blocks ads or hides YouTube's branding. The card is just the video (the same
// size as the Music player with its lyrics open); YouTube's own controls appear on it when the mouse is over it. YouTube's
// own logo inside the player is the way to YouTube: the Tauri shell catches its "new window" request and sends the island
// the event "yt-open-external" (src-tauri/src/lib.rs), and the island opens the video in the browser and collapses at once.
// Island buttons (close, full size) sit in the empty side next to the 16:9 video. "Full size" makes the card exactly 16:9
// so the video fills it edge to edge (no black, nothing cropped); the buttons then float at the right edge, in the middle,
// where YouTube's player has no controls of its own. Ads, the logo and the video are YouTube's own.
//
// How it is wired
//   A video is picked on the Chat result deck (searchDeck.ts -> requestWatch) or by voice (the engine's "yt_watch"
//   event, see shared/lyra/client.ts). The setting Settings -> Island -> "YouTube videos" decides: "island" (default)
//   opens this tab, "direct" opens YouTube in the browser at once.
//   The player does NOT sit directly in the island's page: the island is served from tauri.localhost, and YouTube
//   answers "error 153" to embeds that come without a normal http(s) referrer. So the island frames a tiny page of the
//   engine (GET /yt/embed on 127.0.0.1:8765, engine/bridge/api_yt.py) which embeds the player with a real origin.
//   The two talk with postMessage; the message list is documented in api_yt.py.
//
// Lifecycle: the iframe exists only while this tab is on screen (selected AND the island open) and the window is
// visible. Switching tab, closing, collapsing or hiding the window destroys it, so no sound can come from an
// invisible island. While a video is on screen (loading, playing or paused) the island does not auto-collapse (watchHoldsOpen).

import "./watch.css";
import { Bridge, onEvent } from "../../../../shared/core/bridge";
import { nowPlaying } from "../../../../shared/core/nowPlaying";
import { State } from "../../../../shared/core/state";
import { emitWatching } from "../../../../shared/mascot/dock";
import { ICONS } from "../../../../shared/views/icons";
import { h, svg } from "../../../../shared/views/dom";
import type { ViewActions, ViewHost } from "../../views/views";
import { inIslandPreview } from "../../../../shared/core/previewProtocol";
import { createDemoVideo, type DemoVideo } from "./previewVideo";   // website only: a made-up video stands in for the YouTube player (see mount)

// ── Sizes ─────────────────────────────────────────────────────────────────────────────────
// The same card as the Music player with the lyrics open (islandGeometry.ts: LYRICS_W x LYRICS_H, corner 36). The video is
// 16:9 and fills the card's height, so a slim black strip is left on each side: the island buttons live there.
export const WATCH_W = 580;
export const WATCH_H = 268;
export const WATCH_R = 36;
const WATCH_FULL_R = 28;
let full = false;                                // "full size": the card is exactly 16:9 and the video fills it

/** The Watch tab's island size. */
export function watchSize(): { w: number; h: number; r: number } {
  if (full) return { w: WATCH_W, h: Math.round((WATCH_W * 9) / 16), r: WATCH_FULL_R };
  return { w: WATCH_W, h: WATCH_H, r: WATCH_R };
}

// ── Links ─────────────────────────────────────────────────────────────────────────────────
const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const URL_RE = /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;

/** The 11-character video id of a YouTube watch / shorts / embed / youtu.be link, or null (channels, playlists, other sites). */
export function parseYouTubeId(url: string): string | null {
  const m = URL_RE.exec(url || "");
  return m ? m[1] : null;
}

/** youtube.com/watch?v=<id>&t=<seconds>s - built only from a validated id, never from a free-form string. */
export function youtubeWatchUrl(id: string, seconds = 0): string {
  const t = Math.max(0, Math.floor(seconds) || 0);
  return `https://www.youtube.com/watch?v=${id}` + (t > 0 ? `&t=${t}s` : "");
}

export interface WatchMeta { id: string; title?: string; channel?: string; thumbnail?: string; duration?: string }

// ── Requests (from the result deck / the voice event) ─────────────────────────────────────
type Controller = { isActive(): boolean; consume(): void; holdsOpen(): boolean };
let pending: WatchMeta | null = null;
let ctl: Controller | null = null;

/** Play this video in the Watch tab. The island opens the tab (island.ts listens for "lyra:watch-video"). */
export function requestWatch(meta: WatchMeta): void {
  if (!ID_RE.test(meta.id)) return;
  pending = meta;
  if (ctl?.isActive()) ctl.consume();            // already on the Watch tab: switch video in place
  window.dispatchEvent(new CustomEvent("lyra:watch-video"));
}

/**
 * A YouTube video was picked (result deck, key 1-4, or by voice). Applies Settings -> Island -> "YouTube videos":
 *   "island" (default) -> the Watch tab opens and this returns true;
 *   "direct"           -> returns false, and the caller opens it on YouTube in the browser as before.
 * A link that is not a single video (channel, playlist, search page) also returns false.
 */
export function pickVideo(url: string, meta: Omit<WatchMeta, "id"> = {}): boolean {
  const id = parseYouTubeId(url);
  if (!id || State.extras.youtubeMode === "direct") return false;
  requestWatch({ id, ...meta });
  return true;
}

/** True while a video is loading or playing: the island must not auto-collapse (see fsm.holdOpen). */
export function watchHoldsOpen(): boolean {
  return ctl ? ctl.holdsOpen() : false;
}

// ── The view ──────────────────────────────────────────────────────────────────────────────
const BASE = "http://127.0.0.1:8765";
type Phase = "idle" | "loading" | "playing" | "buffering" | "paused" | "ended" | "error";
type Msg = { title: string; sub?: string; retry?: boolean; open?: boolean; resume?: boolean; play?: boolean };

const fmt = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh > 0 ? `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${mm}:${String(ss).padStart(2, "0")}`;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Not in icons.ts (it has no fullscreen glyphs): the two corner-bracket icons, drawn with a stroke.
const ICON_EXPAND = "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5";
const ICON_SHRINK = "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5";

export function buildWatch(actions: ViewActions): ViewHost {
  let meta: WatchMeta | null = null;
  let frame: HTMLIFrameElement | null = null;
  let demo: DemoVideo | null = null;             // island preview (website) only: the made-up video that replaces the iframe
  let phase: Phase = "idle";
  let active = false;
  let cur = 0, dur = 0;
  let everPlayed = false;
  let loadTimer = 0, startTimer = 0;
  let lastError = "";                           // the last error code shown (so "back online" can retry an offline one)
  let pausedMusicKey = "";                      // set only when WE paused the music for this video

  // ── DOM ─────────────────────────────────────────────────────────────────────────────
  const poster = h("img", { class: "wv-poster dim", alt: "", referrerpolicy: "no-referrer" }) as HTMLImageElement;
  const msgBox = h("div", { class: "wv-msg", role: "status", "aria-live": "polite" });
  msgBox.hidden = true;
  const stage = h("div", { class: "wv-stage" }, poster, msgBox);
  // A short notice on the video ("X can't be played here, playing Y instead").
  const note = h("div", { class: "wv-note", role: "status", "aria-live": "polite" });
  note.hidden = true;
  stage.append(note);
  let tried: string[] = [];                      // ids already blocked for this pick (so skipping can never loop)
  // (no "picked" video any more: a blocked video is no longer replaced by another result)           // the video the user actually clicked (skipping may move on to others)

  // The island's one button (close), in the empty strip beside the video; shown while the mouse is over the card.
  const closeBtn = h("button", { class: "wv-fab", type: "button", "aria-label": "Close", title: "Close", onclick: () => closeWatch() }, svg(ICONS.xmark, 15));
  const fullBtn = h("button", { class: "wv-fab", type: "button", "aria-label": "Full size", title: "Full size", onclick: () => toggleFull() }, svg(ICON_EXPAND, 16, { stroke: 2 }));
  const side = h("div", { class: "wv-side" }, closeBtn, fullBtn);

  const root = h("div", { class: "watch-view", tabindex: "-1" }, h("div", { class: "wv-gap" }), stage, side);
  const el = h("div", { class: "view" }, root);

  // ── Talking to the player page ──────────────────────────────────────────────────────
  const send = (m: Record<string, unknown>): void => {
    if (demo) { demo.command(m); return; }
    try { frame?.contentWindow?.postMessage({ lyraYT: 1, ...m }, BASE); } catch { /* the frame is gone */ }
  };

  const clearTimers = (): void => { window.clearTimeout(loadTimer); window.clearTimeout(startTimer); };

  const destroyFrame = (): void => {
    clearTimers();
    if (demo) { demo.destroy(); demo = null; }
    if (!frame) return;
    const f = frame;
    frame = null;
    try { f.src = "about:blank"; } catch { /* nothing to do */ }   // makes sure the audio stops at once
    f.remove();
  };

  // ── Music: a video starting pauses Spotify (and only if it was really playing); closing resumes it ──
  const musicKey = (): string => `${nowPlaying.title}|${nowPlaying.artist}`;
  const pauseMusicForVideo = (): void => {
    if (pausedMusicKey || !nowPlaying.running || nowPlaying.status !== "playing") return;
    pausedMusicKey = musicKey();
    void Bridge.spotifyControl("toggle");        // the media session only has a toggle: we only use it when it is playing
  };
  const resumeMusicAfterVideo = (): void => {
    const key = pausedMusicKey;
    pausedMusicKey = "";
    // Only if it is still the same paused track: if the person pressed play / skipped meanwhile, leave it alone.
    if (key && nowPlaying.running && nowPlaying.status === "paused" && musicKey() === key) void Bridge.spotifyControl("toggle");
  };

  // ── Painting ─────────────────────────────────────────────────────────────────────────
  let lastWatching = false;
  const paint = (): void => {
    const playing = phase === "playing" || phase === "buffering";
    if (playing !== lastWatching) { lastWatching = playing; emitWatching(playing); }   // the Mochi's small "listening" mood
    poster.hidden = everPlayed && phase !== "idle" && phase !== "error";
    root.classList.toggle("full", full);
    fullBtn.replaceChildren(svg(full ? ICON_SHRINK : ICON_EXPAND, 16, { stroke: 2 }));
    const label = full ? "Back to the normal size" : "Full size";
    fullBtn.setAttribute("aria-label", label); fullBtn.title = label;
  };

  const showMsg = (m: Msg | null): void => {
    msgBox.replaceChildren();
    msgBox.className = "wv-msg";
    msgBox.hidden = !m;
    if (!m) return;
    msgBox.append(h("div", { class: "wv-msg-title", text: m.title }));
    if (m.sub) msgBox.append(h("div", { class: "wv-msg-sub", text: m.sub }));
    const row = h("div", { class: "wv-msg-row" });
    if (m.play) row.append(h("button", { class: "wv-pill", type: "button", onclick: () => send({ cmd: "play" }) }, svg(ICONS.play, 13), h("span", { text: "Play" })));
    if (m.resume) row.append(h("button", { class: "wv-pill", type: "button", onclick: () => resumeFromIdle() }, svg(ICONS.play, 13), h("span", { text: "Resume" })));
    if (m.retry) row.append(h("button", { class: "wv-pill", type: "button", onclick: () => retry() }, svg(ICONS.restart, 13, { stroke: 2 }), h("span", { text: "Try again" })));
    if (m.open) row.append(h("button", { class: "wv-pill", type: "button", onclick: () => openInYouTube() }, svg(ICONS.arrowUpRight, 13), h("span", { text: "Open in YouTube" })));
    if (row.childElementCount) msgBox.append(row);
  };

  const showLoading = (): void => {
    msgBox.replaceChildren(h("div", { class: "wv-spinrow" }, h("div", { class: "wv-spin" }), h("span", { text: "Loading…" })));
    msgBox.className = "wv-msg load";           // lighter veil: the thumbnail shows through while it loads
    msgBox.hidden = false;
  };

  const setPhase = (p: Phase): void => {
    phase = p;
    if (p === "loading") showLoading();
    else if (p === "playing" || p === "buffering" || p === "paused" || p === "ended") showMsg(null);
    paint();
  };

  // ── Errors (never a blank player) ───────────────────────────────────────────────────────
  const fail = (code: unknown): void => {
    destroyFrame();
    resumeMusicAfterVideo();
    const c = String(code);
    lastError = c;
    dur = 0;
    let m: Msg;
    if (c === "offline") m = { title: "You're offline", sub: "Check your internet connection, then try again.", retry: true, open: true };
    else if (c === "timeout") m = { title: "YouTube didn't respond", sub: "The player couldn't be reached. Try again, or open the video on YouTube.", retry: true, open: true };
    else if (c === "101" || c === "150") m = { title: "This video can't play here", sub: "Its owner only allows it to be watched on YouTube.", open: true };
    else if (c === "153") m = { title: "This video can't play here", sub: "YouTube wouldn't start its player inside Lyra. You can still watch it on YouTube.", open: true };
    else if (c === "100") m = { title: "This video isn't available", sub: "It may have been removed or made private.", open: true };
    else m = { title: "This video can't play here", sub: "The player reported a problem. You can watch it on YouTube instead.", open: true };
    phase = "error";
    paint();
    showMsg(m);
    if (c === "101" || c === "150" || c === "153") void onBlocked();
  };

  // ── The owner only allows YouTube's own site (error 101 / 150) ───────────────────────────
  // Settings -> Island -> "If a video can't play in the island": skip (default) / open / ask. The user is always told.
  // ── The owner only allows YouTube's own site (error 101 / 150 / 153) ─────────────────────
  // The video plays in the Browser tab, on YouTube (island.ts listens for "lyra:browse-url"). It is never replaced by another result.
  const onBlocked = (): void => {
    const was = meta;
    if (!was) return;
    showMsg({ title: "Opening it on YouTube…", sub: "Its owner only allows it on YouTube, so it plays in the YouTube tab." });
    window.setTimeout(() => {
      if (meta !== was || phase !== "error") return;        // the user picked something else or closed the tab meanwhile
      const url = `${youtubeWatchUrl(was.id, Math.floor(cur))}&app=desktop`;   // app=desktop: same layout as the YouTube tab (browser.ts HOMES)
      release();
      window.dispatchEvent(new CustomEvent("lyra:browse-url", { detail: url }));
    }, 700);
  };

  // ── Loading a video ─────────────────────────────────────────────────────────────────
  const mount = (startAt: number): void => {
    if (!meta) return;
    destroyFrame();
    setPhase("loading");
    if (inIslandPreview()) {   // the website: no engine, no YouTube. A made-up video plays and answers with the same {state, t, d} messages.
      demo = createDemoVideo(meta.title || "Demo video", meta.channel, applyState);
      stage.append(demo.el);
      return;
    }
    if (navigator.onLine === false) { fail("offline"); return; }
    const src = `${BASE}/yt/embed?v=${meta.id}&t=${Math.max(0, Math.floor(startAt))}&parent=${encodeURIComponent(location.origin)}`;
    frame = h("iframe", {
      class: "wv-frame", src, title: "YouTube video player",
      allow: "autoplay; encrypted-media; picture-in-picture", referrerpolicy: "strict-origin-when-cross-origin",
    }) as HTMLIFrameElement;
    stage.append(frame);
    // The page or YouTube never answers (engine down, firewall): say so instead of leaving a black box.
    loadTimer = window.setTimeout(() => { if (phase === "loading") fail(navigator.onLine === false ? "offline" : "timeout"); }, 20000);
  };

  const load = (m: WatchMeta, skipped = false): void => {
    if (skipped) { if (!tried.includes(m.id)) tried.push(m.id); }
    else { tried = [m.id]; note.hidden = true; }
    meta = m;
    cur = 0; dur = 0; everPlayed = false;
    poster.src = m.thumbnail || `https://i.ytimg.com/vi/${m.id}/mqdefault.jpg`;
    pauseMusicForVideo();                         // BEFORE the player starts: afterwards the video itself is the media session
    mount(0);
  };

  const consume = (): void => {
    const m = pending;
    pending = null;
    if (m) load(m);
  };

  const showIdle = (): void => {
    phase = "idle";
    paint();
    if (!meta) { showMsg({ title: "Nothing to watch yet", sub: "Search for something on YouTube and pick a result." }); return; }
    showMsg({ title: meta.title || "YouTube video", sub: cur > 1 ? `Stopped at ${fmt(cur)}.` : "Press resume to play it.", resume: true, open: true });
  };

  const resumeFromIdle = (): void => { pauseMusicForVideo(); mount(cur); };
  const retry = (): void => { if (meta) mount(cur); };

  // ── Controls ────────────────────────────────────────────────────────────────────────
  const togglePlay = (): void => {
    if (phase === "playing" || phase === "buffering") send({ cmd: "pause" });
    else if (phase === "paused" || phase === "ended") send({ cmd: "play" });
    else if (phase === "idle" && meta) resumeFromIdle();
  };

  const seekTo = (t: number): void => {
    const to = dur > 0 ? clamp(t, 0, dur) : Math.max(0, t);
    cur = to;
    paint();
    send({ cmd: "seek", t: to });
  };

  const toggleFull = (): void => {
    full = !full;
    paint();
    actions.relayout(!full);                      // the island animates to watchSize()
  };

  /** Stop everything and give the iframe back (tab closed, island collapsed, window hidden, video replaced). */
  const release = (): void => {
    destroyFrame();
    resumeMusicAfterVideo();
    if (phase !== "idle" && phase !== "error") phase = "idle";
    paint();
  };

  const closeWatch = (): void => {
    release();
    actions.collapse();
  };

  const openInYouTube = (): void => {
    if (!meta) return;
    const at = Math.floor(cur);
    send({ cmd: "pause" });                       // pause first, then hand over to the YouTube tab
    const url = `${youtubeWatchUrl(meta.id, at)}&app=desktop`;   // app=desktop: same layout as the YouTube tab (browser.ts HOMES)
    release();
    window.dispatchEvent(new CustomEvent("lyra:browse-url", { detail: url }));   // the island's YouTube tab takes it from here (fullscreen); the island stays open
  };

  // ── Messages from the player page ───────────────────────────────────────────────────
  const applyState = (d: Record<string, unknown>): void => {
    const st = String(d.state || "");
    cur = Number(d.t) || 0;
    dur = Number(d.d) || dur;
    if (st === "playing") { everPlayed = true; setPhase("playing"); }
    else if (st === "buffering") { if (everPlayed || phase === "playing") setPhase("buffering"); else paint(); }
    else if (st === "paused") { everPlayed = true; setPhase("paused"); }
    else if (st === "ended") { everPlayed = true; setPhase("ended"); }
    else paint();                                // "unstarted" / "cued": keep the loading look; the start timer below handles blocked autoplay
  };

  const onMessage = (e: MessageEvent): void => {
    if (!frame || e.source !== frame.contentWindow || e.origin !== BASE) return;
    const d = e.data as Record<string, unknown> | null;
    if (!d || d.lyraYT !== 1) return;
    switch (d.type) {
      case "ready":
        window.clearTimeout(loadTimer);
        // Autoplay can be refused: if nothing started after a few seconds, show the paused look with a play button.
        window.clearTimeout(startTimer);
        startTimer = window.setTimeout(() => {
          if (phase !== "loading") return;
          setPhase("paused");
          showMsg({ title: meta?.title || "Ready to play", sub: "Your browser engine held back autoplay. Press play to start.", play: true });
        }, 4000);
        break;
      case "state": applyState(d); break;
      case "error": fail(d.code); break;
      case "key": onKey(String(d.key || "")); break;
    }
  };

  // ── Keyboard: Space = play/pause, Esc = close (also ← / → = 5 s) ───────────────────────
  const onKey = (key: string): void => {
    if (key === " ") togglePlay();
    else if (key === "Escape") closeWatch();
    else if (key === "ArrowLeft") seekTo(cur - 5);
    else if (key === "ArrowRight") seekTo(cur + 5);
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === " " || e.key === "Escape") {
      if (e.key === " ") e.preventDefault();      // no page scroll, and no extra "click" on a focused button
      onKey(e.key);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      onKey(e.key);
    }
  };
  const onKeyUp = (e: KeyboardEvent): void => { if (active && e.key === " ") e.preventDefault(); };

  // A click inside the player moves the keyboard focus into YouTube's frame, where our keys would never arrive:
  // take the focus back (the click itself has already been delivered to the player).
  const onBlur = (): void => {
    window.setTimeout(() => {
      if (frame && document.activeElement === frame) { frame.blur(); root.focus({ preventScroll: true }); }
    }, 0);
  };

  const onVisibility = (): void => { if (document.hidden && active) release(); };   // a hidden window must be silent
  const onOffline = (): void => { if (active && frame && phase === "loading") fail("offline"); };
  const onOnline = (): void => { if (active && phase === "error" && meta && lastError === "offline") retry(); };

  // YouTube's own logo / "Watch on YouTube" link inside the player asked the shell for a new window (it only forwards
  // YouTube links): open the video ourselves, at the time reached, and collapse the island at once.
  void onEvent<string>("yt-open-external", (url) => {
    if (meta && (active || frame)) openInYouTube();
    else if (typeof url === "string" && /^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(url)) void Bridge.openUrl(url);
  }).catch(() => undefined);

  // ── Lifecycle ────────────────────────────────────────────────────────────────────────
  ctl = {
    isActive: () => active,
    consume,
    // Open for as long as a video is on screen, paused or not: clicking elsewhere or moving the mouse away must not
    // collapse it. Only the X, Esc, the YouTube logo or another tab close it. (Idle = nothing to watch: the timer applies.)
    holdsOpen: () => active && phase !== "idle",
  };

  const listeners: Array<[EventTarget, string, EventListener, boolean?]> = [
    [window, "message", onMessage as EventListener],
    [window, "keydown", onKeyDown as EventListener, true],
    [window, "keyup", onKeyUp as EventListener, true],
    [window, "blur", onBlur],
    [window, "offline", onOffline],
    [window, "online", onOnline],
    [document, "visibilitychange", onVisibility],
  ];

  paint();
  showIdle();

  return {
    el,
    sync() { paint(); },
    focus() { root.focus({ preventScroll: true }); },
    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      if (on) {
        for (const [t, n, f, c] of listeners) t.addEventListener(n, f, c);
        if (pending) consume();
        else if (!frame) showIdle();
        root.focus({ preventScroll: true });
      } else {
        for (const [t, n, f, c] of listeners) t.removeEventListener(n, f, c);
        release();
        showIdle();
      }
    },
  };
}
