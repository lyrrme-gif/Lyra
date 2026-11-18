#!/usr/bin/env python3
"""Phase 3: split engine/features/ into one folder per feature.

    python scripts/phase3_split_features.py              dry run: shows every move and rewrite, changes NOTHING
    python scripts/phase3_split_features.py --apply      does it (needs a clean git tree: commit first)
    python scripts/phase3_split_features.py --apply --test   ... then runs every engine test file, one per process

What it does (all in one run, all or nothing: every edit is computed in memory first; nothing is written if one fails):
  1. git mv engine/features/<module>.py -> engine/features/<group>/<module>.py   (GROUPS below; an empty __init__.py per group)
  2. rewrites every reference in engine/, scripts/, docs/, README.md:
       from engine.features import a, b as c      ->  one `from engine.features.<group> import ...` per group
       engine.features.<module>                    ->  engine.features.<group>.<module>   (imports, "strings", mock.patch, sys.modules, .spec)
       features/<module>.py  /  engine/features/<module>.py   (paths in comments and docs)
  3. fixes the 3 places that depend on how deep a file sits (fps_meter PresentMon path, circle_explain debug folder,
     test_obs_recording's folder check)
  4. verifies: every .py compiles, every engine.features reference points at a file that exists, no old name is left
  5. writes the move table into docs/MOVES.md and an entry into docs/CHANGES.md

Not touched on purpose: tests (they stay in engine/tests/features/), docs/MOVES.md + CHANGES.md history, HANDOFF.md,
PROJECT_MAP.md (rewrite it by hand afterwards), the desktop folder, modules that stay in features/ (see KEEP).

UNDO (only valid while the tree was clean before the run):  git reset --hard HEAD   then   git clean -fd engine
"""
from __future__ import annotations

import argparse
import ast
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

# ── the plan ──────────────────────────────────────────────────────────────────────────────────────
# group folder -> modules (file names without .py). Group names are chosen so that none equals a module name:
# an old reference that was missed then fails loudly (ImportError) instead of silently importing a package.
GROUPS: dict[str, list[str]] = {
    "recording":   ["screen_record", "obs_control", "record_audio", "record_hotkey", "wgc_recorder"],
    "screen":      ["screen_capture", "screen_watch", "circle_ask", "circle_explain", "guide", "guide_act"],
    "music":       ["lyrics", "lyrics_race", "lyrics_sources", "lyrics_store", "media_control", "media_resolver", "spotify_island"],
    "recognition": ["music_recognition"],
    "watch":       ["yt_embed", "yt_island"],
    "web":         ["web_card", "web_island"],
    "weather":     ["weather_widget"],
    "timer":       ["timers"],
    "schedule":    ["scheduler", "schedule_parse"],
    "stats":       ["sysstats", "status_watch"],
    "games":       ["game_scan", "fps_meter"],
    "downloads":   ["downloads_watch", "browser_downloads_watch"],
    "alerts":      ["notifications", "notification_history", "proactive", "proactive_extra"],
    "apps":        ["app_scanner", "app_icons"],
    "files":       ["file_index"],
    "translate":   ["translate_mode"],
    "volume":      ["app_volume"],
    "clipboard":   ["clipboard_history", "clipboard_session"],
    "camera":      ["camera_store"],
    "wallpapers":  ["wallpaper"],
    "power":       ["controls"],
}
# stay in engine/features/ (shared by several features or not tied to one tab)
KEEP = ["activity_log", "tab_sync", "tab_wheel", "messaging"]

MOD2GRP: dict[str, str] = {m: g for g, ms in GROUPS.items() for m in ms}
ALL_MODS_BY_LEN = sorted(MOD2GRP, key=len, reverse=True)
NAMES_RE = "|".join(re.escape(m) for m in ALL_MODS_BY_LEN)

