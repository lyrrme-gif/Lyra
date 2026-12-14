// Sounds tab (Island "volume" view): a volume mixer, rebuilt from scratch.
//
//   [ speaker ]  All sound ━━━━━━━●━━━━  62%        <- the PC's master volume (backend /controls, /controls/volume, /controls/mute)
//   APPS · 3
//   [icon] Spotify  ▮▮▮  ━━━━━━●━━━━━  100%  [mute] <- one row per app that has an audio session (backend /volume/apps ...)
//
// - Every slider is a real draggable track with a thumb (drag, click, mouse wheel, arrow keys). Muting is its own button.
// - Rows are updated IN PLACE (no rebuild every second), so nothing flickers and a drag is never interrupted by the poll.
// - Only polled while the tab is on screen (visiblePoll). Look: views/volumeMixer.css (classes vm-*).

import "./volumeMixer.css";
import { visiblePoll, type VisiblePoll } from "../../../../shared/core/visiblePoll";
import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import type { ViewHost } from "../../views/views";
import { buildTabHeader } from "../tabHeader";

const BASE = "http://127.0.0.1:8765";

// Auto-close guard. The island closes a tab on its own once the pointer has been away for a while (island.ts applyAutoClose);
// island.ts also asks volumeHoldsOpen() before it folds, so the Sounds tab only closes when it is really idle:
// never while a slider is being dragged and not for a few seconds after the last touch (slider, wheel, key, mute).
let viewActive = false;
let dragCount = 0;
let touchedAt = -1e9;
const HOLD_AFTER_TOUCH_MS = 4000;
const touch = (): void => { touchedAt = performance.now(); };
export function volumeHoldsOpen(): boolean {
  return viewActive && (dragCount > 0 || performance.now() - touchedAt < HOLD_AFTER_TOUCH_MS);
}

export interface AppSession {
  exe: string;
  name: string;
  level: number;
  muted: boolean;
  active?: boolean;
  icon?: string | null; // data:image/png;base64,... from backend
}

interface MasterSnap { volume?: number | null; muted?: boolean | null; volume_error?: string }

