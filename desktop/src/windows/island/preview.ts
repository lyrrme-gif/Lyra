// The real island, running inside Settings (island-preview.html in an iframe). Settings â†’ Look and Live Activities
// show this instead of a drawing, so a preview is the island's own code and CSS and cannot drift from it.
//
// Safety: previewShim.ts (first import) replaces the Tauri bridge with a "nothing happens" shim. If that did not
// work, this page refuses to start the island rather than risk touching the real window.
// Commands come from Settings (shared/core/previewProtocol.ts); this page only plays what it is told.

import { previewShimInstalled } from "./previewShim";
import "./styles/style.css";
import "./styles/notch.css";   // volume HUD + timer chip (moved out of style.css in Tidy 5 b); same place as in main.ts, else the HUD is unstyled in every preview
import "./styles/apple.css";
import "./styles/tokens.css";
import "./styles/home.css";
import "./styles/controls.css";
import "./styles/mochiSlot.css";
import "./styles/appLaunch.css";   // the app / folder launch card (launchUi.ts); after mochiSlot.css, like main.ts
import "./styles/gameHud.css";   // without it the game pill is an unstyled, always-visible "CPU--GPU--RAM-" in every preview
import "./discord/discord.css";   // same for the Discord pill: without it its mute / deafen / leave buttons sit unstyled on the preview's pill (main.ts imports it too)
import "./styles/idleClock.css";   // same stylesheets as main.ts (the preview does not mount the clock itself, idleClock.ts)
import "./styles/onePiece.css";
import "./glass/glass.css";   // Glass material: in the preview it is the plain CSS frosted fallback (no capture), same file as main.ts
import "./glass2/glass2.css";   // Glass 2: the same plain frosted fallback in the preview (no layer, html.glass2-on is never set)
import { Sound } from "../../shared/core/sound";
import { State } from "../../shared/core/state";
import { setNowPlaying } from "../../shared/core/nowPlaying";
import { SpotifyFeed } from "../../shared/spotify/feed";
import { getFeatures, invalidateFeatures } from "../../shared/core/featuresCache";
import { PREVIEW_TAG, isPreviewMsg, previewPointer, type PreviewEventBody } from "../../shared/core/previewProtocol";
import type { LiveActivity } from "../../shared/core/state";
import { Island } from "./island";
import { setSending } from "../../shared/lyra/chatBus";
import { requestWatch } from "./tabs/watch/watch";
import { DEMO_APPROVAL, DEMO_TERMINAL_LINES, DEMO_VIDEO_IDS, demoThumb, demoWebSearch, demoYoutubeSearch } from "./previewScenes";   // claude 2026-11-28 (website): made-up search results, videos and a made-up terminal run
import { mountNotchMochi } from "./notchMochi";
import { createDemoPlayer, demoLyricsReply, DEMO_ALBUM, DEMO_ARTIST, DEMO_TITLE } from "./previewMusic";   // claude 2026-11-28: the made-up song, its own lyrics (word timing) and a player that answers the buttons
import { previewCarry, receivePreviewCarryState } from "../../shared/mascot/carry";   // website only: dragging the Mochi out of the Mochi tab (the page plays the screen half)
import { receivePreviewAway } from "../../shared/mascot/dock";
import type { SpotifyState } from "../../shared/spotify/model";

const post = (e: PreviewEventBody): void => { try { window.parent.postMessage({ tag: PREVIEW_TAG, ...e }, "*"); } catch { /* no parent */ } };

/** A made-up cover so the Music colours have something to take their colours from. */
function coverArt(): string {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d");
  if (!g) return "";
  const grad = g.createLinearGradient(0, 0, 96, 96);
  grad.addColorStop(0, "#7a3cff"); grad.addColorStop(0.7, "#ff5fa2"); grad.addColorStop(1, "#ffb36b");
  g.fillStyle = grad; g.fillRect(0, 0, 96, 96);
  return c.toDataURL("image/png");
}

/** The preview must never read your real clipboard or change anything in the backend. Clipboard data is made up here,
 *  every request that is not a plain read is answered "ok" without being sent, and everything else reads as usual. */
