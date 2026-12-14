// shazam.ts: SHAZAM ON THE PILL. While the PC listens to find a song, the closed island shows it: moving bars and "Listening…", then "Finding…" while Shazam is asked, then a SONG CHIP (cover, title, artist; a click opens the song in Spotify) or "No match". It is ONE activity called "shazam" with two forms: the MAIN form (the pill itself) and the SIDE form (a small pill beside the main pill, for when something stronger owns the main pill). It only LISTENS to the two messages Rust sends (shazam-state and shazam-result, see shazam.rs); the round itself is started by the Shazam widget on the Home tab (button or automatic mode), never by this file.

// "invoke" calls a Rust function (here shazam_open, which opens the song's link); "listen" hears the messages Rust sends.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
// Bring in the activity manager: registerActivity tells it this activity exists, showActivity / endActivity / updateActivity ask it to show, end or refresh it.
import { registerActivity, showActivity, endActivity, updateActivity } from "../activities";
// Bring in getSetting (read a setting) and onSettingChange (hear when a setting changes).
import { getSetting, onSettingChange } from "../settingsStore";

// One song as Rust sends it (the same fields as the Track struct in shazam.rs).
type Track = { ok: boolean; title: string; artist: string; album: string; cover: string; spotify: string; youtube: string; ts: number; message: string };

// The font of the page, written once. It must be the same as in shazam.css, because the width of the pill is worked out by measuring text in this font.
const FONT = 'system-ui, "Segoe UI", sans-serif';
// The longest a listening round can take on the pill (milliseconds). A safety net: if Rust never says "idle", the pill still goes away by itself.
const ROUND_MAX_MS = 25_000;
// How long "No match" stays (milliseconds).
const NO_MATCH_MS = 3000;
// The widest the song's text may be, in the main form and in the side form (pixels). Longer titles end with "...".
const TEXT_MAX = 160;
const SIDE_TEXT_MAX = 80;

// What the activity is showing right now: "listening" and "thinking" = a round runs, "found" = the song chip, "nomatch" = no song, null = nothing (the activity is not alive).
let kind: "listening" | "thinking" | "found" | "nomatch" | null = null;
// The song of the chip (the last answer from Rust).
let track: Track | null = null;
// The browser's number for the short wait after "idle", so it can be cancelled. 0 = none.
let idleTimer = 0;

// The little Spotify mark (copied from the Shazam widget) shown on the chip when the song has a link.
const SPOTIFY = `<svg class="sz-spot" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12S6.2 22.5 12 22.5 22.5 17.8 22.5 12 17.8 1.5 12 1.5zm4.86 15.12a.66.66 0 0 1-.9.22c-2.47-1.51-5.58-1.85-9.24-1.01a.66.66 0 1 1-.29-1.28c4.01-.91 7.42-.52 10.21 1.17a.66.66 0 0 1 .22.9zm1.3-2.89a.82.82 0 0 1-1.13.27c-2.83-1.74-7.14-2.24-10.48-1.23a.82.82 0 1 1-.48-1.57c3.8-1.16 8.54-.6 11.82 1.42a.82.82 0 0 1 .27 1.11zm.11-3.01c-3.39-2.01-8.98-2.2-12.21-1.21a.99.99 0 1 1-.57-1.89c3.7-1.13 9.86-.91 13.74 1.4a.99.99 0 0 1-.96 1.7z"/></svg>`;
// A music note drawn as lines: shown where a cover is missing, and on "No match".
const NOTE = `<svg class="sz-note" viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 17.5V6l9-2v11.5" /><circle cx="7" cy="17.5" r="2.5" /><circle cx="16.5" cy="15.5" r="2.5" /></svg>`;
// The moving bars (like a sound level): five thin bars that dance while listening.
const BARS = `<span class="sz-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>`;

// The two parts that both forms share: the bars (listening / finding), and the cover frame (the picture, or the note when there is none).
function partsHtml(): string {
  // The cover frame starts with the note inside; shazam.ts puts the real picture in when a song is found.
  return `${BARS}<span class="sz-cover">${NOTE}</span>`;
}

// The MAIN form: the bars or the cover, the text (one or two lines), and the Spotify mark. It is the box the manager puts inside the island.
const mainBox = document.createElement("div");
// Its id, so shazam.css can style it.
mainBox.id = "shazam-pill";
// Its content: the shared parts, then the title line, the artist line, and the Spotify mark.
mainBox.innerHTML = `${partsHtml()}<span class="sz-text"><b class="sz-title"></b><i class="sz-artist"></i></span>${SPOTIFY}`;

