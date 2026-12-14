// shazamwidget.ts: the SHAZAM WIDGET of the Home tab. Tap the round button and the PC listens to what it is playing (Rust: shazam_capture.rs), makes a fingerprint (shazam_sig.rs) and asks Shazam (shazam.rs). The look is copied from Lyra's Recognition tab (a round button, rings while it listens, the cover and the names when it found the song, an "Open" button for Spotify, a list of earlier songs) but the engine is Rust, so there is no Python and no history merging: Rust keeps the history file and we only ask it. Three looks (home.ts writes the size name on the box as data-size, shazamwidget.css shows the right parts): small (only the button and the cover), medium (+ title, artist and the Open button) and big (+ the list of earlier songs).

// Bring in the Widget type, so the checker knows what a Home widget must have.
import type { Widget } from "./widgets";
// "invoke" calls a Rust function; "listen" hears the messages Rust sends (the state and the result).
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
// The settings (listening time, automatic mode) and the song that plays now (the same source as the Music widget).
import { getSetting } from "../settingsStore";
import { musicNow } from "../popups/music";

// One song as Rust sends it (the same fields as the Track struct in shazam.rs).
type Track = { ok: boolean; title: string; artist: string; album: string; cover: string; spotify: string; youtube: string; ts: number; message: string };

// Automatic mode never starts two rounds closer than this (milliseconds), like Lyra (90 seconds).
const AUTO_GAP_MS = 90_000;
// How often automatic mode looks whether a new song plays (milliseconds).
const AUTO_CHECK_MS = 5_000;
// The song automatic mode handled last ("title|artist"), and when. A song is only handled once.
let lastAutoKey = "";
let lastAutoAt = 0;

// How many seconds the PC listens: the setting (Lyra uses 10; Shazam needs about 10 to be sure).
function listenSeconds(): number {
  // The setting is a number; if it is missing for any reason, use 10.
  const value = Number(getSetting("shazamSeconds"));
  return Number.isFinite(value) && value > 0 ? value : 10;
}
// How many earlier songs the big look shows.
const HISTORY_SHOWN = 6;

// The little Spotify mark (copied from Lyra) used on the Open button and on every history row.
const SPOTIFY = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12S6.2 22.5 12 22.5 22.5 17.8 22.5 12 17.8 1.5 12 1.5zm4.86 15.12a.66.66 0 0 1-.9.22c-2.47-1.51-5.58-1.85-9.24-1.01a.66.66 0 1 1-.29-1.28c4.01-.91 7.42-.52 10.21 1.17a.66.66 0 0 1 .22.9zm1.3-2.89a.82.82 0 0 1-1.13.27c-2.83-1.74-7.14-2.24-10.48-1.23a.82.82 0 1 1-.48-1.57c3.8-1.16 8.54-.6 11.82 1.42a.82.82 0 0 1 .27 1.11zm.11-3.01c-3.39-2.01-8.98-2.2-12.21-1.21a.99.99 0 1 1-.57-1.89c3.7-1.13 9.86-.91 13.74 1.4a.99.99 0 0 1-.96 1.7z"/></svg>`;
// The button's own mark: a music note with two sound arcs next to it (our own drawing, not a letter), a soft white glow around it. Used when nothing is shown yet.
const SHAZAM_ICON = `<svg viewBox="0 0 32 32" width="40" height="40" aria-hidden="true" style="overflow:visible"><g transform="translate(-2 0)" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round" style="filter:drop-shadow(0 0 3px rgba(255,255,255,.45))"><path d="M12 21.500V9.500l8.500-2V19.500"/><circle cx="9" cy="21.800" r="3" fill="currentColor"/><circle cx="17.500" cy="19.800" r="3" fill="currentColor"/><path d="M24.500 12.200c1.600 1.500 1.600 4.100 0 5.600"/><path d="M27.800 9.500c3 3.300 3 9.200 0 12.500"/></g></svg>`;
// The sound-wave picture inside the button while it listens.
const WAVE_ICON = `<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
// A music note, for a song that has no cover.
const NOTE_ICON = `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M9.500 17.500V6l9-2v11.500" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="17.500" r="2.500" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="16.500" cy="15.500" r="2.500" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;

// The box and its parts (found once, in build()).
let box: HTMLElement | undefined;
let orb: HTMLButtonElement | undefined;
let orbPicture: HTMLElement | undefined;
let title: HTMLElement | undefined;
let sub: HTMLElement | undefined;
let openBtn: HTMLButtonElement | undefined;
let listBox: HTMLElement | undefined;
// The Spotify link of the song that is shown now ("" = none, so the Open button is hidden).
let currentLink = "";
// Is a listening round running? (A second tap does nothing until it ends.)
let busy = false;

