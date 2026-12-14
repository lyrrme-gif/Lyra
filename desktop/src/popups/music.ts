// music.ts: the MUSIC PILL (page side), step M2a = the basic look: album picture on the left, song title (and artist) in the middle, a small moving wave on the right.
// The Rust side (src-tauri/src/media.rs) watches every app that has a Windows media session and sends "media-state" (the list of all sessions) and "media-art" (an album picture when it is ready). This file only picks ONE session and draws it.
// It has its own box and tells the activity manager (activities.ts) about itself; it never touches any other pop-up. Placement (left / middle / right), styles and lyrics come in later steps (M3-M5).

// Bring in listen: it lets this page hear the messages the Rust side sends.
import { listen } from "@tauri-apps/api/event";
// Bring in invoke: it calls a command written in Rust (here "media_snapshot", to get what is already playing when the page starts).
import { invoke } from "@tauri-apps/api/core";
// Bring in the activity manager: registerActivity tells it this pill exists, showActivity / endActivity show and hide it (showActivity also resizes it).
// Guessed word times for lines that have none.
import { guessWords } from "../lyricsGuess";
import { registerActivity, showActivity, endActivity } from "../activities";
// Bring in the settings store: getSetting reads a setting, onSettingChange tells us when one changes.
import { getSetting, onSettingChange } from "../settingsStore";

// Bring in the app list: which apps have played, which are switched off, and which are browsers.
import { rememberApps, isAppOff, isBrowser, onAppsChange } from "../musicList";

// One media session, exactly as Rust sends it (see MediaSession in media.rs).
type Session = {
  // The id of the app that plays (for example "Spotify.exe").
  app: string;
  // The song title.
  title: string;
  // The artist.
  artist: string;
  // The album (often empty).
  album: string;
  // "playing", "paused" or "stopped".
  status: string;
  // "music", "video", "image" or "unknown" (used by the "Music only" filter in step M2b).
  kind: string;
  // Where the song is, in milliseconds, at the time "updated_at" (used by lyrics later).
  position_ms: number;
  // How long the song is, in milliseconds (0 = unknown).
  duration_ms: number;
  // When "position_ms" was measured, in milliseconds since 1970.
  updated_at: number;
  // How fast it plays (1.0 = normal).
  rate: number;
  // Changes when the song changes; tells us which album picture belongs to it.
  art_key: string;
  // true = the session Windows itself shows as "current".
  current: boolean;
  // Repeat mode of the player: "off", "all" (whole list), "one" (this song), or "none" = the player has no repeat.
  repeat: string;
};
// An album picture message, as Rust sends it (see MediaArt in media.rs). "data" is empty when the song has no picture.
type Art = { app: string; key: string; data: string };
// What media_snapshot gives back: all sessions, and the pictures we have (app id -> [art key, picture]).
type Snapshot = { sessions: Session[]; arts: Record<string, [string, string]> };

// The height of the pill, the same as the closed island.
const HEIGHT = 36;
// The space on the left and right of the content, away from the round ends of the island.
const SIDE = 14;
// How wide the album part is for each art style (the cover plus the record that sticks out). style.css uses the same numbers. Unknown style = plain cover.
const ART_WIDTH: Record<string, number> = { rounded: 24, sleeve: 34, label: 30 };
// How wide the wave is for each wave style (style.css uses the same numbers). Unknown style = 18.
const WAVE_WIDTH: Record<string, number> = { bars: 18, equalizer: 18, sine: 28, pulse: 18 };
// The space between the picture, the text and the wave.
const GAP = 10;
// The most width the text may take; longer titles get "..." at the end.
const TEXT_MAX = 170;
// Lyric lines are longer than song names, so they get more room.
const LYRIC_MAX = 520;
// A hidden drawing surface, used only to measure how wide a text really is (it is never shown).
const measurer = document.createElement("canvas").getContext("2d");
// The same font the song text uses in style.css, so the measured width is the real width.
const TEXT_FONT = "500 12px system-ui, sans-serif";

