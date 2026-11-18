"""Tidy the Downloads folder by file type - with a preview and a confirmation, and undo.

  "sort my downloads"   -> Lyra says what she would move (nothing moves yet)
  "yes sort them"       -> does it (within 3 minutes), then "undo that" moves everything back

Only loose files directly in Downloads are touched. Folders, unfinished downloads, files changed in
the last 10 minutes and files of unknown type stay where they are. Nothing is ever overwritten
or deleted.
"""
from __future__ import annotations

import ctypes
import os
import re
import shutil
import time
from collections import Counter
from pathlib import Path

_CATS = {
    "Images": {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".heic", ".svg", ".tif", ".tiff", ".avif", ".ico"},
    "Videos": {".mp4", ".mkv", ".mov", ".avi", ".webm", ".wmv", ".flv", ".m4v"},
    "Audio": {".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wma"},
    "Documents": {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".rtf", ".odt", ".ods", ".csv", ".md", ".epub"},
    "Archives": {".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".iso"},
    "Installers": {".exe", ".msi", ".msix", ".appx", ".apk"},
    "Code": {".py", ".js", ".ts", ".json", ".html", ".css", ".java", ".cpp", ".c", ".cs", ".sh", ".bat", ".ps1", ".sql"},
}
_UNFINISHED = {".crdownload", ".part", ".tmp", ".download", ".partial", ".opdownload", ".!ut"}
_RECENT_S = 600
_pending: dict | None = None

_REQUEST = re.compile(r"^(?:sort|organi[sz]e|clean\s+up|tidy(?:\s+up)?|arrange)\s+(?:out\s+)?(?:my\s+|the\s+)?downloads(?:\s+folder)?(?:\s+by\s+(?:type|kind))?$")
_CONFIRM = re.compile(r"^(?:yes[, ]+)?(?:sort\s+them|go\s+ahead\s+and\s+sort(?:\s+them)?|confirm\s+(?:the\s+)?sort(?:ing)?)$")


def _downloads() -> Path:
    try:  # the real Downloads folder, even when it was moved or redirected
        import uuid
        guid = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("{374DE290-123F-4565-9164-39C4925E467B}").bytes_le)
        out = ctypes.c_wchar_p()
        ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(out))
        if out.value and Path(out.value).is_dir():
            return Path(out.value)
    except Exception:
        pass
    return Path(os.environ.get("USERPROFILE") or Path.home()) / "Downloads"


def _category(p: Path) -> str | None:
    ext = p.suffix.lower()
    for cat, exts in _CATS.items():
        if ext in exts:
            return cat
    return None


def _plan(folder: Path) -> list[tuple[Path, Path]]:
    moves = []
    now = time.time()
    for p in sorted(folder.iterdir()):
        try:
            if not p.is_file() or p.name.startswith(".") or p.suffix.lower() in _UNFINISHED:
                continue
            if now - p.stat().st_mtime < _RECENT_S:
                continue
            cat = _category(p)
            if cat:
                moves.append((p, folder / cat / p.name))
        except OSError:
            continue
    return moves


def _free_name(dst: Path) -> Path:
    if not dst.exists():
        return dst
    stem, ext = dst.stem, dst.suffix
    for i in range(1, 500):
        c = dst.with_name(f"{stem} ({i}){ext}")
        if not c.exists():
            return c
    return dst.with_name(f"{stem} ({int(time.time())}){ext}")


