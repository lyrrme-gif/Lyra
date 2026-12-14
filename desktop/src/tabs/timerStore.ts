// timerStore.ts: the TIMER's state and the things that change it, in one place. The Timer tab (tabs/timer.ts) and the Timer widget on Home (home/timerwidget.ts) both read it, so they always show the same timer: start it in one, and the other already counts. Later the closed pill can read it too.
// There are three MODES: "timer" (a countdown you set), "pomodoro" (focus time, then a short break, and after a few rounds a long break) and "stopwatch" (counts up). Every mode keeps its OWN state, so a pomodoro keeps running while you look at the stopwatch. The chosen mode is what the tab and the widget show.
// A countdown is kept as an END TIME (a moment on the computer's clock), not as a counter, so it stays correct while nothing is on screen. The stopwatch is kept as a START TIME plus what was counted before.

// Read settings (the lengths) and hear when one changes.
import { getSetting, onSettingChange } from "../settingsStore";

// The quick choices of the timer mode, in minutes.
export const PRESETS = [5, 10, 25, 45, 60];
// The longest timer that can be set (3 hours), in minutes.
export const MAX_MIN = 180;

// The three modes, in the order they are shown.
export type Mode = "timer" | "pomodoro" | "stopwatch";
export const MODES: Mode[] = ["timer", "pomodoro", "stopwatch"];
// The name people read for each mode.
export const MODE_LABELS: Record<Mode, string> = { timer: "Timer", pomodoro: "Pomodoro", stopwatch: "Stopwatch" };

// The parts of a pomodoro: focus time, a short break, a long break.
export type Phase = "focus" | "short" | "long";
// The name people read for each part.
export const PHASE_LABELS: Record<Phase, string> = { focus: "Focus", short: "Short break", long: "Long break" };

// The four faces: "setup" = waiting to start, "run" = counting, "paused" = stopped in the middle, "done" = a countdown reached zero (the stopwatch never gets here).
export type Face = "setup" | "run" | "paused" | "done";

// A whole number from a setting, kept between a smallest and a biggest value.
function whole(id: string, fallback: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(Number(getSetting(id)) || fallback)));
}

// The default length of the timer mode from the settings (Tabs > "Timer: default length").
export function defaultMinutes(): number {
  return whole("timerMinutes", 25, 1, MAX_MIN);
}

// The length of a pomodoro part, in minutes, from the settings.
export function phaseMinutes(phase: Phase): number {
  if (phase === "focus") return whole("pomodoroFocus", 25, 1, MAX_MIN);
  if (phase === "short") return whole("pomodoroShort", 5, 1, MAX_MIN);
  return whole("pomodoroLong", 15, 1, MAX_MIN);
}

// How many focus rounds come before the long break.
export function pomodoroRounds(): number {
  return whole("pomodoroRounds", 4, 1, 12);
}

// The state of one mode.
type Run = {
  // The face right now.
  face: Face;
  // The chosen length in minutes (timer mode only; pomodoro takes its length from the part).
  minutes: number;
  // The length of the countdown that is running or paused, in milliseconds.
  totalMs: number;
  // When it reaches zero (milliseconds on the computer's clock). Only used while it runs.
  endAt: number;
  // How much was left when it was paused, in milliseconds. Only used while paused.
  leftMs: number;
  // The id of the waiting "reached zero" alarm (so Pause or Reset can cancel it). 0 = none.
  doneTimer: number;
  // Stopwatch: when it was started (or resumed), and how much was counted before that, in milliseconds.
  startedAt: number;
  accMs: number;
};

// A fresh state.
function fresh(minutes: number): Run {
  return { face: "setup", minutes, totalMs: 0, endAt: 0, leftMs: 0, doneTimer: 0, startedAt: 0, accMs: 0 };
}

// One state per mode.
const runs: Record<Mode, Run> = { timer: fresh(25), pomodoro: fresh(25), stopwatch: fresh(0) };
// The mode that is shown.
let mode: Mode = "timer";
// The pomodoro's place: which part, and which round (1 to the number of rounds).
let phase: Phase = "focus";
let round = 1;

// The state of the shown mode.
function cur(): Run {
  return runs[mode];
}

// Everyone who wants to hear about a change (the tab, the widget).
const listeners = new Set<() => void>();

// Has initTimer() run?
let started = false;
// Take the default length from the settings, once. The tab and the widget both call this when they are built (the settings are loaded by then).
export function initTimer(): void {
  if (started) return;
  started = true;
  runs.timer.minutes = defaultMinutes();
}