// The three places a part can be put, from left to right.
const PLACES = ["left", "middle", "right"] as const;

// The box of this pill. It is built here once and put into the island by the manager.
const box = document.createElement("div");
// Give it an id, so style.css can style it.
box.id = "music-popup";
// Its content: the album part (a wrapper with a record behind and the cover with its image inside), the text (title on top), and the wave (4 small elements the css draws as bars, a line or ripples). paint() fills them.
box.innerHTML = '<div class="mu-artwrap"><i class="mu-disc"></i><div class="mu-art"><img alt=""></div></div><span class="mu-text"></span><div class="mu-wave"><i></i><i></i><i></i><i></i></div>';
// The whole album part: record behind + cover. This is the part the user moves between the places.
const artWrap = box.querySelector<HTMLElement>(".mu-artwrap")!;
// The cover box (it shows a grey square with a note while there is no picture).
const artBox = box.querySelector<HTMLElement>(".mu-art")!;
// The picture itself.
const artImage = box.querySelector<HTMLImageElement>(".mu-art img")!;
// The text.
const text = box.querySelector<HTMLElement>(".mu-text")!;

// Every session Rust told us about last time.
let sessions: Session[] = [];
// The album pictures we know: app id -> the art key and the picture of that app's song.
const arts = new Map<string, Art>();
// The three parts, each with the setting that says where it goes.
const parts: [HTMLElement, string][] = [[artWrap, "musicArtPlace"], [text, "musicTextPlace"], [box.querySelector<HTMLElement>(".mu-wave")!, "musicWavePlace"]];
// One holder per place; they stay in the box and the parts move between them.
const slots = PLACES.map((place) => {
  // The holder.
  const slot = document.createElement("div");
  // Its classes, for style.css.
  slot.className = `mu-slot mu-${place}`;
  // Into the pill, in left to right order.
  box.append(slot);
  // Keep it.
  return slot;
});
// The session shown now (null = none).
let shown: Session | null = null;

// Is the pill switched on in the settings?
function enabled(): boolean {
  // The setting is the word "on" or "off".
  return getSetting("musicPill") === "on";
}

// May this session be shown, given the music filters?
function allowed(s: Session): boolean {
  // "Music only" hides what Windows calls a video.
  if (getSetting("musicOnly") === "on" && s.kind === "video") return false;
  // All browsers can be switched off at once.
  if (getSetting("musicBrowsers") === "off" && isBrowser(s.app)) return false;
  // And single apps from the list.
  return !isAppOff(s.app);
}

// Choose the ONE session to show: the "current" one if it plays or is paused, else the first one that plays. Stopped sessions are never shown.
function pick(): Session | null {
  // Only sessions with a title that are playing or paused can be shown.
  const usable = sessions.filter((s) => allowed(s) && s.title.trim() !== "" && (s.status === "playing" || s.status === "paused"));
  // The one Windows calls current, if it is usable.
  const current = usable.find((s) => s.current);
  // A playing one beats a paused "current" one (you switched to another player).
  const playing = usable.find((s) => s.status === "playing");
  // Playing current first, then any playing one, then the paused current one, then nothing.
  if (current && current.status === "playing") return current;
  // Any session that plays.
  if (playing) return playing;
  // The paused current one (so pausing does not make the pill vanish at once).
  return current ?? null;
}

// The words shown in the middle: "Title · Artist", or only the title when there is no artist.
// ---- Lyrics ----
// One timed line, and the answer Rust sends as the event "lyrics".
type LyricLine = { t: number; text: string; words?: { t: number; text: string }[] };
// A word lights up this many milliseconds early.
const WORD_LEAD_MS = 40;
type Lyrics = { key: string; lines: LyricLine[]; error: boolean };
// The lines of the song named by lyricsKey (empty = none yet, or none exist).
let lyricLines: LyricLine[] = [];
// The song we last asked about.
let lyricsKey = "";
// The timer that wakes us when the next line starts.
let lyricTimer = 0;
// A line appears this many milliseconds early, so it can be read as it is sung.
const LEAD_MS = 150;

