// record.ts: the Record tab. A big red button starts and stops a recording in OBS Studio (OBS does the real recording; we only remote-control it over its WebSocket, see obsClient.ts). While recording it shows the running time and a pause button. On the right: the newest recordings from the recordings folder (click = play, folder button = show in Explorer).
// Idea from Lyra's Record tab (red button, time, pause, list of old recordings), made better: OBS tells us by itself when a recording starts or stops (so pressing record inside OBS shows up here too), the folder is asked from OBS itself when no folder is set, and a button can start OBS for you.

// Bring in the Tab type.
import type { Tab } from "./tabs";
// The shared recording state and the OBS connection (also used by the Record widget on Home).
import { applyRecordFolder, askObs, holdObs, onRec, onRecSaved, recLinkMessage, launchAndRecord, recSeconds, recState, togglePause } from "./recordStore";
// Read one setting (the recordings folder).
import { getSetting, onSettingChange } from "../settingsStore";
// invoke = call a Rust command.
import { invoke } from "@tauri-apps/api/core";

// One recording, as record.rs sends it.
type Rec = { name: string; size: number; mtime: number };

// The page's parts (found once, in build()).
let page: HTMLElement;
let bigBtn: HTMLButtonElement;
let pauseBtn: HTMLButtonElement;
let timeText: HTMLElement;
let subText: HTMLElement;
let obsBtn: HTMLButtonElement;
let listBox: HTMLElement;
let folderBtn: HTMLButtonElement;
let noteText: HTMLElement;

// Is the tab on screen?
let active = false;
// The link state the last time we painted (so a new connection reads the folder list again).
let lastLink = "";
// The 1-second timer that moves the clock (0 = off).
let ticker = 0;
// The folder the recordings are in (from the setting, or asked from OBS), empty = not known yet.
let folder = "";
// The list now on screen, as a short text, so an unchanged list is not redrawn.
let listKey = "";
// The timer that wipes the short message.
let noteTimer = 0;

// Small icons (14 x 14 grid, drawn in the text colour).
const ICONS = {
  pause: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4.6 3v8M9.4 3v8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  play: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4.5 3.2v7.6l6.2-3.8z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  folder: `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 4.2a1 1 0 0 1 1-1h2.4l1.2 1.3H11a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`,
};