// The SIDE form: the shared parts and one short text line. The side pills layer puts it in a small black pill.
const sideBox = document.createElement("div");
// Its class, so shazam.css can style it.
sideBox.className = "sz-side";
// Its content.
sideBox.innerHTML = `${partsHtml()}<span class="sz-stext"></span>`;

// The pieces that change: the texts, and the two cover frames.
const titleText = mainBox.querySelector<HTMLElement>(".sz-title")!;
const artistText = mainBox.querySelector<HTMLElement>(".sz-artist")!;
const sideText = sideBox.querySelector<HTMLElement>(".sz-stext")!;
const covers = [mainBox.querySelector<HTMLElement>(".sz-cover")!, sideBox.querySelector<HTMLElement>(".sz-cover")!];
// The cover address that is painted now ("" = the note), so the picture is only loaded again when the song changes.
let paintedCover = "\u0000";

// A hidden canvas used only to measure how wide a text is.
const measure = document.createElement("canvas").getContext("2d")!;
// How wide a text is, in pixels, in the given font style (for example "700 12px").
function textWidth(text: string, style: string): number {
  // Set the font to measure with.
  measure.font = `${style} ${FONT}`;
  // Measure it, rounded up to whole pixels.
  return Math.ceil(measure.measureText(text).width);
}

// Put a text into an element, only when it really changed.
function put(element: HTMLElement, text: string): void {
  // Same text already: nothing to do.
  if (element.textContent !== text) element.textContent = text;
}

// The first line of the main form: the song's title, or what is going on.
function mainTitle(): string {
  // A round that runs.
  if (kind === "listening") return "Listening…";
  if (kind === "thinking") return "Finding…";
  // No song was found.
  if (kind === "nomatch") return "No match";
  // The song chip.
  return track?.title || "Unknown title";
}

// The second line of the main form: the artist (only on the song chip).
function mainArtist(): string {
  // Only a found song has one.
  return kind === "found" ? track?.artist || "Unknown artist" : "";
}

// Does the song chip have a link to open? Then the chip shows the Spotify mark and a click opens it.
function hasLink(): boolean {
  // Only a found song, and only when Rust gave a link.
  return kind === "found" && !!track?.spotify;
}

// Look at what is going on and write it into the two forms (texts, cover, state for the CSS). Does nothing when there is nothing to show.
function paint(): void {
  // Nothing to show.
  if (kind === null) return;
  // The main texts.
  put(titleText, mainTitle());
  put(artistText, mainArtist());
  // The side text: the same idea, shorter words.
  put(sideText, kind === "listening" ? "Listening" : kind === "thinking" ? "Finding" : kind === "nomatch" ? "No match" : track?.title || "Unknown");
  // The state for shazam.css (which parts show, the colours, the dancing bars), and whether the chip is clickable.
  for (const box of [mainBox, sideBox]) {
    box.dataset.state = kind;
    box.dataset.link = hasLink() ? "yes" : "no";
  }
  // The cover: only a found song has one; every other state shows the note.
  const wanted = kind === "found" ? track?.cover || "" : "";
  // Same picture as before: nothing to do.
  if (wanted === paintedCover) return;
  paintedCover = wanted;
  for (const frame of covers) {
    // No cover: the note.
    if (!wanted) {
      frame.innerHTML = NOTE;
      continue;
    }
    // A cover: an image; if it cannot be loaded, the note comes back.
    const image = document.createElement("img");
    image.alt = "";
    image.src = wanted;
    image.addEventListener("error", () => { frame.innerHTML = NOTE; }, { once: true });
    frame.replaceChildren(image);
  }
}

// How strong this activity is right now (the manager asks again every time it decides who is the main pill): a round that runs is strong (it only lasts ten seconds or so), the song chip a little less, "No match" weak.
function priorityNow(): number {
  // Listening or finding.
  if (kind === "listening" || kind === "thinking") return 38;
  // The song chip.
  if (kind === "found") return 36;
  // No match (and the safe default).
  return 25;
}

// The size of the island while the activity is the main pill.
function mainSize(): { width: number; height: number } {
  // The song chip: cover, two lines of text, and the Spotify mark when there is a link. It is taller, so two lines fit.
  if (kind === "found") {
    // The wider of the two lines, never wider than TEXT_MAX.
    const text = Math.min(TEXT_MAX, Math.max(textWidth(mainTitle(), "700 12px"), textWidth(mainArtist(), "500 10.5px")));
    // 12 space, 28 cover, 9 gap, the text, and the Spotify mark with its gap, 12 space.
    return { width: 12 + 28 + 9 + text + (hasLink() ? 9 + 16 : 0) + 12, height: 44 };
  }
  // The bars or the note, and one line of text.
  const text = textWidth(mainTitle(), "600 13px");
  // 14 space, 18 for the bars or the note, 8 gap, the text, 14 space. Never narrower than 120.
  return { width: Math.max(120, 14 + 18 + 8 + text + 14), height: 36 };
}

