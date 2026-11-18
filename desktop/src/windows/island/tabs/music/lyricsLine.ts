// Current lyric line for the compact notch.
//
// Uses the same backend route as the Music tab (GET /lyrics → LRCLIB, already cached
// there), so no new endpoint, no new URL for the CSP. Only time-synced lyrics are used:
// plain (unsynced) lyrics can't follow playback, so the notch keeps showing the artist.
//
// Word by word: when the service has REAL word timing for a line (NetEase, same data the Music tab fills from), the
// line carries `words` and the notch reveals it word by word (island.ts paintLyricWords). Lines without it are shown whole.
// While the engine still searches word timing (`words_pending`), the line-by-line lyrics are shown at once and this file
// quietly asks again every PENDING_MS, so the words switch on by themselves as soon as they exist (no repaint jump).
//
// This file has no DOM: the island asks `at(trackKey, positionMs)` for the line to show.

import { isSpotifySource, type SpotifyState } from "../../../../shared/spotify/model";
import { cleanTimedWords, type TimedWord } from "./lyricsFill";

const BASE = "http://127.0.0.1:8765";

export interface LyricLine {
  t: number; // ms from the start of the song
  text: string;
  /** Real word timing for this line, when the service had it. */
  words?: TimedWord[];
}

export interface CurrentLine {
  idx: number;
  text: string;
  /** How long this line stays up (until the next one), ms. */
  dur: number;
  /** Start of this line, ms from the start of the song. */
  t: number;
  /** Real word timing for this line, or undefined = show the line whole. */
  words?: TimedWord[];
}

/** Show a line a hair early, like the Music tab does. */
export const LEAD_MS = 150;
const DEFAULT_LINE_MS = 4000;
const RETRY_MS = 30_000;
/** The engine said word timing is still being searched: ask again this often (same pace as the Music tab). */
const PENDING_MS = 7000;

/** Index of the line being sung at `pos`, or -1 before the first line (binary search). */
export function lineIndexAt(lines: LyricLine[], pos: number, lead = LEAD_MS): number {
  let lo = 0;
  let hi = lines.length - 1;
  let idx = -1;
  const p = pos + lead;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= p) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return idx;
}

function clean(raw: unknown): LyricLine[] {
  if (!Array.isArray(raw)) return [];
  const out: LyricLine[] = [];
  for (const l of raw) {
    const t = Number((l as LyricLine)?.t);
    if (!Number.isFinite(t)) continue;
    const words = cleanTimedWords((l as LyricLine).words);   // real word timing, or null = line by line
    out.push({ t, text: String((l as LyricLine).text ?? "").trim(), ...(words ? { words } : {}) });
  }
  return out.sort((a, b) => a.t - b.t);
}

export class LyricsLine {
  private key = "";
  private lines: LyricLine[] | null = null;
  private loading = false;
  private retryAt = 0;
  private pendingTimer: number | undefined;
  /** Finished lookups, by trackKey. Only definitive answers are cached (not network errors, not "word timing still coming"). */
  private cache = new Map<string, LyricLine[] | null>();

  /**
   * Call whenever the media state changes. Starts a lookup the first time a track is
   * seen; does nothing for a track that is already loaded or loading.
   * `s` null (nothing playing) forgets the current track.
   */
  track(s: SpotifyState | null, onReady: () => void): void {
    if (!s || !s.running || s.status === "idle" || !s.title || !s.trackKey || !isSpotifySource(s)) {
      window.clearTimeout(this.pendingTimer);
      this.key = "";
      this.lines = null;
      this.loading = false;
      return;
    }
    if (s.trackKey === this.key) {
      // Same song: only retry a failed lookup, and not too often.
      if (this.lines || this.loading || performance.now() < this.retryAt) return;
    } else {
      window.clearTimeout(this.pendingTimer);
      this.key = s.trackKey;
      this.lines = null;
      this.loading = false;
      this.retryAt = 0;
    }
    if (this.cache.has(s.trackKey)) {
      this.lines = this.cache.get(s.trackKey) ?? null;
      return;
    }
    void this.load(s, onReady);
  }

  private async load(s: SpotifyState, onReady: () => void): Promise<void> {
    const key = s.trackKey;
    this.loading = true;
    const q = new URLSearchParams({
      title: s.title,
      artist: s.artist || "",
      album: s.album || "",
      duration: s.durationMs ? String(Math.round(s.durationMs / 1000)) : "",
    });
    let lines: LyricLine[] | null = null;
    let definitive = true;
    let pending = false;   // line-by-line for now; word timing is still being searched
    try {
      const r = await fetch(`${BASE}/lyrics?${q}`);
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      pending = d.words_pending === true;
      if (d.error) definitive = false; // lyrics service unreachable: try again later
      else if (d.found && !d.instrumental) {
        const c = clean(d.synced);
        lines = c.length ? c : null;
      }
    } catch {
      definitive = false;
    }
    if (definitive && !pending) this.cache.set(key, lines);
    if (this.key !== key) return; // the song changed while we were fetching
    this.loading = false;
    if (lines || !pending) this.lines = lines;   // a quiet re-ask that finds nothing new must not wipe lines already shown
    if (!definitive) this.retryAt = performance.now() + RETRY_MS;
    if (pending) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = window.setTimeout(() => {
        if (this.key === key && !this.loading) void this.load(s, onReady);
      }, PENDING_MS);
    }
    if (lines) onReady();
  }

  /** True when synced lyrics are loaded for this track (so the notch can switch to the lyrics-only look). */
  has(trackKey: string): boolean {
    return !!this.lines && this.lines.length > 0 && trackKey === this.key;
  }

  /** The line to show at `posMs` for `trackKey`, or null (no lyrics / before the first line). */
  at(trackKey: string, posMs: number | null): CurrentLine | null {
    const lines = this.lines;
    if (!lines || trackKey !== this.key || posMs == null) return null;
    const idx = lineIndexAt(lines, posMs);
    if (idx < 0) return null;
    const next = lines[idx + 1];
    const dur = next ? Math.max(500, next.t - lines[idx].t) : DEFAULT_LINE_MS;
    const line = lines[idx];
    return { idx, text: line.text || "\u266a", dur, t: line.t, ...(line.words ? { words: line.words } : {}) };
  }
}
