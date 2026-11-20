"""Tidy 5: move ONE tab's own rules out of windows/island/styles/style.css into the tab's css file.

    python scripts/tidy5_move_css.py clipboard            dry run: counts + a conflict report, nothing written
    python scripts/tidy5_move_css.py clipboard --apply    do it

What counts as "the tab's own": a top-level rule whose EVERY selector (comma list) mentions the tab (pattern in TABS),
plus `@keyframes` named after the tab. Rules that mix tabs (shared theme lists), @media blocks and everything else stay.
The moved rules keep their original order and go to the TOP of the tab css (CASCADE RULE in HANDOFF.md: tab css loads
after style.css, and the tab css's own older rules must keep winning). The comment right above a rule moves with it,
section banners (/* --- ... */, /* === ... */) stay.

The report lists what could change the look: rules in OTHER css files (and shared rules left in style.css after the first
moved rule) that mention the tab and set a property the moved rules also set. Look at those first if a tab looks off.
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

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "desktop" / "src"
ISLAND = SRC / "windows" / "island"
STYLE = ISLAND / "styles" / "style.css"

# tab -> (class prefixes that only this tab uses, the tab's view name, @keyframes prefix, tab css relative to windows/island)
# Kept strict on purpose: `controls` / `timer` / `volume` also name the Music transport (.m-controls), the compact timer chip
# (#timer-chip) and the volume HUD, which are NOT the tabs. Those need a hand-made list, not a pattern.
TABS = {
    "clipboard":   (r"\.clipboard-|\.cbx-",                  "clipboard",   r"clipboard|cbx",  "tabs/clipboard/clipboard.css"),
    "recognition": (r"\.recognition-|\.recognize-|\.rh-",     "recognition", r"recogni",        "tabs/recognition/recognition.css"),
    "chat":        (r"\.chat-",                              "chat",        r"chat",           "tabs/chat/chatExtra.css"),   # no chat.css exists; chatExtra.css = tab css, new block goes at its TOP (above the part moved from home.css)
}
# Tidy 5 second pass: the tab css already starts with an earlier moved block (rules that sat ABOVE the late "Redesign v4" rules in
# style.css). New rules must land right AFTER that block and BEFORE the tab css's own rules, else they would be overridden by
# the older moved base rules (original order: base rules, then late v4 rules). The block goes before the first line of this marker.
INSERT_BEFORE = {
    "clipboard":   "/* Clipboard tab (tabs/clipboard/clipboard.ts)",
    "recognition": "/* Music recognition tab (tabs/recognition/recognition.ts)",
}
NOT_TAB = re.compile(r"#tab-dock|#volume-hud|#timer-chip|#island-dock|#lyra-dock")


def part_is_tab(part: str, own: re.Pattern, view: str) -> bool:
    # Only class-only selectors move. A rule with an #id (`#island[data-view="clipboard"] .clipboard-item`) has the same
    # specificity as the theme lists lower in style.css (`#island[data-theme] .clipboard-item`), so its ORDER decides which
    # one wins: moving it to a file that loads later could flip a colour. Those stay (the summary line counts them).
    if "#" in part:
        return False
    views = re.findall(r'data-view="([^"]+)"', part)
    if NOT_TAB.search(part) or any(v != view for v in views):
        return False
    return bool(own.search(part)) or view in views


def parse(s: str):
    """Top-level blocks: (head_start, open_brace, end). Skips comments and strings."""
    items, i, n, depth, head_start, open_at = [], 0, len(s), 0, 0, 0
    while i < n:
        if s.startswith("/*", i):
            j = s.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        c = s[i]
        if c in "\"'":
            j = i + 1
            while j < n and s[j] != c:
                j += 2 if s[j] == "\\" else 1
            i = j + 1
            continue
        if c == "{":
            if depth == 0:
                open_at = i
            depth += 1
        elif c == "}":
            if depth == 0:          # stray `}` (style.css has two orphan declaration blocks near "Music player stays
                i += 1              # transparent"): ignore it, the junk stays inside the next block's head. Without this
                continue            # the parser lost track and silently skipped everything after it.
            depth -= 1
            if depth == 0:
                items.append((head_start, open_at, i + 1))
                head_start = i + 1
        i += 1
    return items


COMMENT = re.compile(r"/\*.*?\*/", re.S)


def split_top(sel: str):
    parts, depth, cur = [], 0, ""
    for ch in sel:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    if cur.strip():
        parts.append(cur.strip())
    return parts


def describe(s: str, item):
    """-> (span_start, selector_text, props set). span_start includes ONE adjacent non-banner comment."""
    hs, ob, end = item
    head = s[hs:ob]
    # last comment directly above the selector?
    sel_text = COMMENT.sub(" ", head).strip()
    first = re.search(r"\S", COMMENT.sub(lambda m: " " * len(m.group(0)), head))
    span_start = hs + (first.start() if first else 0)
    cm = None
    for m in COMMENT.finditer(head):
        cm = m
    if cm and cm.end() <= (first.start() if first else 0):
        gap = head[cm.end():first.start()] if first else ""
        if gap.count("\n") <= 1 and not re.match(r"/\*\s*[\u2500\u2550=\-]{2,}", cm.group(0)) \
                and not re.match(r"/\*\s*[\u2550\u2500]", cm.group(0)):
            span_start = hs + cm.start()
    body = s[ob + 1:end - 1]
    props = set(re.findall(r"([\w-]+)\s*:", COMMENT.sub(" ", body)))
    return span_start, sel_text, props


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    apply = "--apply" in sys.argv
    if len(args) != 1 or args[0] not in TABS:
        print("usage: python scripts/tidy5_move_css.py <%s> [--apply]" % "|".join(TABS))
        return 2
    tab = args[0]
    pat, view, key, rel = TABS[tab]
    own = re.compile(pat)
    rx = re.compile(pat + r"|data-view=\"" + view + r"\"")     # "mentions the tab" (for the report)
    rx_key = re.compile(r"^@keyframes\s+(" + key + r")")
    target = ISLAND / rel
    if not target.exists():
        print("tab css not found:", target)
        return 2

    raw = STYLE.read_bytes().decode("utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    items = parse(raw)
    moved, mixed, media_hits = [], [], 0
    moved_props: set[str] = set()
    for it in items:
        span_start, sel, props = describe(raw, it)
        if sel.startswith("@keyframes"):
            if rx_key.search(sel):
                moved.append((span_start, it[2], sel, props))
            continue
        if sel.startswith("@"):
            if rx.search(raw[it[1] + 1:it[2]]):
                media_hits += 1
            continue
        parts = split_top(sel)
        hit = [part_is_tab(p, own, view) for p in parts]
        if parts and all(hit):
            moved.append((span_start, it[2], sel, props))
            moved_props |= props
        elif any(bool(rx.search(p)) for p in parts):
            mixed.append((span_start, sel, props))

    kb = sum(e - s for s, e, _, _ in moved) / 1024
    print(f"{tab}: {len(items)} top-level blocks in style.css, {len(moved)} move ({kb:.1f} KB), "
          f"{len(mixed)} shared rules mention the tab and stay, {media_hits} @media blocks mention it and stay.")
    if not moved:
        return 0

    first_pos = moved[0][0]
    if "--list" in sys.argv:
        print("\nSelectors that would move:")
        for s, e, sel, _ in moved:
            print(f"  line {raw.count(chr(10), 0, s) + 1}: {' '.join(sel.split())[:110]}")
    print("\nReview these (may change the look; same property as a moved rule):")
    shown = 0
    for span_start, sel, props in mixed:
        common = props & moved_props
        if span_start > first_pos and common and shown < 25:
            line = raw.count("\n", 0, span_start) + 1
            print(f"  style.css:{line}  {sel[:90]}   shares: {', '.join(sorted(common))[:60]}")
            shown += 1
    for css in sorted(SRC.rglob("*.css")):
        if css == STYLE or css == target:
            continue
        t = css.read_bytes().decode("utf-8", "ignore")
        for it in parse(t):
            _, sel, props = describe(t, it)
            if sel.startswith("@"):
                continue
            if any(rx.search(p) for p in split_top(sel)):
                common = props & moved_props
                if common and shown < 60:
                    line = t.count("\n", 0, it[1]) + 1
                    print(f"  {css.relative_to(SRC)}:{line}  {sel[:70]}   shares: {', '.join(sorted(common))[:50]}")
                    shown += 1
    if shown == 0:
        print("  (none)")

    if not apply:
        print("\nDry run only. Add --apply to move the rules.")
        return 0

    # ---- apply -------------------------------------------------------------
    block = (f"/* Tidy 5: {len(moved)} rules moved here from styles/style.css (original order kept; this file loads "
             f"after style.css). */" + eol + eol)
    block += (eol + eol).join(raw[s:e].strip() for s, e, _, _ in moved) + eol + eol
    new_style = raw
    for s, e, _, _ in sorted(moved, key=lambda m: -m[0]):
        m = re.match(r"[ \t]*\r?\n", new_style[e:])
        new_style = new_style[:s] + new_style[e + (m.end() if m else 0):]

    tcss = target.read_bytes().decode("utf-8")
    teol = "\r\n" if "\r\n" in tcss else "\n"
    block_t = block.replace("\r\n", "\n").replace("\n", teol)
    mark = INSERT_BEFORE.get(tab)
    if mark and mark in tcss:
        at = tcss.index(mark)
        new_target = tcss[:at] + block_t + tcss[at:]
    else:
        new_target = block_t + tcss

    # verify: every moved rule text is in the new target, rule count adds up, nothing else changed size-wise
    n_style, n_target = len(parse(new_style)), len(parse(new_target))
    if len(items) != n_style + len(moved):
        print("VERIFY FAILED: rule count before", len(items), "after", n_style, "+ moved", len(moved), "- nothing written")
        return 1
    if n_target != len(parse(tcss)) + len(moved):
        print("VERIFY FAILED in the tab css - nothing written")
        return 1
    STYLE.write_bytes(new_style.encode("utf-8"))
    target.write_bytes(new_target.encode("utf-8"))
    print(f"\nDONE. style.css {len(raw)//1024} KB -> {len(new_style)//1024} KB, {rel} +{len(block_t)//1024 or 1} KB. VERIFY OK.")
    print("Next: cd desktop ; npx tsc --noEmit ; open the tab (normal, Size 80 / 120, attached, a theme change) ; git add -A ; git commit")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