// 75 seconds -> "1:15"; 3700 seconds -> "1:01:40".
function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// A file size in a few letters.
function sizeText(bytes: number): string {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`;
  if (bytes >= 1048576) return `${Math.round(bytes / 1048576)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// "Dec 11, 20:01" in the person's own style.
function whenText(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Show a short message in the header for a moment.
function note(text: string, bad = false): void {
  noteText.textContent = text;
  noteText.dataset.bad = String(bad);
  noteText.dataset.show = "true";
  window.clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => (noteText.dataset.show = "false"), 2200);
}

// Draw the big button, the clock and the lines, from the state variables.
function paint(): void {
  if (!page) return;
  const { link, recording, paused, saving, busy, launching } = recState();
  // The page carries the state for the CSS (red pulse while recording, dim while paused ...).
  page.dataset.link = link;
  page.dataset.rec = String(recording);
  page.dataset.paused = String(paused);
  // The buttons only work with a ready link; the big one also not while a request or the saving is in flight.
  bigBtn.disabled = (link !== "ready" && link !== "offline") || busy || saving || launching;
  pauseBtn.hidden = !recording;
  pauseBtn.disabled = busy || saving;
  pauseBtn.innerHTML = paused ? ICONS.play : ICONS.pause;
  pauseBtn.title = paused ? "Resume" : "Pause";
  pauseBtn.setAttribute("aria-label", pauseBtn.title);
  bigBtn.setAttribute("aria-label", recording ? "Stop recording" : link === "offline" ? "Start OBS and record" : "Start recording");
  // "Start OBS" is only offered when OBS is not there.
  obsBtn.hidden = link !== "offline" || launching;
  // The clock and the line under it.
  if (launching) {
    // The red button was pressed while OBS was off: OBS is starting, the recording follows.
    timeText.textContent = "Starting OBS";
    subText.textContent = "Recording next";
  } else if (link === "connecting") {
    timeText.textContent = "OBS";
    subText.textContent = "Connecting...";
  } else if (link === "offline") {
    timeText.textContent = "OBS is off";
    subText.textContent = "Not running";
  } else if (link === "password") {
    timeText.textContent = "Password";
    subText.textContent = "Needed for OBS";
  } else if (saving) {
    timeText.textContent = "Saving";
    subText.textContent = "One moment";
  } else if (recording) {
    timeText.textContent = clock(recSeconds());
    subText.textContent = paused ? "Paused" : "Recording";
  } else {
    timeText.textContent = "Ready";
    subText.textContent = "Tap to record";
  }
  // The clock only needs its timer while it moves.
  window.clearInterval(ticker);
  ticker = 0;
  if (active && recording && !paused && link === "ready") {
    ticker = window.setInterval(() => (timeText.textContent = clock(recSeconds())), 1000);
  }
}

// Find the recordings folder: the setting if it has one, else the folder OBS itself records into.
async function findFolder(): Promise<string> {
  const chosen = String(getSetting("recordFolder") ?? "").trim();
  if (chosen) return chosen;
  // No folder chosen: first let OBS get its own folder back (after a reset), then ask for it.
  await applyRecordFolder();
  try {
    const answer = await askObs("GetRecordDirectory");
    return String(answer.recordDirectory ?? "").replace(/\//g, "\\");
  } catch {
    return "";
  }
}

// Read the folder and draw the list.
async function refreshList(): Promise<void> {
  // Work out the folder (a changed setting is picked up here).
  folder = await findFolder();
  folderBtn.hidden = !folder;
  if (!folder) {
    drawList([], "Start OBS once, or choose a folder in Settings.");
    return;
  }
  try {
    const items = await invoke<Rec[]>("record_list", { folder });
    drawList(items, "Your recordings will show up here.");
  } catch (reason) {
    drawList([], String(reason));
  }
}

// Draw the rows (only when the list really changed, so nothing flickers).
function drawList(items: Rec[], emptyText: string): void {
  const key = `${folder}\n` + items.map((item) => `${item.name}|${item.mtime}|${item.size}`).join("\n");
  if (key === listKey) return;
  listKey = key;
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "rc-empty";
    empty.textContent = emptyText;
    listBox.replaceChildren(empty);
    return;
  }
  listBox.replaceChildren(...items.map(makeRow));
}

// Build one row of the list.
function makeRow(item: Rec): HTMLElement {
  const row = document.createElement("div");
  row.className = "rc-row";
  // The main part is a button: a press plays the recording.
  const main = document.createElement("button");
  main.type = "button";
  main.className = "rc-main";
  main.title = "Play";
  const playIcon = document.createElement("span");
  playIcon.className = "rc-play";
  playIcon.innerHTML = ICONS.play;
  const text = document.createElement("span");
  text.className = "rc-text";
  const name = document.createElement("span");
  name.className = "rc-name";
  // The name without its ending.
  name.textContent = item.name.replace(/\.[a-z0-9]{2,4}$/i, "");
  const meta = document.createElement("span");
  meta.className = "rc-meta";
  meta.textContent = `${whenText(item.mtime)} · ${sizeText(item.size)}`;
  text.append(name, meta);
  main.append(playIcon, text);
  main.addEventListener("click", () => fileAction(item, "open"));
  // The small button: show in Explorer.
  const reveal = document.createElement("button");
  reveal.type = "button";
  reveal.className = "rc-reveal";
  reveal.title = "Show in Explorer";
  reveal.setAttribute("aria-label", "Show in Explorer");
  reveal.innerHTML = ICONS.folder;
  reveal.addEventListener("click", () => fileAction(item, "reveal"));
  row.append(main, reveal);
  return row;
}

// Open a recording or show it in Explorer.
function fileAction(item: Rec, action: string): void {
  invoke<string>("record_action", { folder, name: item.name, action }).catch((reason) => note(String(reason), true));
}

// The big button and the pause button: ask the store, and show OBS' complaint if there is one.
async function press(job: () => Promise<string>): Promise<void> {
  const problem = await job();
  if (problem) note(problem, true);
}

// The store changed (link, recording, pause ...): paint, and read the folder list again when OBS has just connected.
function onChange(): void {
  const { link } = recState();
  if (link !== lastLink) {
    // Connected now (or not connected any more): the folder can be a new one.
    lastLink = link;
    void refreshList();
  }
  // The long explanation is the tooltip of the clock.
  if (page) timeText.title = recLinkMessage();
  paint();
}

// The Record tab.
export const recordTab: Tab = {
  id: "record",
  label: "Record",
  // The icon: a ring with a dot in it.
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.6" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="10" r="2.9" fill="currentColor"/></svg>`,
  build: () => {
    page = document.createElement("div");
    page.className = "rc";
    page.innerHTML = `
      <div class="rc-left">
        <button class="rc-big" type="button" aria-label="Start recording"><i class="rc-dot"></i></button>
        <div class="rc-info">
          <div class="rc-time">OBS</div>
          <div class="rc-sub">Connecting...</div>
        </div>
        <button class="rc-pause" type="button" hidden></button>
        <button class="rc-obs" type="button" hidden>Start OBS</button>
      </div>
      <div class="rc-right">
        <div class="rc-head">
          <div class="rc-cap">Recordings</div>
          <div class="rc-note" data-show="false"></div>
          <button class="rc-folder" type="button" title="Open the folder" aria-label="Open the folder" hidden></button>
        </div>
        <div class="rc-list"></div>
      </div>`;
    // Find the parts.
    const get = <T extends Element>(selector: string): T => {
      const element = page.querySelector<T>(selector);
      if (!element) throw new Error(`record.ts: ${selector} is missing in the page`);
      return element;
    };
    bigBtn = get(".rc-big");
    pauseBtn = get(".rc-pause");
    timeText = get(".rc-time");
    subText = get(".rc-sub");
    obsBtn = get(".rc-obs");
    listBox = get(".rc-list");
    folderBtn = get(".rc-folder");
    noteText = get(".rc-note");
    folderBtn.innerHTML = ICONS.folder;
    // Button presses.
    bigBtn.addEventListener("click", () => void press(launchAndRecord));
    pauseBtn.addEventListener("click", () => void press(togglePause));
    folderBtn.addEventListener("click", () => {
      invoke<string>("record_open_folder", { folder }).catch((reason) => note(String(reason), true));
    });
    obsBtn.addEventListener("click", () => {
      invoke<string>("record_launch_obs")
        .then((message) => note(message))
        .catch((reason) => note(String(reason), true));
    });
    // Hear every change of the shared recording state, and every finished recording (the file needs a moment to be complete, then it joins the list).
    onRec(onChange);
    onRecSaved(() => {
      note("Saved");
      window.setTimeout(() => void refreshList(), 900);
    });
    // A changed folder setting reads the list again.
    onSettingChange((id) => {
      if (id === "recordFolder") void refreshList();
    });
    paint();
    return page;
  },
    setActive: (on) => {
    active = on;
    // Connect while the tab is on screen, disconnect when it is not (no traffic for a tab nobody sees).
    holdObs("tab", on);
    // A list from the setting works even before OBS answers.
    if (on) void refreshList();
    paint();
  },
};
