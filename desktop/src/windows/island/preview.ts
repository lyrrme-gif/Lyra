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
import "./styles/gameHud.css";   // without it the game pill is an unstyled, always-visible "CPU--GPU--RAM-" in every preview
import "./styles/idleClock.css";   // same stylesheets as main.ts (the preview does not mount the clock itself, idleClock.ts)
import "./styles/onePiece.css";
import { Sound } from "../../shared/core/sound";
import { State } from "../../shared/core/state";
import { setNowPlaying } from "../../shared/core/nowPlaying";
import { SpotifyFeed } from "../../shared/spotify/feed";
import { getFeatures, invalidateFeatures } from "../../shared/core/featuresCache";
import { PREVIEW_TAG, isPreviewMsg, type PreviewEventBody } from "../../shared/core/previewProtocol";
import type { LiveActivity } from "../../shared/core/state";
import { Island } from "./island";
import { mountNotchMochi } from "./notchMochi";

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
function guardFetch(): void {
  const real = window.fetch.bind(window);
  const json = (body: unknown): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || (typeof input === "object" && "method" in input ? input.method : "GET") || "GET").toUpperCase();
    if (url.includes("/clipboard/session")) return json({ ok: true, items: fakeClip });
    if (url.includes("/clipboard/")) return json({ ok: true });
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
  const track = {
    running: true, status: "playing" as const, title: "Blinding Lights", artist: "The Weeknd", album: "After Hours",
    positionMs: 62_000, durationMs: 200_000, canPrev: true, canNext: true, canToggle: true, trackKey: "preview-0", source: "Spotify", artChanged: true, art,
  };
  const feed = (st: Record<string, unknown>): void => (SpotifyFeed as unknown as { onState(s: unknown): void }).onState(st);
  const musicOn = (): void => {
    track.trackKey = `preview-${Date.now()}`;   // a "new" track each time, so the Music tab re-reads the colour setting
    const i = island as unknown as { spotifyState: unknown; spotifyArtUrl: string | null; syncSpotifyCompact(): void };
    i.spotifyState = track; i.spotifyArtUrl = art;
    feed({ ...track });   // the Music tab reads the shared feed, not the island's own field
    setNowPlaying({ running: true, status: "playing", title: track.title, artist: track.artist, artUrl: art });
    i.syncSpotifyCompact();
  };
  const musicOff = (): void => {
    const i = island as unknown as { spotifyState: unknown; spotifyArtUrl: string | null; syncSpotifyCompact(): void };
    i.spotifyState = null; i.spotifyArtUrl = null;
    feed({ running: false, status: "idle", title: "", artist: "", album: "", positionMs: null, durationMs: null, canPrev: false, canNext: false, canToggle: false, trackKey: "", artChanged: true, art: null });
    setNowPlaying({ running: false, status: "stopped", title: "", artist: "", artUrl: null });
    i.syncSpotifyCompact();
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

  /** Back to a quiet, resting notch: nothing of an earlier replay is left. */
  const reset = (): void => {
    while (timers.length) window.clearTimeout(timers.pop());
    gameOn(false);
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
    else if (m.type === "music-look") { reset(); later(60, () => { musicOn(); island.expand("music"); }); }
    else if (m.type === "game-look") { reset(); later(60, () => gameOn(true)); }
    else if (m.type === "features-changed") { invalidateFeatures(); void getFeatures(0, true); }
  });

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
