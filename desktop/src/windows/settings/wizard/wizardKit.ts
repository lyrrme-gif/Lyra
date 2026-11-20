// Setup wizard: what every page needs to build itself (Tidy 4 B2).
//
// setupWizard.ts keeps the chrome (card, main, Continue button, dots), the choices and the navigation; this file builds the
// helpers around them (onLeave / spawn / holdKey / title / sub / hint / status / islandMock) and holds the wizard's
// mutable flags in ONE `state` object, so a page that lives in another file can read and write them.
// A page is a function `(k: WizardKit) => void` that fills `k.main`. Text of the helpers is copied 1:1 from setupWizard.ts.

import { h } from "../../../shared/views/dom";
import { createCharacter, gazeToward, type Character } from "../../../shared/mascot/character";
import type { AutoHideMode } from "../../../shared/core/autohide";
import type { WizPrefs, WizardCtx } from "../setupWizard";                     // types only: erased, no runtime cycle
import { STEPS, PROVIDERS, type ProviderId, type StepId, ICON_CURSOR, ICON_MAIL, ICON_RING, icon, bars } from "./wizardData";

/** What the person has picked so far (nothing is saved before the last page, see setupWizard.ts finish()). */
export interface WizardChoices {
  theme: string;
  material: string;
  position: "floating" | "attached";
  autoHide: AutoHideMode;
  screen: string;
  reply: "mochi" | "both" | "speak";
  mic: string;
  ttsEngine: string;
  autostart: boolean;
  provider: ProviderId;
  keys: Record<string, string>;
  features: Record<string, boolean>;
  shape: string;
}

export interface KeyState { text: string; ok: boolean | null }

/** Every flag that changes while the wizard runs (it used to be a handful of `let`s inside showSetupWizard). */
export interface WizardState {
  step: number;                                   // index into STEPS
  sttReady: boolean;                              // the speech model is installed (first setup cannot go past the voice-model page without it)
  hasSavedKey: boolean;
  micList: string[];
  finishError: string;
  forceFinish: boolean;
  downloading: { stt: boolean; tts: boolean };
  keyState: Record<string, KeyState>;
}

export const newWizardState = (): WizardState => ({
  step: 0, sttReady: false, hasSavedKey: false, micList: [], finishError: "", forceFinish: false,
  downloading: { stt: false, tts: false }, keyState: {},
});

export interface WizardKit {
  ctx: WizardCtx;
  replay: boolean;
  lyra: string;                                   // backend base URL
  card: HTMLElement;
  main: HTMLElement;                              // the page body: a page appends its content here
  next: HTMLButtonElement;                        // the Continue button
  choices: WizardChoices;
  state: WizardState;
  featPrefs: WizPrefs;
  privacyPrefs: WizPrefs;
  voicePrefs: WizPrefs;
  /** Every live Mochi whose eyes follow the mouse. */
  watchers: Set<{ host: HTMLElement; ch: Character }>;
  /** A page hands back a cleanup (timers, key listeners, Mochis) that runs when the page is left. */
  onLeave(fn: () => void): void;
  /** Runs and clears every onLeave cleanup (render() calls it before building the next page). */
  leave(): void;
  /** Stops the mouse-follow listener (finish() calls it). */
  detachMouse(): void;
  spawn(host: HTMLElement, px: number, opts?: { shape?: string; follow?: boolean }): Character;
  /** A key you really hold, on the given page only. */
  holdKey(code: string, page: StepId, onDown: () => void, onUp: () => void): void;
  title(t: string, accent?: string): HTMLElement;
  sub(t: string): HTMLElement;
  hint(...kids: Array<Node | string>): HTMLElement;
  status(t?: string): HTMLElement;
  /** Tidy 4 B5: may the person press Continue on the current page? (the models page needs the speech model; every other page can go on) */
  canContinue(): boolean;
  /** Tidy 4 B5: the keys page's button reads "Continue" with a key chosen, "Skip for now" without one. */
  syncKeysButton(): void;
  /** The little black island with the Mochi in it, as the real one looks. */
  islandMock(kind: "listen" | "dictate" | "circle" | "reply", extra?: Node): { el: HTMLElement; set(on: boolean): void };
}

export interface WizardKitInit {
  ctx: WizardCtx;
  card: HTMLElement;
  main: HTMLElement;
  next: HTMLButtonElement;
  choices: WizardChoices;
  state: WizardState;
  featPrefs: WizPrefs;
  privacyPrefs: WizPrefs;
  voicePrefs: WizPrefs;
}

