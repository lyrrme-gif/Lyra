// Settings → Mochi: everything about the little character.
//
// The previews here are live, moving Mochis (mochiLive.ts): the real engine, no pictures. They never follow the mouse and
// never react to it. Each one is only created once it is on screen, and they follow the character you pick.

import "./mochiMoods.css";
import { h } from "../../../../../shared/views/dom";
import { CHAR_DEFS } from "../../../../../shared/mascot/characters";
import type { Character, EmoteName } from "../../../../../shared/mascot/character";
import { mochiIn } from "./mochiLive";
import { Sound } from "../../../../../shared/core/sound";
import { readExtras, writeExtras } from "../../../../../shared/core/state";

type Kid = Node | string | null | undefined | false;

export interface MochiPrefs { data: Record<string, unknown>; set(key: string, value: unknown): void }

export interface MochiDeps {
  card(title: Kid, ...children: Kid[]): HTMLElement;
  item(label: string, hint: string | HTMLElement | null, ...controls: Kid[]): HTMLElement;
  toggle(on: boolean, onChange: (v: boolean) => void): HTMLElement;
  /** The "features" settings group (mascot_size, mascot_shape live here). */
  prefs: MochiPrefs;
  isOn(): boolean;
  setOn(on: boolean): void;
  isStay(): boolean;
  setStay(on: boolean): void;
  /** "Mochi in Live Activities": the Mochi sits in its own slot on the left of every activity (off: it steps aside). */
  isActs(): boolean;
  setActs(on: boolean): void;
  /** The character was changed (cloud / cat ...): once it is saved, tell the island so its Mochi swaps at once. */
  onShape?(): void;
}

/** Body width (px) of the Mochi on screen for each size = the mascot's SIZE_PX × the body/box ratio. */
const BODY = 0.684;
const SIZES: Array<{ id: string; name: string; px: number }> = [
  { id: "small", name: "Small", px: 64 },
  { id: "medium", name: "Medium", px: 84 },
  { id: "large", name: "Large", px: 112 },
];

/** Every mood the Mochi can show: [emote, name, what it looks like]. */
const MOODS: Array<[EmoteName, string, string]> = [
  ["idle", "Idle", "Resting"],
  ["happy", "Happy", "Big smile"],
  ["think", "Thinking", "Working it out"],
  ["talk", "Talking", "Speaking"],
  ["listen", "Listening", "Hearing you"],
  ["surprised", "Surprised", "Wide eyes"],
  ["sad", "Sad", "Tired eyes, a sweat drop"],
  ["sleep", "Asleep", "Fast asleep"],
  ["wave", "Hello", "Saying hello"],
  ["point", "Approving", "Pleased with you"],
  ["celebrate", "Celebrating", "Something went well"],
  ["error", "Error", "Something went wrong"],
  ["dizzy", "Dizzy", "Spinning"],
  ["love", "In love", "Content and fond"],
  ["wink", "Winking", "A cheeky wink"],
  ["tired", "Tired", "Yawning"],
  ["focus", "Focused", "Determined"],
  ["hot", "Hot", "Red and sweating"],
  ["thirsty", "Thirsty", "Droopy, needs water"],
  ["ring", "Ringing", "Buzzing"],
  ["lowbat", "Low battery", "Slumped and grey"],
  ["munch", "Munching", "Chewing"],
  ["shy", "Shy", "Blushing"],
  ["grumpy", "Grumpy", "Puffed up"],
  ["sneeze", "Sneezing", "Achoo!"],
  ["dance", "Dancing", "Groove and notes"],
  ["gaming", "Gaming", "Holding a controller"],
];

/** Every preview follows the chosen character (cloud / cat ...); the picker tiles pin their own. */
let currentShape = "cloud";
const followers = new Set<Character>();
function applyShape(name: string): void {
  currentShape = name;
  followers.forEach((c) => c.setShape?.(name));
  shapeListeners.forEach((fn) => fn(name));
}

/** Anything outside this panel that should wear the chosen character (the Settings sidebar avatar).
 *  Called right away with the current character, then again whenever it changes. */
const shapeListeners = new Set<(shape: string) => void>();
export function onMochiShape(fn: (shape: string) => void): void {
  shapeListeners.add(fn);
  fn(currentShape);
}

