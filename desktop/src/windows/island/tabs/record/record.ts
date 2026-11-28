// Record tab (the BIG one): a red button that starts / stops a screen recording (backend/screen_record.py), with the old recordings listed under it.
// The small card (views/peek.ts peekRecord) is just the red button + the name; a tap on it grows the island to this tab, the arrow shrinks it back (views/peek.ts withPeek).
// While recording it shows the running time and a pause button; afterwards a button opens the folder with the file.
//
// Cheap on purpose: the clock is counted here (one 1-second timer, only while it is recording, not paused and the
// tab is on screen), so the backend is asked for its status only every few seconds, and for the list a little less often - and only while this tab is open.
// No tab header here (like the big Shazam: a clean tab); `../tabHeader.css` is still imported for the `.tk` tokens.

import { visiblePoll, type VisiblePoll } from "../../../../shared/core/visiblePoll";
import "../tabHeader.css";
import "./record.css";
import { h, svg } from "../../../../shared/views/dom";
import { ICONS } from "../../../../shared/views/icons";
import type { ViewHost } from "../../views/views";
import { registerMorphParts } from "../music/musicMorph";
import { BASE, clock, recCall, recLine, recList, recPost, type Rec, type Status } from "./recordCore";

const POLL_MS = 3000;
const LIST_MS = 6000;
const LIST_MAX = 30;

