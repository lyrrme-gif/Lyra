"""Lyra — lyrics saved on disk, so a song is only searched for ONCE.

Finding lyrics can take a long time (LRCLIB, NetEase, and Apple's word-by-word proxy which needs 15-25 s for songs it
has not cached yet). lyrics.lookup() keeps the answers in memory, but that was lost whenever Lyra restarted. This module
keeps them in files under  %APPDATA%\\Lyra\\lyrics_cache  (one small JSON file per song), so the next time the same song
plays, the lyrics are there at once, with no network at all.

What is saved, and for how long:
  * lyrics with word-by-word timing ........ for good (they are the best version there is)
  * lyrics line by line / plain text ........ 14 days (then the song is searched again: a better version may exist by then)
  * "no lyrics found" (not an outage) ....... 12 hours (so a song that is still missing is not searched every time it plays)
  * lines saved while the word search could not finish (ran out of time, a source unreachable) .... 30 minutes, then it is
    searched again, so a song whose word timing is merely slow is never locked out for two weeks
  * never saved: an outage / error answer, and an answer that is still waiting for word timing (words_pending).

Lines without word timing are only a first answer: every time such a song plays again it is shown at once from the disk and
Lyra looks for word-by-word timing in the background; when it is found the saved file is replaced by the word-by-word version
(which is never replaced by a lines-only one). A search that really finished and found nothing is remembered (words_checked),
so the sources are not asked again for WORDS_RECHECK seconds.

A song is recognised by title + artist (case and spacing do not matter) and a length within 3 seconds, so the same song
from another album or a re-release still matches. Files are written atomically; a broken file is simply ignored.
The folder never grows without limit: beyond MAX_FILES the oldest files are deleted.

Set the environment variable LYRA_LYRICS_CACHE=0 to turn the disk cache off (the tests do).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path

_VERSION = 1
_DURATION_TOLERANCE = 3          # seconds
_TTL_LINES = 14 * 24 * 3600
_TTL_MISSING = 12 * 3600
WORDS_RECHECK = 6 * 3600         # a lines-only song is searched for word timing again on its next play, at most this often (0 = every play)
TTL_RETRY = 30 * 60              # lines saved while the word search could NOT finish (timed out, unreachable): look again soon
MAX_FILES = 3000
_PRUNE_EVERY = 40                # check the folder size once per this many writes

_lock = threading.Lock()
_writes = 0


def enabled() -> bool:
    return os.environ.get("LYRA_LYRICS_CACHE", "1").strip() != "0"


def _dir() -> Path:
    from engine.core import paths
    d = paths.data_dir() / "lyrics_cache"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def _path(title: str, artist: str) -> Path:
    h = hashlib.sha1(f"{_norm(title)}|{_norm(artist)}".encode("utf-8")).hexdigest()[:24]
    return _dir() / f"{h}.json"


def _ttl_for(result: dict) -> int:
    """Seconds the answer stays valid; 0 = for good."""
    if not result.get("found"):
        return _TTL_MISSING
    if result.get("word_timed"):
        return 0
    return _TTL_LINES


def cacheable(result) -> bool:
    return isinstance(result, dict) and not result.get("words_pending") and not result.get("error")


def _load(title: str, artist: str, duration: "int | None") -> "dict | None":
    """The saved record for this song (the whole file), or None: never saved, expired, another length, unreadable, cache off."""
    if not enabled() or not (title or "").strip() or not (artist or "").strip():
        return None
    try:
        p = _path(title, artist)
        with p.open("r", encoding="utf-8") as f:
            rec = json.load(f)
    except FileNotFoundError:
        return None
    except Exception:  # noqa: BLE001  (a broken file is a miss, never an error)
        return None
    try:
        if not isinstance(rec, dict) or rec.get("v") != _VERSION or not isinstance(rec.get("result"), dict):
            return None
        ttl = int(rec.get("ttl") or 0)
        if ttl and time.time() - float(rec.get("saved") or 0) > ttl:
            return None
        have, want = int(rec.get("duration") or 0), int(duration or 0)
        if have and want and abs(have - want) > _DURATION_TOLERANCE:
            return None
        return rec
    except Exception:  # noqa: BLE001
        return None


def get(title: str, artist: str, duration: "int | None") -> "dict | None":
    """The saved answer for this song, or None (never saved, expired, another length, unreadable, or the cache is off)."""
    rec = _load(title, artist, duration)
    return rec["result"] if rec else None


def get_entry(title: str, artist: str, duration: "int | None") -> "tuple[dict, dict] | None":
    """Like get(), plus what is known about the saving: (answer, {"saved": when, "words_checked": when word timing was last
    searched for and really not found, 0 = never})."""
    rec = _load(title, artist, duration)
    if not rec:
        return None
    return rec["result"], {"saved": float(rec.get("saved") or 0), "words_checked": float(rec.get("words_checked") or 0)}


def needs_words(result: dict, meta: dict) -> bool:
    """True for a saved answer that is only lines (or plain text): word timing is looked for on this play, unless a search
    that really finished found none less than WORDS_RECHECK seconds ago."""
    if not isinstance(result, dict) or not result.get("found") or result.get("instrumental") or result.get("word_timed"):
        return False
    return time.time() - float((meta or {}).get("words_checked") or 0) >= WORDS_RECHECK


def _write(p: Path, rec: dict) -> None:
    tmp = p.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(rec, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)


def mark_words_checked(title: str, artist: str, duration: "int | None") -> bool:
    """Remember that word timing was just searched for everywhere and not found (the answer and its expiry stay as they were)."""
    rec = _load(title, artist, duration)
    if not rec:
        return False
    try:
        rec["words_checked"] = time.time()
        _write(_path(title, artist), rec)
    except Exception:  # noqa: BLE001
        return False
    return True


def put(title: str, artist: str, duration: "int | None", result: dict, ttl: "int | None" = None,
        words_checked: "float | None" = None) -> bool:
    """Save an answer (when it is worth keeping). `ttl` overrides how long it stays valid (seconds, 0 = for good).
    `words_checked`: when word timing was searched for everywhere and not found (see needs_words). A word-by-word answer that is
    already saved for this song is never replaced by one without word timing. True when a file was written."""
    global _writes
    if not enabled() or not cacheable(result) or not (title or "").strip() or not (artist or "").strip():
        return False
    try:
        if not result.get("word_timed"):
            old = _load(title, artist, duration)
            if old and old["result"].get("word_timed"):
                return False                                   # the best version there is stays
        p = _path(title, artist)
        rec = {"v": _VERSION, "title": title, "artist": artist, "duration": int(duration or 0),
               "saved": time.time(), "ttl": _ttl_for(result) if ttl is None else int(ttl), "result": result}
        if words_checked:
            rec["words_checked"] = float(words_checked)
        _write(p, rec)
    except Exception:  # noqa: BLE001  (saving is a bonus: it must never break a lookup)
        return False
    with _lock:
        _writes += 1
        due = _writes % _PRUNE_EVERY == 0
    if due:
        _prune()
    return True


def _prune() -> None:
    try:
        files = [f for f in _dir().glob("*.json")]
        if len(files) <= MAX_FILES:
            return
        files.sort(key=lambda f: f.stat().st_mtime)
        for f in files[: len(files) - MAX_FILES]:
            try:
                f.unlink()
            except OSError:
                pass
    except Exception:  # noqa: BLE001
        pass


def clear() -> int:
    """Delete every saved lyric. Returns how many files were removed."""
    n = 0
    try:
        for f in _dir().glob("*.json"):
            try:
                f.unlink()
                n += 1
            except OSError:
                pass
    except Exception:  # noqa: BLE001
        pass
    return n
