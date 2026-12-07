// Which media sessions get a lyrics lookup, and exactly what to ask the engine for.   (Music upgrade phase 2, flippy 2026-11-27)
//
// Before: lyrics were only looked up for Spotify (`isSpotifySource`, 4 places). Now every player that reports a title + an artist
// gets one; this file is the ONE place that decides. PURE: no DOM, no fetch, `import type` only (so `node --test` can load it).
//
//  - Spotify: unchanged. Its title / artist / album are sent exactly as the session reports them.
//  - Any other player (a browser, VLC, Apple Music, Tidal ...): the title is cleaned first ("(Official Video)", "[Lyrics]", "- Topic",
//    "VEVO", " - YouTube"), and "Artist - Title" is split when the artist is empty. The album is NOT sent (browsers put junk there).
//  - YouTube VIDEOS are skipped (LYRICS_SKIP_YOUTUBE). The UI state has no page url, so a video is only recognised by its signs:
//    the page title ends " - YouTube", the "artist" is the host name youtube.com, or the source itself is the YouTube app.
//    Best effort: a video that looks like a song is still asked for, and a miss is silent (the engine just answers "not found").
//    YouTube MUSIC (title ends " - YouTube Music", or the source says "YouTube Music") counts as a music player: lyrics ON.
//  - Nothing to ask (no title, or no artist even after the split) = null: no lookup, no "not found" message.
import type { SpotifyState } from "../../../../shared/spotify/model";

/** true = no lyrics lookup for YouTube videos in a browser (one line to flip). */
export const LYRICS_SKIP_YOUTUBE = true;

/** The `/lyrics` query (all strings, ready for URLSearchParams). */
export interface LyricsRequest {
  title: string;
  artist: string;
  album: string;
  /** Seconds as text, "" when the player reports none. */
  duration: string;
}

type GateState = Pick<SpotifyState, "running" | "status" | "title" | "artist" | "album" | "durationMs" | "source">;

const BROWSER = /chrome|chromium|brave|\bedge\b|msedge|firefox|opera|vivaldi|\barc\b|safari|yandex|browser/i;
const NOISE = new Set([
  "official", "officiel", "officielle", "music", "video", "videoclip", "clip", "lyric", "lyrics", "paroles", "letra", "audio",
  "visualizer", "visualiser", "hd", "hq", "4k", "1080p", "720p", "mv", "explicit", "full", "with", "on", "screen",
]);
const DOMAIN = /^(https?:\/\/)?(www\.|m\.|music\.)?[a-z0-9-]+\.(com|net|org|tv|fm|io|co|fr|ma|be|de|uk|app|me|us|ru|es|it|ca|info)(\/.*)?$/i;
const SEP = /\s+[-\u2013\u2014]\s+/;

const squash = (s: string): string => (s || "").replace(/\s+/g, " ").trim();
const fold = (s: string): string => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Is every word of `s` one of the filler words of a video title ("Official Lyric Video")? Empty = false. */
function allNoise(s: string): boolean {
  const words = (s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.length > 0 && words.every((w) => NOISE.has(w));
}

/** "Song (Official Video) [HD] - Lyric Video" -> "Song". A bracket or a " - tail" is only dropped when ALL its words are filler,
 *  so "(feat. X)", "(Remastered 2011)", "(Acoustic)", "(Live)" stay. */
function stripNoise(title: string): string {
  let t = (title || "").replace(/\s*[(\[{\uFF08\u3010]([^)\]}\uFF09\u3011]*)[)\]}\uFF09\u3011]/g, (m, inner: string) => (allNoise(inner) ? "" : m));
  for (;;) {
    const m = /^(.*\S)\s+[-\u2013\u2014|]\s+([^-\u2013\u2014|]+)$/.exec(t);
    if (m && allNoise(m[2])) t = m[1];
    else break;
  }
  return squash(t);
}

function cleanArtist(artist: string): string {
  let a = squash(artist);
  if (DOMAIN.test(a)) return "";                       // a browser that has no artist reports the site ("www.youtube.com")
  a = a.replace(/\s*[-\u2013\u2014]\s*Topic$/i, "").replace(/\s*VEVO$/i, "");
  return squash(a);
}