TEXT_EXT = {".py", ".spec", ".md", ".ps1", ".txt", ".toml", ".cfg", ".ini"}
SKIP_DIRS = {".git", "node_modules", "__pycache__", "build", "dist", "target", ".pytest_cache", ".venv", "venv"}
SCAN_TOP = ["engine", "scripts", "docs"]                      # + README.md
HISTORY_FILES = {"docs/MOVES.md", "docs/CHANGES.md", "HANDOFF.md", "PROJECT_MAP.md"}   # never rewritten
KNOWN_FAILING = {"test_apps_plugins", "test_dev", "test_merge_integration", "test_p1_engines", "test_p3_stats",
                 "test_p4_design_files", "test_phase3", "test_planner"}            # failed before the reorganisation (PROJECT_MAP)

# places that depend on how deep the file sits: (file as it is NOW, exact old text, new text). Each must match exactly once.
DEPTH_FIXES = [
    ("engine/features/fps_meter.py",
     "here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))",
     "here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))"),
    ("engine/features/circle_explain.py",
     'Path(__file__).resolve().parent.parent / "debug_explain"',
     'Path(__file__).resolve().parent.parent.parent / "debug_explain"'),
    ("engine/tests/features/test_obs_recording.py",
     'here = os.path.join(os.path.dirname(__file__), "..", "..", "features")',
     'here = os.path.join(os.path.dirname(__file__), "..", "..", "features", "recording")'),
]


class Abort(Exception):
    pass


# ── rewriting ─────────────────────────────────────────────────────────────────────────────────────
FROM_RE = re.compile(r"(?P<head>\bfrom\s+engine\.features\s+import\s+)(?P<names>[^\n\r;#]*)")
DOTTED_RE = re.compile(r"\bengine\.features\.(?P<m>" + NAMES_RE + r")(?![A-Za-z0-9_])")
PATH_RE = re.compile(r"(?<![A-Za-z0-9_])features(?P<sep>[/\\])(?P<m>" + NAMES_RE + r")(?=\.py(?![A-Za-z0-9_]))")
WARN_RES = [
    (re.compile(r"engine\.features\.\{"), "dynamic module name built from engine.features.{...}"),
    (re.compile(r"""["']engine\.features\.["']\s*\+"""), "engine.features. + <name> built by hand"),
    (re.compile(r"\bfrom\s+engine\s+import\s+[^\n#]*\bfeatures\b"), "`from engine import features` (attribute access)"),
    (re.compile(r"\bimport\s+engine\.features\s+as\b"), "package imported under an alias"),
]


def rewrite_text(text: str, rel: str, warnings: list[str]) -> tuple[str, int]:
    count = 0
    nl = "\r\n" if "\r\n" in text else "\n"

    def from_sub(m: re.Match) -> str:
        nonlocal count
        names = m.group("names")
        stripped = names.strip()
        if stripped.startswith("(") or stripped.endswith("\\"):
            line = text.count("\n", 0, m.start()) + 1
            raise Abort(f"{rel}:{line}: a multi-line `from engine.features import (...)` is not supported; edit it by hand first")
        trail = names[len(names.rstrip()):]
        parts = [p.strip() for p in stripped.split(",") if p.strip()]
        if not parts:
            return m.group(0)
        order: list[str] = []
        buckets: dict[str, list[str]] = {}
        for p in parts:
            base = p.split()[0]
            dest = f"engine.features.{MOD2GRP[base]}" if base in MOD2GRP else "engine.features"
            if dest not in buckets:
                order.append(dest)
                buckets[dest] = []
            buckets[dest].append(p)
        if order == ["engine.features"]:
            return m.group(0)                                    # nothing in this statement moved
        count += 1
        stmts = [f"from {d} import {', '.join(buckets[d])}" for d in order]
        if len(stmts) == 1:
            return stmts[0] + trail
        ls = text.rfind("\n", 0, m.start()) + 1
        prefix = text[ls:m.start()]
        sep = (nl + prefix) if prefix.strip() == "" else "; "
        return sep.join(stmts) + trail

    out = FROM_RE.sub(from_sub, text)

    def dot_sub(m: re.Match) -> str:
        nonlocal count
        count += 1
        return f"engine.features.{MOD2GRP[m.group('m')]}.{m.group('m')}"

    out = DOTTED_RE.sub(dot_sub, out)

    def path_sub(m: re.Match) -> str:
        nonlocal count
        count += 1
        s = m.group("sep")
        return f"features{s}{MOD2GRP[m.group('m')]}{s}{m.group('m')}"

    out = PATH_RE.sub(path_sub, out)

    for rx, what in WARN_RES:
        for mm in rx.finditer(out):
            line = out.count("\n", 0, mm.start()) + 1
            warnings.append(f"{rel}:{line}: {what}: check by hand")
    return out, count