const fakeClip: Array<Record<string, unknown>> = [];
/** What the page does when the island asks the backend something the preview must answer itself (set in boot): the approval card's buttons, and a typed / tapped search. */
const hooks: { approval?: (id: string, choice: string) => void; chat?: (text: string) => void } = {};
function guardFetch(): void {
  const real = window.fetch.bind(window);
  const json = (body: unknown): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || (typeof input === "object" && "method" in input ? input.method : "GET") || "GET").toUpperCase();
    if (url.includes("/clipboard/session")) return json({ ok: true, items: fakeClip });
    if (url.includes("/clipboard/")) return json({ ok: true });
    if (url.includes("/lyrics")) return json(demoLyricsReply());   // the made-up song's own lyrics (no backend on the website; on a PC with Lyra running it must not look up a real song either)
    if (method === "POST" && url.includes("/approval/answer")) { try { const b = JSON.parse(String(init?.body || "{}")) as { id?: string; choice?: string }; hooks.approval?.(String(b.id || ""), String(b.choice || "")); } catch { /* not json */ } return json({ ok: true }); }
    if (method === "POST" && /\/chat(\?|$)/.test(url)) { try { hooks.chat?.(String((JSON.parse(String(init?.body || "{}")) as { text?: string }).text || "")); } catch { /* not json */ } return json({ ok: true }); }
    if (method !== "GET") return json({ ok: true });
    return real(input, init);
  };
}
const clipItem = (id: number, text: string): Record<string, unknown> => ({ id, kind: "text", text, files: [], label: text, source: "Notes", ts: Date.now() });

