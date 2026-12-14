// timer.ts: the Timer tab. Built like the other tabs (Record, Clipboard): two columns. Left: a big round DIAL, a ring that fills while time passes, with the big time and a small line inside it. Right: the mode switch (Timer, Pomodoro, Stopwatch), a status line, a row of quick choices (Timer) or round dots (Pomodoro), and the Start / Pause button with the round Reset button. Scrolling on the page sets single minutes in Timer mode (1 to 180).
// The timer itself (its state and what changes it) lives in timerStore.ts, shared with the Timer widget on Home. This file only draws it and sends the button presses to the store. The page is only painted while it is on screen.

// Bring in the Tab type, so the checker knows what a tab must have.
import type { Tab } from "./tabs";
// Bring in the shared timer: the modes, the texts and the button presses.
import { MODES, MODE_LABELS, PHASE_LABELS, PRESETS, choose, clockText, defaultMinutes, elapsed, initTimer, onTimer, phaseAfter, pressGo, pressReset, progress, remaining, ringText, setMode, stopwatchText, timerState } from "./timerStore";

// The length of the ring's line: a circle with radius 44 (in a 100 x 100 picture) is 2 x pi x 44 long.
const RING = 2 * Math.PI * 44;

// The page's parts. They are found once, in build(), and then only their text and size change.
// The box of the whole page (the mode, face and phase are written on it as data-attributes for timer.css).
let page: HTMLElement;
// The coloured part of the ring.
let ringFill: SVGCircleElement;
// The big time in the middle of the ring, and the small line under it.
let timeText: HTMLElement;
let subText: HTMLElement;
// The status line on the right.
let statText: HTMLElement;
// The Start / Pause button and the round Reset button.
let goBtn: HTMLButtonElement;
let resetBtn: HTMLButtonElement;
// The row of round dots (Pomodoro).
let dotsBox: HTMLElement;
// The three mode buttons and the five quick-choice buttons.
const modeBtns: HTMLButtonElement[] = [];
const presetBtns: HTMLButtonElement[] = [];

// Is the tab on screen? Only then it paints.
let active = false;
// The browser's number for the waiting animation frame (0 = the paint loop is not running).
let frame = 0;
// How many dots the dot row has now (so it is only rebuilt when the number of rounds changes).
let dotCount = 0;

// Write a text only when it changed (painting runs about 60 times a second, most of the time nothing changes).
function put(el: HTMLElement, text: string): void {
  // Same text: do nothing.
  if (el.textContent !== text) el.textContent = text;
}