// Does the user want lyrics as the text?
function wantsLyrics(): boolean {
  return getSetting("musicText") === "lyrics" && getSetting("musicTextPlace") !== "off";
}

// Where the song is now: the last reported position plus the time passed since (only while playing).
function positionNow(session: Session): number {
  const passed = session.status === "playing" ? (Date.now() - session.updated_at) * (session.rate || 1) : 0;
  return session.position_ms + passed;
}

// Asks Rust for the lyrics when the shown song changes.
function askLyrics(session: Session): void {
  const key = `${session.title}|${session.artist}`;
  if (key === lyricsKey) return;
  lyricsKey = key;
  lyricLines = [];
  invoke("lyrics_get", { key, title: session.title, artist: session.artist, album: session.album, durationMs: Math.round(session.duration_ms) }).catch(() => {});
}

// The line being sung now ("" = before the first line, a pause, or no lyrics).
function currentLine(session: Session): string {
  if (!wantsLyrics() || lyricsKey !== `${session.title}|${session.artist}`) return "";
  const at = positionNow(session) + LEAD_MS;
  let words = "";
  for (const line of lyricLines) {
    if (line.t > at) break;
    words = line.text;
  }
  return words.trim();
}

// The words to animate for the line on show (null = show it as a whole line: style "line", no word timing, or no line).
function currentWords(session: Session): { t: number; text: string }[] | null {
  if (getSetting("musicLyricStyle") === "line" || !currentLine(session)) return null;
  const at = positionNow(session) + LEAD_MS;
  const line = lyricLines.filter((l) => l.t <= at).pop();
  if (!line) return null;
  // Real word times when the service has them.
  if (line.words) return line.words;
  // Otherwise guess them, if the user wants that.
  if (getSetting("musicLyricGuess") !== "on") return null;
  const next = lyricLines.find((l) => l.t > line.t);
  return guessWords(line.text, line.t, next ? next.t : null);
}

// The text that can be seen right now: in the "grow" style only the words sung so far (at least the first).
function visibleText(session: Session): string {
  const words = getSetting("musicLyricStyle") === "grow" ? currentWords(session) : null;
  if (!words) return label(session);
  const at = positionNow(session) + WORD_LEAD_MS;
  return words.filter((w, i) => i === 0 || w.t <= at).map((w) => w.text).join("").trim();
}

// Marks the words that have been sung (only class changes, so it is cheap).
function lightWords(): void {
  if (!shown) return;
  const words = currentWords(shown);
  if (!words) return;
  const at = positionNow(shown) + WORD_LEAD_MS;
  Array.from(text.children).forEach((span, i) => span.classList.toggle("sung", i < words.length && words[i].t <= at));
  // A too-long line follows the singing: keep the newest sung word about two thirds along.
  const newest = Array.from(text.querySelectorAll("span.sung")).pop();
  if (!newest) return;
  const end = newest.getBoundingClientRect().right - text.getBoundingClientRect().left + text.scrollLeft;
  text.scrollTo({ left: Math.max(0, end - text.clientWidth * 0.66), behavior: "smooth" });
}

// The running slide of a too-long line (0 = none).
let slideFrame = 0;

// A too-long line with no word timing on show: slide it at a steady pace from its start to its end.
function slideLine(): void {
  cancelAnimationFrame(slideFrame);
  // Only for a lyric line that is shown whole; timed words are followed in lightWords instead.
  if (!shown || !currentLine(shown) || currentWords(shown)) return;
  const session = shown;
  const at = positionNow(session) + LEAD_MS;
  const line = lyricLines.filter((l) => l.t <= at).pop();
  if (!line) return;
  const next = lyricLines.find((l) => l.t > line.t);
  // How long the line is on show (capped, so a long break does not make the slide crawl).
  const total = Math.min(6500, next ? next.t - line.t : 4000);
  const step = () => {
    // How far the text sticks out.
    const extra = text.scrollWidth - text.clientWidth;
    // Wait a moment at the start, arrive a little before the end.
    const done = Math.min(1, Math.max(0, (positionNow(session) + LEAD_MS - line.t - 600) / Math.max(500, total - 1200)));
    text.scrollLeft = Math.max(0, extra) * done;
    if (done < 1 && session.status === "playing") slideFrame = requestAnimationFrame(step);
  };
  slideFrame = requestAnimationFrame(step);
}