def try_sort(command: str) -> str | None:
    global _pending
    low = command.strip().lower().rstrip("?.! ")
    low = re.sub(r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?(?:please\s+|can\s+you\s+|could\s+you\s+)?", "", low).strip()
    if _REQUEST.match(low):
        folder = _downloads()
        if not folder.is_dir():
            return "I can't find your Downloads folder."
        moves = _plan(folder)
        if not moves:
            _pending = None
            return "Your Downloads folder is already tidy - nothing to sort."
        counts = Counter(_category(src) for src, _ in moves)
        _pending = {"t": time.time(), "folder": str(folder)}
        parts = ", ".join(f"{n} {c.lower()}" for c, n in counts.most_common())
        return (f"I would move {len(moves)} files into folders by type: {parts}. Nothing has moved yet. "
                f"Say 'yes sort them' to do it.")
    if _CONFIRM.match(low):
        if not _pending or time.time() - _pending["t"] > 180:
            _pending = None
            return "There's nothing waiting to be sorted. Say 'sort my downloads' first."
        folder = Path(_pending["folder"])
        _pending = None
        done: list[list[str]] = []
        failed = 0
        for src, dst in _plan(folder):  # re-plan: only files that are still there and still settled
            try:
                dst.parent.mkdir(exist_ok=True)
                final = _free_name(dst)
                shutil.move(str(src), str(final))
                done.append([str(src), str(final)])
            except Exception:
                failed += 1
        if not done:
            return "I couldn't move anything."
        try:
            from engine.features import activity_log
            activity_log.set_undo({"type": "move_back", "moves": done[:400]})
        except Exception:
            pass
        return f"Sorted {len(done)} files." + (f" {failed} couldn't be moved." if failed else "") + " Say 'undo that' to put them back."
    return None


# -- used by Settings > Features > Downloads: the same plan and the same 3-minute confirm window as the voice command ----
# The buttons share `_pending` with the voice command, so "Sort now" followed by "yes sort them" (or the other way round) works.
_last_sort: dict | None = None        # what the last sort made from Settings moved, so "Undo" can put it back


def _plural(n: int) -> str:
    return f"{n} file" + ("" if n == 1 else "s")


def preview() -> dict:
    """What a sort would do right now. Nothing moves."""
    global _pending
    folder = _downloads()
    if not folder.is_dir():
        return {"ok": False, "error": "I can't find your Downloads folder."}
    try:
        moves = _plan(folder)
    except OSError:
        return {"ok": False, "error": "I can't read your Downloads folder."}
    if not moves:
        _pending = None
        return {"ok": True, "count": 0, "groups": [], "message": "Your Downloads folder is already tidy - nothing to sort."}
    _pending = {"t": time.time(), "folder": str(folder)}
    groups = [[cat, n] for cat, n in Counter(_category(src) for src, _ in moves).most_common()]
    parts = ", ".join(f"{n} {cat.lower()}" for cat, n in groups)
    return {"ok": True, "count": len(moves), "groups": groups,
            "message": f"I would move {_plural(len(moves))} into folders by type: {parts}. Nothing has moved yet."}


def cancel() -> dict:
    global _pending
    _pending = None
    return {"ok": True}


def confirm() -> dict:
    """Do the sort that preview() showed (within 3 minutes). Only files that are still there and still settled move."""
    global _pending, _last_sort
    if not _pending or time.time() - _pending["t"] > 180:
        _pending = None
        return {"ok": False, "error": "That plan has run out of time. Press Sort now to see a fresh one."}
    folder = Path(_pending["folder"])
    _pending = None
    done: list[list[str]] = []
    failed = 0
    for src, dst in _plan(folder):
        try:
            dst.parent.mkdir(exist_ok=True)
            final = _free_name(dst)
            shutil.move(str(src), str(final))
            done.append([str(src), str(final)])
        except Exception:
            failed += 1
    if not done:
        return {"ok": False, "error": "I couldn't move anything."}
    _last_sort = {"t": time.time(), "moves": done[:2000]}
    return {"ok": True, "moved": len(done), "failed": failed,
            "message": f"Sorted {_plural(len(done))}." + (f" {failed} couldn't be moved." if failed else "") + " Press Undo to put them back."}


def can_undo() -> bool:
    return _last_sort is not None


def undo_last() -> dict:
    """Put back what the last sort from Settings moved (a file is only moved back if its old place is still free)."""
    global _last_sort
    if not _last_sort:
        return {"ok": False, "error": "There is no sort from Settings to undo."}
    back = 0
    for src, dst in _last_sort["moves"]:
        try:
            if os.path.exists(dst) and not os.path.exists(src):
                shutil.move(dst, src)
                back += 1
        except Exception:
            continue
    _last_sort = None
    return {"ok": True, "restored": back, "message": f"Undone - put {_plural(back)} back where they were."}

