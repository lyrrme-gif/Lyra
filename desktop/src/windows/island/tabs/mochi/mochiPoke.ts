// Poke reactions for a Mochi that is not on the Mochi tab (the Chat tab's Mochi): the same as the Mochi tab's (home.ts), without the drag-out, the nest and the sleep.
// A click: 1 wave (or dance while music plays) -> 2 happy -> 3 love -> 4 startled -> 5 quick clicks = dizzy. The characters with their own reactions (CHAR_DEFS: panda / knight /
// grimm ...) get angrier with every poke in a row, in their own way (provoke + their own line + the same slap sound as the floating Mochi). home.ts keeps its own copy of this
// (it also owns dragging and sleeping), so it was left untouched.
import { h } from "../../../../shared/views/dom";
import { Sound } from "../../../../shared/core/sound";
import { nowPlaying } from "../../../../shared/core/nowPlaying";
import { CHAR_DEFS, RAGE_LINES } from "../../../../shared/mascot/characters";
import type { Character, EmoteName } from "../../../../shared/mascot/character";
import "./mochiPlay.css";   // .hx-say (the little word over the Mochi) and .hx-fx (floating hearts / stars)

export interface PokeOptions {
  /** The element that gets the clicks and holds the little word / hearts (it must be positioned: the Chat Mochi's host is `position: absolute`). */
  host: HTMLElement;
  mochi: () => Character | null;
  /** The character that is showing now ("cloud", "cat", "grimm" ...). */
  shape: () => string;
  /** The emote the owner wants when no reaction is playing (its own mood: thinking while Lyra works ...). */
  rest: () => EmoteName;
  /** false = ignore the click (the Mochi is not really showing). */
  enabled?: () => boolean;
}

const PLAY: EmoteName[] = ["wave", "happy", "love", "surprised"];

export function attachPoke(o: PokeOptions): void {
  let waveTimer = 0;
  let clicks = 0, lastClick = 0, dizzyUntil = 0;

  const say = (text: string): void => {
    const b = h("span", { class: "hx-say", text });
    o.host.append(b);
    window.setTimeout(() => b.remove(), 1700);
  };
  const burst = (glyph: string, n: number): void => {
    for (let i = 0; i < n; i++) {
      const f = h("span", { class: "hx-fx", text: glyph });
      f.style.setProperty("--x", `${22 + Math.random() * 56}%`);
      f.style.setProperty("--dx", `${(Math.random() - 0.5) * 46}px`);
      f.style.animationDelay = `${i * 110}ms`;
      o.host.append(f);
      window.setTimeout(() => f.remove(), 1500 + i * 110);
    }
  };
  const back = (ms: number): void => {
    window.clearTimeout(waveTimer);
    waveTimer = window.setTimeout(() => o.mochi()?.setEmote(o.rest()), ms);
  };

  o.host.addEventListener("click", (e) => {
    e.stopPropagation();   // a poke is not a click on the card behind it (that one moves the keyboard into the text box)
    const mochi = o.mochi();
    if (!mochi || (o.enabled && !o.enabled())) return;
    const now = performance.now();
    const shape = o.shape();
    // The Mochi's own poke sound: Settings > Mochi > Mochi sounds. The characters with their own reactions make the SAME sound as the floating Mochi when poked (slap).
    Sound.mochi(CHAR_DEFS[shape] ? "slap" : "blip");
    if (now < dizzyUntil) return;                       // still seeing stars: ignore the poking
    window.clearTimeout(waveTimer);
    clicks = now - lastClick < 4200 ? clicks + 1 : 1;
    lastClick = now;
    if (CHAR_DEFS[shape]) {                             // nobody gets dizzy: each poke = angrier, in the Mochi's own way
      const lvl = Math.min(6, clicks);
      mochi.provoke?.(lvl);
      const line = RAGE_LINES[shape]?.[lvl - 1];
      if (line) say(line);
      if (lvl >= 3) burst("\u{1F4A2}", lvl >= 5 ? 3 : 1);
      return;
    }
    if (clicks >= 5) {
      clicks = 0; dizzyUntil = now + 3600;
      mochi.setEmote("dizzy"); say("Whoa... so dizzy!"); burst("\u{1F4AB}", 5);
      window.clearTimeout(waveTimer);
      waveTimer = window.setTimeout(() => {
        mochi.setEmote("tired"); say("Phew...");
        back(1700);
      }, 3600);
      return;
    }
    const playing = nowPlaying.running && nowPlaying.status === "playing";
    const emote: EmoteName = playing && clicks === 1 ? "dance" : (PLAY[clicks - 1] ?? "wave");
    mochi.setEmote(emote);
    if (emote === "happy" || emote === "love") burst("\u{1F497}", emote === "love" ? 4 : 2);
    if (emote === "surprised") say("Hey!");
    back(1500);
  });
}