// Sets one timer for the next line or word (no constant checking).
function waitForNextLine(): void {
  window.clearTimeout(lyricTimer);
  if (!shown || shown.status !== "playing" || !wantsLyrics()) return;
  const at = positionNow(shown) + LEAD_MS;
  const next = lyricLines.find((line) => line.t > at);
  // How long until the next line, and until the next word of this line.
  const waits = next ? [next.t - at] : [];
  const now = positionNow(shown) + WORD_LEAD_MS;
  const word = currentWords(shown)?.find((w) => w.t > now);
  if (word) waits.push(word.t - now);
  // Wake up for whichever comes first.
  if (waits.length) lyricTimer = window.setTimeout(refresh, Math.max(20, Math.min(...waits) / (shown.rate || 1)));
}

// The text of the pill: the sung line when there is one, else the song name.
function label(session: Session): string {
  const sung = currentLine(session);
  if (sung) return sung;
  // Leave out an empty artist.
  return session.artist.trim() ? `${session.title} · ${session.artist}` : session.title;
}

// The width of the text: its real measured width (cut at TEXT_MAX; long titles get "..." at the end).
function textWidth(): number {
  // No song or no drawing surface: no width.
  if (!shown || !measurer) return 0;
  // Use the same font as the text on screen.
  measurer.font = TEXT_FONT;
  // The real width, rounded up, plus 2 px so the last letter is never clipped.
  return Math.min(wantsLyrics() ? LYRIC_MAX : TEXT_MAX, Math.ceil(measurer.measureText(visibleText(shown)).width) + 2);
}
// The width one place needs: its parts side by side with a gap between them.
function slotWidth(place: string): number {
  // The widths of the parts put in this place.
  const widths = parts.filter(([, id]) => getSetting(id) === place).map(([element]) => (element === artWrap ? ART_WIDTH[String(getSetting("musicArtStyle"))] ?? 24 : element === text ? textWidth() : WAVE_WIDTH[String(getSetting("musicWaveStyle"))] ?? 18));
  // Their sum plus the gaps (0 when the place is empty).
  return widths.reduce((sum, w) => sum + w, 0) + Math.max(0, widths.length - 1) * GAP;
}

// The size the island needs for the pill with the song shown now.
function size(): { width: number; height: number } {
  // The widths of the three places; an empty place (0) takes no room at all.
  const filled = PLACES.map(slotWidth).filter((w) => w > 0);
  // The filled places side by side with a gap between them (no empty gaps, nothing is kept centred).
  const inner = filled.reduce((sum, w) => sum + w, 0) + Math.max(0, filled.length - 1) * GAP;
  // Never narrower than a small pill.
  return { width: Math.max(70, SIDE * 2 + inner), height: HEIGHT };
}
// Move every part into the place chosen in the settings.
function arrange(): void {
  // Place by place. IMPORTANT: a part is only moved when its place really changed, because moving an element in the page restarts its CSS animation (the wave would jump back to the start at every music message).
  slots.forEach((slot, index) => {
    // The parts that belong in this place, always in the order art, text, wave.
    const wanted = parts.filter(([, id]) => getSetting(id) === PLACES[index]).map(([element]) => element);
    // The parts that are in this place now.
    const present = Array.from(slot.children);
    // Same parts in the same order: leave them alone (this keeps the wave running smoothly).
    if (wanted.length === present.length && wanted.every((element, i) => element === present[i])) return;
    // Something changed: put exactly the wanted parts here (a part set to "off" is in no list, so it leaves the pill).
    slot.replaceChildren(...wanted);
  });
  // A part set to "off" must be in no place at all (at the very start the parts still sit directly in the box, so take them out too).
  for (const [element, id] of parts) {
    // Off = the setting is not one of the three places; remove() does nothing when it is already out.
    if (!PLACES.some((place) => place === getSetting(id))) element.remove();
  }
  // The text gets the same width the island was sized with (written only when it differs).
  const width = `${textWidth()}px`;
  // Skip the write when nothing changed.
  if (text.style.width !== width) text.style.width = width;
}