/** A live Mochi in `host`. Unless `pinnedShape` is given it follows the chosen character. */
function liveMochi(host: HTMLElement, bodyPx: number, pinnedShape?: string, emote: EmoteName = "idle"): Character {
  host.style.width = `${bodyPx}px`;
  const ch = mochiIn(host, pinnedShape ?? currentShape, !!pinnedShape, emote);
  if (!pinnedShape) followers.add(ch);
  return ch;
}

function searchable(el: HTMLElement, text: string): HTMLElement {
  el.classList.add("item");
  el.dataset.s = text.toLowerCase();
  return el;
}

// ── Hero: big live Mochi and the on/off switches ──────────────────────────────
function hero(d: MochiDeps): HTMLElement {
  const spot = h("div", { class: "mc-hero-mochi" });
  const stage = h("div", { class: "mc-stage" }, h("div", { class: "mc-floor" }), spot);
  liveMochi(spot, 150);

  const status = h("span", { class: "mc-status" });
  const setSwitch = (el: HTMLElement, on: boolean) => { el.classList.toggle("on", on); el.setAttribute("aria-pressed", String(on)); };
  // "Show Mochi" turns the Mochi on or off. "Mochi on screen" lets it live out on the desktop; it needs the first one.
  const power = d.toggle(d.isOn(), (v) => { d.setOn(v); paint(); });
  const onScreen = d.toggle(d.isOn() && d.isStay(), (v) => { d.setStay(v); paint(); });
  const screenRow = h("div", { class: "mc-power" }, h("label", { text: "Mochi on screen" }), onScreen);
  // "Mochi in Live Activities": with it on, the Mochi keeps the left side of the notch during music, timers, volume,
  // downloads, notifications ...; with it off it steps aside and the activities use the whole notch. Needs Show Mochi.
  const inActs = d.toggle(d.isOn() && d.isActs(), (v) => { d.setActs(v); paint(); });
  const actsRow = h("div", { class: "mc-power" }, h("label", { text: "Mochi in Live Activities" }), inActs);
  const paint = () => {
    const on = d.isOn();
    status.textContent = on ? "On" : "Off";
    status.classList.toggle("on", on);
    stage.classList.toggle("off", !on);
    setSwitch(power, on);
    setSwitch(onScreen, on && d.isStay());
    onScreen.toggleAttribute("disabled", !on);
    screenRow.classList.toggle("disabled", !on);
    screenRow.title = on ? "" : "Turn on Show Mochi first";
    setSwitch(inActs, on && d.isActs());
    inActs.toggleAttribute("disabled", !on);
    actsRow.classList.toggle("disabled", !on);
    actsRow.title = on ? "" : "Turn on Show Mochi first";
  };

  const copy = h("div", { class: "mc-copy" },
    h("div", { class: "mc-title" }, h("strong", { text: "Your Mochi" }), status),
    h("p", { text: "A little companion that lives in your notch, follows your cursor and reacts to what Lyra is doing." }),
    h("div", { class: "mc-power" }, h("label", { text: "Show Mochi" }), power),
    screenRow,
    actsRow,
  );
  paint();
  return searchable(h("div", { class: "mc-hero" }, stage, copy), "mochi mascot show enable on off on screen desktop overlay live activities island notch slot music timer volume");
}

// ── Size: three live tiles at their true relative sizes ───────────────────────
function sizeTiles(d: MochiDeps): HTMLElement {
  const current = String(d.prefs.data.mascot_size || "medium");
  const wrap = h("div", { class: "mtiles", role: "radiogroup", "aria-label": "Mochi size" });
  const tiles = new Map<string, HTMLButtonElement>();
  for (const s of SIZES) {
    const mochi = h("span", { class: "mt-mochi" });
    const scene = h("span", { class: "mt-scene" }, h("span", { class: "mt-ground" }), mochi);
    const b = h("button", { class: "mtile", type: "button", role: "radio" },
      scene,
      h("span", { class: "mt-label", text: s.name }),
      h("span", { class: "mt-sub", text: `${s.px} px` }),
    ) as HTMLButtonElement;
    liveMochi(mochi, Math.round(s.px * BODY));
    b.addEventListener("click", () => {
      d.prefs.set("mascot_size", s.id);
      tiles.forEach((t, k) => { t.classList.toggle("on", k === s.id); t.setAttribute("aria-checked", String(k === s.id)); });
    });
    tiles.set(s.id, b);
    wrap.append(b);
  }
  tiles.forEach((t, k) => { t.classList.toggle("on", k === current); t.setAttribute("aria-checked", String(k === current)); });
  return wrap;
}