function boot(): void {
  const root = document.getElementById("root");
  if (!root || !previewShimInstalled) return;   // see the note at the top: no shim, no island

  // Sounds are played by Settings (so they follow the person's switches); this page stays silent.
  const mute = Sound as unknown as Record<string, unknown>;
  for (const k of ["activity", "ringStart", "ringStop", "alarm", "play", "preload"]) mute[k] = () => { /* muted */ };

  guardFetch();
  const island = new Island(root);
  mountNotchMochi();
  island.applySettings();
  island.setMode("compact");
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";

  const timers: number[] = [];
  const later = (ms: number, fn: () => void): void => { timers.push(window.setTimeout(fn, ms)); };
  const art = coverArt();
  const feed = (st: Record<string, unknown>): void => (SpotifyFeed as unknown as { onState(s: unknown): void }).onState(st);
  // What island.ts does when the real "spotify-state" event arrives (that listener only exists with Tauri, so the preview repeats the steps):
  // keep the state + when it came (the position is advanced from there), start the lyrics lookup for the small pill, run its lyric ticker.
  type IslandMusic = {
    spotifyState: SpotifyState | null; spotifyArtUrl: string | null; spotifyReceivedAt: number;
    syncSpotifyCompact(): void; paintArtistLine(): void; syncLyricTicker(): void;
    lyrics: { track(s: SpotifyState | null, onReady: () => void): void };
  };
  const im = island as unknown as IslandMusic;
  const pushTrack = (s: SpotifyState): void => {
    im.spotifyState = s;
    im.spotifyReceivedAt = performance.now();
    if (s.artChanged) im.spotifyArtUrl = s.art;
    feed({ ...s });   // the Music tab reads the shared feed, not the island's own field
    setNowPlaying({ running: true, status: s.status, title: s.title, artist: s.artist, artUrl: im.spotifyArtUrl });
    im.lyrics.track(s, () => im.paintArtistLine());   // GET /lyrics is answered by guardFetch above: the demo song's own lines, with word timing
    im.syncLyricTicker();
    im.syncSpotifyCompact();
  };
  const player = createDemoPlayer(art, pushTrack);
  // The Music tab's buttons (play / pause, next, previous, shuffle, seek) would go to Rust; here they drive the made-up player instead.
  const feedApi = SpotifyFeed as unknown as { control(action: string): void; seek(positionMs: number): void };
  feedApi.control = (action) => player.control(action);
  feedApi.seek = (positionMs) => player.control(`seek:${Math.max(0, Math.round(positionMs))}`);
  const musicOn = (): void => player.play();
  const musicOff = (): void => {
    player.stop();
    im.spotifyState = null; im.spotifyArtUrl = null;
    feed({ running: false, status: "idle", title: "", artist: "", album: "", positionMs: null, durationMs: null, canPrev: false, canNext: false, canToggle: false, trackKey: "", artChanged: true, art: null });
    setNowPlaying({ running: false, status: "stopped", title: "", artist: "", artUrl: null });
    im.lyrics.track(null, () => { /* nothing playing */ });
    im.syncLyricTicker();
    im.syncSpotifyCompact();
  };
  /** The Music tab's lyrics button (the panel with the word-by-word fill). */
  const openLyrics = (): void => {
    const b = document.querySelector<HTMLButtonElement>(".lm-btn.lyr");
    if (b && b.getAttribute("aria-pressed") !== "true") b.click();
  };

  // Game mode's pill. Not island.onGameMode(): that also plays the "Game mode on" announcement. This sets the same state
  // without it; the pill then polls the real /stats/live (a plain GET, which the guarded fetch lets through).
  const gameOn = (on: boolean): void => {
    if (island.gameOn === on) return;
    island.gameOn = on;
    if (on) island.gameHud.start(); else island.gameHud.stop();
    island.syncGameHud();
    window.dispatchEvent(new CustomEvent("lyra:preview-game", { detail: on }));   // the Mochi plays with its controller (no Rust side here to tell it)
  };

  // ── Website scenes: the approval card, search, YouTube, the player, Shazam. All of it is the island's own code; only the
  // data is made up (previewScenes.ts) and the two backend answers it waits for (the approval button, a typed search) come from here.
  const showSearch = (kind: "web" | "yt", query?: string): void => {
    const d = kind === "yt" ? demoYoutubeSearch(query) : demoWebSearch(query);
    island.onWebSearch({ query: d.query, provider: d.provider, results: d.results, related: d.related });
  };
  /** Allow / Always: the command "runs": the live terminal card shows a few made-up lines, turns green, and closes itself. */
  const runTerminal = (id: string, command: string): void => {
    island.onTerminalRun(id, command, "running", [], "");
    DEMO_TERMINAL_LINES.forEach((_l, i) => later(700 + i * 800, () => island.onTerminalRun(id, command, "running", DEMO_TERMINAL_LINES.slice(0, i + 1), "")));
    later(700 + DEMO_TERMINAL_LINES.length * 800 + 300, () => island.onTerminalRun(id, command, "done", DEMO_TERMINAL_LINES, ""));
  };
  hooks.approval = (id, choice) => { if (choice !== "deny") runTerminal(id, State.approval?.command || DEMO_APPROVAL.command); };   // Deny: the app just closes the card
  hooks.chat = (text) => {   // the Google / YouTube switch and the related-search chips ask Lyra through Chat: answer with the other made-up results
    const yt = /youtube/i.test(text);
    const m = /^search the web for (.+)$/i.exec(text) || /^search (.+) on youtube$/i.exec(text);
    let q = (m ? m[1] : text).trim();
    if (q === demoWebSearch().query || q === demoYoutubeSearch().query) q = "";   // a source switch: the other source's own made-up search
    later(900, () => { setSending(false); showSearch(yt ? "yt" : "web", q || undefined); });
  };
  const openDemoVideo = (): void => requestWatch({ id: DEMO_VIDEO_IDS[0], title: "Cozy lofi beats to study and relax", channel: "Cozy Corner", thumbnail: demoThumb(0) });
  const shazamScene = (): void => {
    try { localStorage.removeItem("lyra.musicRecognitionHistory"); } catch { /* storage can be unavailable */ }   // every replay starts with an empty "Previous recognitions"
    island.expand("recognition");
    later(700, () => window.dispatchEvent(new CustomEvent("lyra:music-recognition-activity", { detail: { kind: "music_recognition", phase: "start" } })));
    later(3600, () => island.onMusicRecognition({ ok: true, title: DEMO_TITLE, artist: DEMO_ARTIST, album: DEMO_ALBUM, artworkUrl: art }));
  };
  /** Back to a quiet, resting notch: nothing of an earlier replay is left. */
  const reset = (): void => {
    while (timers.length) window.clearTimeout(timers.pop());
    gameOn(false);
    island.dismissTerminalRun();
    island.dismissApproval();
    island.dismissSearchResults(false);
    island.setListening(false);
    musicOff();
    (island as unknown as { toastQueue: unknown[] }).toastQueue.length = 0;   // a toast from an earlier replay must not linger
    island.toasts.endToast();
    fakeClip.length = 0;
    island.onTimers({ now: Date.now(), items: [] });
    if (State.mode === "expanded") island.collapse("preview reset");
    if (State.mode !== "compact") island.setMode("compact");
  };

  const scenes: Record<LiveActivity, () => void> = {
    music: () => { musicOn(); later(6500, musicOff); },
    timer: () => {
      const n = Date.now();
      island.onTimers({ now: n, items: [{ id: 1, kind: "timer", label: "Timer", phase: "", round: 0, state: "running", total_ms: 4000, end_ms: n + 4000, remaining_ms: 4000, start_ms: n, elapsed_ms: null }] });
      island.collapse("preview timer");
      later(4300, () => island.onTimers({ now: Date.now(), items: [] }));
    },
    volume: () => { island.onVolume(0.72, false); later(1500, () => island.onVolume(0.38, false)); },
    brightness: () => { island.onBrightness(82); later(1500, () => island.onBrightness(34)); },
    devices: () => island.onBluetooth({ text: "AirPods Pro connected", name: "AirPods Pro", connected: true, battery: 82 }),
    downloads: () => {
      const d = (phase: string, progress: number, subtitle: string) => island.onActivity({ kind: "download", phase, title: "Lyra-Setup.exe", subtitle, progress, ts: Date.now() });
      d("progress", 18, "9 of 48 MB Â· 6.2 MB/s");
      later(1100, () => d("progress", 52, "25 of 48 MB Â· 6.2 MB/s"));
      later(2200, () => d("progress", 86, "41 of 48 MB Â· 6.2 MB/s"));
      later(3200, () => d("success", 100, "Done"));
    },
    listening: () => { island.setListening(true); later(4200, () => island.setListening(false)); },
    recognition: () => {
      const i = island as unknown as { recognitionCue(): void };
      i.recognitionCue();
      later(2600, () => island.onMusicRecognition({ ok: true, title: "Midnight City", artist: "M83", album: "Hurry Up, We're Dreaming", ts: Date.now() }));
    },
    clipboard: () => {
      fakeClip.push(clipItem(1, "Meeting notes: Thursday, 3 pm"), clipItem(2, "https://lyra.example/preview"));
      island.expand("clipboard");
      later(1800, () => fakeClip.unshift(clipItem(3, "A new thing you just copied")));   // the list grows: the view plays its copy sound (Settings plays it for us)
      later(6500, () => island.collapse("preview clipboard"));
    },
    notifications: () => island.onNotify({ app: "discord", kind: "message", sender: "Mira", text: "Are we still on for tonight?", ts: Date.now(), durationMs: 4200 }),
    calls: () => island.onNotify({ app: "whatsapp", kind: "call", sender: "Sara Haddad", text: "Incoming call", ts: Date.now(), durationMs: 4600 }),
    reminders: () => island.onNotify({ app: "calendar", kind: "reminder", sender: "Design review", text: "In 5 minutes", ts: Date.now(), durationMs: 4600 }),
  };

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== window.parent || !isPreviewMsg(e.data)) return;
    const m = e.data;
    if (m.type === "rest") reset();
    else if (m.type === "play") { reset(); later(60, () => scenes[m.activity]?.()); }
    else if (m.type === "home-look") { reset(); later(60, () => island.expand("overview")); }
    else if (m.type === "music-look") { reset(); later(60, () => { musicOn(); island.expand("music"); if (m.lyrics) later(1600, openLyrics); }); }
    else if (m.type === "music-pill") { reset(); later(60, () => musicOn()); }   // the notch stays small: its pill plays the song and shows the lyrics word by word
    else if (m.type === "approval-look") { reset(); later(60, () => island.onApproval(DEMO_APPROVAL.id, DEMO_APPROVAL.command)); }
    else if (m.type === "search-look") { reset(); later(60, () => showSearch(m.kind)); }
    else if (m.type === "watch-look") { reset(); later(60, openDemoVideo); }
    else if (m.type === "shazam-look") { reset(); later(60, shazamScene); }
    else if (m.type === "game-look") { reset(); later(60, () => gameOn(true)); }
    else if (m.type === "features-changed") { invalidateFeatures(); void getFeatures(0, true); }
    else if (m.type === "carry-ok") previewCarry.allowed = true;
    else if (m.type === "carry-state") receivePreviewCarryState({ over: m.over, end: m.end });
    else if (m.type === "carry-away") receivePreviewAway(m.away);
    else if (m.type === "mouse") { previewPointer.on = true; previewPointer.x = m.x; previewPointer.y = m.y; }   // website: the page's cursor, so the Home Mochi's eyes follow it
  });
  // Over the island itself the page gets no mouse events (they belong to this iframe), so follow the pointer here too, once the page has asked for it.
  window.addEventListener("pointermove", (e) => { if (previewPointer.on) { previewPointer.x = e.clientX; previewPointer.y = e.clientY; } }, { passive: true });

  // Tell Settings how big the island is, so the stage can fit it (the expanded Music tab is much taller than the notch).
  const isl = document.getElementById("island");
  let last = "";
  const report = (): void => {
    if (!isl) return;
    const r = isl.getBoundingClientRect();
    // The tab dock sits just BELOW the island (outside #island): size the stage to include it, or it is cut off.
    const dock = document.querySelector(".dock-group");
    const dockBottom = dock ? dock.getBoundingClientRect().bottom : 0;
    const w = Math.ceil(r.right), h = Math.ceil(Math.max(r.bottom, dockBottom));
    if (`${w}x${h}` !== last) { last = `${w}x${h}`; post({ type: "size", w, h }); }
  };
  if (isl && typeof ResizeObserver !== "undefined") new ResizeObserver(report).observe(isl);
  window.setInterval(report, 400);
  post({ type: "ready" });
}

boot();