// ── backend ───────────────────────────────────────────────────────────────────────────────
async function post(path: string, body: object): Promise<void> {
  try {
    await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch { /* offline */ }
}
async function fetchApps(): Promise<AppSession[]> {
  try {
    const res = await fetch(`${BASE}/volume/apps`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.apps) ? data.apps : [];
  } catch { return []; }
}
async function fetchMaster(): Promise<MasterSnap | null> {
  try {
    const res = await fetch(`${BASE}/controls`);
    return res.ok ? ((await res.json()) as MasterSnap) : null;
  } catch { return null; }
}

function appGlyph(name: string, exe: string): string {
  const k = `${name} ${exe}`.toLowerCase();
  if (k.includes("spotify")) return ICONS.music;
  if (k.includes("discord")) return ICONS.bubble;
  if (/chrome|edge|firefox|brave|opera/.test(k)) return ICONS.stack;
  if (k.includes("code") || k.includes("cursor")) return ICONS.doc;
  return ICONS.volumeWave;
}

const clamp = (v: number): number => Math.max(0, Math.min(100, Math.round(v)));

/** Sends at most one value every `ms` while it changes fast (a drag), always ending with the last one. */
export function throttled(send: (v: number) => void, ms: number): (v: number) => void {
  let timer = 0;
  let last = 0;
  let pending = 0;
  return (v) => {
    pending = v;
    if (timer) return;
    const wait = Math.max(0, ms - (performance.now() - last));
    timer = window.setTimeout(() => { timer = 0; last = performance.now(); send(pending); }, wait);
  };
}

// ── slider ────────────────────────────────────────────────────────────────────────────────
export interface Slider {
  el: HTMLElement;
  /** Show a value from the backend (ignored while the user is dragging this slider). */
  set(v: number): void;
  readonly value: number;
  readonly dragging: boolean;
}

/** A track with a fill and a thumb. `onChange` fires on every move, `onDone` once when the user lets go. */
export function makeSlider(label: string, onChange: (v: number) => void, onDone: (v: number) => void): Slider {
  const fill = h("div", { class: "vm-fill" });
  const thumb = h("i", { class: "vm-thumb" });
  const el = h("div", { class: "vm-track", role: "slider", tabindex: "0", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, fill, thumb);
  let value = 0;
  let drag = false;
  const paint = (v: number) => {
    value = v;
    el.style.setProperty("--p", `${v}%`);
    el.setAttribute("aria-valuenow", String(v));
  };
  const fromX = (x: number): number => {
    const r = el.getBoundingClientRect();
    return r.width > 0 ? clamp(((x - r.left) / r.width) * 100) : value;
  };
  el.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    drag = true;
    dragCount++;
    touch();
    el.classList.add("drag");
    el.setPointerCapture(e.pointerId);
    paint(fromX(e.clientX));
    onChange(value);
  });
  el.addEventListener("pointermove", (e: PointerEvent) => {
    if (!drag) return;
    touch();
    paint(fromX(e.clientX));
    onChange(value);
  });
  const end = (e: PointerEvent) => {
    if (!drag) return;
    drag = false;
    dragCount = Math.max(0, dragCount - 1);
    touch();
    el.classList.remove("drag");
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    onDone(value);
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("click", (e) => e.stopPropagation());
  el.addEventListener("wheel", (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    touch();
    paint(clamp(value + (e.deltaY < 0 ? 2 : -2)));
    onChange(value);
  }, { passive: false });
  el.addEventListener("keydown", (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 2 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -2 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    touch();
    paint(clamp(value + step));
    onChange(value);
  });
  return {
    el,
    set(v) { if (!drag) paint(clamp(v)); },
    get value() { return value; },
    get dragging() { return drag; },
  };
}

// ── the view ──────────────────────────────────────────────────────────────────────────────
interface Row {
  el: HTMLElement;
  tile: HTMLElement;
  name: HTMLElement;
  pct: HTMLElement;
  mute: HTMLButtonElement;
  slider: Slider;
  iconSrc: string;
  app: AppSession;
}

export function buildVolume(): ViewHost {
  let active = false;
  let poll: VisiblePoll | undefined;
  let master: MasterSnap = {};

  // master card
  const mMute = h("button", { class: "vm-mute", type: "button" }) as HTMLButtonElement;
  const mPct = h("span", { class: "vm-pct big", text: "--" });
  const sendMaster = throttled((v) => void post("/controls/volume", { level: v }), 110);
  const mSlider = makeSlider(
    "Master volume",
    (v) => { master = { ...master, volume: v, muted: false }; paintMaster(); sendMaster(v); },
    (v) => void post("/controls/volume", { level: v }),
  );
  const masterCard = h("div", { class: "vm-master na" },
    mMute,
    h("div", { class: "vm-mcol" }, mSlider.el),
    mPct);

  function paintMaster(): void {
    const vol = master.volume;
    masterCard.classList.toggle("na", vol == null);
    masterCard.classList.toggle("muted", !!master.muted);
    masterCard.title = vol == null ? (master.volume_error || "Volume isn't available on this PC") : "";
    mSlider.set(vol ?? 0);
    mPct.textContent = vol == null ? "--" : master.muted ? "Muted" : `${vol}%`;
    mMute.replaceChildren(svg(master.muted || vol === 0 ? ICONS.volumeMute : ICONS.volumeWave, 19, { stroke: 1.8 }));
    mMute.title = master.muted ? "Unmute" : "Mute all sound";
    mMute.setAttribute("aria-label", mMute.title);
  }
  mMute.addEventListener("pointerdown", (e) => e.stopPropagation());
  mMute.addEventListener("click", (e) => {
    e.stopPropagation();
    touch();
    if (master.volume == null) return;
    master = { ...master, muted: !master.muted };
    paintMaster();
    void post("/controls/mute", { on: !!master.muted });
  });

  // apps
  const count = h("span", { class: "vm-count", text: "0" });
  const head = h("div", { class: "vm-head" }, h("span", { text: "Apps" }), count);
  const list = h("div", { class: "vm-list" });
  const empty = h("div", { class: "vm-empty" },
    svg(ICONS.volumeWave, 26, { stroke: 1.6 }),
    h("b", { text: "Nothing is playing" }),
    h("span", { text: "Apps show up here as soon as they make sound." }));
  const hdr = buildTabHeader("Sounds");   // shared Timer-style header: name left, battery + date + time right
  const el = h("div", { class: "view volume-view tk" }, hdr.el, masterCard, head, h("div", { class: "vm-scroll" }, list, empty));

  const rows = new Map<string, Row>();

  function buildRow(app: AppSession): Row {
    const tile = h("span", { class: "vm-tile" });
    const name = h("span", { class: "vm-name" });
    const eq = h("span", { class: "vm-eq", "aria-hidden": "true" }, h("i"), h("i"), h("i"));
    const pct = h("span", { class: "vm-pct" });
    const mute = h("button", { class: "vm-mute sm", type: "button" }) as HTMLButtonElement;
    const send = throttled((v) => void post("/volume/app", { exe: row.app.exe, level: v / 100 }), 100);
    const slider = makeSlider(
      `${app.name} volume`,
      (v) => { row.el.classList.remove("muted"); pct.textContent = `${v}%`; send(v); },
      (v) => void post("/volume/app", { exe: row.app.exe, level: v / 100 }),
    );
    const rowEl = h("div", { class: "vm-row" }, tile, h("span", { class: "vm-id" }, name, eq), slider.el, pct, mute);
    const row: Row = { el: rowEl, tile, name, pct, mute, slider, iconSrc: "\u0000", app };
    mute.addEventListener("pointerdown", (e) => e.stopPropagation());
    mute.addEventListener("click", (e) => {
      e.stopPropagation();
      touch();
      const next = !row.app.muted;
      row.app = { ...row.app, muted: next };
      paintRow(row);
      void post("/volume/mute", { exe: row.app.exe, muted: next }).then(() => void refresh());
    });
    return row;
  }

  function paintRow(row: Row): void {
    const app = row.app;
    const pct = clamp(app.level * 100);
    row.name.textContent = app.name;
    row.el.title = app.name;
    row.el.classList.toggle("muted", app.muted);
    row.el.classList.toggle("playing", !!app.active && !app.muted);
    row.slider.set(app.muted ? 0 : pct);
    if (!row.slider.dragging) row.pct.textContent = app.muted ? "Muted" : `${pct}%`;
    row.mute.replaceChildren(svg(app.muted ? ICONS.volumeMute : ICONS.volumeWave, 15, { stroke: 1.9 }));
    row.mute.title = app.muted ? "Unmute" : "Mute";
    row.mute.setAttribute("aria-label", `${row.mute.title} ${app.name}`);
    const src = app.icon || "";
    if (src !== row.iconSrc) {
      row.iconSrc = src;
      row.tile.replaceChildren(src
        ? (h("img", { src, alt: "", width: "30", height: "30", draggable: "false" }) as HTMLElement)
        : svg(appGlyph(app.name, app.exe), 17, { stroke: 1.8 }));
    }
  }

  function render(apps: AppSession[]): void {
    if ([...rows.values()].some((r) => r.slider.dragging)) return;      // never touch the rows while one is being dragged
    // Playing apps first, the rest in the order the backend sent them.
    const sorted = apps.map((a, i) => ({ a, i })).sort((x, y) => (Number(!!y.a.active && !y.a.muted) - Number(!!x.a.active && !x.a.muted)) || x.i - y.i).map((x) => x.a);
    const seen = new Set<string>();
    sorted.forEach((app, i) => {
      seen.add(app.exe);
      let row = rows.get(app.exe);
      if (!row) { row = buildRow(app); rows.set(app.exe, row); }
      row.app = app;
      paintRow(row);
      if (list.children[i] !== row.el) list.insertBefore(row.el, list.children[i] ?? null);   // only moves a row that is in the wrong place
    });
    for (const [exe, row] of rows) {
      if (!seen.has(exe)) { row.el.remove(); rows.delete(exe); }
    }
    count.textContent = String(sorted.length);
    el.classList.toggle("none", sorted.length === 0);
  }

  async function refresh(): Promise<void> {
    if (!active) return;
    const [apps, snap] = await Promise.all([fetchApps(), fetchMaster()]);
    if (!active) return;
    if (snap && !mSlider.dragging) { master = snap; paintMaster(); }
    render(apps);
  }
  function startPoll(): void { stopPoll(); poll = visiblePoll(() => refresh(), { ms: 1500 }); }   // runs at once; cleared while hidden
  function stopPoll(): void { if (poll) { poll.stop(); poll = undefined; } }

  paintMaster();
  render([]);

  return {
    el,
    setActive(on: boolean) { active = on; viewActive = on; hdr.active(on); if (on) { touch(); startPoll(); } else stopPoll(); },
    warm() { void Promise.all([fetchApps(), fetchMaster()]).then(([apps, snap]) => { if (active) return; if (snap) { master = snap; paintMaster(); } render(apps); }); },
    sync() { if (active) void refresh(); },
  };
}