# ── helpers ───────────────────────────────────────────────────────────────────────────────────────
def rel(root: Path, p: Path) -> str:
    return p.relative_to(root).as_posix()


def iter_text_files(root: Path):
    for top in SCAN_TOP:
        base = root / top
        if not base.is_dir():
            continue
        for dp, dns, fns in os.walk(base):
            dns[:] = [d for d in dns if d not in SKIP_DIRS]
            for fn in fns:
                p = Path(dp) / fn
                if p.suffix.lower() in TEXT_EXT:
                    yield p
    readme = root / "README.md"
    if readme.is_file():
        yield readme


def git(root: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, check=check)


def read_text(p: Path) -> str | None:
    try:
        return p.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        return None


# ── plan ──────────────────────────────────────────────────────────────────────────────────────────
class Plan:
    def __init__(self, root: Path):
        self.root = root
        self.feat = root / "engine" / "features"
        self.moves: list[tuple[Path, Path]] = []
        self.new: dict[Path, str] = {}              # destination path -> new text (for moved files: the NEW path)
        self.counts: dict[str, int] = {}
        self.warnings: list[str] = []
        self.skipped: list[str] = []


def build_plan(root: Path) -> Plan:
    pl = Plan(root)
    if not pl.feat.is_dir():
        raise Abort(f"{pl.feat} not found: run this from the Lyra repo (or pass --root)")
    clash = set(GROUPS) & set(MOD2GRP)
    if clash:
        raise Abort(f"group name equals a module name: {sorted(clash)}")
    already = [g for g in GROUPS if (pl.feat / g).exists()]
    if already:
        raise Abort(f"engine/features/{already[0]}/ already exists: the split was probably done already")
    missing = [m for m in MOD2GRP if not (pl.feat / f"{m}.py").is_file()]
    if missing:
        raise Abort("these modules are not in engine/features/ any more: " + ", ".join(sorted(missing)))
    for g, ms in GROUPS.items():
        for m in ms:
            pl.moves.append((pl.feat / f"{m}.py", pl.feat / g / f"{m}.py"))
    moved_src = {s: d for s, d in pl.moves}

    texts: dict[Path, str] = {}
    for p in iter_text_files(root):
        r = rel(root, p)
        if r in HISTORY_FILES or r == "scripts/" + Path(__file__).name:
            continue
        t = read_text(p)
        if t is None:
            pl.skipped.append(r + " (not utf-8)")
            continue
        texts[p] = t
    for s in moved_src:                                          # a moved file is always in scope (it lives in engine/)
        if s not in texts:
            t = read_text(s)
            if t is None:
                raise Abort(f"{rel(root, s)} is not utf-8")
            texts[s] = t

    # depth fixes first (on the original text), then the generic rewrite
    for fr, old, new in DEPTH_FIXES:
        p = root / fr
        if p not in texts:
            raise Abort(f"depth fix: {fr} not found")
        n = texts[p].count(old)
        if n != 1:
            raise Abort(f"depth fix: expected exactly 1 match in {fr}, found {n}:\n    {old}")
        texts[p] = texts[p].replace(old, new)

    for p, t in texts.items():
        r = rel(root, p)
        nt, c = rewrite_text(t, r, pl.warnings)
        dest = moved_src.get(p, p)
        changed = nt != read_text(p) if p.is_file() else True
        if changed or dest != p:
            pl.new[dest] = nt
        if c:
            pl.counts[r] = c
    return pl


