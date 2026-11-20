"""Tidy 5b: delete the DEAD old-Music rules (`.m-*` classes) from windows/island/styles/style.css.

    python scripts/tidy5_remove_dead_music.py            dry run: counts + report, nothing written
    python scripts/tidy5_remove_dead_music.py --apply    do it

Why: the Music tab was rebuilt with `lm-*` classes (tabs/music/music.ts + musicLiner.css). The old player's `.m-*` classes
(.m-controls, .m-lyr-line, .m-ambience ...) are not created by any .ts / .html file any more, so every style.css rule that
needs one of them can never match an element. Deleting such a rule changes nothing on screen (no cascade effect: it matched
nothing), unlike moving a rule to another file.

The script proves it on YOUR files, not on a list in its head:
  - a class name counts as dead only if it appears in NO .ts / .tsx / .js / .html file under desktop/ (src + root pages);
  - if some code builds class names dynamically ("m-" + x, `m-${x}`), it stops and shows the line (use --force to go on);
  - a rule is removed only if EVERY selector in its comma list needs a dead class; @media / @supports blocks only if every
    rule inside is dead; `@keyframes m-*` only if nothing in any css still uses the name.
Rules that mix dead and live selectors stay (reported). The comment right above a removed rule goes with it.
Undo before committing: git restore desktop/src
"""
from __future__ import annotations

import pathlib
import re
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import tidy5_move_css as t5  # parse / describe / split_top, same parser as the move script

ROOT, SRC, STYLE = t5.ROOT, t5.SRC, t5.STYLE
CLASS = re.compile(r"\.(m-[\w-]+)")


def read_code() -> str:
    chunks = []
    files = [p for p in SRC.rglob("*") if p.suffix in (".ts", ".tsx", ".js", ".html") and p.is_file()]
    files += [p for p in (ROOT / "desktop").glob("*.html")]
    # also the Python engine and the Rust side: a class could be created there (HTML strings), not only in the .ts files
    import os
    for base in (ROOT / "engine", ROOT / "desktop" / "src-tauri" / "src"):
        for dp, dn, fn in os.walk(base):
            dn[:] = [d for d in dn if d not in ("venv", "node_modules", "target", ".git", "__pycache__", "dist", "site-packages")]
            files += [pathlib.Path(dp) / f for f in fn if f.endswith((".py", ".rs", ".html", ".js"))]
    for p in files:
        chunks.append(p.read_text(encoding="utf-8", errors="ignore"))
    return "\n".join(chunks)


def uses(text: str, name: str) -> bool:
    return re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", text) is not None


