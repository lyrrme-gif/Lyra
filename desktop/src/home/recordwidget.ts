// recordwidget.ts: the RECORD WIDGET of the Home tab. A round red button that starts and stops a recording in OBS Studio, with the running time, a pause button and (when OBS is not running) a "Start OBS" button. It shows the same recording as the Record tab (the state and the OBS connection live in tabs/recordStore.ts). Three looks (home.ts writes the size name on the box as data-size, recordwidget.css shows the right parts): small (1 x 1: the button and the time), medium (2 x 2: the button, the time, the status line and the buttons under it) and big (3 x 2: the button on the left, the rest on the right). The link to OBS is only open while this widget is on screen.

// Bring in the Widget type, so the checker knows what a Home widget must have.
import type { Widget } from "./widgets";
// Bring in the shared recording state and the OBS connection.
import { holdObs, launchAndRecord, onRec, recLinkMessage, recSeconds, recState, togglePause } from "../tabs/recordStore";
// invoke = call a Rust command (to start OBS).
import { invoke } from "@tauri-apps/api/core";

// Small icons (14 x 14 grid, drawn in the text colour).
const PAUSE = `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4.6 3v8M9.4 3v8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const PLAY = `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4.5 3.2v7.6l6.2-3.8z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;

// The box and its parts (found once, in build()).
let box: HTMLElement | undefined;
let bigBtn: HTMLButtonElement | undefined;
let timeText: HTMLElement | undefined;
let statText: HTMLElement | undefined;
let pauseBtn: HTMLButtonElement | undefined;
let obsBtn: HTMLButtonElement | undefined;
// Is the widget on screen? Only then it talks to OBS and paints.
let active = false;
// The 1-second timer that moves the clock (0 = off).
let ticker = 0;
// The short message after a failed press (shown in the status line for a moment).
let problem = "";
let problemTimer = 0;

// 75 seconds -> "1:15"; 3700 seconds -> "1:01:40".
function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Write a text only when it changed.
function put(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

// Show the recording: the button, the time, the status line, the other buttons.
function paint(): void {
  if (!box || !bigBtn || !timeText || !statText || !pauseBtn || !obsBtn) return;
  const { link, recording, paused, saving, busy, launching } = recState();
  // The state for the CSS (red pulse while recording, quiet while paused ...).
  box.dataset.link = link;
  box.dataset.rec = String(recording);
  box.dataset.paused = String(paused);
  // The big button works with a ready link, or when OBS is off (then it starts OBS and a recording), and when nothing is in flight.
  bigBtn.disabled = (link !== "ready" && link !== "offline") || busy || saving || launching;
  bigBtn.setAttribute("aria-label", recording ? "Stop recording" : link === "offline" ? "Start OBS and record" : "Start recording");
  pauseBtn.hidden = !recording;
  pauseBtn.disabled = busy || saving;
  pauseBtn.innerHTML = paused ? PLAY : PAUSE;
  pauseBtn.title = paused ? "Resume" : "Pause";
  pauseBtn.setAttribute("aria-label", pauseBtn.title);
  // "Start OBS" is only offered when OBS is not there.
  obsBtn.hidden = link !== "offline" || launching;
  // The time and the line under it.
  if (launching) {
    // The red button was pressed while OBS was off: OBS is starting, the recording follows.
    put(timeText, "Starting OBS");
    put(statText, "Recording next");
  } else if (link === "connecting") {
    put(timeText, "OBS");
    put(statText, "Connecting...");
  } else if (link === "offline") {
    put(timeText, "OBS is off");
    put(statText, "Not running");
  } else if (link === "password") {
    put(timeText, "Password");
    put(statText, "Needed for OBS");
  } else if (saving) {
    put(timeText, "Saving");
    put(statText, "One moment");
  } else if (recording) {
    put(timeText, clock(recSeconds()));
    put(statText, paused ? "Paused" : "Recording");
  } else {
    put(timeText, "Ready");
    put(statText, "Tap to record");
  }
  // A complaint from OBS replaces the status line for a moment.
  if (problem) put(statText, problem);
  // The long explanation (OBS off, password ...) is the tooltip of the time.
  timeText.title = recLinkMessage();
  // The clock only needs its timer while it moves.
  window.clearInterval(ticker);
  ticker = 0;
  if (active && recording && !paused && link === "ready") {
    ticker = window.setInterval(() => timeText && put(timeText, clock(recSeconds())), 1000);
  }
}

// A button press: ask the store; show OBS' complaint for a moment if there is one.
async function press(job: () => Promise<string>): Promise<void> {
  const message = await job();
  if (!message) return;
  problem = message;
  window.clearTimeout(problemTimer);
  problemTimer = window.setTimeout(() => {
    problem = "";
    paint();
  }, 3000);
  paint();
}

// The Record widget: its id, its name, its sizes on the Home grid and the functions that build and run it.
export const recordWidget: Widget = {
  // The name for the code (also used in the saved layout, so never change it).
  id: "record",
  // The name people read.
  label: "Record",
  // The three sizes (columns x rows): small 1 x 1 (button and time), medium 2 x 2 (with status and buttons), big 3 x 2 (button left, the rest right).
  sizes: [
    { id: "small", cols: 1, rows: 1 },
    { id: "medium", cols: 2, rows: 2 },
    { id: "big", cols: 3, rows: 2 },
  ],
  // The smallest (one cell) and the biggest (3 x 2 cells) the record widget may be made.
  limits: { minCols: 1, minRows: 1, maxCols: 3, maxRows: 2 },
  // Builds the box once.
  build: () => {
    box = document.createElement("div");
    box.className = "wrc";
    box.innerHTML = `
      <button type="button" class="wrc-big" aria-label="Start recording"><i class="wrc-dot"></i></button>
      <div class="wrc-info">
        <div class="wrc-time">OBS</div>
        <div class="wrc-stat">Connecting...</div>
        <div class="wrc-btns">
          <button type="button" class="wrc-pause" hidden></button>
          <button type="button" class="wrc-obs" hidden>Start OBS</button>
        </div>
      </div>`;
    // Find the parts and remember them.
    bigBtn = box.querySelector<HTMLButtonElement>(".wrc-big") ?? undefined;
    timeText = box.querySelector<HTMLElement>(".wrc-time") ?? undefined;
    statText = box.querySelector<HTMLElement>(".wrc-stat") ?? undefined;
    pauseBtn = box.querySelector<HTMLButtonElement>(".wrc-pause") ?? undefined;
    obsBtn = box.querySelector<HTMLButtonElement>(".wrc-obs") ?? undefined;
    // Buttons.
    bigBtn?.addEventListener("click", () => void press(launchAndRecord));
    pauseBtn?.addEventListener("click", () => void press(togglePause));
    obsBtn?.addEventListener("click", () => {
      invoke<string>("record_launch_obs").catch((reason) => {
        problem = String(reason);
        window.clearTimeout(problemTimer);
        problemTimer = window.setTimeout(() => {
          problem = "";
          paint();
        }, 3000);
        paint();
      });
    });
    // Hear every change of the shared recording state.
    onRec(paint);
    paint();
    return box;
  },
  // Called by home.ts: true = on screen (connect to OBS), false = not (let go of OBS, so it costs nothing).
  setActive: (on) => {
    active = on;
    holdObs("widget", on);
    paint();
  },
};