// Put the chosen session onto the pill.
function paint(): void {
  // Nothing to draw without a session.
  if (!shown) return;
  // Put the parts where the user wants them.
  arrange();
  // The words in the middle (written only when they really changed, so a repeated message does nothing).
  const words = label(shown);
  // The timed words of this line, if they are to be animated.
  const timed = currentWords(shown);
  // Rebuild the text only when the line or the style changes.
  const textKey = `${timed ? `${getSetting("musicLyricStyle")}${timed.length}` : "plain"}|${words}`;
  if (text.dataset.key !== textKey) {
    text.dataset.key = textKey;
    // The style decides how not-yet-sung words look (css).
    text.dataset.lyric = timed ? String(getSetting("musicLyricStyle")) : "";
    if (timed) {
      // One span per word.
      text.replaceChildren(...timed.map((w) => Object.assign(document.createElement("span"), { textContent: w.text })));
    } else {
      text.textContent = words;
    }
    text.title = words;
    // A new line starts at its beginning.
    text.scrollLeft = 0;
  }
  // Lyrics slide instead of ending in three dots (song names keep the dots).
  text.classList.toggle("lyric", currentLine(shown) !== "");
  lightWords();
  // The look of the album picture and of the wave: style.css reads these two words (data-art = rounded / circle / sharp / vinyl, data-wave = bars / equalizer / dots). Written only when different, so nothing restarts.
  const artStyle = String(getSetting("musicArtStyle"));
  // Same word as before: skip the write.
  if (box.dataset.art !== artStyle) box.dataset.art = artStyle;
  // The wave look, the same way.
  const waveStyle = String(getSetting("musicWaveStyle"));
  // Skip the write when nothing changed.
  if (box.dataset.wave !== waveStyle) box.dataset.wave = waveStyle;
  // The wave moves while it plays and rests while paused (style.css reads this class).
  box.classList.toggle("paused", shown.status !== "playing");
  // The picture of this app, only if it belongs to THIS song (a late picture of the old song is ignored).
  const art = arts.get(shown.app);
  // The picture to use, or an empty text for none.
  const data = art && art.key === shown.art_key ? art.data : "";
  // Only change the image when it really changed (no flicker).
  if (artImage.getAttribute("src") !== (data || null)) {
    // A picture: show it.
    if (data) artImage.src = data;
    // No picture: remove it, so the grey square with the note shows.
    else artImage.removeAttribute("src");
  }
  // The class "has-art" tells style.css whether to show the image or the note.
  artBox.classList.toggle("has-art", data !== "");
  // The small form: the same picture (only changed when it really changed), the title, and rest / move for the bars.
  if (sideImage.getAttribute("src") !== (data || null)) {
    // A picture: show it.
    if (data) sideImage.src = data;
    // None: remove it, so the grey frame shows.
    else sideImage.removeAttribute("src");
  }
  // sides.css shows the image only when this class is on.
  sideCover.classList.toggle("has-art", data !== "");
  // The title (only written when it changed).
  if (sideText.textContent !== shown.title) sideText.textContent = shown.title;
  // The bars rest while paused.
  sideBox.classList.toggle("paused", shown.status !== "playing");
}

