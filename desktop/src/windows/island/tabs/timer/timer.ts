// Timer tab — Lyra style. One dial, two sides.
//
//   • the dial (left, always the same ring): setup = drag the knob around it to set minutes;
//     running = it drains, the knob rides its end. The time is written inside it.
//   • setup  (right): Timer · Pomodoro · Stopwatch sliding pill, quick-minute chips, one Start button
//   • running (right): what it is, when it rings, Pause / Resume + Cancel
//
// Colours come from the Lyra theme (--accent), never a fixed orange; a pomodoro break turns --d-ok green.
// Cost notes (same rules as the Music tab): no blur / backdrop-filter, only opacity + transform + the ring's
// dashoffset animate, nothing animates under Eco Mode. All control goes through the backend's /timers/control.

import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import { isEco } from "../../../../shared/core/eco";
import type { ViewHost } from "../../views/views";
import { clockText, labelText, ringFraction, type TimerItem, type TimersPayload } from "../../timerChip";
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

// dial geometry (viewBox units)
const SIZE = 124, MID = SIZE / 2, R = 50;
const CIRC = 2 * Math.PI * R;
const NS = "http://www.w3.org/2000/svg";

function sv(tag: string, attrs: Record<string, string>, cls: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
  e.setAttribute("class", cls);
  return e;
}

function fmtMinutes(m: number): string {
  const hh = Math.floor(m / 60), mm = m % 60;
  return hh > 0 ? `${hh}:${String(mm).padStart(2, "0")}:00` : `${m}:00`;
}

