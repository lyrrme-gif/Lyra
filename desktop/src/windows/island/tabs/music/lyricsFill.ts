// Word-by-word fill for the current lyric line.
//
// Only REAL word timing is used when a song has it (`TimedWord` / `timedSpans`: NetEase / Kugou / Musixmatch word-by-word
// lyrics, passed on by the backend). For a line WITHOUT it, `estimateTimedWords` (below, weights copied from Riff) guesses
// the timing so every song goes word by word; switch it off with `LYRIC_ESTIMATE_ON = false` (then those lines stay whole).
// `evenWordTimings` (a plain even split) is still not used: it looked wrong, a long word filled as fast as a short one.
//
// No DOM and no imports: testable with plain node.

/** One word's sung window, in ms from the start of the song. */
export interface WordSpan {
  start: number;
  end: number;
}

/** Turns the words of a line into their sung windows. Replace `evenWordTimings` with a real one later. */
export type WordTimingFn = (words: string[], lineStartMs: number, lineEndMs: number) => WordSpan[];

/** A word with REAL timing (from the lyrics service, when it has word-by-word lyrics). `text` keeps its own spaces. */
export interface TimedWord {
  t: number;      // start, ms from the start of the song
  d: number;      // duration, ms
  text: string;
}

/** Sung windows straight from real word timing. Replaces the even split for lines that have it. */
export function timedSpans(words: TimedWord[]): WordSpan[] {
  return words.map((w) => ({ start: w.t, end: w.t + Math.max(1, w.d) }));
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", hellip: "\u2026", ndash: "\u2013", mdash: "\u2014",
};

/** Some services (Apple TTML, Musixmatch) leave HTML entities in the text: "Mammy&apos;s hero". Turns them into real characters.
 *  Pure string work (no DOM), runs twice so "&amp;apos;" also ends as "'". Never throws. */
export function decodeEntities(s: string): string {
  if (!s || s.indexOf("&") < 0) return s;
  const once = (x: string) => x.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
  return once(once(s));
}