/** The title and artist to search for. Never throws; either may come back "" (= nothing to ask). */
export function cleanTrack(title: string, artist: string): { title: string; artist: string } {
  let t = stripNoise(squash(title).replace(/\s*[-\u2013\u2014|]\s*YouTube( Music)?$/i, ""));
  let a = cleanArtist(artist);
  if (!a) {
    const m = SEP.exec(t);                              // "Artist - Title" in the title and no artist field
    if (m) {
      const left = t.slice(0, m.index).trim();
      const right = t.slice(m.index + m[0].length).trim();
      if (left && right && left.length <= 60) { a = cleanArtist(left); t = right; }
    }
  } else {
    const m = SEP.exec(t);                              // "Chappell Roan - Good Luck, Babe!" on the channel "Chappell Roan"
    if (m) {
      const left = fold(t.slice(0, m.index));
      const fa = fold(a);
      const right = t.slice(m.index + m[0].length).trim();
      if (right && left.length >= 3 && fa.length >= 3 && (left === fa || left.includes(fa) || fa.includes(left))) t = right;
    }
  }
  return { title: stripNoise(t), artist: a };
}

/** Looks like a YouTube VIDEO in a browser (or the YouTube app)? YouTube Music is NOT one. See the header. */
export function isYouTubeVideo(s: Pick<SpotifyState, "title" | "artist" | "source"> | null | undefined): boolean {
  const src = (s?.source || "").trim();
  if (/youtube/i.test(src)) return !/music/i.test(src);
  if (!BROWSER.test(src)) return false;
  const title = squash(s?.title || "");
  if (/[-\u2013\u2014|]\s*YouTube Music$/i.test(title)) return false;
  if (/[-\u2013\u2014|]\s*YouTube$/i.test(title)) return true;
  return /^(www\.|m\.)?youtube(\.com)?$/i.test(squash(s?.artist || ""));
}

/** claude 2026-12-06 (MUSIC-HIDE-BTNS, user: "when it is not a song played with a music player, only YouTube or whatever, hide the lyrics and shuffle buttons like prev / next"):
 *  is this session a plain browser / video session, i.e. NOT a music player? True for the YouTube app / site and any browser source (Brave, Chrome, Edge ...);
 *  false for Spotify and for YouTube Music (those are music players), and for every desktop player (Apple Music, VLC, Tidal ...). Used only to hide buttons (tabs/music/music.ts). */
export function isBrowserMedia(s: Pick<SpotifyState, "title" | "source"> | null | undefined): boolean {
  const src = (s?.source || "").trim();
  if (/spotify/i.test(src)) return false;
  if (/youtube/i.test(src)) return !/music/i.test(src);
  if (!BROWSER.test(src)) return false;
  return !/[-\u2013\u2014|]\s*YouTube Music$/i.test(squash(s?.title || ""));
}

/** What to ask `/lyrics` for, or null = do not look (nothing playing, no usable title + artist, or a YouTube video). */
export function lyricsRequest(s: GateState | null | undefined): LyricsRequest | null {
  if (!s || !s.running || s.status === "idle" || !squash(s.title || "")) return null;
  const duration = s.durationMs && s.durationMs > 0 ? String(Math.round(s.durationMs / 1000)) : "";
  if (/spotify/i.test(s.source || "")) {
    // Spotify: exactly what the session says (this is the old behaviour), only an empty artist cannot be searched.
    const artist = squash(s.artist || "");
    return artist ? { title: squash(s.title), artist, album: squash(s.album || ""), duration } : null;
  }
  if (LYRICS_SKIP_YOUTUBE && isYouTubeVideo(s)) return null;
  const c = cleanTrack(s.title, s.artist || "");
  if (!c.title || !c.artist) return null;
  return { title: c.title, artist: c.artist, album: "", duration };
}

/** Does this session get lyrics at all? (the lyrics button, the pill's lyric line, the ticker.) */
export function wantsLyrics(s: GateState | null | undefined): boolean {
  return lyricsRequest(s) !== null;
}