// Tell everybody that something changed.
function emit(): void {
  for (const listener of listeners) listener();
}

// Listen for changes. Gives back a function that stops listening.
export function onTimer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The shown mode, and a way to change it.
export function getMode(): Mode {
  return mode;
}
export function setMode(next: Mode): void {
  if (next === mode) return;
  mode = next;
  emit();
}

// A read-only look at the shown mode, for painting.
export function timerState(): { mode: Mode; face: Face; minutes: number; totalMs: number; endAt: number; phase: Phase; round: number; rounds: number } {
  const r = cur();
  // Pomodoro has no chosen length: it is the length of the part. The stopwatch has none at all.
  const minutes = mode === "pomodoro" ? phaseMinutes(phase) : mode === "stopwatch" ? 0 : r.minutes;
  return { mode, face: r.face, minutes, totalMs: r.totalMs, endAt: r.endAt, phase, round, rounds: pomodoroRounds() };
}

// The part that comes after the current one (what the main button starts after "Time's up").
export function phaseAfter(): Phase {
  if (phase === "focus") return round >= pomodoroRounds() ? "long" : "short";
  return "focus";
}

// Milliseconds the stopwatch has counted right now.
export function elapsed(): number {
  const r = runs.stopwatch;
  return r.face === "run" ? r.accMs + (Date.now() - r.startedAt) : r.accMs;
}

// Milliseconds left right now in the shown countdown (timer or pomodoro). For the stopwatch it gives 0.
export function remaining(): number {
  const r = cur();
  if (mode === "stopwatch") return 0;
  // Running: the end time minus now. Paused: what was left. Done: nothing. Setup: the whole length.
  if (r.face === "run") return Math.max(0, r.endAt - Date.now());
  if (r.face === "paused") return r.leftMs;
  if (r.face === "done") return 0;
  return (mode === "pomodoro" ? phaseMinutes(phase) : r.minutes) * 60_000;
}

// The time to show in big digits: what is left (countdowns) or what has passed (stopwatch), in milliseconds.
export function shownMs(): number {
  return mode === "stopwatch" ? elapsed() : remaining();
}

// A read-only look at ONE mode, whichever mode is shown on the tab. The closed pill (popups/timer.ts) uses it, because a timer can run while the tab shows another mode. It does the same maths as remaining(), elapsed() and progress() above, but for the mode it is asked about.
export type RunInfo = {
  // Which mode this is.
  mode: Mode;
  // Its face: setup, run, paused or done.
  face: Face;
  // Milliseconds left (countdowns) or counted so far (stopwatch).
  ms: number;
  // The length of the countdown that runs, in milliseconds (0 for the stopwatch).
  totalMs: number;
  // How far along it is, 0 to 1: the part that has passed (countdowns) or how far into the current minute (stopwatch).
  progress: number;
  // Which pomodoro part it is in (focus / short / long), or null for the other modes.
  phase: Phase | null;
};

// The look at one mode.
export function runInfo(which: Mode): RunInfo {
  const r = runs[which];
  // The stopwatch counts up: what it counted before plus the time since it was started (while it runs).
  if (which === "stopwatch") {
    const ms = r.face === "run" ? r.accMs + (Date.now() - r.startedAt) : r.accMs;
    return { mode: which, face: r.face, ms, totalMs: 0, progress: r.face === "setup" ? 0 : (ms % 60_000) / 60_000, phase: null };
  }
  // A countdown: running = the end time minus now, paused = what was left, done = nothing, setup = the whole length.
  const whole = (which === "pomodoro" ? phaseMinutes(phase) : r.minutes) * 60_000;
  const ms = r.face === "run" ? Math.max(0, r.endAt - Date.now()) : r.face === "paused" ? r.leftMs : r.face === "done" ? 0 : whole;
  // How much has passed: nothing in setup, everything when the length is unknown, otherwise the used part.
  const progress = r.face === "setup" ? 0 : r.totalMs <= 0 ? 1 : Math.min(1, Math.max(0, 1 - ms / r.totalMs));
  return { mode: which, face: r.face, ms, totalMs: r.totalMs, progress, phase: which === "pomodoro" ? phase : null };
}

// The look at all three modes, in the order they are shown on the tab.
export function allRuns(): RunInfo[] {
  return MODES.map(runInfo);
}

// How full the ring or bar is, 0 to 1. A countdown: the part that has passed. The stopwatch: how far into the current minute it is.
export function progress(): number {
  const r = cur();
  if (mode === "stopwatch") return r.face === "setup" ? 0 : (elapsed() % 60_000) / 60_000;
  if (r.face === "setup") return 0;
  if (r.totalMs <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - remaining() / r.totalMs));
}

