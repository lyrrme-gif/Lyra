// Timer tab, v6 "Nusa layout" (built from the user's screenshot of the Nusa Pomodoro widget).
//
//   header   the mode name (bold)
//   left     grey caption ("Focus · 1 of 4"), the BIG time (rolling digits), "25 min" + a purple status word ("Ready"),
//            a thin progress bar
//   divider  one thin vertical line
//   right    grey label ("This round") + gradient Start pill + round reset button, then ONE segmented bar with a dot
//            between the segments and a label under each, then a grey summary line.
//            pomodoro = rounds 1 2 3 4 Long (the dots are the breaks) · timer = quick minutes 5 10 25 45 60 (click one,
//            scroll for single minutes) · stopwatch = the four quarters of the current minute
//   pager    chevrons at both sides + dots at the bottom switch Timer / Pomodoro / Stopwatch (only while nothing runs)
//
// Cost notes (same rules as the Music tab): no blur / backdrop-filter, only opacity + transform animate.
// All control goes through the backend's /timers/control.

import { h, svg } from "../../../../shared/views/dom";
import { isEco } from "../../../../shared/core/eco";
import { State } from "../../../../shared/core/state";
import type { ViewActions, ViewHost } from "../../views/views";
import { tabBar } from "../tabBar";
import { buildTabHeader } from "../tabHeader";
import { clockText, labelText, ringFraction, valueMs, type TimerItem, type TimersPayload } from "../../timerChip";
import "./timerLyra.css";

const BASE = "http://127.0.0.1:8765";

// ── shared store: island.onTimers() feeds it, the view listens ────────────────
let current: TimersPayload = { items: [], now: Date.now() };
const listeners = new Set<() => void>();
export function setTimerItems(p: TimersPayload) {
  current = p;
  for (const fn of listeners) fn();
}