function characterTiles(d: MochiDeps): HTMLElement {
  const wrap = h("div", { class: "mc-chars", role: "radiogroup", "aria-label": "Character" });
  const tiles = new Map<string, HTMLButtonElement>();
  const OPTIONS = Object.entries(CHAR_DEFS).map(([id, c]) => ({ id, name: c.label, sub: c.blurb }));
  for (const o of OPTIONS) {
    const host = h("span", { class: "mt-mochi" });
    liveMochi(host, 64, o.id);
    const b = h("button", { class: "mtile", type: "button", role: "radio" },
      h("span", { class: "mt-scene" }, h("span", { class: "mt-ground" }), host),
      h("span", { class: "mt-label", text: o.name }),
      h("span", { class: "mt-sub", text: o.sub }),
    ) as HTMLButtonElement;
    b.addEventListener("click", () => {
      d.prefs.set("mascot_shape", o.id);
      d.onShape?.();                                   // save + tell the island now (it used to wait for its next focus, up to 30 s)
      Sound.setCharacter(o.id);
      applyShape(o.id);
      tiles.forEach((t, k) => { t.classList.toggle("on", k === o.id); t.setAttribute("aria-checked", String(k === o.id)); });
    });
    tiles.set(o.id, b);
    wrap.append(b);
  }
  tiles.forEach((t, k) => { t.classList.toggle("on", k === currentShape); t.setAttribute("aria-checked", String(k === currentShape)); });
  return wrap;
}

// ── Moods: one live Mochi per mood, wearing the chosen character ──────────────
function moodTiles(): HTMLElement {
  const wrap = h("div", { class: "mc-moods mc-moods-all" });
  for (const [emote, name, sub] of MOODS) {
    const host = h("span", { class: "mt-mochi" });
    const ch = liveMochi(host, 58, undefined, emote);
    if (emote === "talk") {                              // speech is a level, not a pose: give it a gentle, steady rhythm
      let ph = 0;
      const t = window.setInterval(() => {
        if (!host.isConnected) { window.clearInterval(t); return; }
        if (document.hidden) return;
        ph += 0.55;
        ch.setMouth(0.35 + 0.45 * Math.abs(Math.sin(ph)));
      }, 110);
    }
    wrap.append(h("div", { class: "mood", role: "group", "aria-label": name },
      h("span", { class: "mt-scene" }, h("span", { class: "mt-ground" }), host),
      h("span", { class: "mt-label", text: name }),
      h("span", { class: "mt-sub", text: sub }),
    ));
  }
  return searchable(wrap, "moods mood emotions happy sad thinking talking listening surprised sleep asleep hello celebrate error dizzy love wink tired focus hot thirsty ringing low battery munch shy grumpy sneeze dance gaming idle preview");
}

export function mochiCards(d: MochiDeps): HTMLElement[] {
  currentShape = String(d.prefs.data.mascot_shape || "cloud");
  if (!CHAR_DEFS[currentShape]) currentShape = "cloud";      // an old saved character that no longer exists
  shapeListeners.forEach((fn) => fn(currentShape));
  followers.clear();
  const character = searchable(characterTiles(d), "character cloud cat kitten white bunny panda knight grimm hollow who look sounds");   // full-width tile row, as before
  return [
    d.card("Mochi", hero(d)),
    d.card("Mochi appearance",
      character,
      d.item("Size", "How big the Mochi is when it is on your screen.", sizeTiles(d)),
    ),
    d.card("Mochi sounds",
      d.item(
        "Mochi sounds",
        "The sounds your Mochi makes when you click or poke it. This is separate from Island interaction sounds (General > Sound), and the master Sound switch still applies. Short replies such as Done or Opened are set under Short replies below.",
        d.toggle(readExtras().mochiSounds !== false, (v) => {
          writeExtras({ mochiSounds: v });
        }),
      ),
    ),
    d.card("Mochi moods",
      h("div", { class: "hint", text: "Every mood your Mochi can show, playing live in the character you picked." }),
      moodTiles(),
    ),
  ];
}