export function createWizardKit(init: WizardKitInit): WizardKit {
  const { ctx, choices, state } = init;

  // pages can hand back a cleanup (timers, key listeners, Mochis) that runs when the page is left
  let cleanup: Array<() => void> = [];
  const onLeave = (fn: () => void): void => { cleanup.push(fn); };
  const leave = (): void => { cleanup.forEach((fn) => fn()); cleanup = []; };

  // ── Mochis: the real character, and its eyes follow the mouse ──
  const watchers = new Set<{ host: HTMLElement; ch: Character }>();
  let lastMouse: [number, number] | null = null;
  const onMove = (e: MouseEvent) => { lastMouse = [e.clientX, e.clientY]; for (const w of watchers) { const [dx, dy] = gazeToward(w.host, e.clientX, e.clientY); w.ch.look(dx, dy); } };
  window.addEventListener("mousemove", onMove);
  const detachMouse = (): void => window.removeEventListener("mousemove", onMove);
  const spawn = (host: HTMLElement, px: number, opts: { shape?: string; follow?: boolean } = {}): Character => {
    host.style.width = `${px}px`;
    const ch = createCharacter(host, { tight: true, sharp: 2 });
    ch.setShape?.(opts.shape ?? choices.shape);
    ch.setEmote("idle");
    const rec = { host, ch };
    if (opts.follow !== false) { watchers.add(rec); if (lastMouse) { const [dx, dy] = gazeToward(host, lastMouse[0], lastMouse[1]); ch.look(dx, dy); } }
    onLeave(() => { watchers.delete(rec); ch.destroy(); });
    return ch;
  };

  const title = (t: string, accent = ""): HTMLElement => {
    const el = h("h1", { class: "wz-title" });
    if (accent) { const i = t.indexOf(accent); el.append(t.slice(0, i), h("span", { class: "wz-accent", text: accent }), t.slice(i + accent.length)); } else el.textContent = t;
    return el;
  };
  const sub = (t: string): HTMLElement => h("p", { class: "wz-sub", text: t });
  const hint = (...kids: Array<Node | string>): HTMLElement => h("div", { class: "wz-hint" }, ...kids);
  const status = (t = ""): HTMLElement => h("div", { class: "wz-status", text: t });

  /** The little black island with the Mochi in it, as the real one looks. */
  const islandMock = (kind: "listen" | "dictate" | "circle" | "reply", extra?: Node): { el: HTMLElement; set(on: boolean): void } => {
    const m = h("span", { class: "wz-isl-mochi" });
    const el = h("div", { class: `wz-isl ${kind === "circle" ? "dictate circle" : kind}` }, m);
    spawn(m, 40);
    if (kind === "listen") el.append(h("div", { class: "wz-isl-row" }, bars(), h("span", { class: "wz-isl-btn" }, icon(ICON_CURSOR))));
    else if (kind === "circle") el.append(h("div", { class: "wz-isl-row mid" }, h("span", { class: "wz-isl-btn" }, icon(ICON_RING)), bars()));
    else if (kind === "dictate") el.append(h("div", { class: "wz-isl-row mid" }, h("span", { class: "wz-isl-app" }, icon(ICON_MAIL)), bars()));
    if (extra) el.append(extra);
    return { el, set: (on) => el.classList.toggle("live", on) };
  };

  // ── navigation helpers the setup pages call (Tidy 4 B5: moved here from setupWizard.ts, text unchanged) ──
  const canContinue = (): boolean => {
    if (STEPS[state.step] === "models") return ctx.replay || state.sttReady;
    return true;                                                            // the API key page can be skipped: keys can be added later in Settings → AI
  };
  const hasKeyChoice = (): boolean => state.hasSavedKey || choices.provider === "ollama" || PROVIDERS.some((p) => p.id !== "ollama" && choices.keys[p.key].trim());
  const syncKeysButton = (): void => { if (STEPS[state.step] === "keys") init.next.textContent = hasKeyChoice() ? "Continue" : "Skip for now"; };

  // ── a key you really hold ──
  const holdKey = (code: string, page: StepId, onDown: () => void, onUp: () => void): void => {
    let down = false;
    const kd = (e: KeyboardEvent) => { if (e.code !== code || STEPS[state.step] !== page) return; e.preventDefault(); if (!down) { down = true; onDown(); } };
    const ku = (e: KeyboardEvent) => { if (e.code !== code) return; e.preventDefault(); if (down) { down = false; onUp(); } };
    window.addEventListener("keydown", kd, true); window.addEventListener("keyup", ku, true);
    onLeave(() => { window.removeEventListener("keydown", kd, true); window.removeEventListener("keyup", ku, true); });
  };

  return {
    ctx, replay: ctx.replay, lyra: ctx.lyra,
    card: init.card, main: init.main, next: init.next,
    choices, state,
    featPrefs: init.featPrefs, privacyPrefs: init.privacyPrefs, voicePrefs: init.voicePrefs,
    watchers, onLeave, leave, detachMouse, spawn, holdKey, title, sub, hint, status, islandMock,
    canContinue, syncKeysButton,
  };
}