async function control(body: Record<string, unknown>): Promise<void> {
  try {
    const r = await fetch(`${BASE}/timers/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => null);
    if (data && Array.isArray(data.items)) setTimerItems({ items: data.items, now: Number(data.now) || Date.now() });
  } catch { /* backend offline: nothing to do */ }
}

type Mode = "timer" | "pomodoro" | "stopwatch";
const MODES: Array<[Mode, string]> = [["timer", "Timer"], ["pomodoro", "Pomodoro"], ["stopwatch", "Stopwatch"]];
const PRESETS = [5, 10, 25, 45, 60];
const MAX_MIN = 180;
const POMO_PLAN = [25, 5, 25, 5, 25, 5, 25, 15]; // minutes: focus, break, focus, break, focus, break, focus, long break
const ROUND_LABELS = ["1", "2", "3", "4", "Long"];
const WATCH_LABELS = ["15", "30", "45", "60 s"];
const SEG_MAX = 5;

// 24 px grid stroke icons
const ICO_RESET = "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5";
const ICO_LEFT = "M15 5l-7 7 7 7";
const ICO_RIGHT = "M9 5l7 7-7 7";
// mode icons for the bottom bar (24 px grid, stroke)
const ICO_MODE: Record<Mode, string> = {
  timer: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  pomodoro: "M12 8c-4 0-7 3-7 6.5S8 21 12 21s7-3 7-6.5S16 8 12 8zM12 8c0-2 1-4 3-5M12 8c-1-1.5-3-2-5-1.5",
  stopwatch: "M10 2h4M12 14l3-3M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
};

function fmtMinutes(m: number): string {
  const hh = Math.floor(m / 60), mm = m % 60;
  return hh > 0 ? `${hh}:${String(mm).padStart(2, "0")}:00` : `${m}:00`;
}
function fmtLong(min: number): string {
  const hh = Math.floor(min / 60), mm = min % 60;
  return hh > 0 ? (mm > 0 ? `${hh} h ${mm} min` : `${hh} h`) : `${mm} min`;
}
/** A mark under the bar of a running timer: whole minutes from 5 min up, m:ss up to there, seconds for tiny timers. */
function markLabel(sec: number): string {
  if (sec >= 300) return String(Math.round(sec / 60));
  if (sec >= 60) { const m = Math.floor(sec / 60), s = Math.round(sec % 60); return `${m}:${String(s).padStart(2, "0")}`; }
  return `${Math.round(sec)}s`;
}

const clockAt = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const stop = (e: Event) => e.stopPropagation();
const guard = (b: HTMLElement) => { for (const ev of ["pointerdown", "mousedown"]) b.addEventListener(ev, stop); };
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Text only when it changed (the tick runs ~4 times a second). */
const put = (n: HTMLElement, s: string) => { if (n.textContent !== s) n.textContent = s; };

// ── rolling digits: every digit is a strip 0-9 that slides (transform only) ───
function makeRoller() {
  const root = h("div", { class: "lt-time", role: "timer" });
  let strips: Array<HTMLElement | null> = [];
  let last = "";
  let force = false;
  let intro = false; // next build starts at 0 and rolls up
  let stag = false;  // entrance: digits roll one after the other

  function build(text: string) {
    root.replaceChildren();
    strips = [];
    for (const ch of text) {
      if (ch >= "0" && ch <= "9") {
        const strip = h("span", { class: "lt-strip" });
        for (let n = 0; n < 10; n++) strip.append(h("span", { text: String(n) }));
        if (stag) strip.style.transitionDelay = `${strips.length * 60}ms`;
        root.append(h("span", { class: "lt-dg" }, strip));
        strips.push(strip);
      } else {
        root.append(h("span", { class: "lt-sep", text: ch }));
        strips.push(null);
      }
    }
  }
  function set(text: string) {
    if (text === last && !force) return;
    force = false;
    const rebuild = text.length !== last.length || !strips.length;
    if (rebuild) {
      root.classList.add("snap");
      build(text);
      for (let i = 0; i < text.length; i++) strips[i]?.style.setProperty("--d", intro ? "0" : text[i]);
      void root.offsetWidth;
      root.classList.remove("snap");
    }
    for (let i = 0; i < text.length; i++) strips[i]?.style.setProperty("--d", text[i]);
    intro = false;
    last = text;
    root.classList.toggle("long", text.length > 5);
    root.setAttribute("aria-label", text);
  }
  /** Put every digit back to 0 without animating; the next set() rolls them to the real value. */
  function zero() {
    root.classList.add("snap");
    for (const s of strips) s?.style.setProperty("--d", "0");
    void root.offsetWidth;
    root.classList.remove("snap");
    force = true;
    intro = true;
  }
  /** Entrance: digits roll one after the other. */
  function stagger(on: boolean) {
    stag = on;
    strips.forEach((s, i) => { if (s) s.style.transitionDelay = on ? `${i * 60}ms` : ""; });
  }
  return { el: root, set, zero, stagger };
}

// ── the segmented bar (up to 5 segments, a dot between them, a label under each) ──
interface SegState {
  labels: string[];
  fill: number[];   // 0..1 per segment
  dot: number[];    // 0..1 per dot between two segments
  cur: number;      // the segment whose label is bright (-1 = none)
  mintSeg: number;  // a segment painted mint (the long break), -1 = none
  mintDot: number;  // a dot painted mint (a short break), -1 = none
}

function makeSegs(onPick: (i: number) => void) {
  const root = h("div", { class: "lt-segs", "aria-hidden": "true" });
  const cells: HTMLElement[] = [], fills: HTMLElement[] = [], labs: HTMLElement[] = [], dots: HTMLElement[] = [];
  for (let i = 0; i < SEG_MAX; i++) {
    const fill = h("b", { class: "lt-sf" });
    const lab = h("span", { class: "lt-sl" });
    const cell = h("button", { class: "lt-sc", type: "button", tabindex: "-1" }, h("i", { class: "lt-sb" }, fill), lab);
    guard(cell);
    cell.addEventListener("click", (e) => { e.stopPropagation(); onPick(i); });
    cells.push(cell); fills.push(fill); labs.push(lab);
    root.append(cell);
    if (i < SEG_MAX - 1) {
      const d = h("i", { class: "lt-sd" });
      dots.push(d);
      root.append(d);
    }
  }
  function paint(s: SegState) {
    const n = s.labels.length;
    for (let i = 0; i < SEG_MAX; i++) {
      const on = i < n;
      cells[i].style.display = on ? "" : "none";
      if (!on) continue;
      fills[i].style.transform = `scaleX(${clamp01(s.fill[i] ?? 0).toFixed(3)})`;
      fills[i].classList.toggle("m", i === s.mintSeg);
      put(labs[i], s.labels[i]);
      cells[i].classList.toggle("cur", i === s.cur);
    }
    for (let i = 0; i < SEG_MAX - 1; i++) {
      const on = i < n - 1;
      dots[i].style.display = on ? "" : "none";
      if (!on) continue;
      const v = clamp01(s.dot[i] ?? 0);
      dots[i].style.setProperty("--v", v.toFixed(2));
      dots[i].classList.toggle("on", v > 0);
      dots[i].classList.toggle("m", i === s.mintDot);
    }
  }
  return { el: root, paint };
}

type PomoPhase = "focus" | "break" | "long";

/** rd = 1..4 (which focus round), p = 0..1 progress of the CURRENT phase. */
function pomoState(rd: number, ph: PomoPhase, p: number): SegState {
  const fill: number[] = [], dot: number[] = [];
  for (let i = 0; i < 4; i++) fill.push(ph === "focus" ? (i < rd - 1 ? 1 : i === rd - 1 ? p : 0) : ph === "break" ? (i <= rd - 1 ? 1 : 0) : 1);
  fill.push(ph === "long" ? p : 0);
  for (let i = 0; i < 4; i++) {
    dot.push(i === 3 ? (ph === "long" ? 1 : 0)
      : ph === "long" ? 1
      : ph === "break" ? (i < rd - 1 ? 1 : i === rd - 1 ? p : 0)
      : (i < rd - 1 ? 1 : 0));
  }
  return { labels: ROUND_LABELS, fill, dot, cur: ph === "long" ? 4 : rd - 1, mintSeg: ph === "long" ? 4 : -1, mintDot: ph === "break" ? rd - 1 : -1 };
}

/** n equal segments filled left to right by `frac` (0..1); a dot lights when the segment before it is full. */
function evenState(labels: string[], frac: number): SegState {
  const n = labels.length;
  const fill = labels.map((_, i) => clamp01(frac * n - i));
  const dot = labels.slice(1).map((_, i) => (fill[i] >= 1 ? 1 : 0));
  return { labels, fill, dot, cur: Math.min(n - 1, Math.floor(frac * n)), mintSeg: -1, mintDot: -1 };
}

export function buildTimer(actions?: ViewActions): ViewHost {
  let mode: Mode = "pomodoro";
  let minutes = 25;
  let active = false;

  // header: the SHARED tab header (tabs/tabHeader.ts): mode name on the left, date + time on the right
  const hdr = buildTabHeader("Pomodoro");
  const head = hdr.el;
  head.classList.add("lt-rise");
  head.style.setProperty("--n", "0");

  // ── left: caption, time, "25 min  Ready", progress ──────────────────────────
  const roller = makeRoller();
  const cap = h("div", { class: "lt-cap" });
  const dur = h("span", { class: "lt-dur" });
  const stat = h("span", { class: "lt-stat" });
  const pfill = h("b", { class: "lt-pfill" });
  const left = h("div", { class: "lt-left lt-rise", style: "--n:1" }, cap, roller.el, h("div", { class: "lt-meta" }, dur, stat), h("div", { class: "lt-prog" }, pfill));

  // ── right: label + Start + reset, the segmented bar, the summary ────────────
  const rlabel = h("div", { class: "lt-rlabel" });
  const goBtn = h("button", { class: "lt-go", type: "button" }) as HTMLButtonElement;
  const resetBtn = h("button", { class: "lt-reset", type: "button" }, svg(ICO_RESET, 16, { fill: "none", stroke: 2 })) as HTMLButtonElement;
  guard(goBtn); guard(resetBtn);
  const segs = makeSegs((i) => {
    if (mode !== "timer" || el.dataset.face === "run") return;
    minutes = PRESETS[i];
    paintSetup();
  });
  const sum = h("div", { class: "lt-sum" });
  const right = h("div", { class: "lt-right lt-rise", style: "--n:2" }, h("div", { class: "lt-rtop" }, rlabel, goBtn, resetBtn), segs.el, sum);
  const body = h("div", { class: "lt-body" }, left, right);

  // ── pager: chevrons + dots ──────────────────────────────────────────────────
  const prev = h("button", { class: "lt-nav lt-prev", type: "button", "aria-label": "Previous" }, svg(ICO_LEFT, 16, { fill: "none", stroke: 2.2 })) as HTMLButtonElement;
  const next = h("button", { class: "lt-nav lt-next", type: "button", "aria-label": "Next" }, svg(ICO_RIGHT, 16, { fill: "none", stroke: 2.2 })) as HTMLButtonElement;
  const dotEls = new Map<Mode, HTMLButtonElement>();
  const pager = h("div", { class: "lt-dots lt-rise", style: "--n:3", role: "tablist" });
  /** Switch to a page (dots, chevrons and the bottom bar all use it); a running timer cannot change page. */
  const pick = (m: Mode) => {
    if (el.dataset.face === "run" || m === mode) return;
    const dir = MODES.findIndex(([x]) => x === m) > MODES.findIndex(([x]) => x === mode) ? 1 : -1;
    mode = m;
    syncSetup(dir);
  };
  for (const [m, label] of MODES) {
    const d = h("button", { class: "lt-dot", type: "button", role: "tab", "aria-label": label }) as HTMLButtonElement;
    guard(d);
    d.addEventListener("click", (e) => { e.stopPropagation(); pick(m); });
    dotEls.set(m, d);
    pager.append(d);
  }

  // ── bottom bar: the island grows by this bar while the pointer rests at the bottom of the tab ──
  const barBtns = new Map<Mode, HTMLButtonElement>();
  const bar = h("div", { class: "lt-bar", role: "tablist", "aria-label": "Mode", "aria-hidden": "true" });
  for (const [m, label] of MODES) {
    const b = h("button", { class: "lt-bb", type: "button", role: "tab", "aria-label": label, title: label },
      svg(ICO_MODE[m], 18, { fill: "none", stroke: 2 })) as HTMLButtonElement;
    guard(b);
    b.addEventListener("click", (e) => { e.stopPropagation(); pick(m); });
    barBtns.set(m, b);
    bar.append(b);
  }
  // No Calendar button here any more (user 2026-11-28: "remove the calendar tab on the right"); it was a divider + calendar icon after the mode icons. Calendar is still a view (wheel, voice, Home). Back = re-add the `if (actions) { bar.append(h("i", { class: "lt-bb-sep" })); ... calBtn ... actions.setView("calendar") }` block here.
  guard(prev); guard(next);
  const step = (dir: number) => {
    if (el.dataset.face === "run") return;
    const i = MODES.findIndex(([m]) => m === mode);
    mode = MODES[(i + dir + MODES.length) % MODES.length][0];
    syncSetup(dir);
  };
  prev.addEventListener("click", (e) => { e.stopPropagation(); step(-1); });
  next.addEventListener("click", (e) => { e.stopPropagation(); step(1); });

  // The content block (header + body). While the bottom bar is open it is pinned to its closed height, so the island growing
  // only adds empty room under it (the bar lives there) and nothing inside moves.
  // The chevrons live INSIDE .lt-main too (top:50% of the pinned block), so they stay where they are while the island grows.
  const main = h("div", { class: "lt-main" }, head, body, prev, next);
  const el = h("div", { class: "view timer-view lt" }, main, pager, bar);
  el.dataset.mode = mode;
  el.dataset.face = "setup";
  el.dataset.bar = "0";

  // Pointer rests at the BOTTOM of the tab -> the island grows by TAB_BAR_ROOM and shows the mode chooser (only while nothing runs).
  // Opens after a short dwell so a pointer just passing by (towards the tab dock below the island) does not make it jump;
  // closes when the pointer leaves the tab or moves above the middle (a wide gap, so the shrinking island never flickers).
  let barOn = false;
  let barTimer = 0;
  let releaseTimer = 0;
  const pinMain = () => { window.clearTimeout(releaseTimer); main.style.height = `${main.offsetHeight}px`; main.style.bottom = "auto"; };
  const unpinMain = () => { window.clearTimeout(releaseTimer); main.style.height = ""; main.style.bottom = ""; };
  const canBar = () => active && !!actions && el.dataset.face !== "run";
  function setBar(on: boolean) {
    if (on === barOn) return;
    barOn = on;
    tabBar.open = on;
    el.dataset.bar = on ? "1" : "0";
    bar.setAttribute("aria-hidden", on ? "false" : "true");
    if (on) pinMain();                                                          // before the island starts to grow
    else releaseTimer = window.setTimeout(unpinMain, 500);                      // after it has shrunk back (curve ~340 ms)
    // ALWAYS the eased curve (true), also when growing: `false` would use the bouncy spring, which overshoots and looked jerky.
    actions?.relayout(true);
  }
  // x / y = the pointer in window coordinates (a DOM event's clientX / Y, or State.mouse = the native cursor from Rust).
  // OPEN: pointer in the bottom area of the tab (it includes the bar's own area) for ~70 ms.
  // CLOSE (at once): pointer outside the island, or it left the bottom area = the zone + the room the bar added + 8 px of slack.
  let lastMove = 0;
  function track(x: number, y: number) {
    const r = el.getBoundingClientRect();
    const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    const fromBottom = r.bottom - y;
    const closedH = barOn ? main.offsetHeight : r.height;   // while the bar is open, main is pinned to the closed height
    const zone = Math.max(34, closedH * 0.2);
    if (barOn) {
      if (!inside || fromBottom > zone + (r.height - closedH) + 8) setBar(false);
      return;
    }
    if (inside && fromBottom <= zone) {
      if (!barTimer) barTimer = window.setTimeout(() => { barTimer = 0; if (canBar()) setBar(true); }, 70);
    } else if (barTimer) {
      window.clearTimeout(barTimer);
      barTimer = 0;
    }
  }
  el.addEventListener("pointermove", (e) => {
    if (!canBar()) return;
    lastMove = performance.now();
    track(e.clientX, e.clientY);
  });
  el.addEventListener("pointerleave", () => {
    window.clearTimeout(barTimer);
    barTimer = 0;
    setBar(false);
  });

  // The part that depends on the mode slides in from the side of the new page.
  function swap(dir: number) {
    if (isEco()) return;
    body.classList.remove("sw-f", "sw-b");
    void body.offsetWidth;
    body.classList.add(dir > 0 ? "sw-f" : "sw-b");
  }

  // ── setup face ──────────────────────────────────────────────────────────────
  function paintSetup() {
    const name = MODES.find(([m]) => m === mode)![1];
    el.dataset.mode = mode;
    el.dataset.tone = "";
    hdr.title(name);
    for (const [m, d] of dotEls) { d.classList.toggle("on", m === mode); d.setAttribute("aria-selected", m === mode ? "true" : "false"); }
    for (const [m, b] of barBtns) { b.classList.toggle("on", m === mode); b.setAttribute("aria-selected", m === mode ? "true" : "false"); }
    put(stat, "Ready");
    put(goBtn, "Start");
    goBtn.setAttribute("aria-label", `Start ${name.toLowerCase()}`);
    resetBtn.setAttribute("aria-label", "Reset");
    pfill.style.transform = "scaleX(0)";
    if (mode === "timer") {
      put(cap, "Timer");
      roller.set(fmtMinutes(minutes));
      put(dur, `${minutes} min`);
      put(rlabel, "Quick set");
      segs.paint({
        labels: PRESETS.map(String),
        fill: PRESETS.map((m) => (m <= minutes ? 1 : 0)),
        dot: PRESETS.slice(1).map((m) => (m <= minutes ? 1 : 0)),
        cur: PRESETS.indexOf(minutes), mintSeg: -1, mintDot: -1,
      });
      put(sum, "Scroll to fine-tune · up to 3 h");
    } else if (mode === "pomodoro") {
      put(cap, "Focus · 1 of 4");
      roller.set("25:00");
      put(dur, "25 min");
      put(rlabel, "This round");
      segs.paint(pomoState(1, "focus", 0));
      put(sum, `${fmtLong(POMO_PLAN.reduce((a, b) => a + b, 0))} · 4 sessions`);
    } else {
      put(cap, "Stopwatch");
      roller.set("00:00");
      put(dur, "0 min");
      put(rlabel, "This minute");
      segs.paint(evenState(WATCH_LABELS, 0));
      put(sum, "Counts up until you stop it");
    }
  }
  function syncSetup(swapDir = 0) {
    if (swapDir) swap(swapDir);
    paintSetup();
  }

  // scroll = single minutes (timer setup only)
  el.addEventListener("wheel", (e) => {
    if (mode !== "timer" || el.dataset.face === "run") return;
    e.preventDefault();
    minutes = Math.max(1, Math.min(MAX_MIN, minutes + (e.deltaY + e.deltaX > 0 ? -1 : 1)));
    paintSetup();
  }, { passive: false });

  const primary = (): TimerItem | null => current.items[0] ?? null;

  goBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const it = primary();
    if (it) { void control({ action: it.state === "paused" ? "resume" : "pause", id: it.id }); return; }
    if (mode === "timer") void control({ action: "start_timer", seconds: minutes * 60 });
    else if (mode === "pomodoro") void control({ action: "start_pomodoro" });
    else void control({ action: "start_stopwatch" });
  });
  resetBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const it = primary();
    if (it) { void control({ action: "cancel", id: it.id }); return; }
    minutes = 25;
    paintSetup();
  });

  // ── running face ────────────────────────────────────────────────────────────
  const paintRun = (it: TimerItem) => {
    const n = Date.now();
    const ms = valueMs(it, n);
    const paused = it.state === "paused";
    const sw = it.kind === "stopwatch";
    const frac = sw ? (ms % 60_000) / 60_000 : 1 - ringFraction(it, n);
    const rd = (((it.round || 1) - 1) % 4) + 1;
    const ph: PomoPhase = it.phase === "break" ? "break" : it.phase === "long" ? "long" : "focus";
    const brk = it.kind === "pomodoro" && ph !== "focus";

    el.dataset.mode = it.kind;
    el.dataset.tone = brk ? "break" : "";
    el.dataset.paused = paused ? "1" : "0";
    el.dataset.urgent = !sw && !paused && ms <= 10_000 ? "1" : "0";

    roller.set(clockText(it, n));
    pfill.style.transform = `scaleX(${clamp01(frac).toFixed(3)})`;
    hdr.title(MODES.find(([m]) => m === it.kind)![1]);
    for (const [m, d] of dotEls) d.classList.toggle("on", m === it.kind);
    for (const [m, b] of barBtns) b.classList.toggle("on", m === it.kind);
    put(goBtn, paused ? "Resume" : "Pause");
    goBtn.setAttribute("aria-label", paused ? "Resume" : "Pause");
    resetBtn.setAttribute("aria-label", "Cancel");
    put(stat, paused ? "Paused" : brk ? "Break" : "Running");

    if (it.kind === "pomodoro") {
      put(cap, `${ph === "long" ? "Long break" : ph === "break" ? "Break" : "Focus"} · ${rd} of 4`);
      put(dur, `${Math.max(1, Math.round((it.total_ms ?? 0) / 60_000))} min`);
      put(rlabel, "This round");
      segs.paint(pomoState(rd, ph, frac));
      put(sum, `${fmtLong(POMO_PLAN.reduce((a, b) => a + b, 0))} · 4 sessions`);
    } else if (it.kind === "timer") {
      const totalSec = (it.total_ms ?? 0) / 1000;
      put(cap, labelText(it));
      put(dur, `${Math.max(1, Math.round(totalSec / 60))} min`);
      put(rlabel, "Progress");
      segs.paint(evenState([1, 2, 3, 4, 5].map((k) => markLabel((totalSec * k) / 5)), frac));
      put(sum, paused ? "Paused" : it.end_ms ? `Rings at ${clockAt(it.end_ms)}` : "Running");
    } else {
      put(cap, "Stopwatch");
      put(dur, `${Math.floor(ms / 60_000)} min`);
      put(rlabel, "This minute");
      segs.paint(evenState(WATCH_LABELS, frac));
      put(sum, paused ? "Paused" : "Counts up until you stop it");
    }
  };

  const sync = () => {
    const it = primary();
    el.dataset.eco = isEco() ? "1" : "0";
    if (!it) {
      if (el.dataset.face !== "setup") { el.dataset.face = "setup"; el.dataset.paused = "0"; el.dataset.urgent = "0"; }
      syncSetup();
      return;
    }
    el.dataset.face = "run";
    if (barOn) setBar(false);   // a running timer cannot change page: the island shrinks back
    paintRun(it);
  };
  listeners.add(sync);

  // ── entrance: the digits roll, the blocks rise one after the other ──────────
  let enterTimer = 0;
  function enter() {
    // amine 2 (user video 2026-11-22_16-09-51: digits rolled up from 12:00 to 25:00, sliced mid-roll, and the blocks rose on top of the tab
    // cross-fade): Nusa shows the time at once, so the entrance is just a plain sync now. The tab fade in island.ts is the only entrance motion.
    window.clearTimeout(enterTimer);
    el.dataset.enter = "0";
    roller.stagger(false);
    sync();
  }

  return {
    el,
    sync,
    tick() {
      // Bar open: follow the NATIVE cursor too (DOM pointer events stop when the pointer leaves the click-through island window,
      // so "pointerleave" alone left the bar open). Only when no DOM move arrived in the last 150 ms, i.e. the pointer is outside / still.
      if (barOn && performance.now() - lastMove > 150) track(State.mouse.x, State.mouse.y);
      const it = primary();
      if (it) paintRun(it);
    },
    setActive(on) {
      active = on;
      hdr.active(on);
      if (!on) {
        // Leaving the tab (or the island closing): drop the bar flag WITHOUT a relayout, the island sizes itself for the next view.
        window.clearTimeout(barTimer);
        barTimer = 0;
        if (barOn) {
          barOn = false;
          tabBar.open = false;
          el.dataset.bar = "0";
          bar.setAttribute("aria-hidden", "true");
          unpinMain();
        }
        return;
      }
      enter();
    },
  };
}