// Show the timer as it is right now: the ring, the time, the texts, the buttons.
function paint(): void {
  // Nothing to paint before the page is built.
  if (!page) return;
  // The state of the shared timer.
  const { mode, face, minutes, totalMs, endAt, phase, round, rounds } = timerState();
  // The mode, face and part as data-attributes, so timer.css can colour things (a break is green, a paused ring is dim ...).
  page.dataset.mode = mode;
  page.dataset.face = face;
  page.dataset.phase = phase;
  // The mode switch: the chosen mode is lit.
  modeBtns.forEach((btn, i) => (btn.dataset.on = String(MODES[i] === mode)));
  // The big time: a stopwatch counts up (with tenths), the others count down.
  const text = mode === "stopwatch" ? stopwatchText(elapsed(), true) : clockText(remaining());
  put(timeText, text);
  // The size of the digits follows how long the text is, so "1:05:00" still fits inside the ring (l = short, m = medium, s = long).
  page.dataset.size = text.length <= 5 ? "l" : text.length <= 7 ? "m" : "s";
  // The ring (same as the Home widget): a countdown ring EMPTIES while the time runs down (the part that has passed is hidden); the stopwatch ring FILLS once per minute.
  ringFill.style.strokeDashoffset = (RING * (mode === "stopwatch" ? 1 - progress() : progress())).toFixed(2);
  // The length in whole minutes (timer and pomodoro), for the texts.
  const len = Math.round((face === "setup" ? minutes * 60_000 : totalMs) / 60_000);
  if (mode === "stopwatch") {
    // The stopwatch has no end: only "Ready", "Running" and "Paused".
    put(subText, face === "setup" ? "Ready" : face === "run" ? "Running" : "Paused");
    put(statText, "Counts up, no end");
    put(goBtn, face === "run" ? "Pause" : face === "paused" ? "Resume" : "Start");
  } else if (mode === "pomodoro") {
    // The name of the part ("Focus", "Short break") sits in the ring.
    put(subText, PHASE_LABELS[phase]);
    // The status line tells the round and what happens next.
    const where = `Round ${Math.min(round, rounds)} of ${rounds}`;
    if (face === "setup") put(statText, `${where} \u00b7 ${len} min`);
    else if (face === "run") put(statText, `${where} \u00b7 until ${ringText(endAt)}`);
    else if (face === "paused") put(statText, `${where} \u00b7 Paused`);
    else put(statText, `${PHASE_LABELS[phase]} over`);
    // After "over" the button starts the next part.
    put(goBtn, face === "run" ? "Pause" : face === "paused" ? "Resume" : face === "done" ? (phaseAfter() === "focus" ? "Focus" : "Break") : "Start");
    // The dots: one per round (only rebuilt when the number of rounds changes).
    if (dotCount !== rounds) {
      dotCount = rounds;
      dotsBox.replaceChildren(...Array.from({ length: rounds }, () => document.createElement("i")));
    }
    // Finished focus parts: in a focus part the earlier rounds, in a break this round too, and a focus part that just ended counts as well.
    const finished = Math.min(rounds, (phase === "focus" ? round - 1 : round) + (phase === "focus" && face === "done" ? 1 : 0));
    Array.from(dotsBox.children).forEach((dot, i) => {
      // A dot is full when its round is finished.
      (dot as HTMLElement).dataset.on = String(i < finished);
      // The round that is going on gets a ring.
      (dot as HTMLElement).dataset.now = String(i === Math.min(round, rounds) - 1);
    });
  } else {
    // The plain timer.
    put(subText, `${len} min`);
    if (face === "setup") put(statText, "Scroll to set minutes");
    else if (face === "run") put(statText, `Rings at ${ringText(endAt)}`);
    else if (face === "paused") put(statText, "Paused");
    else put(statText, "Time's up");
    put(goBtn, face === "run" ? "Pause" : face === "paused" ? "Resume" : face === "done" ? "Again" : "Start");
  }
  // Screen readers read the Reset button's name, and its job changes with the mode and the face.
  resetBtn.setAttribute("aria-label", mode === "stopwatch" ? "Reset to zero" : mode === "pomodoro" ? "Back to the first round" : face === "setup" ? `Back to ${defaultMinutes()} minutes` : "Cancel timer");
  // Light up the quick choice that matches the chosen length, and grey them out while a timer runs or is paused.
  presetBtns.forEach((btn, i) => {
    btn.dataset.on = String(mode === "timer" && PRESETS[i] === minutes);
    btn.disabled = face === "run" || face === "paused";
  });
}

// One step of the paint loop: ask for the next frame, then paint. It only runs while the tab is on screen AND something is counting (nothing else moves by itself).
function loop(): void {
  // Ask the browser to call this again before the next screen frame.
  frame = requestAnimationFrame(loop);
  // Show the time of this moment.
  paint();
}

// Start or stop the paint loop to match the situation (on screen and running = loop; anything else = no loop, just one paint).
function syncLoop(): void {
  // Should the loop run?
  const want = active && timerState().face === "run";
  if (want && frame === 0) {
    // Start it.
    frame = requestAnimationFrame(loop);
  } else if (!want && frame !== 0) {
    // Stop it.
    cancelAnimationFrame(frame);
    frame = 0;
  }
  // Paint once now, so the page is right even when nothing loops.
  if (active) paint();
}

// Find one element inside the page by its CSS selector. If it is missing the page was built wrong, so say so clearly.
function find<T extends Element>(selector: string): T {
  // Ask the page for it.
  const element = page.querySelector<T>(selector);
  // Not there: a mistake in the page text below, stop with a clear message.
  if (!element) throw new Error(`timer.ts: ${selector} is missing in the page`);
  // Give it back.
  return element;
}

