// The lyric line being sung RIGHT NOW, shared by the small player card (views/peek.ts) and the big player (tabs/music/music.ts):
// both show it under the song name instead of the artist (user 2026-11-27, screenshot of the small player). No DOM in this file.
// Published by the island's lyric ticker (islandLyrics.ts publishLyricNow): it already holds the loaded lyrics of the playing
// track (lyricsLine.ts) and ticks every 250 ms in EVERY island mode (the pill itself paints only in compact mode).
// A song without lyrics publishes "" and the players keep showing the artist, as before.
import "./lyricNow.css";

/** Master switch. false = the artist stays under the song name everywhere (the old look). */
export const LYRIC_SUB_ON = true;
/** The big player with its lyrics panel open already shows the lines, so it keeps the artist there. true = the line under the name there too. */
export const LYRIC_SUB_IN_LYRICS_VIEW = false;

let line = "";
const subs = new Set<() => void>();

/** The line being sung now ("" = none: no lyrics, before the first line, nothing playing). */
export function getLyricNow(): string {
  return LYRIC_SUB_ON ? line : "";
}

/** Called by the lyric ticker. Subscribers run only when the line really changed. */
export function setLyricNow(text: string | null): void {
  const next = (text ?? "").replace(/\s+/g, " ").trim();
  if (next === line) return;
  line = next;
  for (const fn of subs) fn();
}

export function onLyricNow(fn: () => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

/** Replays the short fade-in on a subtitle element (css: lyricNow.css `.swap`). */
export function replaySwap(el: HTMLElement): void {
  el.classList.remove("swap");
  void el.offsetWidth;
  el.classList.add("swap");
}
