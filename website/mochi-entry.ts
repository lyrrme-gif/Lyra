// Website entry: exposes the app's REAL Mochi engine (desktop/src/shared/mascot) as the browser global `LyraMochi`.
// Nothing is redrawn here: createCharacter() is the same code the island and the mascot window run.
import { createCharacter, gazeToward, type Character, type EmoteName } from "../desktop/src/shared/mascot/character";
import { CHARACTER_IDS, CHAR_DEFS, RAGE_LINES, DIZZY_LINES } from "../desktop/src/shared/mascot/characters";

export { CHARACTER_IDS, RAGE_LINES, DIZZY_LINES };
export const INFO: Record<string, { label: string; blurb: string }> = Object.fromEntries(
  CHARACTER_IDS.map((id) => [id, { label: CHAR_DEFS[id].label, blurb: CHAR_DEFS[id].blurb }]),
);

export interface Mochi {
  el: HTMLElement;
  setEmote(e: EmoteName): void;
  setShape(s: string): void;
  /** Poke number `level` in a row (1..6): angrier each time (the Knight draws his nail, the Cat claws ...). */
  poke(level: number): void;
  destroy(): void;
}

const all = new Set<Character>();

export function createMochi(host: HTMLElement, o: { shape?: string; tight?: boolean } = {}): Mochi {
  const c = createCharacter(host, { tight: o.tight !== false });
  c.setShape?.(o.shape || "cloud");
  all.add(c);
  return {
    el: c.el,
    setEmote: (e) => c.setEmote(e),
    setShape: (s) => c.setShape?.(s),
    poke: (level) => c.provoke?.(Math.max(1, Math.min(6, level))),
    destroy: () => { all.delete(c); c.destroy(); },
  };
}

/** Every Mochi's eyes follow the pointer (same maths as the island's notch Mochi). Call once. */
export function trackAll(): void {
  let raf = 0, x = 0, y = 0;
  addEventListener("pointermove", (e) => {
    x = e.clientX; y = e.clientY;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const c of all) { const [dx, dy] = gazeToward(c.el, x, y); c.look(dx, dy); }
    });
  });
}