// Write a text only when it changed.
function put(el: HTMLElement | undefined, text: string): void {
  // Only touch the page when the text is different.
  if (el && el.textContent !== text) el.textContent = text;
}

// Show a picture in the round button: the cover when there is one (and it loads), else the given icon.
function setPicture(cover: string, icon: string): void {
  // Not built yet.
  if (!orbPicture) return;
  // No cover: just the icon.
  if (!cover) {
    orbPicture.innerHTML = icon;
    return;
  }
  // A cover: an image; if it cannot be loaded, fall back to the icon.
  const img = document.createElement("img");
  img.alt = "";
  img.src = cover;
  img.addEventListener("error", () => { if (orbPicture) orbPicture.innerHTML = icon; }, { once: true });
  orbPicture.replaceChildren(img);
}

// Set the whole widget to one state: idle (tap to listen), listening, thinking, found or error.
function setState(state: "idle" | "listening" | "thinking" | "found" | "error"): void {
  // The CSS reads this to draw rings, the wave and the colours.
  if (box) box.dataset.state = state;
}

// The first look: nothing found yet.
function showIdle(): void {
  // The button shows the S mark, the texts invite to tap.
  setPicture("", SHAZAM_ICON);
  put(title, "Identify music");
  put(sub, "Tap to listen");
  // No song, no Open button.
  currentLink = "";
  if (openBtn) openBtn.hidden = true;
  setState("idle");
}

// Show the answer Rust sent: a song, or the reason there is none.
function showResult(track: Track): void {
  // A song was found.
  if (track.ok) {
    setPicture(track.cover, NOTE_ICON);
    put(title, track.title || "Unknown title");
    put(sub, track.artist || "Unknown artist");
    currentLink = track.spotify || "";
    if (openBtn) openBtn.hidden = !currentLink;
    setState("found");
    return;
  }
  // No song: say why, in the widget's own words (the plain note, so the grey button does not look like the invitation).
  setPicture("", NOTE_ICON);
  put(title, "No match");
  put(sub, track.message || "Try another part of the song");
  currentLink = "";
  if (openBtn) openBtn.hidden = true;
  setState("error");
}

// Draw the list of earlier songs (big look). Each row: cover, title + artist, a Spotify button.
function showHistory(items: Track[]): void {
  // Not built yet.
  if (!listBox) return;
  // Nothing yet: one friendly line.
  if (items.length === 0) {
    listBox.replaceChildren(Object.assign(document.createElement("div"), { className: "wsz-none", textContent: "Songs you identify show up here" }));
    return;
  }
  // One row per song (only the newest few).
  const rows = items.slice(0, HISTORY_SHOWN).map((item) => {
    // The row box.
    const row = document.createElement("div");
    row.className = "wsz-row";
    // The small cover (or a grey square when there is none).
    const art = document.createElement("span");
    art.className = "wsz-row-art";
    if (item.cover) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = item.cover;
      img.addEventListener("error", () => img.remove(), { once: true });
      art.append(img);
    }
    // The two text lines.
    const text = document.createElement("span");
    text.className = "wsz-row-text";
    const t = document.createElement("b");
    t.textContent = item.title || "Unknown";
    const a = document.createElement("i");
    a.textContent = item.artist || "";
    text.append(t, a);
    // The Spotify button of this row.
    const open = document.createElement("button");
    open.type = "button";
    open.className = "wsz-row-sp";
    open.setAttribute("aria-label", "Open in Spotify");
    open.innerHTML = SPOTIFY;
    open.disabled = !item.spotify;
    open.addEventListener("click", () => { if (item.spotify) invoke("shazam_open", { url: item.spotify }).catch(() => {}); });
    // Put the parts in the row.
    row.append(art, text, open);
    return row;
  });
  // Swap the old rows for the new ones.
  listBox.replaceChildren(...rows);
}

// Ask Rust for the history file and draw it.
function loadHistory(): void {
  // Rust answers with a list of songs, newest first.
  invoke<Track[]>("shazam_history").then(showHistory).catch(() => showHistory([]));
}

// Start listening (the button was tapped).
function listenNow(): void {
  // A round is already running: ignore the tap.
  if (busy) return;
  // Show "Listening" at once (Rust confirms with its own "listening" message a moment later).
  busy = true;
  setPicture("", WAVE_ICON);
  put(title, "Listening…");
  put(sub, "Play a song on this PC");
  if (openBtn) openBtn.hidden = true;
  setState("listening");
  // Tell Rust to listen. It returns at once; the answer comes as events.
  invoke("shazam_listen", { seconds: listenSeconds() }).catch(() => {
    // Rust could not even start: free the button and say so.
    busy = false;
    showResult({ ok: false, title: "", artist: "", album: "", cover: "", spotify: "", youtube: "", ts: Date.now(), message: "Could not start listening." });
  });
}