// Write a number with two digits (7 becomes "07").
function two(value: number): string {
  return String(value).padStart(2, "0");
}

// Turn milliseconds into the time on the page: "25:00", or "1:05:00" when it is an hour or more. Seconds are rounded UP for a countdown, so a fresh 25-minute timer shows 25:00 (not 24:59) and 00:00 only shows at the very end.
export function clockText(ms: number): string {
  // Whole seconds left, rounded up, never below 0.
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

// The stopwatch's time: seconds rounded DOWN, and with tenths of a second when asked ("01:23.4").
export function stopwatchText(ms: number, tenths: boolean): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const base = h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
  return tenths ? `${base}.${Math.floor((ms % 1000) / 100)}` : base;
}

// The clock time of a moment, for "Rings at", in the Clock's format (24-hour "14:32" or 12-hour "2:32 PM").
export function ringText(ms: number): string {
  const h12 = getSetting("clockFormat") === "12";
  return new Date(ms).toLocaleTimeString("en-GB", { hour: h12 ? "numeric" : "2-digit", minute: "2-digit", hour12: h12 });
}

// Set the "reached zero" alarm of a mode for its current end time. It fires even while nothing is on screen, so the face becomes "done" on time.
function armDone(which: Mode): void {
  const r = runs[which];
  window.clearTimeout(r.doneTimer);
  r.doneTimer = window.setTimeout(() => {
    r.doneTimer = 0;
    r.face = "done";
    emit();
  }, Math.max(0, r.endAt - Date.now()));
}

// Start a countdown of a given length in the shown mode.
function startCountdown(minutes: number): void {
  const r = cur();
  r.totalMs = minutes * 60_000;
  r.endAt = Date.now() + r.totalMs;
  r.face = "run";
  armDone(mode);
}

// The main button: Start (setup), Pause (run), Resume (paused), Again / next part (done).
export function pressGo(): void {
  const r = cur();
  if (mode === "stopwatch") {
    if (r.face === "run") {
      // Pause: keep what was counted.
      r.accMs += Date.now() - r.startedAt;
      r.face = "paused";
    } else {
      // Start or resume.
      r.startedAt = Date.now();
      r.face = "run";
    }
  } else if (r.face === "setup" || r.face === "done") {
    if (mode === "pomodoro") {
      // After "Time's up" the next part starts (the round number moves on when a break ends).
      if (r.face === "done") {
        const next = phaseAfter();
        if (phase !== "focus") round = phase === "long" ? 1 : round + 1;
        phase = next;
      }
      startCountdown(phaseMinutes(phase));
    } else {
      startCountdown(r.minutes);
    }
  } else if (r.face === "run") {
    // Pause: remember what is left and cancel the alarm.
    r.leftMs = Math.max(0, r.endAt - Date.now());
    window.clearTimeout(r.doneTimer);
    r.doneTimer = 0;
    r.face = "paused";
  } else {
    // Resume: a new end time = now + what was left.
    r.endAt = Date.now() + r.leftMs;
    r.face = "run";
    armDone(mode);
  }
  emit();
}

// The Reset button. Timer: cancel (back to setup with the same length), or in setup put the length back to the default. Pomodoro: back to the first focus round. Stopwatch: back to zero.
export function pressReset(): void {
  const r = cur();
  if (mode === "timer" && r.face === "setup") r.minutes = defaultMinutes();
  window.clearTimeout(r.doneTimer);
  r.doneTimer = 0;
  r.face = "setup";
  r.accMs = 0;
  if (mode === "pomodoro") {
    phase = "focus";
    round = 1;
  }
  emit();
}

// Choose a length (quick choice or scroll). Only the timer mode has one, and only while nothing runs or is paused. After Done, choosing a length goes back to setup.
export function choose(newMinutes: number): void {
  if (mode !== "timer") return;
  const r = runs.timer;
  if (r.face === "run" || r.face === "paused") return;
  r.minutes = Math.min(MAX_MIN, Math.max(1, newMinutes));
  r.face = "setup";
  emit();
}

// A changed length in the settings is used at once: the timer's default (only while it waits to start) and the pomodoro lengths (the display reads them live).
onSettingChange((id) => {
  if (id === "timerMinutes" && runs.timer.face === "setup") {
    runs.timer.minutes = defaultMinutes();
    emit();
  } else if (id.startsWith("pomodoro")) {
    emit();
  }
});
