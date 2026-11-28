// Shared tab header (taken from the Timer tab v6, which is the reference look for every tab):
//   left   the tab name (bold, Sora)
//   right  (Bluetooth chips) + date "Sat 21 Nov" (+ year when wide) + bold time "1:39 PM"   (no battery ring: removed on request 2026-11-28; the resting notch pill still has its own)
// Usage in a tab:
//   const hdr = buildTabHeader("Weather");          // hdr.el goes first in the tab's root, `tk` class on the root gives the tokens
//   host.setActive = (on) => hdr.active(on);        // starts / stops the 1 s clock (only while the tab is on screen)
//   hdr.title("Pomodoro");                          // only when the name changes (Timer)
// One shared State.subscribe feeds the Bluetooth chips of every header. No animation (no blur, only text / attribute writes).

import { h } from "../../../shared/views/dom";
import { State } from "../../../shared/core/state";
import "./tabHeader.css";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SVGNS = "http://www.w3.org/2000/svg";

/** Text only when it changed. */
const put = (n: HTMLElement, s: string) => { if (n.textContent !== s) n.textContent = s; };
const sv = (tag: string, attrs: Record<string, string | number>): SVGElement => {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs) n.setAttribute(k, String(attrs[k]));
  return n;
};
/** Small headphones glyph (same drawing as the notch Bluetooth pop-up), 13 px. */
const btIcon = (): SVGElement => {
  const s = sv("svg", { class: "tk-bi", viewBox: "0 0 24 24", width: 13, height: 13, "aria-hidden": "true" });
  s.append(
    sv("path", { d: "M5 12a7 7 0 0 1 14 0v3.5", fill: "none", stroke: "currentColor", "stroke-width": 2.4, "stroke-linecap": "round" }),
    sv("rect", { x: 3, y: 12.5, width: 4, height: 7, rx: 1.6, fill: "currentColor" }),
    sv("rect", { x: 17, y: 12.5, width: 4, height: 7, rx: 1.6, fill: "currentColor" }),
  );
  return s;
};

export interface TabHeader {
  /** The header row (22 px high). Put it first in the tab. */
  el: HTMLElement;
  /** Change the tab name (Timer: Timer / Pomodoro / Stopwatch). */
  title(text: string): void;
  /** Call from the tab's setActive: runs the 1 s clock only while the tab is on screen. */
  active(on: boolean): void;
}

// every header repaints its Bluetooth chips when State notifies (one subscription for all of them)
const headerPainters = new Set<() => void>();
let subscribed = false;
function ensureSubscribed() {
  if (subscribed) return;
  subscribed = true;
  State.subscribe(() => { for (const p of headerPainters) p(); });
}

export function buildTabHeader(titleText: string): TabHeader {
  const title = h("div", { class: "tk-title", text: titleText });

  const dayEl = h("span", { class: "tk-dd" });
  const yearEl = h("span", { class: "tk-yr" });
  const tmEl = h("span", { class: "tk-tm" });
  const apEl = h("span", { class: "tk-ap" });
  // connected Bluetooth audio devices (State.bluetooth, from bt_battery.py): one small grey chip each = headphones glyph + charge (+ the name when the island is wide)
  const btWrap = h("span", { class: "tk-bts" });
  const info = h("div", { class: "tk-info" }, btWrap, h("span", { class: "tk-date" }, dayEl, yearEl), h("span", { class: "tk-clk" }, tmEl, apEl));
  const el = h("div", { class: "tk-head" }, title, info);

  const paintClock = () => {
    const d = new Date();
    put(dayEl, `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`);
    put(yearEl, String(d.getFullYear()));
    put(tmEl, `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}`);
    put(apEl, d.getHours() < 12 ? "AM" : "PM");
  };
  /** Bluetooth chips: rebuilt only when the device list or a charge changed (State notifies far more often than that). */
  const paintBt = () => {
    const list = State.bluetooth;
    const sig = list.map((d) => `${d.id}:${d.battery}:${d.name}`).join("|");
    if (btWrap.dataset.sig === sig) return;
    btWrap.dataset.sig = sig;
    el.dataset.bt = list.length ? "1" : "0";
    const chips: HTMLElement[] = [];
    for (const d of list.slice(0, 2)) {
      const p = d.battery == null ? null : Math.max(0, Math.min(100, Math.round(d.battery)));
      const chip = h("span", { class: "tk-bd", title: p == null ? d.name : `${d.name} ${p}%` }, btIcon());
      chip.dataset.level = p == null ? "none" : p <= 10 ? "crit" : p <= 20 ? "low" : "ok";
      if (p != null) chip.append(h("span", { class: "tk-bp", text: `${p}%` }));
      chip.append(h("span", { class: "tk-bnm", text: d.name }));
      chips.push(chip);
    }
    if (list.length > 2) chips.push(h("span", { class: "tk-bd tk-bmore", text: `+${list.length - 2}`, title: list.slice(2).map((d) => d.name).join(", ") }));
    btWrap.replaceChildren(...chips);
  };

  headerPainters.add(paintBt);
  ensureSubscribed();
  paintClock();
  paintBt();

  let timer = 0;
  return {
    el,
    title: (text) => put(title, text),
    active(on) {
      window.clearInterval(timer);
      if (!on) return;
      paintClock();
      paintBt();
      timer = window.setInterval(paintClock, 1000);   // put() only writes when the text changed
    },
  };
}