/** Checks the data from the service: numbers only, in order, text present. Returns null when it is not usable. */
export function cleanTimedWords(raw: unknown): TimedWord[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const out: TimedWord[] = [];
  for (const w of raw) {
    const t = Number((w as TimedWord)?.t);
    const d = Number((w as TimedWord)?.d);
    const text = decodeEntities(String((w as TimedWord)?.text ?? ""));
    if (!Number.isFinite(t) || !Number.isFinite(d) || text === "") return null;
    out.push({ t, d: Math.max(1, d), text });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/**
 * Is the "real" word timing of a line really per-word? Some sources (Apple rows that are only line-synced, ...) hand over ONE entry that
 * holds the whole line, or several entries that all start together. Trusted as real timing, that makes the whole line light up at once
 * in "Word by word" mode (the Sweep mode hides it: it just sweeps the one big span). Returns `words` when usable, else null, and a
 * null makes the caller use the guessed timing (`estimateTimedWords`) like for any line without timing. `lineText` = the line as shown.
 */
export function usableWordTiming(words: TimedWord[] | null | undefined, lineText: string): TimedWord[] | null {
  if (!words || !words.length) return null;
  if (words.length < 2) return splitWords(lineText).length > 1 ? null : words;   // one entry for a line of several words: not word timing
  const first = words[0].t;
  if (words.every((w) => w.t - first < 1)) return null;                          // all start together: nothing to follow
  return words;
}

/** A line is never "sung" for longer than this, however long the gap to the next line is (instrumental break). */
export const MAX_SING_MS = 6500;
/** ...and never faster than this (two lines stamped almost together). */
export const MIN_SING_MS = 700;
/** The last line has no next line: assume this. */
export const LAST_LINE_MS = 4000;

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

/** Words of a line. Whitespace-separated; text with no spaces that is mostly CJK is split per character. */
export function splitWords(text: string): string[] {
  const t = text.trim();
  if (!t) return [];
  const spaced = t.split(/\s+/);
  if (spaced.length === 1 && spaced[0].length > 3 && CJK.test(spaced[0])) return Array.from(spaced[0]);
  return spaced;
}

/** The window in which a line is sung: from its stamp to the next line's, clamped to [MIN, MAX]. */
export function singWindow(lineStartMs: number, nextStartMs: number | null): { start: number; end: number } {
  const gap = nextStartMs == null ? LAST_LINE_MS : nextStartMs - lineStartMs;
  const dur = Math.min(MAX_SING_MS, Math.max(MIN_SING_MS, gap));
  return { start: lineStartMs, end: lineStartMs + dur };
}

/** Even spread: every word gets the same share of the window. */
export const evenWordTimings: WordTimingFn = (words, lineStartMs, lineEndMs) => {
  const n = words.length;
  if (!n) return [];
  const step = (lineEndMs - lineStartMs) / n;
  return words.map((_, i) => ({ start: lineStartMs + i * step, end: lineStartMs + (i + 1) * step }));
};

/** Master switch for the ESTIMATED word-by-word fallback (lines with no real word timing). false = those lines stay whole, as before. */
export const LYRIC_ESTIMATE_ON = true;

/**
 * Weighted spread, copied from Riff (https://github.com/rootscripts/riff, MIT, (c) 2026 rootscripts; src/renderer/modules/lyrics.js):
 * a longer word gets more time, a word that ends a sentence (. ! ? ...) gets a longer pause after it, a comma/semicolon a shorter one.
 * Still a GUESS, so it is only used for lines the service gave no real word timing for.
 */
export const weightedWordTimings: WordTimingFn = (words, lineStartMs, lineEndMs) => {
  const n = words.length;
  if (!n) return [];
  let sum = 0;
  const weights = words.map((tok) => {
    const clean = tok.replace(/[\s\p{P}]/gu, "");
    let w = Math.max(1.4, clean.length * 0.55);
    if (/[.!?\u3002\uff01\uff1f\u2026]+|\.{2,}/.test(tok)) w += 3.0;
    else if (/[,;:\u3001\uff0c\uff1b]/.test(tok)) w += 1.8;
    sum += w;
    return w;
  });
  const total = lineEndMs - lineStartMs;
  let cur = lineStartMs;
  return weights.map((w) => {
    const dur = Math.max(100, (w / sum) * total);
    const span = { start: cur, end: cur + dur };
    cur += dur;
    return span;
  });
};

/**
 * Guessed word timing for a line that has none: its words, spread over the window in which it is sung (`singWindow`).
 * Returns null when there is nothing to split (empty line, or just a music note). Same shape as real timing, so the
 * players treat it exactly like it. `text` keeps its own trailing space, like the real words do.
 */
export function estimateTimedWords(text: string, startMs: number, nextStartMs: number | null): TimedWord[] | null {
  const words = splitWords(text);
  if (!words.length || !/[\p{L}\p{N}]/u.test(text)) return null;
  const win = singWindow(startMs, nextStartMs);
  const spans = weightedWordTimings(words, win.start, win.end);
  return words.map((w, i) => ({
    t: Math.round(spans[i].start),
    d: Math.max(1, Math.round(spans[i].end - spans[i].start)),
    text: i < words.length - 1 ? w + " " : w,
  }));
}

/**
 * How far the line is filled at `posMs`: `whole` words are completely filled, word `whole` (if any) is `frac`
 * (0..1) filled, the rest are empty. `whole === spans.length` means the whole line is filled (frac is then 0).
 */
export function fillAt(spans: WordSpan[], posMs: number): { whole: number; frac: number } {
  const n = spans.length;
  let whole = 0;
  while (whole < n && posMs >= spans[whole].end) whole++;
  if (whole >= n) return { whole: n, frac: 0 };
  const s = spans[whole];
  const len = s.end - s.start;
  const frac = len > 0 ? Math.min(1, Math.max(0, (posMs - s.start) / len)) : 0;
  return { whole, frac };
}
