"""Tidy 5 (a): remove DEAD old-Music rules from styles/style.css: rules whose EVERY selector needs a `.music` element
(the old player root, nothing creates class "music" any more) or a `.card` somewhere inside `.music-view` (the live Music
view is built in tabs/music/music.ts from lm-* elements and never contains a `.card`).

    python scripts/tidy5_remove_dead_card_music.py            dry run (lists rules, re-runs the proof)
    python scripts/tidy5_remove_dead_card_music.py --apply

Rules with at least one live selector (shell rules for #header / #content / #tab-dock, `.music-view` itself) stay;
partially dead lists are only reported. Deleting a rule no element can match cannot change the look.
Undo before commit: git restore desktop/src
"""
from __future__ import annotations
import pathlib, re, sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from tidy5_move_css import ROOT, SRC, STYLE, describe, parse, split_top  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

DEAD_MUSIC = re.compile(r"\.music(?![\w-])")
DEAD_CARD = re.compile(r"\.music-view\b[^,]*\.card(?![\w-])")
CTX = (r"(?:(?:class|className)\s*[:=]\s*[\"'`][^\"'`]*(?<![\w-])%(n)s(?![\w-])"
       r"|classList\.(?:add|toggle|replace)\([^)]*[\"'`]%(n)s[\"'`]"
       r"|class=[\"'][^\"']*(?<![\w-])%(n)s(?![\w-]))")


def proof() -> bool:
    ok = True
    files = [p for p in list(SRC.rglob("*.ts")) + list(SRC.rglob("*.html")) + list((ROOT / "src-tauri").rglob("*.rs"))
             + list((ROOT / "engine").rglob("*.py")) if "node_modules" not in p.parts and "venv" not in p.parts]
    mus = re.compile(CTX % {"n": "music"})
    for p in files:
        t = p.read_text("utf-8", "ignore")
        for m in mus.finditer(t):
            print("  class `music` used:", p.relative_to(ROOT), t.count("\n", 0, m.start()) + 1, m.group(0)[:90]); ok = False
    card = re.compile(CTX % {"n": "card"})
    for p in (SRC / "windows/island/tabs/music").rglob("*.ts"):
        t = p.read_text("utf-8", "ignore")
        for m in card.finditer(t):
            print("  class `card` in the Music tab:", p.relative_to(ROOT), m.group(0)[:90]); ok = False
    mt = (SRC / "windows/island/tabs/music/music.ts").read_text("utf-8")
    if re.search(r"^import\s+(?!type)[^;]*views/views", mt, re.M):
        print("  music.ts imports a value from views/views"); ok = False
    return ok


def dead(part: str) -> bool:
    return bool(DEAD_MUSIC.search(part) or DEAD_CARD.search(part))


def main() -> int:
    apply = "--apply" in sys.argv
    ok = proof()
    print("proof:", "OK" if ok else "FAILED")
    if not ok:
        return 1
    raw = STYLE.read_bytes().decode("utf-8")
    items = parse(raw)
    gone, partial = [], []
    for it in items:
        s0, sel, _ = describe(raw, it)
        if sel.startswith("@"):
            continue
        parts = split_top(sel)
        d = [dead(p) for p in parts]
        if parts and all(d):
            gone.append((s0, it[2], sel))
        elif any(d):
            partial.append((s0, sel))
    kb = sum(e - s for s, e, _ in gone) / 1024
    print(f"{len(items)} blocks. {len(gone)} fully dead rules ({kb:.1f} KB) go. {len(partial)} partially dead stay:")
    for s0, sel in partial:
        print(f"  stays line {raw.count(chr(10), 0, s0) + 1}: {' '.join(sel.split())[:110]}")
    for s0, e, sel in gone:
        print(f"  goes  line {raw.count(chr(10), 0, s0) + 1}: {' '.join(sel.split())[:110]}")
    if not apply:
        print("\nDry run only. --apply to delete.")
        return 0
    new = raw
    for s0, e, _ in sorted(gone, key=lambda g: -g[0]):
        m = re.match(r"[ \t]*\r?\n", new[e:])
        new = new[:s0] + new[e + (m.end() if m else 0):]
    if len(parse(new)) + len(gone) != len(items):
        print("VERIFY FAILED - nothing written")
        return 1
    STYLE.write_bytes(new.encode("utf-8"))
    print(f"\nDONE. style.css {len(raw)//1024} KB -> {len(new)//1024} KB, {len(gone)} blocks removed. VERIFY OK.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
