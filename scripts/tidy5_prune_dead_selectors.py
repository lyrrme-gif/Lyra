"""Tidy 5 (a2): drop the DEAD selectors out of MIXED comma lists in a css file (default windows/island/styles/style.css).

    python scripts/tidy5_prune_dead_selectors.py              dry run: lists every rule that would shrink
    python scripts/tidy5_prune_dead_selectors.py --apply
    python scripts/tidy5_prune_dead_selectors.py --file windows/island/styles/apple.css

The earlier scripts only delete rules whose EVERY selector is dead. Rules that mix dead and live selectors
(`.music-view, .music-view .music, .music-view .m-main { ... }`) were left alone. A selector that needs a class no element
ever gets can never match, so taking it out of the list changes nothing on screen: the live selectors keep the same
specificity, the same position in the file and the same declarations.

Dead means (proved on YOUR files, same proof as tidy5_remove_dead_music.py / tidy5_remove_dead_card_music.py):
  - `.m-xxx` class names that appear in NO .ts / .html / .js / .py / .rs file;
  - the class `.music` (the old player root; nothing creates it), when the proof finds no use;
  - `.card` somewhere inside `.music-view` (the live Music view has no `.card`; checked in tabs/music/*.ts).
A dead name inside :is() / :where() / :not() / :has() is ignored (it does not make the selector dead).
Rules with ONLY dead selectors are not touched here (the other scripts delete them).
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
import tidy5_move_css as t5  # noqa: E402
import tidy5_remove_dead_music as dm  # noqa: E402

SRC, STYLE = t5.SRC, t5.STYLE
M_CLASS = re.compile(r"\.(m-[\w-]+)")
MUSIC = re.compile(r"\.music(?![\w-])")
CARD = re.compile(r"\.music-view\b[^,]*\.card(?![\w-])")
INNER = re.compile(r":(?:is|where|not|has)\([^()]*\)")
CTX = (r"(?:(?:class|className)\s*[:=]\s*[\"'`][^\"'`]*(?<![\w-])%(n)s(?![\w-])"
       r"|classList\.(?:add|toggle|replace)\([^)]*[\"'`]%(n)s[\"'`]"
       r"|class=[\"'][^\"']*(?<![\w-])%(n)s(?![\w-]))")


def prove(code: str) -> tuple[bool, bool]:
    """-> (music class is dead, `.card` is absent from the Music tab)"""
    music_dead = not re.search(CTX % {"n": "music"}, code)
    card_dead = True
    for p in (SRC / "windows/island/tabs/music").rglob("*.ts"):
        if re.search(CTX % {"n": "card"}, p.read_text("utf-8", "ignore")):
            card_dead = False
    return music_dead, card_dead


def parts_with_pos(sel: str):
    """top-level comma split of the selector text -> [(start, end)] spans inside sel"""
    spans, depth, start = [], 0, 0
    for i, ch in enumerate(sel):
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        elif ch == "," and depth == 0:
            spans.append((start, i))
            start = i + 1
    spans.append((start, len(sel)))
    return spans


def main() -> int:
    target = STYLE
    for i, a in enumerate(sys.argv):
        if a == "--file" and i + 1 < len(sys.argv):
            target = SRC / pathlib.Path(sys.argv[i + 1])
            if not target.exists():
                print("file not found:", target)
                return 2
    apply = "--apply" in sys.argv

    code = dm.read_code()
    music_dead, card_dead = prove(code)
    print(f"proof: class `music` unused = {music_dead}, no `.card` in the Music tab = {card_dead}")

    raw = target.read_bytes().decode("utf-8")
    items = t5.parse(raw)
    names = set(M_CLASS.findall(raw))
    dead_m = {n for n in names if not dm.uses(code, n)}
    print(f"dead `.m-*` names in this file: {len(dead_m)}")

    def part_dead(p: str) -> bool:
        q = INNER.sub("", p)
        if any(n in dead_m for n in M_CLASS.findall(q)):
            return True
        if music_dead and MUSIC.search(q):
            return True
        if card_dead and CARD.search(q):
            return True
        return False

    edits = []   # (sel_start, ob, new_selector_text, dropped_parts)
    full = []    # (span_start, end, selector) rules with ONLY dead selectors
    for it in items:
        hs, ob, end = it
        head = raw[hs:ob]
        blanked = t5.COMMENT.sub(lambda m: " " * len(m.group(0)), head)
        first = re.search(r"\S", blanked)
        if not first:
            continue
        sel_start = hs + first.start()
        sel = raw[sel_start:ob]
        if sel.lstrip().startswith("@") or "/*" in sel:
            continue
        spans = parts_with_pos(sel)
        texts = [sel[a:b] for a, b in spans]
        flags = [part_dead(t) for t in texts]
        if not any(flags):
            continue
        if all(flags):
            full.append((t5.describe(raw, it)[0], end, sel))   # every selector dead: the whole rule goes
            continue
        live = [t.strip() for t, f in zip(texts, flags) if not f]
        # keep the file's own separator style: first separator found in the selector, else ",\n"
        sep = ",\n" if "\n" in sel else ", "
        trail = sel[len(sel.rstrip()):]          # whitespace before `{`
        edits.append((sel_start, ob, sep.join(live) + (trail or " "), [t.strip() for t, f in zip(texts, flags) if f]))

    size = sum(len(" ".join(d)) for *_, d in edits)
    print(f"{target.relative_to(SRC)}: {len(items)} blocks. {len(edits)} mixed rules lose dead selectors "
          f"({sum(len(e[3]) for e in edits)} selectors, ~{size/1024:.1f} KB).")
    if "--list" in sys.argv or not apply:
        for s, ob, new, dropped in edits:
            line = raw.count("\n", 0, s) + 1
            print(f"  line {line}: drops {len(dropped)}: " + " | ".join(" ".join(d.split())[:60] for d in dropped[:4]))
    print(f"{len(full)} rules with ONLY dead selectors go ({sum(e - s for s, e, _ in full)/1024:.1f} KB):")
    for s, e, sel in full:
        print(f"  goes line {raw.count(chr(10), 0, s) + 1}: {chr(32).join(sel.split())[:100]}")
    if not edits and not full:
        return 0
    if not apply:
        print("\nDry run only. --apply to write.")
        return 0

    new = raw
    for s, ob, text, _ in sorted(edits, key=lambda e: -e[0]):
        new = new[:s] + text + new[ob:]
    if len(t5.parse(new)) != len(items):
        print("VERIFY FAILED: block count changed - nothing written")
        return 1
    # every edited rule must still have its body untouched: compare bodies
    full_starts = {end for _, end, _ in full}
    old_bodies = [raw[ob + 1:end - 1] for _, ob, end in items if end not in full_starts]
    # now delete the fully dead rules (offsets of `raw` are stale after the edits: find them again by their body text)
    for s, e, _ in sorted(full, key=lambda f: -f[0]):
        pass
    new2 = new
    items2 = t5.parse(new2)
    gone = 0
    for it2 in sorted(items2, key=lambda i: -i[0]):
        hs2, ob2, end2 = it2
        sel2 = new2[hs2:ob2]
        blanked = t5.COMMENT.sub(lambda m: " " * len(m.group(0)), sel2)
        f2 = re.search(r"\S", blanked)
        if not f2 or sel2.lstrip().startswith("@"):
            continue
        s_sel = hs2 + f2.start()
        texts2 = [new2[s_sel:ob2][a:b] for a, b in parts_with_pos(new2[s_sel:ob2])]
        if texts2 and all(part_dead(t) for t in texts2) and "/*" not in new2[s_sel:ob2]:
            span_start = t5.describe(new2, it2)[0]
            m = re.match(r"[ \t]*\r?\n", new2[end2:])
            new2 = new2[:span_start] + new2[end2 + (m.end() if m else 0):]
            gone += 1
    if gone != len(full):
        print("VERIFY FAILED: removed", gone, "full rules, expected", len(full), "- nothing written")
        return 1
    new = new2
    new_bodies = [new[ob + 1:end - 1] for _, ob, end in t5.parse(new)]
    if old_bodies != new_bodies:
        print("VERIFY FAILED: a declaration block changed - nothing written")
        return 1
    target.write_bytes(new.encode("utf-8"))
    print(f"\nDONE. {target.name} {len(raw)//1024} KB -> {len(new)//1024} KB, {len(edits)} rules shortened. VERIFY OK (blocks and declarations unchanged).")
    print("Next: cd desktop ; npx tsc --noEmit ; scripts\\check.ps1 ; look at Music ; git add -A ; git commit")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