# ── verification ──────────────────────────────────────────────────────────────────────────────────
OLD_DOTTED = re.compile(r"\bengine\.features\.(?:" + NAMES_RE + r")(?![A-Za-z0-9_])")
OLD_FROM = re.compile(r"\bfrom\s+engine\.features\s+import\s+([^\n\r;#]*)")
REF_RE = re.compile(r"^engine\.features(\.[A-Za-z_]\w*)+$")


def resolve_dotted(feat: Path, parts: list[str]) -> bool:
    """parts = names after `engine.features`. True if a module (or package) is reached; trailing attributes are allowed."""
    cur = feat
    for i, part in enumerate(parts):
        if (cur / part).is_dir() and (cur / part / "__init__.py").is_file():
            cur = cur / part
            continue
        if (cur / f"{part}.py").is_file():
            return True
        return False
    return True


def verify(root: Path) -> tuple[list[str], list[str]]:
    """errors = problems the move could have caused; notes = references that were already broken before (not caused by the move)."""
    errs: list[str] = []
    notes: list[str] = []

    def bad(parts: list[str], msg: str) -> None:
        # a reference whose first part is a feature folder (or a moved module's old name) is OUR problem; anything else was already broken
        (errs if (parts and (parts[0] in GROUPS or parts[0] in MOD2GRP)) else notes).append(msg)

    feat = root / "engine" / "features"
    pys = [p for top in ("engine", "scripts") for p in (root / top).rglob("*.py")
           if not (SKIP_DIRS & set(p.relative_to(root).parts))]
    for p in pys:
        r = rel(root, p)
        src = read_text(p)
        if src is None:
            continue
        try:
            tree = ast.parse(src, filename=r)
            compile(src, r, "exec")
        except SyntaxError as e:
            errs.append(f"{r}:{e.lineno}: syntax error after the rewrite: {e.msg}")
            continue
        for n in ast.walk(tree):
            if isinstance(n, ast.ImportFrom) and n.level == 0 and n.module:
                if n.module == "engine.features":
                    for a in n.names:
                        if not ((feat / a.name).is_dir() or (feat / f"{a.name}.py").is_file()):
                            bad([a.name], f"{r}:{n.lineno}: `from engine.features import {a.name}`: no such module or folder")
                elif n.module.startswith("engine.features."):
                    parts = n.module.split(".")[2:]
                    if not resolve_dotted(feat, parts):
                        bad(parts, f"{r}:{n.lineno}: `from {n.module} import ...`: no such module")
                    else:
                        cur = feat
                        for part in parts:                       # `from engine.features.g import name` where name should be a module
                            if (cur / part).is_dir():
                                cur = cur / part
                        if cur.is_dir() and cur != feat and len(parts) and (cur.name == parts[-1]):
                            for a in n.names:
                                if a.name != "*" and not ((cur / f"{a.name}.py").is_file() or (cur / a.name).is_dir()):
                                    errs.append(f"{r}:{n.lineno}: `from {n.module} import {a.name}`: not a module of that folder")
            elif isinstance(n, ast.Import):
                for a in n.names:
                    if a.name.startswith("engine.features."):
                        if not resolve_dotted(feat, a.name.split(".")[2:]):
                            bad(a.name.split(".")[2:], f"{r}:{n.lineno}: `import {a.name}`: no such module")
            elif isinstance(n, ast.Constant) and isinstance(n.value, str) and REF_RE.match(n.value):
                if not resolve_dotted(feat, n.value.split(".")[2:]):
                    bad(n.value.split(".")[2:], f"{r}:{n.lineno}: string \"{n.value}\": no such module")
    for p in iter_text_files(root):
        r = rel(root, p)
        if r in HISTORY_FILES or p.name == Path(__file__).name:
            continue
        t = read_text(p)
        if t is None:
            continue
        for rx in (OLD_DOTTED,):
            for m in rx.finditer(t):
                errs.append(f"{r}:{t.count(chr(10), 0, m.start()) + 1}: old reference left: {m.group(0)}")
        for m in OLD_FROM.finditer(t):
            for part in m.group(1).split(","):
                w = part.strip().split()
                if w and w[0] in MOD2GRP:
                    errs.append(f"{r}:{t.count(chr(10), 0, m.start()) + 1}: old import left: from engine.features import {w[0]}")
    for g in GROUPS:
        if not (feat / g / "__init__.py").is_file():
            errs.append(f"engine/features/{g}/__init__.py is missing")
    return errs, notes


