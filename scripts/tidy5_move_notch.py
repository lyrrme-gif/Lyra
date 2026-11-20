"""Tidy 5 (b): move the compact-notch HUD rules (#volume-hud*, #timer-chip*) out of styles/style.css into styles/notch.css.

    python scripts/tidy5_move_notch.py            dry run: counts + a conflict report, nothing written
    python scripts/tidy5_move_notch.py --apply    do it (creates styles/notch.css; main.ts must import it RIGHT AFTER style.css)

Only PURE rules move: every selector of the comma list has ids only from {#volume-hud*, #timer-chip*} (no #island ...).
Rules that mix other things, @media blocks and @keyframes stay in style.css. Moved rules keep their original relative order.
notch.css is imported right after style.css and BEFORE apple.css, so the order against every other css file is unchanged.
The report lists rules that STAY in style.css, come after the first moved rule and could now lose a tie (same or lower
specificity, same property): those are the only ones whose result could flip.
Undo before commit: git restore desktop/src ; delete desktop/src/windows/island/styles/notch.css
"""
from __future__ import annotations

import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from tidy5_move_css import ISLAND, STYLE, describe, parse, split_top  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

OWN_ID = re.compile(r"^(volume-hud|timer-chip)")
ANY = re.compile(r"#(volume-hud|timer-chip)")
NOTCH = ISLAND / "styles" / "notch.css"


def pure(part: str) -> bool:
    ids = re.findall(r"#([\w-]+)", part)
    return bool(ids) and all(OWN_ID.match(i) for i in ids) and "@" not in part


def spec(part: str):
    p = re.sub(r"::?[\w-]+(\([^)]*\))?", lambda m: " " if m.group(0).startswith("::") else ".x", part)
    return (len(re.findall(r"#[\w-]+", p)), len(re.findall(r"\.[\w-]+|\[[^\]]*\]", p)))


def main() -> int:
    apply = "--apply" in sys.argv
    raw = STYLE.read_bytes().decode("utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    items = parse(raw)
    moved, stay_ref, media_ref = [], [], []
    mprops, mspec = set(), (0, 0)
    for it in items:
        s0, sel, props = describe(raw, it)
        if sel.startswith("@keyframes"):
            continue
        if sel.startswith("@"):
            if ANY.search(raw[it[1] + 1:it[2]]):
                media_ref.append((s0, sel[:60]))
            continue
        parts = split_top(sel)
        if parts and all(pure(p) for p in parts):
            moved.append((s0, it[2], sel, props))
            mprops |= props
        elif any(ANY.search(p) for p in parts):
            stay_ref.append((s0, sel, props, parts))
    kb = sum(e - s for s, e, _, _ in moved) / 1024
    print(f"style.css: {len(items)} blocks. {len(moved)} pure notch rules move ({kb:.1f} KB). "
          f"{len(stay_ref)} other rules mention them and stay, {len(media_ref)} @media blocks mention them and stay.")
    if not moved:
        return 0
    first = moved[0][0]
    print("\nReview (stay in style.css AFTER the first moved rule, share a property, specificity not higher than the moved ones):")
    shown = 0
    for s0, sel, props, parts in stay_ref:
        common = props & mprops
        low = [p for p in parts if ANY.search(p) and spec(p)[0] <= 1]
        if s0 > first and common and low:
            print(f"  style.css:{raw.count(chr(10), 0, s0) + 1}  {' '.join(sel.split())[:95]}  shares: {', '.join(sorted(common))[:50]}")
            shown += 1
    for s0, sel in media_ref:
        print(f"  @media at style.css:{raw.count(chr(10), 0, s0) + 1}: {sel}  (mentions a notch id, stays)")
        shown += 1
    if shown == 0:
        print("  (none)")
    if "--list" in sys.argv:
        for s0, e, sel, _ in moved:
            print(f"  move line {raw.count(chr(10), 0, s0) + 1}: {' '.join(sel.split())[:110]}")
    if not apply:
        print("\nDry run only. Add --apply to move the rules.")
        return 0
    if NOTCH.exists():
        print("notch.css already exists - stop.")
        return 1

    block = (f"/* Tidy 5: {len(moved)} compact-notch rules (#volume-hud*, #timer-chip*) moved here from styles/style.css. "
             f"Original order kept. Imported right after style.css and before apple.css in main.ts. */" + eol + eol)
    block += (eol + eol).join(raw[s:e].strip() for s, e, _, _ in moved) + eol
    new_style = raw
    for s, e, _, _ in sorted(moved, key=lambda m: -m[0]):
        m = re.match(r"[ \t]*\r?\n", new_style[e:])
        new_style = new_style[:s] + new_style[e + (m.end() if m else 0):]
    if len(parse(new_style)) + len(moved) != len(items) or len(parse(block)) != len(moved):
        print("VERIFY FAILED - nothing written")
        return 1
    STYLE.write_bytes(new_style.encode("utf-8"))
    NOTCH.write_bytes(block.encode("utf-8"))
    print(f"\nDONE. style.css {len(raw)//1024} KB -> {len(new_style)//1024} KB, notch.css {len(block)//1024} KB. VERIFY OK.")
    print('Next: add `import "./styles/notch.css";` in windows/island/main.ts right after style.css, then tsc + check.ps1.')
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
