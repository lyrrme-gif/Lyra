// The resting notch: when nothing else is on it, it shows the time and the battery.
//
//   [Mochi]              1:19 PM              (green battery ring)
//    left slot (notchMochi.ts)   middle              right
//
// "Nothing else is on it" = the island is compact and none of the activity layers is showing (notification, "added" pulse,
// volume / brightness / device / battery pop-up, timer chip, game-mode pill, the music pill) and Lyra is not in her own turn
// (listening / thinking / speaking). It is worked out from the same layers notchMochi.ts reads, with the same MutationObserver idea,
// so there is no timer for that. This file only adds ONE layer (#idle-clock) to #island and, while it is up, the class `idle-clock`
// on #island: notchMochi.ts reads that class and moves the Mochi from the middle to its left slot. The pill keeps its resting size.
// The clock repaints once a minute (a timeout aimed at the next minute, not a 1 s interval); the ring follows State.battery.
// CSS: styles/idleClock.css. The Settings preview (island-preview.html) does not mount this.

import { State } from "../../shared/core/state";

const BOLT = "M13 2L4 14h7l-1 8 9-12h-7z";

/** The six layers that own the compact notch (same list as notchMochi.ts ownerNow, with the class each one carries while it is showing). */
const LAYERS: ReadonlyArray<[id: string, cls: string]> = [
  ["notify-toast", "on"],
  ["island-pulse", "on"],
  ["volume-hud", "on"],
  ["timer-chip", "show"],
  ["island-gamehud", "on"],
  ["spotify-compact", "on"],
];

/** Classes on #island while something else owns the compact notch (Lyra's own turn, start-up, closing). */
const BUSY_CLASSES = ["lyra-listening", "lyra-speaking", "lyra-thinking", "lyra-status", "lyra-startup", "quitting"];

export function mountIdleClock(): void {
  const host = document.getElementById("island");
  if (!host || document.getElementById("idle-clock")) return;

  const wrap = document.createElement("div");
  wrap.id = "idle-clock";
  wrap.setAttribute("aria-hidden", "true");
  wrap.innerHTML =
    '<span class="ic-time"><b class="ic-tm"></b><i class="ic-ap"></i></span>' +
    '<span class="ic-batt">' +
    '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' +
    '<circle class="ic-t" cx="12" cy="12" r="10" fill="none" stroke-width="2.6"/>' +
    '<circle class="ic-g" cx="12" cy="12" r="10" fill="none" stroke-width="2.6" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 12 12)"/>' +
    "</svg>" +
    '<span class="ic-n"></span>' +
    `<svg class="ic-bolt" viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path d="${BOLT}" fill="currentColor"/></svg>` +
    "</span>";
  host.appendChild(wrap);

  const tmEl = wrap.querySelector<HTMLElement>(".ic-tm")!;
  const apEl = wrap.querySelector<HTMLElement>(".ic-ap")!;
  const batt = wrap.querySelector<HTMLElement>(".ic-batt")!;
  const arc = wrap.querySelector<SVGElement>(".ic-g")!;
  const num = wrap.querySelector<HTMLElement>(".ic-n")!;

  const put = (n: HTMLElement, s: string) => { if (n.textContent !== s) n.textContent = s; };

  // ── The time (same 12-hour look as the tab header: bold "1:19" + small "PM") ──
  const paintClock = () => {
    const d = new Date();
    put(tmEl, `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}`);
    put(apEl, d.getHours() < 12 ? "AM" : "PM");
  };
  let tick = 0;
  const scheduleTick = () => {
    window.clearTimeout(tick);
    tick = 0;
    if (!shown) return;
    const now = new Date();
    tick = window.setTimeout(() => { paintClock(); scheduleTick(); }, (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 30);
  };

  // ── The battery ring (State.battery comes from status_watch; null = a desktop PC: no ring, the time stays in the middle) ──
  let battSig = "";
  const paintBattery = () => {
    const b = State.battery;
    const has = !!b;
    wrap.classList.toggle("has-batt", has);
    if (!b) { battSig = ""; return; }
    const p = Math.max(0, Math.min(100, Math.round(b.percent)));
    const sig = `${p}|${b.charging ? 1 : 0}`;
    if (sig === battSig) return;
    battSig = sig;
    put(num, String(p));
    arc.setAttribute("stroke-dashoffset", String(100 - p));
    arc.style.opacity = p > 0 ? "1" : "0";   // a 0 % arc would still draw its round cap as a dot
    batt.dataset.chg = b.charging ? "1" : "0";
    batt.dataset.level = b.charging ? "chg" : p <= 10 ? "crit" : p <= 20 ? "low" : "ok";
    batt.dataset.full = p >= 100 ? "1" : "0";
  };
  State.subscribe(paintBattery);   // writes only when the charge or the charging flag changed

  // ── When is the notch really idle? ──
  let shown = false;
  const idle = (): boolean => {
    // "hidden" = the pointer dodge (or auto-hide) slid the notch away for a moment: keep the Mochi in its left slot meanwhile, otherwise
    // it drifts to the middle while hidden and slides back to the left every time the notch returns (seen in the recording, every dodge).
    // The clock layer itself is still hidden by idleClock.css whenever the mode is not "compact".
    if (host.dataset.mode !== "compact" && host.dataset.mode !== "hidden") return false;
    for (const c of BUSY_CLASSES) if (host.classList.contains(c)) return false;
    for (const [id, cls] of LAYERS) if (document.getElementById(id)?.classList.contains(cls)) return false;
    return true;
  };
  const sync = () => {
    const on = idle();
    if (on === shown) return;
    shown = on;
    if (on) { paintClock(); paintBattery(); }
    wrap.classList.toggle("on", on);
    host.classList.toggle("idle-clock", on);   // notchMochi.ts: the Mochi steps to its left slot while this is on
    scheduleTick();
  };

  const watcher = new MutationObserver(sync);
  watcher.observe(host, { attributes: true, attributeFilter: ["class", "data-mode"] });
  for (const [id] of LAYERS) {
    const el = document.getElementById(id);
    if (el) watcher.observe(el, { attributes: true, attributeFilter: ["class"] });
  }
  paintClock();
  paintBattery();
  sync();
}