// The SMALL form of the music pill: a tiny cover, the song title and three tiny bars. While a stronger activity (record, Shazam ...) owns the main pill, music shows like this as a side pill beside it. style: src/popups/sides.css.
const sideBox = document.createElement("div");
// Its class, so sides.css can style it.
sideBox.className = "mu-side";
// Its content: the cover (with its picture inside), the title, the three bars.
sideBox.innerHTML = '<span class="mu-s-cover"><img alt=""></span><span class="mu-s-text"></span><span class="mu-s-wave"><i></i><i></i><i></i></span>';
// The small cover frame and its picture.
const sideCover = sideBox.querySelector<HTMLElement>(".mu-s-cover")!;
const sideImage = sideBox.querySelector<HTMLImageElement>(".mu-s-cover img")!;
// The small title.
const sideText = sideBox.querySelector<HTMLElement>(".mu-s-text")!;

// The width of the small form in pixels: 10 space, 16 cover, 6 gap, the title (never wider than 76), 6 gap, 10 bars, 10 space. sides.css uses the same numbers.
function sideWidth(): number {
  // Measure the title in the font sides.css gives it.
  if (measurer) measurer.font = "600 11px system-ui, sans-serif";
  // The title's width (a rough guess of 6 pixels per letter when measuring is impossible).
  const title = sideText.textContent ?? "";
  const measured = measurer ? Math.ceil(measurer.measureText(title).width) : title.length * 6;
  // Add everything up; never narrower than 70.
  return Math.max(70, 10 + 16 + 6 + Math.min(76, measured) + 6 + 10 + 10);
}

// How strong the music pill is right now (the manager asks again every time it decides who is the main pill): a song that plays is 20, a paused one only 6 (so Discord, 15, takes the main pill then).
function priorityNow(): number {
  // Playing or not.
  return shown && shown.status === "playing" ? 20 : 6;
}

// Tell the manager about this pill. priority is a FUNCTION (priorityNow). waits: true = when something stronger takes the island, music stays alive as a side pill (it has a small form) and comes back afterwards. ms: null = it stays while music plays.
registerActivity({ id: "music", priority: priorityNow, waits: true, ms: null, element: box, size, side: { element: sideBox, width: sideWidth } });

// What the pill looked like the last time it was drawn (a short text). When the next message would draw exactly the same, we do nothing at all: no redrawing, no new glide. Windows sends many messages (a position update every few seconds), and each useless redraw made the wave stutter.
let lastKey = "";

// Decide whether the pill should be on the island right now, and show or hide it.
function refresh(): void {
  // The session to show (none while the pill is off).
  shown = enabled() && parts.some(([, id]) => getSetting(id) !== "off") ? pick() : null;
  // Nothing to show: take it off the island (does nothing when it is not there).
  if (!shown) {
    // The next song starts from a clean slate.
    lastKey = "";
    // End it.
    window.clearTimeout(lyricTimer);
    cancelAnimationFrame(slideFrame);
    endActivity("music");
    // Done.
    return;
  }
  // Fetch lyrics for a new song, and set the timer for the next line (also when nothing else changed: the user may have jumped in the song).
  if (wantsLyrics()) askLyrics(shown);
  waitForNextLine();
  // The picture that belongs to this song (its length is enough to tell "has / has not / another picture").
  const art = arts.get(shown.app);
  // Everything that changes what is drawn: the song, play / pause, the picture, and where the three parts are.
  const key = [label(shown), visibleText(shown), getSetting("musicLyricStyle"), shown.app, shown.title, shown.artist, shown.status, art && art.key === shown.art_key ? art.data.length : 0, ...parts.map(([, id]) => getSetting(id)), getSetting("musicArtStyle"), getSetting("musicWaveStyle")].join("|");
  // Nothing new to draw: leave the pill (and its running wave) alone.
  if (key === lastKey) {
    // Same line: only light the next word (and keep a sliding line in step).
    lightWords();
    slideLine();
    return;
  }
  // Remember it for next time.
  lastKey = key;
  // Draw the song.
  paint();
  slideLine();
  // Show it (or keep it shown). This also makes the island glide to the width the new text needs.
  showActivity("music");
}

