// ONE live Mochi for every island tab that shows it (the Mochi tab, the Chat tab, the WhatsApp tab list).
//
// Before, each tab made its own Character (its own BotEngine), so on a tab change the Mochi was "reset": the anger that Grimm / the Knight built up from pokes,
// the reaction it was playing, the music groove ... all belonged to the old tab's copy, and the new tab drew a fresh calm one (user 2026-12-06: "when I switch
// from the home tab into the chat tab the mochi lags and does not stay in the state it was in, it gets a reset").
// Now there is a single Character. Each tab gets a small handle (`sharedMochi(id, host)`, the same API as a Character) and `claimMochi(host)` says
// "this tab is on screen, the Mochi lives in my host now": the one `.lyra-char` element is moved there (the canvas keeps drawing, nothing is rebuilt).
// The tab -> tab flight (tabs/mochiFlight.ts) holds the element while it flies, then releases it into the claimed host.
import { createCharacter, type Character, type EmoteName } from "../../../../shared/mascot/character";

let base: Character | null = null;
let emote: EmoteName = "idle";
/** The character the engine shows now. BotEngine.setShape() also zeroes the anger, so asking for the SAME character again must not reach it. */
let shape = "cloud";
/** The host of the tab that is on screen and wants the Mochi (null = none yet). */
let wanted: HTMLElement | null = null;
/** true while a tab -> tab flight moves the element: claims are only noted, the flight puts it down when it lands. */
let held = false;
/** Every tab says whether it draws the Mochi; the engine draws while ANY of them does (a tab that is leaving must not switch off the one that is arriving). */
const wants = new Map<string, boolean>();

function place(host: HTMLElement): void {
  if (!base || base.el.parentElement === host) return;
  host.insertBefore(base.el, host.firstChild);   // first child: the little words / hearts that tabs add to the host stay on top of it
}

/** The handle of one tab. The first call makes the Character (in `host`); later calls share it. */
export function sharedMochi(id: string, host: HTMLElement): Character {
  if (!base) base = createCharacter(host, { tight: true, sharp: 2 });
  const b = base;
  return {
    get el() { return b.el; },
    setEmote(name) { emote = name; b.setEmote(name); },
    look: (dx, dy) => b.look(dx, dy),
    setMouth: (l) => b.setMouth(l),
    setFacing: (d) => b.setFacing(d),
    setMotion: (s) => b.setMotion(s),
    setActive(on) { wants.set(id, on); b.setActive?.([...wants.values()].some(Boolean)); },
    setShape(name) { if (name === shape) return; shape = name; b.setShape?.(name); },
    setVibing: (on) => b.setVibing?.(on),
    provoke: (lv) => b.provoke?.(lv),
    destroy() { /* shared: nobody owns it */ },
  };
}

/** This tab is on screen and wants the Mochi in `host` (moved there now, unless a flight is carrying it: then when it lands). */
export function claimMochi(host: HTMLElement): void {
  wanted = host;
  if (!held) place(host);
}

/** The Mochi's own element (null before the first tab made it). */
export const mochiEl = (): HTMLElement | null => base?.el ?? null;
/** The host the tab on screen asked for. */
export const mochiWantedHost = (): HTMLElement | null => wanted;
/** The emote the Mochi shows now (a tab uses it to tell its own working face from a reaction that is still playing). */
export const mochiEmote = (): EmoteName => emote;

/** Flight start: keep the element where it is while the tabs switch (claims are only noted). */
export function holdMochi(): void { held = true; }
/** Flight end (or abort): the element goes into the host the tab on screen claimed. */
export function releaseMochi(): void {
  held = false;
  if (wanted) place(wanted);
}
