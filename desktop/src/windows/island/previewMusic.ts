// The island preview's music (Settings preview + the website): a made-up song with OWN lyrics (written for this demo, not a real
// song) that carry word timing, and a small player that answers the Music tab's buttons (play / pause, next, previous, shuffle, seek).
// Used only by preview.ts, never inside the real island. No DOM, no Tauri, no network: preview.ts hands the states to the island
// exactly like the real "spotify-state" event would, so the Music tab and the small pill run their own code on them.

import type { SpotifyState } from "../../shared/spotify/model";

export const DEMO_TITLE = "Little Cloud";
export const DEMO_ARTIST = "Mochi";
export const DEMO_ALBUM = "Lyra Demo";
/** The song is this long; at its end it starts again (a website visitor may watch for minutes). */
export const DEMO_MS = 42_500;

const LINES = [
  "Little cloud drifting over the sleeping town",
  "Humming a tune that nobody wrote down",
  "Poke me once and I will wave hello",
  "Poke me twice and watch my colours glow",
  "Dance with me in the island light",
  "Every word shines as it comes alive",
  "Sing along, sing along tonight",
  "Lyra keeps the beat inside",
];
const FIRST_MS = 1500;   // the first line starts almost at once
const STEP_MS = 5000;    // one line every 5 s
const SING_MS = 4300;    // the words of a line are spread over this

export interface DemoWord { t: number; d: number; text: string }
export interface DemoLine { t: number; text: string; words: DemoWord[] }

/** The lyrics as the backend's /lyrics sends them: lines with a start (ms) and REAL word timing (a longer word gets more time). */
export function demoLines(): DemoLine[] {
  return LINES.map((text, i) => {
    const t = FIRST_MS + i * STEP_MS;
    const parts = text.split(" ");
    const weights = parts.map((w) => 2 + w.length);
    const total = weights.reduce((a, b) => a + b, 0);
    let at = t;
    const words = parts.map((w, k) => {
      const d = Math.round((SING_MS * weights[k]) / total);
      const word: DemoWord = { t: at, d, text: k ? ` ${w}` : w };   // a word keeps its own leading space, like the service's
      at += d;
      return word;
    });
    return { t, text, words };
  });
}

/** The answer of GET /lyrics for the demo song (same fields the Music tab and the small pill read). */
export function demoLyricsReply(): Record<string, unknown> {
  return { found: true, instrumental: false, words_pending: false, plain: LINES.join("\n"), synced: demoLines() };
}

export interface DemoPlayer {
  /** Starts the song from the beginning as a new track. */
  play(): void;
  /** Forgets the song (the caller pushes the "nothing playing" state). */
  stop(): void;
  /** What the Music tab's buttons send: "toggle" | "next" | "previous" | "shuffle" | "seek:<ms>". */
  control(action: string): void;
}

export function createDemoPlayer(art: string, push: (s: SpotifyState) => void): DemoPlayer {
  let running = false;
  let status: "playing" | "paused" = "playing";
  let shuffle = false;
  let key = "";
  let pos = 0;          // the position at `at`
  let at = 0;           // performance.now() when `pos` was true
  let loop = 0;
  let artPending = true;

  const where = (): number => Math.min(DEMO_MS, pos + (status === "playing" ? performance.now() - at : 0));
  const snap = (): void => { pos = where(); at = performance.now(); };

  const state = (): SpotifyState => {
    const s: SpotifyState = {
      running: true, status, title: DEMO_TITLE, artist: DEMO_ARTIST, album: DEMO_ALBUM,
      positionMs: Math.round(pos), durationMs: DEMO_MS,
      canPrev: true, canNext: true, canToggle: true, shuffle, canShuffle: true,
      trackKey: key, source: "Spotify", artChanged: artPending, art: artPending ? art : null,
    };
    artPending = false;
    return s;
  };
  const emit = (): void => {
    if (!running) return;
    push(state());
    window.clearTimeout(loop);
    if (status === "playing") {
      loop = window.setTimeout(() => { pos = 0; at = performance.now(); emit(); }, Math.max(200, DEMO_MS - where()));   // the end: play it again
    }
  };

  return {
    play() {
      running = true; status = "playing"; key = `preview-${Date.now()}`;   // a "new" track each time, so the Music tab re-reads the colour setting
      pos = 0; at = performance.now(); artPending = true;
      emit();
    },
    stop() {
      running = false;
      window.clearTimeout(loop);
    },
    control(action) {
      if (!running) return;
      snap();
      if (action === "toggle") status = status === "playing" ? "paused" : "playing";
      else if (action === "next" || action === "previous") pos = 0;
      else if (action === "shuffle") shuffle = !shuffle;
      else if (action.startsWith("seek:")) {
        const ms = Number(action.slice(5));
        if (Number.isFinite(ms)) pos = Math.max(0, Math.min(DEMO_MS - 500, ms));
      }
      at = performance.now();
      emit();
    },
  };
}