# ── docs ──────────────────────────────────────────────────────────────────────────────────────────
def docs_text() -> tuple[str, str]:
    rows = ["", "## Phase 3: engine/features split into one folder per feature", "",
            "| Old | New |", "|---|---|"]
    for g, ms in GROUPS.items():
        for m in ms:
            rows.append(f"| `engine/features/{m}.py` | `engine/features/{g}/{m}.py` |")
    rows.append("")
    rows.append("Stay in `engine/features/`: " + ", ".join(f"`{k}.py`" for k in KEEP) + ". Tests did not move (`engine/tests/features/`).")
    rows.append("")
    entry = [
        "# Phase 3: engine/features split into one folder per feature", "",
        "Done by `scripts/phase3_split_features.py` (git mv, so history follows).", "",
        "What changed",
        f"- {len(MOD2GRP)} modules moved from `engine/features/` into {len(GROUPS)} feature folders ("
        + ", ".join(GROUPS) + "); each folder has an empty `__init__.py`.",
        "- Every reference was rewritten: `from engine.features import x` -> `from engine.features.<folder> import x`, `engine.features.x` -> "
        "`engine.features.<folder>.x` (imports, strings loaded by name, mock.patch, sys.modules stubs, lyra-backend.spec hiddenimports).",
        "- Three depth fixes: `fps_meter.py` (finds `engine/bin/PresentMon.exe`: one more dirname), `circle_explain.py` (`engine/debug_explain`: one more `.parent`), "
        "`tests/features/test_obs_recording.py` (reads the recorder files from `features/recording/`).",
        "- Group names never equal a module name on purpose: a missed old reference is an ImportError, not a silent wrong import.",
        "- New modules: put them in the folder of the tab / feature they belong to; add a folder + `__init__.py` for a new feature.",
        "",
    ]
    return "\n".join(rows), "\n".join(entry)


def prepend(p: Path, block: str) -> None:
    old = p.read_bytes().decode("utf-8") if p.is_file() else ""
    nl = "\r\n" if "\r\n" in old else "\n"
    p.write_bytes((block.replace("\n", nl) + nl + old).encode("utf-8"))


def append(p: Path, block: str) -> None:
    old = p.read_bytes().decode("utf-8") if p.is_file() else ""
    nl = "\r\n" if "\r\n" in old else "\n"
    if old and not old.endswith(("\n", "\r\n")):
        old += nl
    p.write_bytes((old + block.replace("\n", nl)).encode("utf-8"))