const clockAt = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function buildTimer(): ViewHost {
  let mode: Mode = "timer";
  let minutes = 25;

  // ── dial ────────────────────────────────────────────────────────────────────
  const ring = document.createElementNS(NS, "svg");
  ring.setAttribute("viewBox", `0 0 ${SIZE} ${SIZE}`);
  ring.setAttribute("class", "lt-ring");
  const c = String(MID), full = { cx: c, cy: c, r: String(R), fill: "none" };
  const tickLen = (2 * Math.PI * 58) / 60;
  ring.append(
    sv("circle", { cx: c, cy: c, r: "58", fill: "none", "stroke-width": "4", "stroke-dasharray": `1.2 ${(tickLen - 1.2).toFixed(3)}`, transform: `rotate(-90 ${MID} ${MID})` }, "lt-ticks"),
    sv("circle", { ...full, "stroke-width": "16" }, "lt-halo"),
    sv("circle", { ...full, "stroke-width": "8" }, "lt-track"),
  );
  const arc = sv("circle", { ...full, "stroke-width": "8", "stroke-linecap": "round", "stroke-dasharray": CIRC.toFixed(2), transform: `rotate(-90 ${MID} ${MID})` }, "lt-arc");
  const knob = sv("circle", { cx: c, cy: String(MID - R), r: "7" }, "lt-knob");
  ring.append(arc, knob);

  const time = h("div", { class: "lt-time" });
  const cap = h("div", { class: "lt-cap" });
  const dial = h("div", { class: "lt-dial" }, ring, h("div", { class: "lt-read" }, time, cap));

  const setRing = (f: number) => {
    f = Math.max(0.0001, Math.min(1, f));
    arc.setAttribute("stroke-dashoffset", ((1 - f) * CIRC).toFixed(2));
    const a = f * 2 * Math.PI;
    knob.setAttribute("cx", (MID + R * Math.sin(a)).toFixed(2));
    knob.setAttribute("cy", (MID - R * Math.cos(a)).toFixed(2));
  };
  const setTime = (t: string) => {
    if (time.textContent === t) return;
    time.textContent = t;
    time.classList.toggle("long", t.length > 5);
  };

  // ── setup side ──────────────────────────────────────────────────────────────
  const thumb = h("i", { class: "lt-thumb" });
  const segIn = h("div", { class: "lt-seg-in" }, thumb);
  const modeBtns = new Map<Mode, HTMLButtonElement>();
  for (const [m, label] of MODES) {
    const b = h("button", { class: "lt-seg-btn", type: "button", role: "tab", text: label }) as HTMLButtonElement;
    for (const ev of ["pointerdown", "mousedown"]) b.addEventListener(ev, (e) => e.stopPropagation());
    b.addEventListener("click", (e) => { e.stopPropagation(); mode = m; syncSetup(); });
    modeBtns.set(m, b);
    segIn.append(b);
  }
  const seg = h("div", { class: "lt-seg", role: "tablist" }, segIn);

  const chipBtns = new Map<number, HTMLButtonElement>();
  const chips = h("div", { class: "lt-chips" });
  for (const m of PRESETS) {
    const b = h("button", { class: "lt-chip", type: "button", text: String(m) }) as HTMLButtonElement;
    for (const ev of ["pointerdown", "mousedown"]) b.addEventListener(ev, (e) => e.stopPropagation());
    b.addEventListener("click", (e) => { e.stopPropagation(); minutes = m; paintSetupDial(); });
    chipBtns.set(m, b);
    chips.append(b);
  }
  chips.append(h("span", { class: "lt-unit", text: "min" }));
  const hint = h("div", { class: "lt-hint" });
  const goLabel = h("span", {});
  const goBtn = h("button", { class: "lt-go", type: "button" }, svg(ICONS.play, 14), goLabel) as HTMLButtonElement;
  for (const ev of ["pointerdown", "mousedown"]) goBtn.addEventListener(ev, (e) => e.stopPropagation());
  const setup = h("div", { class: "lt-side lt-setup" }, seg, h("div", { class: "lt-row" }, chips, hint), goBtn);

  function paintSetupDial() {
    if (mode === "timer") {
      setRing(((minutes - 1) % 60 + 1) / 60);
      setTime(fmtMinutes(minutes));
      cap.textContent = "set time";
    } else if (mode === "pomodoro") {
      setRing(25 / 60);
      setTime("25:00");
      cap.textContent = "focus";
    } else {
      setRing(1);
      setTime("0:00");
      cap.textContent = "stopwatch";
    }
    dial.dataset.mode = mode;
    for (const [m, b] of chipBtns) b.classList.toggle("on", mode === "timer" && m === minutes);
  }
  function syncSetup() {
    const idx = MODES.findIndex(([m]) => m === mode);
    seg.style.setProperty("--i", String(idx));
    for (const [m, b] of modeBtns) { b.classList.toggle("on", m === mode); b.setAttribute("aria-selected", m === mode ? "true" : "false"); }
    setup.dataset.mode = mode;
    goLabel.textContent = mode === "timer" ? "Start timer" : mode === "pomodoro" ? "Start focus" : "Start";
    hint.textContent = mode === "pomodoro" ? "25 min focus · 5 min break" : mode === "stopwatch" ? "Counts up until you stop it" : "";
    paintSetupDial();
  }

  // drag the knob around the ring (one lap = 60 min) + scroll for single minutes
  let dragging = false;
  const minutesAt = (e: PointerEvent): number => {
    const r = dial.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    let a = Math.atan2(dx, -dy);
    if (a < 0) a += 2 * Math.PI;
    const m = Math.round((a / (2 * Math.PI)) * 60);
    return m === 0 ? 60 : m;
  };
  dial.addEventListener("pointerdown", (e) => {
    if (mode !== "timer" || el.dataset.face === "run") return;
    dragging = true;
    dial.dataset.drag = "1";
    dial.setPointerCapture(e.pointerId);
    e.stopPropagation();
    minutes = minutesAt(e);
    paintSetupDial();
  });
  dial.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const next = minutesAt(e);
    if (next !== minutes) { minutes = next; paintSetupDial(); }
  });
  const endDrag = () => { if (dragging) { dragging = false; dial.dataset.drag = "0"; } };
  dial.addEventListener("pointerup", endDrag);
  dial.addEventListener("pointercancel", endDrag);
  const onWheel = (e: WheelEvent) => {
    if (mode !== "timer" || el.dataset.face === "run") return;
    e.preventDefault();
    minutes = Math.max(1, Math.min(MAX_MIN, minutes + (e.deltaY + e.deltaX > 0 ? 1 : -1)));
    paintSetupDial();
  };

  goBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (mode === "timer") void control({ action: "start_timer", seconds: minutes * 60 });
    else if (mode === "pomodoro") void control({ action: "start_pomodoro" });
    else void control({ action: "start_stopwatch" });
  });

  // ── running side ────────────────────────────────────────────────────────────
  const runLabel = h("div", { class: "lt-run-label" });
  const runSub = h("div", { class: "lt-run-sub" });
  const pauseIcon = h("span", { class: "lt-ico" });
  const pauseText = h("span", {});
  const pauseBtn = h("button", { class: "lt-go lt-pause", type: "button" }, pauseIcon, pauseText) as HTMLButtonElement;
  const cancelBtn = h("button", { class: "lt-cancel", type: "button", "aria-label": "Cancel timer" }, svg("M6.5 6.5l11 11M17.5 6.5l-11 11", 14, { fill: "none", stroke: 2.4 })) as HTMLButtonElement;
  for (const b of [pauseBtn, cancelBtn]) for (const ev of ["pointerdown", "mousedown"]) b.addEventListener(ev, (e) => e.stopPropagation());
  const running = h("div", { class: "lt-side lt-run" }, h("div", { class: "lt-run-info" }, runLabel, runSub), h("div", { class: "lt-actions" }, pauseBtn, cancelBtn));

  const primary = (): TimerItem | null => current.items[0] ?? null;
  pauseBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const it = primary();
    if (it) void control({ action: it.state === "paused" ? "resume" : "pause", id: it.id });
  });
  cancelBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const it = primary();
    if (it) void control({ action: "cancel", id: it.id });
  });

  const el = h("div", { class: "view timer-view lt" }, dial, setup, running);
  el.addEventListener("wheel", onWheel, { passive: false });

  const paintRun = (it: TimerItem) => {
    const n = Date.now();
    setTime(clockText(it, n));
    setRing(ringFraction(it, n));
  };

  let lastKey = "";
  const sync = () => {
    const it = primary();
    el.dataset.eco = isEco() ? "1" : "0";
    el.dataset.face = it ? "run" : "setup";
    if (!it) {
      el.style.setProperty("--lt-ac", "var(--accent, #8f7bff)");
      el.dataset.paused = "0";
      lastKey = "";
      syncSetup();
      return;
    }
    const brk = it.kind === "pomodoro" && (it.phase === "break" || it.phase === "long");
    el.style.setProperty("--lt-ac", brk ? "var(--d-ok, #30d158)" : "var(--accent, #8f7bff)");
    const paused = it.state === "paused";
    el.dataset.paused = paused ? "1" : "0";
    const key = `${it.id}|${it.state}|${it.phase}|${it.end_ms ?? ""}|${it.round}`;
    if (key !== lastKey) {
      lastKey = key;
      runLabel.textContent = labelText(it);
      cap.textContent = it.kind === "stopwatch" ? "elapsed" : "left";
      runSub.textContent =
        it.kind === "stopwatch" ? (paused ? "Paused" : "Counting up")
        : it.kind === "pomodoro" ? `Round ${it.round || 1}${paused ? " · Paused" : ""}`
        : paused ? "Paused" : it.end_ms ? `Rings at ${clockAt(it.end_ms)}` : "Running";
      pauseIcon.replaceChildren(svg(paused ? ICONS.play : ICONS.pause, 14));
      pauseText.textContent = paused ? "Resume" : "Pause";
      pauseBtn.setAttribute("aria-label", paused ? "Resume" : "Pause");
    }
    paintRun(it);
  };
  listeners.add(sync);

  return {
    el,
    sync,
    tick() {
      const it = primary();
      if (it) paintRun(it);
    },
    setActive(on) { if (on) sync(); },
  };
}