def main() -> int:
    global STYLE, CLASS
    # --prefix a-,b-,c-: look for dead classes of these families instead of only `m-` (default m-). Read-only unless --apply.
    pfx = ["m-"]
    for i, a in enumerate(sys.argv):
        if a == "--prefix" and i + 1 < len(sys.argv):
            pfx = [x for x in sys.argv[i + 1].split(",") if x]
    alt = "|".join(re.escape(x) for x in pfx)
    CLASS = re.compile(r"\.((?:" + alt + r")[\w-]*)")
    # --file <path relative to desktop/src>: clean another css file instead of style.css (e.g. windows/island/styles/apple.css)
    for i, a in enumerate(sys.argv):
        if a == "--file" and i + 1 < len(sys.argv):
            STYLE = SRC / pathlib.Path(sys.argv[i + 1])
            if not STYLE.exists():
                print("file not found:", STYLE)
                return 2
    apply = "--apply" in sys.argv
    force = "--force" in sys.argv
    code = read_code()

    dyn = re.compile(r'''["'`](?:ALT)["'`]|(?<![\w-])(?:ALT)[\w-]*\$\{|["'`](?:ALT)[\w-]*["'`]\s*\+'''.replace("ALT", alt))
    hits = [l.strip() for l in code.splitlines() if dyn.search(l)]
    if hits and not force:
        print("STOP: code seems to build `m-` class names dynamically, so 'unused' cannot be proven:")
        for h in hits[:10]:
            print("   ", h[:140])
        print("Check those lines; run with --force only if they are unrelated to the old Music player.")
        return 1

    raw = STYLE.read_bytes().decode("utf-8")
    items = t5.parse(raw)

    names = set(CLASS.findall(raw))
    dead = {n for n in names if not uses(code, n)}
    live = sorted(names - dead)

    def part_dead(p: str) -> bool:
        # a dead class inside :is() / :where() / :not() / :has() does NOT make the selector dead (the rule can still match
        # through the other branches, or through the negation), so those are ignored here.
        q = re.sub(r":(?:is|where|not|has)\([^()]*\)", "", p)
        return any(n in dead for n in CLASS.findall(q))

    def rule_dead(sel: str) -> bool:
        parts = t5.split_top(sel)
        return bool(parts) and all(part_dead(p) for p in parts)

    def block_dead(sel: str, body: str) -> bool:
        if sel.startswith("@media") or sel.startswith("@supports"):
            inner = t5.parse(body)
            if not inner:
                return False
            for it in inner:
                _, isel, _ = t5.describe(body, it)
                if isel.startswith("@"):
                    return False
                if not rule_dead(isel):
                    return False
            return True
        return False

    removed, kept_mixed, kf_candidates = [], [], []
    for it in items:
        span_start, sel, _ = t5.describe(raw, it)
        if sel.startswith("@keyframes"):
            m = re.match(r"@keyframes\s+((?:" + alt + r")[\w-]*)", sel)
            if m:
                kf_candidates.append((span_start, it[2], m.group(1)))
            continue
        if sel.startswith("@"):
            if block_dead(sel, raw[it[1] + 1:it[2] - 1]):
                removed.append((span_start, it[2], sel))
            continue
        parts = t5.split_top(sel)
        flags = [part_dead(p) for p in parts]
        if parts and all(flags):
            removed.append((span_start, it[2], sel))
        elif any(flags):
            kept_mixed.append(sel)

    # which @keyframes are still used after the removal?
    new_style = raw
    for s, e, _ in sorted(removed, key=lambda r: -r[0]):
        m = re.match(r"[ \t]*\r?\n", new_style[e:])
        new_style = new_style[:s] + new_style[e + (m.end() if m else 0):]
    other_css = "\n".join(p.read_text(encoding="utf-8", errors="ignore")
                          for p in SRC.rglob("*.css") if p != STYLE)
    kf_removed, kf_kept = [], []
    for s, e, name in kf_candidates:
        in_style = len(re.findall(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", new_style))
        in_other = uses(other_css, name)
        if in_style <= 1 and not in_other:      # the definition itself is the only mention
            kf_removed.append((s, e, "@keyframes " + name))
        else:
            kf_kept.append(name)

    all_removed = removed + kf_removed
    size = sum(e - s for s, e, _ in all_removed)
    print(f"style.css: {len(items)} top-level blocks, {len(raw)//1024} KB.")
    print(f"dead `.m-*` class names: {len(dead)} (still used by code: {', '.join(live) or 'none'})")
    if "--names" in sys.argv:
        print("dead names:", ", ".join(sorted(dead)))
    print(f"would remove: {len(removed)} rules/blocks + {len(kf_removed)} @keyframes = {size/1024:.1f} KB")
    if kf_kept:
        print("@keyframes kept (still referenced):", ", ".join(kf_kept))
    if kept_mixed:
        print(f"{len(kept_mixed)} rules mix dead and live selectors and STAY:")
        for s in kept_mixed[:15]:
            print("   ", " ".join(s.split())[:110])
    elsewhere = []
    for css in sorted(SRC.rglob("*.css")):
        if css == STYLE:
            continue
        t = css.read_text(encoding="utf-8", errors="ignore")
        n = sum(1 for d in dead if re.search(r"\." + re.escape(d) + r"(?![\w-])", t))
        if n:
            elsewhere.append((css.relative_to(SRC), n))
    if elsewhere:
        print("other css files that also mention dead `.m-*` names (not touched here):")
        for f, n in elsewhere:
            print(f"    {f}: {n} names")

    if not apply:
        if "--list" in sys.argv:
            for s, e, sel in all_removed:
                print(f"  line {raw.count(chr(10), 0, s) + 1}: {' '.join(sel.split())[:100]}")
        print("\nDry run only. Add --apply to delete them (--list shows every removed selector).")
        return 0

    new_style = raw
    for s, e, _ in sorted(all_removed, key=lambda r: -r[0]):
        m = re.match(r"[ \t]*\r?\n", new_style[e:])
        new_style = new_style[:s] + new_style[e + (m.end() if m else 0):]
    if len(t5.parse(new_style)) != len(items) - len(all_removed):
        print("VERIFY FAILED: block count does not add up - nothing written")
        return 1
    left = [n for n in dead if re.search(r"\." + re.escape(n) + r"(?![\w-])", new_style)]
    STYLE.write_bytes(new_style.encode("utf-8"))
    print(f"\nDONE. style.css {len(raw)//1024} KB -> {len(new_style)//1024} KB, {len(all_removed)} blocks removed. VERIFY OK.")
    if left:
        print("dead names still mentioned (inside mixed rules / comments):", ", ".join(sorted(left))[:200])
    print("Next: cd desktop ; npx tsc --noEmit ; look at the Music tab (play, lyrics open, theme change, floating + attached) ; git add -A ; git commit")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
