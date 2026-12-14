// record.ts: the RECORDING ON THE PILL. While OBS records, the closed island shows it: a red dot, the recorded time and the word REC. It is ONE activity called "record" that has two forms: the MAIN form (the pill itself: dot + time + REC / Paused / Saving) and the SIDE form (a small pill beside the main pill: dot + time) for when something stronger owns the main pill. When OBS has finished saving the file, the pill shows a green "Saved" chip for a few seconds. The state itself lives in tabs/recordStore.ts; this file only READS it (and listens when it changes), it never starts or stops a recording. To read the state the page needs a link to OBS, so while the setting "Record on the pill" is On this file asks recordStore to keep that link open (holdObs).

// Bring in the activity manager: registerActivity tells it this activity exists, showActivity / endActivity / updateActivity ask it to show, end or refresh it.
import { registerActivity, showActivity, endActivity, updateActivity } from "../activities";
// Bring in getSetting (read a setting) and onSettingChange (hear when a setting changes).
import { getSetting, onSettingChange } from "../settingsStore";
// Bring in the recording's state: recState says what OBS is doing, recSeconds counts the time, onRec tells us about every change, onRecSaved tells us that a file was saved, holdObs keeps the link to OBS open.
import { recState, recSeconds, onRec, onRecSaved, holdObs } from "../tabs/recordStore";
// Bring in the helper that writes milliseconds as 00:00 (the stopwatch's text, rounded down).
import { stopwatchText } from "../tabs/timerStore";

// The font of the page, written once. It must be the same as in record.css, because the width of the pill is worked out by measuring text in this font.
const FONT = 'system-ui, "Segoe UI", sans-serif';

// What the activity is showing right now: "run" = a recording that runs (or is paused / being saved), "saved" = the "Saved" chip, null = nothing (the activity is not alive).
let kind: "run" | "saved" | null = null;
// True from the moment OBS says a file was saved until the chip's time is over (or a new recording starts).
let savedOn = false;
// The text of the time (or "Saved") and of the word next to it, as painted last. The width of the pill is measured from them.
let shownTime = "";
let shownLabel = "";
// The browser's number for the once-in-a-while update, so it can be stopped. 0 = it is not running.
let ticker = 0;
// A short description of the size and the priority as they were last given to the manager, to notice when they change.
let lastSig = "";

// The mark that both forms show: a red dot (while recording) or a green check (on the "Saved" chip). record.css shows the right one for the state.
function markHtml(): string {
  // The dot is a plain span; the check is a small drawing on a 24 x 24 grid (a round line, so the ends are soft).
  return `<span class="rp-dot"></span><svg class="rp-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 L10 17.5 L19 7" /></svg>`;
}

// The MAIN form: the mark, the time, and a word (REC, Paused, Saving). It is the box the manager puts inside the island.
const mainBox = document.createElement("div");
// Its id, so record.css can style it.
mainBox.id = "record-pill";
// Its content.
mainBox.innerHTML = `${markHtml()}<span class="rp-time"></span><span class="rp-label"></span>`;

// The SIDE form: the mark and the time only. The side pills layer puts it in a small black pill.
const sideBox = document.createElement("div");
// Its class, so record.css can style it.
sideBox.className = "rp-side";
// Its content.
sideBox.innerHTML = `${markHtml()}<span class="rp-time"></span>`;

// The pieces that change while the time runs: the two time texts and the word.
const timeTexts = [mainBox.querySelector<HTMLElement>(".rp-time")!, sideBox.querySelector<HTMLElement>(".rp-time")!];
const labelText = mainBox.querySelector<HTMLElement>(".rp-label")!;

// A hidden canvas used only to measure how wide a text is.
const measure = document.createElement("canvas").getContext("2d")!;
// How wide a text is, in pixels, in the given font style (for example "600 15px"). Every digit is measured as a 0, the widest digit, so the width does not change while the digits change.
function textWidth(text: string, style: string): number {
  // Set the font to measure with.
  measure.font = `${style} ${FONT}`;
  // Measure it, rounded up to whole pixels.
  return Math.ceil(measure.measureText(text.replace(/\d/g, "0")).width);
}

// Put a text into an element, only when it really changed (so the page does no needless work 4 times a second).
function put(element: HTMLElement, text: string): void {
  // Same text already: nothing to do.
  if (element.textContent !== text) element.textContent = text;
}

// The word that says what the recording is doing: it is being saved, it is paused, or it just records.
function stateName(): "saving" | "paused" | "live" {
  // OBS is writing the file (the time has stopped).
  if (recState().saving) return "saving";
  // The recording is paused.
  if (recState().paused) return "paused";
  // Normal recording.
  return "live";
}

// How strong this activity is right now (the manager asks again every time it decides who is the main pill): the "Saved" chip is strong for its short life, a running recording is stronger than a timer's last minute, a paused or saving one is weaker.
function priorityNow(): number {
  // The "Saved" chip.
  if (kind === "saved") return 42;
  // Paused or being saved: something is still going on, but nothing is moving.
  if (stateName() !== "live") return 30;
  // A recording that runs.
  return 40;
}

// Look at the recording and write what it says into the two forms (the time, the word, the mark). Does nothing when there is nothing to show.
function paint(): void {
  // The "Saved" chip: the message, no word next to it.
  if (kind === "saved") {
    shownTime = "Saved";
    shownLabel = "";
  } else {
    // A recording: the time so far (seconds rounded down) and the word for its state.
    shownTime = stopwatchText(recSeconds() * 1000, false);
    const name = stateName();
    shownLabel = name === "saving" ? "Saving" : name === "paused" ? "Paused" : "REC";
  }
  // Write the texts.
  for (const element of timeTexts) put(element, shownTime);
  put(labelText, shownLabel);
  // The state for record.css (colours, pulse, which mark shows): "saved", "saving", "paused" or "live".
  const state = kind === "saved" ? "saved" : stateName();
  for (const box of [mainBox, sideBox]) box.dataset.state = state;
}