# ── main ──────────────────────────────────────────────────────────────────────────────────────────
def run_tests(root: Path) -> int:
    files = sorted((root / "engine" / "tests").rglob("test_*.py"))
    bad = 0
    print(f"\nRunning {len(files)} test files, one per process ...")
    for f in files:
        r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-x", "--no-header", "-p", "no:cacheprovider", rel(root, f)],
                           cwd=root, capture_output=True, text=True)
        ok = r.returncode in (0, 5)
        known = f.stem in KNOWN_FAILING or f.stem == "test_p3_stats"
        if ok:
            print(f"  ok      {rel(root, f)}")
        else:
            bad += 0 if known else 1
            print(f"  FAILED  {rel(root, f)}" + ("   (known: failed before the reorganisation)" if known else "   <-- NEW"))
            if not known:
                print("          " + "\n          ".join((r.stdout + r.stderr).strip().splitlines()[-12:]))
    print(f"\n{bad} unexpected failure(s).")
    return bad


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="really do it (default: dry run)")
    ap.add_argument("--test", action="store_true", help="after --apply: run every engine test file, one per process")
    ap.add_argument("--allow-dirty", action="store_true", help="skip the clean-tree check (then UNDO is not safe)")
    ap.add_argument("--root", default=str(Path(__file__).resolve().parent.parent), help="repo root (default: parent of scripts/)")
    a = ap.parse_args()
    root = Path(a.root).resolve()

    try:
        pl = build_plan(root)
    except Abort as e:
        print("ABORTED, nothing changed:", e)
        return 2

    print(f"Repo: {root}")
    print(f"{len(pl.moves)} modules to move into {len(GROUPS)} folders; "
          f"{sum(pl.counts.values())} references rewritten in {len(pl.counts)} files; {len(DEPTH_FIXES)} depth fixes.\n")
    for g, ms in GROUPS.items():
        print(f"  features/{g}/   " + ", ".join(ms))
    print("  stay in features/   " + ", ".join(KEEP))
    print("\nDepth fixes (path built from __file__ / folder check):")
    for fr, _old, _new in DEPTH_FIXES:
        print("  ", fr)
    if pl.skipped:
        print("\nSkipped (cannot read as utf-8):", ", ".join(pl.skipped))
    if pl.warnings:
        print("\nWARNINGS (not rewritten, look at them):")
        for w in pl.warnings:
            print("  ", w)
    if not a.apply:
        print("\nTop files by rewritten references:")
        for r, c in sorted(pl.counts.items(), key=lambda kv: -kv[1])[:15]:
            print(f"  {c:4d}  {r}")
        print("\nDRY RUN: nothing was changed. Run again with --apply (commit or stash your other work first).")
        return 0

    st = git(root, "status", "--porcelain", "--untracked-files=no", check=False)
    if st.returncode != 0:
        print("ABORTED: git is not available or this is not a git repo (undo would not work).")
        return 2
    if st.stdout.strip() and not a.allow_dirty:
        print("ABORTED: you have uncommitted changes. Commit them first, so the undo (git reset --hard) cannot lose anything:")
        print(st.stdout)
        return 2

    feat = pl.feat
    for g in GROUPS:
        (feat / g).mkdir(parents=True, exist_ok=True)
        (feat / g / "__init__.py").write_text(f'"""Lyra engine feature folder: {g}."""\n', encoding="utf-8", newline="\n")
    for s, d in pl.moves:
        r = git(root, "mv", str(s), str(d), check=False)
        if r.returncode != 0:
            shutil.move(str(s), str(d))
    for dest, text in pl.new.items():
        dest.write_bytes(text.encode("utf-8"))
    moves_md, changes_md = docs_text()
    if (root / "docs" / "MOVES.md").is_file():
        append(root / "docs" / "MOVES.md", moves_md)
    prepend(root / "docs" / "CHANGES.md", changes_md)
    git(root, "add", "-A", "engine", "scripts", "docs", check=False)

    errs, notes = verify(root)
    print("\nVERIFY:", "OK (all .py compile, every reference to a moved module resolves, no old name left)" if not errs else f"{len(errs)} problem(s)")
    for e in errs:
        print("  ", e)
    if notes:
        print("\nNotes (these references were ALREADY broken before the move, e.g. a test that checks a deleted module is gone; not caused by it):")
        for n in notes:
            print("  ", n)
    print("\nNext: python -m pytest engine/tests/features/test_lyrics_race.py (one file per process), or re-run with --test.")
    print("UNDO:  git reset --hard HEAD   then   git clean -fd engine")
    code = 1 if errs else 0
    if a.test:
        code = code or (1 if run_tests(root) else 0)
    return code


if __name__ == "__main__":
    sys.exit(main())
