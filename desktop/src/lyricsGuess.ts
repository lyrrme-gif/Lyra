// Guessed word timing for lines that have none. Taken from Lyra (lyricsFill.ts), whose weighting
// comes from Riff (https://github.com/rootscripts/riff, MIT, (c) 2026 rootscripts). It is a GUESS.

// A line is never "sung" longer than this, however long the break after it is.
const MAX_SING_MS = 6500;
// And never faster than this.
const MIN_SING_MS = 700;
// The last line has no next line: assume this long.
const LAST_LINE_MS = 4000;
// Japanese, Chinese and Korean letters (their lines may have no spaces).
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

// Splits a line into words and gives each one a start time. null = nothing to split (empty, or only a music note).
export function guessWords(text: string, startMs: number, nextStartMs: number | null): { t: number; text: string }[] | null {
  // No letters or numbers at all: leave the line whole.
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  // Cut at spaces.
  let words = text.trim().split(/\s+/);
  // One long CJK "word": cut it into letters.
  const letters = words.length === 1 && words[0].length > 3 && CJK.test(words[0]);
  if (letters) words = Array.from(words[0]);
  // A longer word gets more time; the end of a sentence or a comma adds a pause after it.
  const weights = words.map((word) => {
    let weight = Math.max(1.4, word.replace(/[\s\p{P}]/gu, "").length * 0.55);
    if (/[.!?\u3002\uff01\uff1f\u2026]/.test(word)) weight += 3;
    else if (/[,;:\u3001\uff0c\uff1b]/.test(word)) weight += 1.8;
    return weight;
  });
  // All the weights together.
  const sum = weights.reduce((a, b) => a + b, 0);
  // How long the line is sung: up to the next line, within the two limits.
  const total = Math.min(MAX_SING_MS, Math.max(MIN_SING_MS, nextStartMs === null ? LAST_LINE_MS : nextStartMs - startMs));
  // Hand out the time, one word after another.
  let at = startMs;
  return words.map((word, i) => {
    const t = Math.round(at);
    at += Math.max(100, (weights[i] / sum) * total);
    // Every word but the last keeps a space after it (not between CJK letters).
    return { t, text: i < words.length - 1 && !letters ? `${word} ` : word };
  });
}