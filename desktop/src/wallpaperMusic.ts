// wallpaperMusic.ts (task 101, step 4a): tells the live wallpaper page which song plays, so it can show the music scene (cover, title, synced lyrics).
// The wallpaper is a separate window, but it shares the browser storage with the island. So we simply WRITE the song into one storage key, and the wallpaper page hears it with a "storage" event (the same way it already hears the settings).

// musicNow gives the song that the music pill shows (title, artist, cover, position, lyric lines).
import { musicNow } from "./popups/music";
// getSetting reads a setting.
import { getSetting } from "./settingsStore";

// The storage key the wallpaper page reads (wallpaper.html uses the same text).
const KEY = "islet-wallpaper-music";

// One lyric line as the wallpaper page gets it: when it starts (milliseconds from the start of the song) and its text.
type Line = { t: number; text: string };

// What we write for the page.
type Published = {
  // Names the song ("title|artist"), "" when nothing plays.
  key: string;
  // The song title.
  title: string;
  // The artist.
  artist: string;
  // The cover as a picture address (empty when there is none yet).
  art: string;
  // true while the song really plays (false = paused).
  playing: boolean;
  // Where the song was (milliseconds) at the moment "at".
  position: number;
  // When "position" was measured (milliseconds since 1970). The page adds the time that passed since then.
  at: number;
  // The lyric lines (empty when there are none, yet or ever).
  lines: Line[];
};

// What we wrote last (to see whether anything changed).
let last: Published | null = null;
// The lyric lines of the current song (kept, because asking for them again and again would make the app lag).
let lines: Line[] = [];
// How many times we asked for the lyrics of the current song (we stop asking after a while).
let asked = 0;

// Write the song for the wallpaper page (a storage error, for example a full storage, is ignored).
function write(info: Published): void {
  // Remember what we wrote.
  last = info;
  // Storage can throw, so guard it.
  try {
    // Storage keeps only text, so turn the object into text.
    localStorage.setItem(KEY, JSON.stringify(info));
  } catch {
    // Nothing to do: the page just keeps its old picture.
  }
}

// Called once per second.
function tick(): void {
  // The setting is off: if we still show something, say "nothing plays" once; then do nothing at all (no cost).
  if (getSetting("wallpaperMusic") !== "on") {
    // Only write when the page may still be showing a song.
    if (last && last.key !== "") write({ key: "", title: "", artist: "", art: "", playing: false, position: 0, at: Date.now(), lines: [] });
    return;
  }
  // The song right now, without lyrics (cheap).
  const quick = musicNow(false);
  // Nothing plays: tell the page once.
  if (!quick) {
    // Forget the old lyrics.
    lines = [];
    asked = 0;
    // Only write when the last thing written was a song.
    if (!last || last.key !== "") write({ key: "", title: "", artist: "", art: "", playing: false, position: 0, at: Date.now(), lines: [] });
    return;
  }
  // The name of this song.
  const key = quick.title + "|" + quick.artist;
  // Is it a different song than before? Then the old lyrics are wrong.
  if (!last || last.key !== key) {
    lines = [];
    asked = 0;
  }
  // No lyrics yet: ask for them (the first call also starts the search). We try about 15 times, one per second, because they arrive a little later.
  if (lines.length === 0 && asked < 15) {
    // Asking also builds the lines.
    const full = musicNow(true);
    // Count the try.
    asked++;
    // Keep the lines (only the time and the text; the word timing is not needed here).
    if (full && full.lines.length > 0) lines = full.lines.map((l) => ({ t: l.t, text: l.text }));
  }
  // Where the page would think the song is now, if it counted on from our last message (only when it was playing).
  const expected = last && last.playing ? last.position + (Date.now() - last.at) : (last ? last.position : 0);
  // Did anything change that the page cannot work out by itself? A new song, play / pause, the cover or the lyrics arrived, or the song jumped (the user moved the slider): more than 1.5 seconds off.
  const changed = !last || last.key !== key || last.playing !== quick.playing || last.art !== quick.art || last.lines.length !== lines.length || Math.abs(expected - quick.position) > 1500;
  // Nothing new: stay quiet.
  if (!changed) return;
  // Tell the page.
  write({ key, title: quick.title, artist: quick.artist, art: quick.art, playing: quick.playing, position: quick.position, at: Date.now(), lines });
}

// Start the bridge. main.ts calls this once.
export function initWallpaperMusic(): void {
  // Look once per second. It costs almost nothing while the setting is off.
  window.setInterval(tick, 1000);
}