// Show the pill with a made-up song, for the console test (no player needed). Give "paused" to see the resting wave.
export function testMusic(status: "playing" | "paused" = "playing"): void {
  // Pretend Rust sent one session.
  sessions = [{ app: "test", title: "Blinding Lights", artist: "The Weeknd", album: "After Hours", status, kind: "music", position_ms: 0, duration_ms: 200000, updated_at: Date.now(), rate: 1, art_key: "test", current: true, repeat: "off" }];
  // Show it.
  refresh();
}

// Start the music part. main.ts calls this once.
export function initMusic(): void {
  // Console test only (notch.musicOff() in main.ts sends this message): pretend nothing plays any more.
  window.addEventListener("music-test-off", () => {
    // No sessions.
    sessions = [];
    // Take the pill off the island.
    refresh();
  });
  // Rust sends the whole list whenever something changes (new song, play, pause, an app opens or closes).
  listen<Session[]>("media-state", (event) => {
    // Remember it.
    sessions = event.payload;
    // Add apps we never saw to the list in the settings.
    rememberApps(sessions.map((s) => s.app));
    // Show, hide or repaint the pill.
    refresh();
  }).catch(() => {});
  // Rust sends an album picture when it is ready (a moment after the song changes).
  // Lyrics arriving from Rust (lines first, maybe again with word timing). An answer for an older song is ignored.
  listen<Lyrics>("lyrics", (event) => {
    if (event.payload.key !== lyricsKey) return;
    lyricLines = event.payload.lines;
    // After an error, ask again next time this song is shown.
    if (event.payload.error) lyricsKey = "";
    else refresh();
  }).catch(() => {});
  listen<Art>("media-art", (event) => {
    // Remember it for its app.
    arts.set(event.payload.app, event.payload);
    // Repaint, so the picture appears.
    refresh();
  }).catch(() => {});
  // An app was switched on or off in the settings window: choose again.
  onAppsChange(refresh);
  // A setting changed: the music switches show, hide or change the pill.
  onSettingChange((id) => {
    // Only the music settings matter here.
    if (id.startsWith("music")) refresh();
  });
  // Ask Rust what already plays (the page may start after the first message). The ".catch" keeps a plain browser tab (no Rust there) from showing an error.
  invoke<Snapshot>("media_snapshot").then((snapshot) => {
    // The sessions.
    sessions = snapshot.sessions;
    // Add them to the app list too.
    rememberApps(sessions.map((s) => s.app));
    // The pictures: turn [key, data] pairs into Art records.
    for (const [app, [key, data]] of Object.entries(snapshot.arts)) arts.set(app, { app, key, data });
    // Show what plays.
    refresh();
  }).catch(() => {});
}

// The song for the Music tab (src/tabs/music.ts). wantLines = also fetch the lyrics.
export function musicNow(wantLines: boolean) {
  const s = pick(); // same filters as the pill
  if (!s) return null; // nothing playing
  const key = `${s.title}|${s.artist}`; // names this song
  if (wantLines && tabAsked !== key) { tabAsked = key; askLyrics(s); } // ask once per song
  const art = arts.get(s.app); // its cover, if it arrived
  return { app: s.app, title: s.title, artist: s.artist, playing: s.status === "playing", repeat: s.repeat, duration: s.duration_ms, position: positionNow(s), art: art && art.key === s.art_key ? art.data : "", lines: wantLines && lyricsKey === key ? lyricLines.map((l, i, all) => ({ t: l.t, text: l.text, words: l.words ?? (getSetting("musicLyricGuess") === "on" ? guessWords(l.text, l.t, all[i + 1]?.t ?? null) : undefined) })) : [] }; // lines only when asked: building them on every call made the tab lag
}
let tabAsked = ""; // the last song the tab asked lyrics for