// The width of the side pill.
function sideWidth(): number {
  // The song chip: the title is cut at SIDE_TEXT_MAX.
  const text = kind === "found" ? Math.min(SIDE_TEXT_MAX, textWidth(sideText.textContent ?? "", "600 11px")) : textWidth(sideText.textContent ?? "", "600 11px");
  // 10 space, 16 for the cover or the bars, 6 gap, the text, 10 space. Never narrower than 62.
  return Math.max(62, 10 + 16 + 6 + text + 10);
}

// Is "Shazam on the pill" On in the settings?
function enabled(): boolean {
  // Anything but "off" counts as On.
  return getSetting("shazamPillEnabled") !== "off";
}

// Show the activity for a new kind of moment (or refresh it when the kind is the same). ms: how long it stays; null = until endActivity.
function present(next: "listening" | "thinking" | "found" | "nomatch", ms: number | null): void {
  // Remember the old kind, then the new one.
  const before = kind;
  kind = next;
  // Write the texts and the state first, so the size the manager asks for is right.
  paint();
  // Listening and finding are one round: going from one to the other only refreshes. Any other change shows the activity again (it gets its new time).
  const sameRound = (before === "listening" || before === "thinking") && (next === "listening" || next === "thinking");
  if (before === null || !sameRound) showActivity("shazam", ms);
  else updateActivity("shazam");
}

// Take the activity off the island (it does nothing when it is not alive).
function finish(): void {
  // Cancel a waiting "idle" check.
  window.clearTimeout(idleTimer);
  idleTimer = 0;
  // Nothing is shown any more; the end hook runs and finds nothing to do.
  if (kind !== null) {
    kind = null;
    endActivity("shazam");
  }
}

// Tell the manager about this activity. priority is a FUNCTION (priorityNow), so it follows the situation. waits: true = if something stronger takes the island, it stays alive as a side pill. ms: null = the code below gives the time for each kind. side = the small form. onEnd = the time is over: forget what was shown.
registerActivity({
  id: "shazam",
  priority: priorityNow,
  waits: true,
  ms: null,
  element: mainBox,
  size: mainSize,
  side: { element: sideBox, width: sideWidth },
  onEnd: () => {
    // The time is over (or the activity was ended on purpose).
    kind = null;
  },
});

// Start the Shazam pill. main.ts calls this once.
export function initShazamPill(): void {
  // Rust says what it is doing: "listening", "thinking" (asking Shazam) or "idle" (the round is over).
  listen<string>("shazam-state", (event) => {
    // Switched off in the settings: show nothing.
    if (!enabled()) return;
    // A round runs: show it. The safety time makes sure it never stays for ever.
    if (event.payload === "listening" || event.payload === "thinking") {
      window.clearTimeout(idleTimer);
      idleTimer = 0;
      present(event.payload, ROUND_MAX_MS);
      return;
    }
    // "idle": the answer (shazam-result) always comes just BEFORE it, so normally the chip shows already. If a round is still shown, no answer came: take it away after a short wait.
    if (event.payload === "idle" && (kind === "listening" || kind === "thinking")) {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(finish, 800);
    }
  }).catch(() => {});
  // Rust sends the answer: the song chip for a song, "No match" for none.
  listen<Track>("shazam-result", (event) => {
    // Switched off in the settings: show nothing.
    if (!enabled()) return;
    // The answer arrived, so no "idle" check is needed.
    window.clearTimeout(idleTimer);
    idleTimer = 0;
    // Remember the song.
    track = event.payload;
    // A song: the chip stays for the time in the settings. No song: a short "No match".
    if (track.ok) present("found", (Number(getSetting("shazamPillSeconds")) || 6) * 1000);
    else present("nomatch", NO_MATCH_MS);
  }).catch(() => {});
  // A click on the song chip opens the song (only when it has a link; otherwise the click goes on and opens the island as usual).
  mainBox.addEventListener("click", (event) => {
    // Only the song chip with a link reacts.
    if (!hasLink() || !track) return;
    // Do not also open the island.
    event.stopPropagation();
    // Rust opens the link in the browser or the Spotify app.
    invoke("shazam_open", { url: track.spotify }).catch(() => {});
  });
  // The pill was switched off while it shows: take it away at once.
  onSettingChange((id) => {
    if (id === "shazamPillEnabled" && !enabled()) finish();
  });
}
