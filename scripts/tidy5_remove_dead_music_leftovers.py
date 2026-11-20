"""Tidy 5 (a3): remove the last 3 dead Music leftovers from windows/island/styles/style.css.

    python scripts/tidy5_remove_dead_music_leftovers.py            dry run
    python scripts/tidy5_remove_dead_music_leftovers.py --apply    do it

Why they are dead (re-proved by grep over desktop/src, .ts / .html / .css / .js):
  - `.music-view.lyrics-on`: music.ts only ever sets `lm-lyrics-on` (line ~763); nothing sets `lyrics-on`. Two rules use it
    (v43 transparent rule, and the `> .pk-shrink` hide rule; the live twin is `.lm-view.lm-lyrics-on > .pk-shrink` in musicLiner.css).
    The live `#island[data-view="music"] .music-view { transparent }` rule ("FINAL MUSIC SURFACE REMOVAL") stays.
  - `@keyframes lyraMusicWave`: no `animation` anywhere names it.
Each block is removed by exact text and must match exactly once. Undo before commit: git restore desktop/src
"""
import pathlib
import sys

STYLE = pathlib.Path(__file__).resolve().parent.parent / "desktop" / "src" / "windows" / "island" / "styles" / "style.css"

BLOCKS = [
    # v43 comment + rule (`.music-view.lyrics-on`)
    (
        "/* v43 \u2014 Lyrics must stay genuinely surface-free.  Some of the later global\n"
        "   theme rules intentionally theme Music cards, but Lyrics is a special full-bleed\n"
        "   view: its wrapper, main layer, and lyrics stage are all transparent so the\n"
        "   selected island material shows directly underneath. */\n"
        '#island[data-view="music"] .music-view.lyrics-on {\n'
        "  background: transparent !important;\n"
        "  background-image: none !important;\n"
        "  border: 0 !important;\n"
        "  box-shadow: none !important;\n"
        "  backdrop-filter: none !important;\n"
        "  -webkit-backdrop-filter: none !important;\n"
        "}\n"
    ),
    '#island[data-view="music"] .music-view.lyrics-on > .pk-shrink { display: none !important; }\n',
    "@keyframes lyraMusicWave { from { transform:scaleY(.45); } to { transform:scaleY(1.25); } }\n",
]


def main() -> int:
    apply = "--apply" in sys.argv
    text = STYLE.read_bytes().decode("utf-8")
    before = len(text)
    for b in BLOCKS:
        n = text.count(b)
        print(f"{n} match(es): {b.splitlines()[0][:80]}")
        if n != 1:
            print("ABORT: block must match exactly once")
            return 1
        text = text.replace(b, "")
    print(f"style.css: {before} -> {len(text)} chars ({before - len(text)} removed)")
    if apply:
        STYLE.write_bytes(text.encode("utf-8"))
        print("APPLIED")
    else:
        print("dry run, nothing written (use --apply)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
