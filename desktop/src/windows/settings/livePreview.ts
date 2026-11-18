// Settings → Live Activities (and Features → Game mode): the REAL island, animated.
//
// The stage hosts island-preview.html (the island's own code and CSS, see windows/island/preview.ts) in an iframe and tells
// it what to play (shared/core/previewProtocol.ts). Nothing here is a drawing, so a preview cannot drift from the island:
// the glow, the Mochi, the timings and the layout are the real ones, and they follow your switches.
//
// Why it is built to be cheap: a second island running all the time cost a lot of CPU and GPU. So the island is only
// loaded when something is previewed, and it is taken away again a little after the last preview. In between, and while
// you are on any other page, nothing runs.
//
//   const stage = islandStage();           // an element to put on a page (nothing is loaded yet)
//   stage.play("calls");                    // loads the island, plays the call, then it rests
//   stage.musicLook();                      // the Music tab, for a few seconds
//
// Sounds are played here, not in the preview, so they follow your own sound switches (see replaySound).

import "./livePreview.css";
import { h } from "../../shared/views/dom";
import { Sound } from "../../shared/core/sound";
import { ALWAYS_AUDIBLE, type ActivitySoundName, type ActivitySoundOpts } from "../../shared/core/activitySounds";
import type { LiveActivity } from "../../shared/core/state";
import { PREVIEW_TAG, isPreviewMsg, type PreviewCommandBody } from "../../shared/core/previewProtocol";

export interface IslandStage {
  el: HTMLElement;
  play(a: LiveActivity, label?: string): void;
  rest(): void;
  musicLook(): void;
  homeLook(): void;
  /** The small resting island (loads the island if it is not showing yet). Settings -> Look uses it to show the compact notch. */
  restLook(): void;
  /** The slim pill the notch becomes while a game runs (Settings -> Features -> Game mode). */
  gameLook(): void;
  featuresChanged(): void;
}

/** The sounds the island makes while an activity plays: [sound, delay in ms, options]. Mirrors preview.ts timings. */
const SOUND_PLAN: Record<LiveActivity, Array<[ActivitySoundName, number, ActivitySoundOpts?]>> = {
  music: [],
  timer: [["timerDone", 4300]],
  volume: [["volume", 0, { level: 0.72 }], ["volume", 1500, { level: 0.38 }]],
  brightness: [["brightness", 0, { level: 0.82 }], ["brightness", 1500, { level: 0.34 }]],
  devices: [["connect", 0]],
  downloads: [["downloadStart", 0], ["downloadDone", 3200]],
  listening: [["listenOn", 0], ["listenOff", 4200]],
  recognition: [["listenOn", 0], ["found", 2600]],
  clipboard: [["copy", 1800]],
  notifications: [["message", 0, { app: "discord" }]],
  calls: [["ring", 0]],
  reminders: [["reminder", 0]],
};

let soundTimers: number[] = [];
/** Plays an activity's sounds the way the island would: its own Sound switch decides, and so does the global one
 *  (alarms and calls are audible even with UI sounds off, like on the notch). `globalOn` comes from Settings. */
export function replaySound(a: LiveActivity, globalOn: boolean): void {
  for (const t of soundTimers) window.clearTimeout(t);
  soundTimers = [];
  for (const [name, at, opts] of SOUND_PLAN[a]) {
    if (!globalOn && !ALWAYS_AUDIBLE.has(name)) continue;
    soundTimers.push(window.setTimeout(() => Sound.activity(name, opts ?? {}), at));   // Sound.activity honours the per-activity switch
  }
}

/** The Test sound button: plays the activity's main sound whatever the switches say. */
export function testSound(a: LiveActivity): void {
  const first = SOUND_PLAN[a][0];
  if (first) Sound.activity(first[0], { ...(first[2] ?? {}), preview: true });
}

const stages = new Set<IslandStage>();
/** A Mochi / feature switch was saved: every stage that is showing the island tells it to read the switches again. */
export function previewFeaturesChanged(): void { for (const s of stages) s.featuresChanged(); }

const PAGE = "/island-preview.html";
/** The preview page is laid out at this width (the open island is 600 wide) and scaled down to fit a narrower stage. */
const DESIGN_W = 640;
const MIN_H = 132;
const MAX_H = 360;
/** How long the island stays loaded after the last preview (so pressing Test on the next card is instant), then it goes. */
const KEEP_MS = 25_000;
/** How long a "look" (Music tab, Home, game pill) stays up before the island goes back to rest. */
const LOOK_MS = 12_000;
/** If the preview page has not said "ready" by then, give up instead of showing an empty box. */
const BOOT_MS = 8_000;

type Look = "music-look" | "home-look" | "game-look";