const fmtLen = (t: number) => { const x = Math.max(0, Math.round(t)); const m = Math.floor(x / 60), sec = x % 60; return x >= 3600 ? `${Math.floor(x / 3600)}:${String(m % 60).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`; };
const fmtSize = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtWhen = (s: number) => new Date(s * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const niceName = (n: string) => n.replace(/\.[a-z0-9]{2,4}$/i, "");

export function buildRecord(): ViewHost {
  const btn = h("button", { class: "rc-btn", type: "button", "aria-label": "Start recording" }, h("i", { class: "rc-dot" })) as HTMLButtonElement;
  const t1 = h("div", { class: "rc-t1", text: "Ready" });
  const t2 = h("div", { class: "rc-t2", text: "Tap to start" });
  const folder = h("button", { class: "rc-folder", type: "button", title: "Show in folder", "aria-label": "Show the recording in its folder" }, svg(ICONS.photo, 15, { stroke: 2 })) as HTMLButtonElement;
  const pauseIcon = svg(ICONS.pause, 15), playIcon = svg(ICONS.play, 15);
  const pauseBtn = h("button", { class: "rc-pause", type: "button", title: "Pause", "aria-label": "Pause recording" }, pauseIcon) as HTMLButtonElement;
  const list = h("div", { class: "rc-list" });
  const el = h("div", { class: "view record-view tk" }, h("div", { class: "rc-card" }, btn, h("div", { class: "rc-copy" }, t1, t2), pauseBtn, folder), list);
  // Record morph (claude 2026-11-28, engine in tabs/music/musicMorph.ts): where the big tab's red button / name / hint are, so they fly in from the small card's and back.
  registerMorphParts("full", () => ({ art: btn, title: t1, sub: t2 }), "record");

  let rec = false, paused = false, busy = false, active = false;
  let baseSeconds = 0, baseAt = 0;                       // the backend's recorded seconds, and when we heard it
  let poller: VisiblePoll | null = null, listPoller: VisiblePoll | null = null, ticker = 0;
  let listKey = "";                                      // what the list shows now (names + times): an unchanged list is not redrawn, so the thumbnails do not flicker

  const seconds = () => (rec && !paused ? baseSeconds + Math.floor((performance.now() - baseAt) / 1000) : baseSeconds);
  const stopTicker = () => { if (ticker) { window.clearInterval(ticker); ticker = 0; } };
  const syncTicker = () => {
    if (active && rec && !paused) {
      if (!ticker) ticker = window.setInterval(() => { if (!document.hidden) t1.textContent = clock(seconds()); }, 1000);
    } else stopTicker();
  };

  const paint = (s: Status | null) => {
    const l = recLine(s);
    rec = l.rec;
    paused = l.paused;
    baseSeconds = s?.seconds ?? 0; baseAt = performance.now();
    el.classList.toggle("recording", rec);
    el.classList.toggle("paused", paused);
    btn.setAttribute("aria-label", rec ? "Stop recording" : "Start recording");
    pauseBtn.style.display = rec ? "grid" : "none";
    pauseBtn.replaceChildren(paused ? playIcon : pauseIcon);
    pauseBtn.title = paused ? "Resume" : "Pause";
    pauseBtn.setAttribute("aria-label", paused ? "Resume recording" : "Pause recording");
    folder.style.display = !rec && s?.saved ? "" : "none";
    t1.textContent = l.t1;
    t2.textContent = l.t2;
    t2.title = s?.folder ? `Recordings are saved in ${s.folder}. Change it in Settings → Recordings.` : "";
    syncTicker();
  };

  // ── The old recordings, under the button (newest first; the one being recorded is not listed) ──
  const row = (r: Rec): HTMLElement => {
    const thumb = h("button", { class: "rc-thumb", type: "button", title: "Play", "aria-label": `Play ${r.name}` },
      r.thumb ? h("img", { src: `${BASE}/record/thumb?name=${encodeURIComponent(r.name)}&v=${r.mtime}`, alt: "", loading: "lazy" }) : null,
      h("span", { class: "rc-play" }, svg(ICONS.play, 12)),
      r.duration ? h("span", { class: "rc-len", text: fmtLen(r.duration) }) : null) as HTMLButtonElement;
    thumb.addEventListener("click", (e) => { e.stopPropagation(); void recPost("/record/open", { name: r.name }); });
    const reveal = h("button", { class: "rc-row-btn", type: "button", title: "Show in folder", "aria-label": `Show ${r.name} in its folder` }, svg(ICONS.photo, 14, { stroke: 2 })) as HTMLButtonElement;
    reveal.addEventListener("click", (e) => { e.stopPropagation(); void recPost("/record/reveal", { name: r.name }); });
    return h("div", { class: "rc-row" }, thumb,
      h("div", { class: "rc-row-text" }, h("div", { class: "rc-row-title", text: niceName(r.name), title: r.name }), h("div", { class: "rc-row-meta", text: `${fmtWhen(r.mtime)} · ${fmtSize(r.size)}` })),
      reveal);
  };
  const paintList = (items: Rec[] | null) => {
    if (items === null) return;                                  // backend not reachable: keep what is shown
    const shown = items.filter((r) => !r.current).sort((a, b) => b.mtime - a.mtime).slice(0, LIST_MAX);
    const key = shown.map((r) => `${r.name}|${r.mtime}`).join("\n");
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren(...(shown.length ? shown.map(row) : [h("div", { class: "rc-empty", text: "Your recordings will show up here" })]));
  };
  const refreshList = async () => paintList(await recList());

  const poll = async () => { if (!busy) paint(await recCall("/record/status")); };

  btn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (busy) return;
    const wasRec = rec;
    busy = true; btn.disabled = true; pauseBtn.disabled = true;
    t2.textContent = rec ? "Saving" : "Starting";
    paint(await recCall(wasRec ? "/record/stop" : "/record/start", true));
    busy = false; btn.disabled = false; pauseBtn.disabled = false;
    if (wasRec) window.setTimeout(() => { if (active) void refreshList(); }, 1500);   // the file needs a moment to be finished: the new recording joins the list
  });
  pauseBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (busy || !rec) return;
    busy = true; btn.disabled = true; pauseBtn.disabled = true;
    paint(await recCall(paused ? "/record/resume" : "/record/pause", true));
    busy = false; btn.disabled = false; pauseBtn.disabled = false;
  });
  folder.addEventListener("click", (e) => { e.stopPropagation(); void recPost("/record/open-folder"); });

  return {
    el,
    sync() {},
    setActive(on) {
      active = on;
      poller?.stop(); poller = null;
      listPoller?.stop(); listPoller = null;
      stopTicker();
      if (on) {
        poller = visiblePoll(() => poll(), { ms: POLL_MS });          // runs at once; cleared while the window is hidden
        listPoller = visiblePoll(() => refreshList(), { ms: LIST_MS });
      }
    },
  };
}
