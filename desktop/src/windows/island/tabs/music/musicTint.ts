// While a music surface (the mini card or the full player) is open, the island's own base takes the album gradient too.
//
// Both surfaces paint their gradient on layers INSIDE the island, on top of the island's normal base (black / frost / glass).
// While the island grows and the view slides in (translateX + scale), the base peeked out as a black block at one edge
// for a few frames: the "dark island". With the same gradient underneath, anything revealed is the album colour.
//
// This only sets two custom properties and a class on #island; the rule that uses them is in musicLiner.css and applies
// to the open Music tab only, so nothing changes for compact, other tabs, or "island theme" colours (tint(null, null)).

/** `a` / `b`: the two gradient colours as "r, g, b" (CoverTheme.bgA / bgB), or null to remove the tint. */
export function tintIsland(a: string | null, b: string | null): void {
  const isl = document.getElementById("island");
  if (!isl) return;
  if (a && b) {
    isl.style.setProperty("--mt-a", a);
    isl.style.setProperty("--mt-b", b);
    isl.classList.add("music-tint");
  } else {
    isl.style.removeProperty("--mt-a");
    isl.style.removeProperty("--mt-b");
    isl.classList.remove("music-tint");
  }
}
