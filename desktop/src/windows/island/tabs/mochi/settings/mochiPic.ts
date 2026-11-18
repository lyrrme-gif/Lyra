// A Mochi as a plain picture, for every preview in Settings.
//
// The Settings previews used to run the real Mochi engine (a canvas that redraws itself many times a second) in every
// tile, card and scene, which cost a lot of CPU and GPU. The pictures here (mochiImages.ts) were taken from the real
// engine, so every character looks exactly like it does on screen, but they are just images: no canvas, timer or
// animation. The function returns an object shaped like a Character, so the code that used to drive a live Mochi keeps
// working: moods, looking and music are simply not shown any more.

import type { Character } from "../../../../../shared/mascot/character";
import { MOCHI_IMG } from "./mochiImages";

/** The same box the live canvas used: the Mochi body is 84 x 66; ears, horns, tail and the lantern bleed past it. */
function picture(id: string): HTMLElement {
  const m = MOCHI_IMG[id] ?? MOCHI_IMG.cloud;
  const box = document.createElement("span");
  box.style.cssText = "display:block;position:relative;width:100%;aspect-ratio:84/66;pointer-events:none;user-select:none";
  const img = document.createElement("img");
  img.alt = "";
  img.draggable = false;
  img.decoding = "async";
  img.src = m.src;
  img.style.cssText = `position:absolute;display:block;left:${m.l}%;top:${m.t}%;width:${m.w}%;height:${m.h}%`;
  box.append(img);
  return box;
}

/** Puts the picture of `shape` into `host` (the host sets the width) and returns an object shaped like a Character:
 *  setShape swaps the picture (unless `pinned`), everything else (moods, looking, music) does nothing. */
export function staticMochi(host: HTMLElement, shape = "cloud", pinned = false): Character {
  const draw = (id: string): void => { host.replaceChildren(picture(id)); };
  draw(shape);
  const nothing = (): void => { /* a picture does not move */ };
  return {
    el: host,
    setEmote: nothing, look: nothing, setMouth: nothing, setFacing: nothing, setMotion: nothing,
    setActive: nothing, setVibing: nothing,
    setShape(name: string) { if (!pinned) draw(name); },
    destroy() { host.replaceChildren(); },
  };
}