// The Shazam widget: its id, its name, its sizes on the Home grid and the functions that build and run it.
export const shazamWidget: Widget = {
  // The name for the code (also used in the saved layout, so never change it).
  id: "shazam",
  // The name people read.
  label: "Shazam",
  // The three sizes on the Home grid (columns x rows): small 1 x 1 (the button), medium 2 x 2 (the song), big 3 x 2 (the song and the list).
  sizes: [
    { id: "small", cols: 1, rows: 1 },
    { id: "medium", cols: 2, rows: 2 },
    { id: "big", cols: 3, rows: 2 },
  ],
  // The smallest (one cell: only the button) and the biggest (3 x 2 cells: the song and the list) it may be made.
  limits: { minCols: 1, minRows: 1, maxCols: 3, maxRows: 2 },
  // Builds the box once.
  build: () => {
    // Make the box.
    box = document.createElement("div");
    // Its class, so shazamwidget.css can style it.
    box.className = "wsz";
    // The button with its rings and picture, the texts, the Open button, the wave (shown while listening) and the list of earlier songs.
    box.innerHTML = `
      <div class="wsz-main">
        <button class="wsz-orb" type="button" aria-label="Identify music"><i class="wsz-ring r1"></i><i class="wsz-ring r2"></i><i class="wsz-ring r3"></i><span class="wsz-pic"></span></button>
        <div class="wsz-copy">
          <div class="wsz-title"></div>
          <div class="wsz-sub"></div>
          <div class="wsz-wave" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>
          <button class="wsz-open" type="button" hidden>${SPOTIFY}<span>Open</span></button>
        </div>
      </div>
      <div class="wsz-list"></div>`;
    // Find the parts and remember them.
    orb = box.querySelector<HTMLButtonElement>(".wsz-orb") ?? undefined;
    orbPicture = box.querySelector<HTMLElement>(".wsz-pic") ?? undefined;
    title = box.querySelector<HTMLElement>(".wsz-title") ?? undefined;
    sub = box.querySelector<HTMLElement>(".wsz-sub") ?? undefined;
    openBtn = box.querySelector<HTMLButtonElement>(".wsz-open") ?? undefined;
    listBox = box.querySelector<HTMLElement>(".wsz-list") ?? undefined;
    // Tap the button = listen. Tap it again while the song is shown = listen again.
    orb?.addEventListener("click", listenNow);
    // The Open button opens the song in Spotify (Rust opens the browser or the app).
    openBtn?.addEventListener("click", () => { if (currentLink) invoke("shazam_open", { url: currentLink }).catch(() => {}); });
    // Rust says what it is doing: listening, thinking (asking Shazam) or idle (done).
    listen<string>("shazam-state", (event) => {
      // "idle" = the round is over.
      if (event.payload === "idle") {
        busy = false;
        return;
      }
      // The round is running (also when it was started by something else, like automatic mode).
      busy = true;
      if (event.payload === "thinking") {
        put(title, "Finding the song…");
        put(sub, "");
        setState("thinking");
      } else {
        put(title, "Listening…");
        put(sub, "Play a song on this PC");
        setState("listening");
      }
    }).catch(() => {});
    // Rust sends the answer: show it and refresh the list.
    listen<Track>("shazam-result", (event) => {
      busy = false;
      showResult(event.payload);
      loadHistory();
    }).catch(() => {});
    // Rust found covers for older songs in the background: draw the list again.
    listen("shazam-history", () => loadHistory()).catch(() => {});
    // Automatic mode: every few seconds look whether a NEW song plays; if so (and the last round was long enough ago) start a round by ourselves. Rust asks the player first, so this is instant and costs no network.
    window.setInterval(() => {
      // Only when the setting says automatic, and no round is running.
      if (getSetting("shazamAuto") !== "automatic" || busy) return;
      // Only while a song really plays (musicNow gives nothing when nothing plays).
      const now = musicNow(false);
      if (!now || !now.playing) return;
      // Each song is handled once.
      const key = `${now.title}|${now.artist}`;
      if (key === lastAutoKey) return;
      // Not too often (a song that starts right after another waits its turn and is picked up on a later look).
      if (Date.now() - lastAutoAt < AUTO_GAP_MS) return;
      // Remember it, then listen.
      lastAutoKey = key;
      lastAutoAt = Date.now();
      listenNow();
    }, AUTO_CHECK_MS);
    // Start in the idle look and fill the list.
    showIdle();
    loadHistory();
    // Give the box back to home.ts.
    return box;
  },
};