// The Timer tab: its id, its name, its icon (a stopwatch, on a 20 x 20 grid) and the functions that build and run its page.
export const timerTab: Tab = {
  // The name for the code.
  id: "timer",
  // The name people read.
  label: "Timer",
  // The icon: a stopwatch (a circle with a small button on top and one hand). "currentColor" means "use the text colour".
  icon: `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="11.2" r="6.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 2.6h4M10 2.6v2.2M10 8v3.4l2 1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  // Builds the page once, at start.
  build: () => {
    // Take the default length from the settings (once for the whole app).
    initTimer();
    // Make the box of the page.
    page = document.createElement("div");
    // Its class, so timer.css can style it.
    page.className = "tmr";
    // The content. Left: the dial (a faint full ring, the coloured part on top, the time and a small line in the middle). Right: the mode switch, the status line, the quick choices or dots, and the buttons (Start and a round Reset with an arrow going around, on a 20 x 20 grid).
    page.innerHTML = `
      <div class="tmr-dial">
        <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="tmr-back" cx="50" cy="50" r="44"/><circle class="tmr-fill" cx="50" cy="50" r="44" transform="rotate(-90 50 50)"/></svg>
        <div class="tmr-center">
          <div class="tmr-time" role="timer"></div>
          <div class="tmr-sub"></div>
        </div>
      </div>
      <div class="tmr-main">
        <div class="tmr-modes">${MODES.map((m) => `<button class="tmr-mode" type="button">${MODE_LABELS[m]}</button>`).join("")}</div>
        <div class="tmr-stat"></div>
        <div class="tmr-opts">
          <div class="tmr-presets">${PRESETS.map((m) => `<button class="tmr-preset" type="button" aria-label="${m} minutes">${m}</button>`).join("")}</div>
          <div class="tmr-dots"></div>
        </div>
        <div class="tmr-controls">
          <button class="tmr-go" type="button"></button>
          <button class="tmr-reset" type="button"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 10a6.5 6.5 0 1 0 2-4.7L3.5 7.2M3.5 3.5v3.7h3.7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        </div>
      </div>`;
    // Find the parts and remember them.
    ringFill = find<SVGCircleElement>(".tmr-fill");
    timeText = find(".tmr-time");
    subText = find(".tmr-sub");
    statText = find(".tmr-stat");
    goBtn = find(".tmr-go");
    resetBtn = find(".tmr-reset");
    dotsBox = find(".tmr-dots");
    // The ring is one long line; the dash settings let us hide the part that has not passed yet.
    ringFill.style.strokeDasharray = RING.toFixed(2);
    // The mode switch: a click chooses that mode.
    page.querySelectorAll<HTMLButtonElement>(".tmr-mode").forEach((btn, i) => {
      // Remember it (paint lights up the chosen one).
      modeBtns.push(btn);
      // A click chooses the mode.
      btn.addEventListener("click", () => setMode(MODES[i]));
    });
    // The quick choices: remember each one and make a click choose its minutes.
    page.querySelectorAll<HTMLButtonElement>(".tmr-preset").forEach((btn, i) => {
      presetBtns.push(btn);
      btn.addEventListener("click", () => choose(PRESETS[i]));
    });
    // The main button and the Reset button.
    goBtn.addEventListener("click", pressGo);
    resetBtn.addEventListener("click", pressReset);
    // Scrolling on the page: one minute shorter (scroll down) or longer (scroll up). Only the plain timer has a length to set. passive: false lets us stop the page from scrolling instead.
    page.addEventListener(
      "wheel",
      (event) => {
        // Only while a length can be chosen.
        const { mode, face, minutes } = timerState();
        if (mode !== "timer" || face === "run" || face === "paused") return;
        // Do not scroll anything else.
        event.preventDefault();
        // Down = shorter, up = longer.
        choose(minutes + (event.deltaY + event.deltaX > 0 ? -1 : 1));
      },
      { passive: false },
    );
    // Whenever the shared timer changes (here, in the widget, or because it reached zero): start or stop the loop and paint.
    onTimer(syncLoop);
    // Show the starting look once, so the page is never empty.
    paint();
    // Give the page back to tabs.ts.
    return page;
  },
  // Called by tabs.ts: true = the Timer is on screen, false = it is not. The countdown itself keeps going either way (it is an end time); only the painting stops.
  setActive: (on) => {
    // Remember it.
    active = on;
    // Loop on or off to match.
    syncLoop();
  },
};