// The size of the island while the recording is the main pill. Wide enough for its content with a little space on both sides.
function mainSize(): { width: number; height: number } {
  // The "Saved" chip: a mark and the message.
  if (kind === "saved") return { width: Math.max(110, 14 + 16 + 8 + textWidth(shownTime, "600 15px") + 14), height: 36 };
  // A recording: a dot, the time and the word.
  const label = shownLabel ? 8 + textWidth(shownLabel, "600 11px") : 0;
  return { width: Math.max(130, 14 + 12 + 8 + textWidth(shownTime, "600 15px") + label + 14), height: 36 };
}

// The width of the side pill: mark and text with a little space around them.
function sideWidth(): number {
  // 10 space, 12 mark, 6 gap, the text, 10 space.
  return Math.max(62, 10 + 12 + 6 + textWidth(shownTime, "600 11px") + 10);
}

// A short text of everything the manager depends on (the priority and both sizes), to see when something changed and the manager must be told.
function signature(): string {
  // Join them with a bar.
  return `${kind}|${priorityNow()}|${mainSize().width}|${sideWidth()}`;
}

// The once-in-a-while update (4 times a second while a recording runs): repaint the time, and tell the manager if the priority or a size changed.
function tick(): void {
  // Write the new time.
  paint();
  // The manager is told only when something it depends on has changed (the hours appearing).
  const sig = signature();
  if (sig !== lastSig) {
    lastSig = sig;
    updateActivity("record");
  }
}

// Start the once-in-a-while update, if it does not run yet.
function startTicker(): void {
  // Already running: nothing to do.
  if (ticker) return;
  // Four times a second is enough for a clock that shows whole seconds.
  ticker = window.setInterval(tick, 250);
}

// Stop the once-in-a-while update.
function stopTicker(): void {
  // Cancel it and forget its number.
  window.clearInterval(ticker);
  ticker = 0;
}

// Is the setting "Record on the pill" On?
function enabled(): boolean {
  // Anything but "off" counts as On.
  return getSetting("recordPillEnabled") !== "off";
}

// Make the activity match the recording: the ONE function that decides what the pill shows, called after every change of the recording or of a setting.
function sync(): void {
  // What OBS says right now.
  const st = recState();
  // A recording that runs: the link is up and OBS records.
  const recording = enabled() && st.link === "ready" && st.recording;
  // A new recording ends the "Saved" chip, and so does switching the pill off.
  if (recording || !enabled()) savedOn = false;
  // What to show: the recording, else the "Saved" chip while it lasts, else nothing.
  const want = recording ? "run" : enabled() && savedOn ? "saved" : null;
  // Nothing to show.
  if (want === null) {
    // Stop the clock.
    stopTicker();
    // End the activity if it is alive (its end hook runs sync again, which finds nothing to do).
    if (kind !== null) {
      kind = null;
      endActivity("record");
    }
    return;
  }
  // Remember what it showed before, and what it shows now.
  const before = kind;
  kind = want;
  // Write the texts and the state first, so the size the manager asks for is right.
  paint();
  // Remember the size and priority we gave it.
  lastSig = signature();
  // A new kind (nothing before, or run <-> saved): show the activity again. The chip stays for the time in the settings, a recording stays until it ends.
  if (before !== want) showActivity("record", want === "saved" ? (Number(getSetting("recordSavedSeconds")) || 2.5) * 1000 : null);
  // The same kind: only tell the manager to look again (paused, saving, a new size).
  else updateActivity("record");
  // Keep the time moving while a recording shows; the chip needs no clock.
  if (want === "run") startTicker();
  else stopTicker();
}

// Tell the manager about this activity. priority is a FUNCTION (priorityNow), so it follows the situation. waits: true = if something stronger takes the island, the recording stays alive as a side pill. ms: null = it stays until it ends. side = the small form. onEnd = when the activity ends (the chip's time is over), forget the chip and look again: a new recording may already run.
registerActivity({
  id: "record",
  priority: priorityNow,
  waits: true,
  ms: null,
  element: mainBox,
  size: mainSize,
  side: { element: sideBox, width: sideWidth },
  onEnd: () => {
    // The chip is over (or the activity was ended on purpose).
    savedOn = false;
    kind = null;
    // A recording may still need the pill.
    sync();
  },
});

// Start the recording pill. main.ts calls this once.
export function initRecordPill(): void {
  // Hear every change of the recording.
  onRec(sync);
  // OBS finished saving a file: show the "Saved" chip. (recordStore already set the recording to "not running" before it tells us.)
  onRecSaved(() => {
    // Only when the pill is switched on.
    if (!enabled()) return;
    // The chip is wanted from now on.
    savedOn = true;
    // Update what the pill shows.
    sync();
  });
  // A changed setting of ours is used at once: the switch also opens or closes the link to OBS.
  onSettingChange((id) => {
    if (id === "recordPillEnabled") {
      // The link is only open while the pill is On (the Record tab and the widget open it by themselves when they need it).
      holdObs("pill", enabled());
      sync();
    }
    // A new chip time is used the next time the chip shows, nothing to do now.
  });
  // Open the link now if the pill is On.
  holdObs("pill", enabled());
  // Show what is already going on (a recording that was running before this started).
  sync();
}