export function islandStage(opts: { initial?: "rest" | "music-look" | "home-look" | "game-look"; caption?: string; sticky?: boolean; hint?: string } = {}): IslandStage {
  // initial "rest" = the small resting island (Settings -> Look opens on it); the other values are timed looks that return to rest.
  const defaultHint = opts.hint ?? "Press Test to watch it here, on the real island.";
  const hintText = h("span", { text: defaultHint });
  const hint = h("div", { class: "lp-hint" }, h("i", { class: "lp-rest-pill" }), hintText);
  const live = h("div", { class: "lp-sr", "aria-live": "polite" });
  const stage = h("div", { class: "lp-stage", role: "group", "aria-label": "Live preview of your island" }, hint);
  const wrap = h("div", { class: opts.sticky ? "lp-wrap lp-sticky" : "lp-wrap" }, stage, live);
  if (opts.caption) stage.append(h("div", { class: "lp-caption", text: opts.caption, "aria-hidden": "true" }));

  let frame: HTMLIFrameElement | null = null;
  let ready = false;
  let queued: PreviewCommandBody | null = null;   // what to play as soon as the page says it is ready (only the last one matters)
  let size = { w: 0, h: 0 };
  let keepT = 0;
  let restT = 0;
  let bootT = 0;

  /** Fits the island into the stage: scaled down when the stage is narrower than the design, as tall as the island is. */
  function layout(): void {
    const w = stage.clientWidth || DESIGN_W;
    const s = Math.min(1, w / DESIGN_W);
    const inner = Math.min(MAX_H, Math.max(MIN_H, size.h ? size.h + 28 : MIN_H));
    stage.style.height = `${Math.round(inner * s)}px`;
    if (!frame) return;
    frame.style.width = `${DESIGN_W}px`;
    frame.style.height = `${inner}px`;
    frame.style.transform = `scale(${s})`;
    frame.style.left = `${Math.max(0, Math.round((w - DESIGN_W * s) / 2))}px`;
  }

  function post(cmd: PreviewCommandBody): void {
    frame?.contentWindow?.postMessage({ tag: PREVIEW_TAG, ...cmd }, "*");
  }

  function onMsg(e: MessageEvent): void {
    if (!frame || e.source !== frame.contentWindow || !isPreviewMsg(e.data)) return;
    const m = e.data;
    if (m.type === "ready") {
      ready = true;
      window.clearTimeout(bootT);
      if (queued) { post(queued); queued = null; }
    } else if (m.type === "size") {
      size = { w: m.w, h: m.h };
      layout();
    }
  }

  function load(): void {
    if (frame) return;
    ready = false;
    size = { w: 0, h: 0 };
    hintText.textContent = defaultHint;
    frame = h("iframe", { class: "lp-frame", src: PAGE, title: "Live preview of your island", tabindex: "-1", "aria-hidden": "true", scrolling: "no" });
    window.addEventListener("message", onMsg);
    stage.prepend(frame);
    stage.classList.add("live");
    bootT = window.setTimeout(() => {
      if (ready) return;
      unload();
      hintText.textContent = "The live preview could not start. Close and reopen Settings, then try again.";
    }, BOOT_MS);
    layout();
  }

  /** Takes the island away: nothing of it keeps running. */
  function unload(): void {
    window.clearTimeout(keepT);
    window.clearTimeout(restT);
    window.clearTimeout(bootT);
    window.removeEventListener("message", onMsg);
    frame?.remove();
    frame = null;
    ready = false;
    queued = null;
    size = { w: 0, h: 0 };
    stage.classList.remove("live");
    layout();
  }

  function send(cmd: PreviewCommandBody): void {
    load();
    if (ready) post(cmd); else queued = cmd;
    window.clearTimeout(keepT);
    keepT = window.setTimeout(unload, KEEP_MS);
  }

  function look(kind: Look): void {
    send({ type: kind });
    window.clearTimeout(restT);
    restT = window.setTimeout(() => { if (frame && ready) post({ type: "rest" }); }, LOOK_MS);
  }

  const api: IslandStage = {
    el: wrap,
    play(a, label) {
      window.clearTimeout(restT);
      send({ type: "play", activity: a });
      live.textContent = label ? `Showing ${label}` : "";
    },
    rest() { window.clearTimeout(restT); if (frame) send({ type: "rest" }); },   // nothing loaded: nothing to rest
    musicLook() { look("music-look"); },
    homeLook() { look("home-look"); },
    restLook() { window.clearTimeout(restT); send({ type: "rest" }); },
    gameLook() { look("game-look"); },
    featuresChanged() { if (frame && ready) post({ type: "features-changed" }); },
  };

  // A stage with a look of its own (the game pill on Features) shows it the first time it is on screen, and has a button
  // to see it again. A stage driven by Test buttons (Live Activities) starts empty.
  const base: Look | "rest" | null = opts.initial === "rest" || opts.initial === "music-look" || opts.initial === "home-look" || opts.initial === "game-look" ? opts.initial : null;
  if (base) {
    const show = (): void => { if (base === "rest") api.restLook(); else look(base); };
    const again = h("button", { class: "lp-replay", type: "button", text: "▶ Preview" });
    again.addEventListener("click", show);
    stage.append(again);
    if (typeof IntersectionObserver !== "undefined") {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((x) => x.isIntersecting)) { io.disconnect(); show(); }
      });
      io.observe(stage);
    }
  }

  if (typeof ResizeObserver !== "undefined") {
    let lastW = 0;
    new ResizeObserver(() => { const w = stage.clientWidth; if (w !== lastW) { lastW = w; layout(); } }).observe(stage);
  }
  layout();
  stages.add(api);
  return api;
}
