// A live, moving Mochi for every preview in Settings.
//
// Replaces the old picture Mochis. It is the real Mochi engine (shared/mascot/character.ts), so every character and mood
// looks and moves exactly like it does on screen, with one rule: it never follows the mouse and never reacts to it. The eyes
// stay straight ahead, and it only plays the mood it is given (the plain "idle" one by default).
//
// Why it is still cheap: Settings builds every tab at start, so a Mochi is only created once its spot is first on screen
// (IntersectionObserver), and the engine itself stops drawing a Mochi that has scrolled away or whose tab is hidden.
// The function returns an object shaped like a Character at once, so callers can use it straight away.

import { createCharacter, type Character, type EmoteName } from "../../../../../shared/mascot/character";

/** Puts a live Mochi into `host` (the host sets the width; the height follows). `pinned` = it keeps `shape` whatever
 *  character is chosen in Settings; otherwise setShape() swaps it. `emote` = the mood it plays. */
export function mochiIn(host: HTMLElement, shape = "cloud", pinned = false, emote: EmoteName = "idle"): Character {
  let real: Character | null = null;
  let io: IntersectionObserver | null = null;
  let dead = false;
  let curShape = shape;
  let curEmote: EmoteName = emote;
  let mouth = 0;

  const make = (): void => {
    if (real || dead) return;
    io?.disconnect();
    io = null;
    host.replaceChildren();
    real = createCharacter(host, { tight: true });
    real.setShape?.(curShape);
    real.setEmote(curEmote);
    if (mouth > 0) real.setMouth(mouth);
    real.look(0, 0);                                  // straight ahead, and nothing ever changes that
  };

  if (typeof IntersectionObserver === "undefined") make();
  else {
    io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) make(); }, { rootMargin: "120px" });
    io.observe(host);
  }

  const nothing = (): void => { /* a preview Mochi does not follow, face or walk anywhere */ };
  return {
    el: host,
    setEmote(name: EmoteName) { curEmote = name; real?.setEmote(name); },
    setMouth(level: number) { mouth = level; real?.setMouth(level); },
    setShape(name: string) { if (pinned) return; curShape = name; real?.setShape?.(name); },
    look: nothing,
    setFacing: nothing,
    setMotion: nothing,
    setActive(on: boolean) { real?.setActive?.(on); },
    setVibing(on: boolean) { real?.setVibing?.(on); },
    destroy() { dead = true; io?.disconnect(); io = null; real?.destroy(); real = null; host.replaceChildren(); },
  };
}
