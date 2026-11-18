"""Lyra — run many lyric sources at once; the first one that is good wins.

Word-by-word lyrics are scarce: every source has holes (no source has every song), so asking them one after another is
slow and misses songs. Here every source starts at the same moment, each on its own thread. As answers arrive they are
checked (`accept`: is it really this song, on the same clock?); the first one that passes ends the race and the rest are
told to stop. A source that answers with the wrong version of the song does NOT end the race: the others keep going.

A source is a function  fn(title, artist, duration_seconds, stop) -> dict  that returns {"found": False} for "I do not
have it" and RAISES for "I could not reach the service". Only raises count against a source: three in a row switch it off
for ten minutes (circuit breaker), so a dead service never costs more than a few failed calls.
"""

from __future__ import annotations

import queue
import threading
import time
from typing import Callable

from engine.bridge import ui

log = ui.log

Provider = Callable[[str, str, "int | None", threading.Event], dict]

_BREAK_AFTER = 3          # failures in a row before a source is paused
_BREAK_FOR_S = 600.0      # ... for this long
_lock = threading.Lock()
_health: dict[str, list] = {}     # name -> [consecutive failures, paused until (monotonic)]


def _usable(name: str) -> bool:
    with _lock:
        h = _health.get(name)
        return not h or time.monotonic() >= h[1]


def _note(name: str, ok: bool) -> None:
    with _lock:
        h = _health.setdefault(name, [0, 0.0])
        if ok:
            h[0] = 0
            return
        h[0] += 1
        if h[0] >= _BREAK_AFTER:
            h[1] = time.monotonic() + _BREAK_FOR_S
            h[0] = 0
            log.info("lyrics: source %s failed %d times in a row; paused for %d min", name, _BREAK_AFTER, int(_BREAK_FOR_S // 60))


def reset_health() -> None:
    """Forget every pause (tests, or the user pressing 'try again')."""
    with _lock:
        _health.clear()


def race(providers: list[tuple[str, Provider]], title: str, artist: str, duration: "int | None",
         accept: Callable[[dict], bool], deadline_s: float = 15.0, outcome: "dict | None" = None) -> "dict | None":
    """Start every usable provider now. Return the first result that is found AND passes `accept`, with "source" set to the
    provider's name; None when nobody has an acceptable answer (every source finished, or the deadline passed).

    `outcome` (optional dict) is filled in to say HOW it ended when nothing was found, so the caller can tell "every source
    answered: this song has no word timing" (final) from "we ran out of time / could not reach a source" (try again later):
    timed_out (bool), errors (sources that could not be reached), paused (every source was switched off)."""
    out = outcome if outcome is not None else {}
    out.update(timed_out=False, errors=0, paused=False)
    active = [(n, f) for n, f in providers if _usable(n)]
    if not active:
        out["paused"] = True
        return None
    stop = threading.Event()
    box: "queue.Queue[tuple[str, dict | None, float]]" = queue.Queue()
    started = time.monotonic()

    def run(name: str, fn: Provider) -> None:
        t0 = time.monotonic()
        try:
            res = fn(title, artist, duration, stop)
            _note(name, True)              # an answer, even "not found", means the service works
        except Exception as e:  # noqa: BLE001
            _note(name, False)
            out["errors"] = out.get("errors", 0) + 1
            log.info("lyrics: %s could not be reached for %r - %r: %s: %s", name, artist, title, type(e).__name__, str(e)[:120])
            res = None
        box.put((name, res, time.monotonic() - t0))

    for name, fn in active:
        threading.Thread(target=run, args=(name, fn), name=f"lyra-lyrics-{name}", daemon=True).start()

    pending = len(active)
    try:
        while pending:
            left = deadline_s - (time.monotonic() - started)
            if left <= 0:
                out["timed_out"] = True
                log.info("lyrics: word-by-word search timed out for %r - %r (%d source(s) still busy)", artist, title, pending)
                return None
            try:
                name, res, took = box.get(timeout=min(0.25, left))
            except queue.Empty:
                continue
            pending -= 1
            if not res or not res.get("found"):
                why = (res or {}).get("why")
                log.info("lyrics: %s has no word timing for %r - %r (%.1fs)%s", name, artist, title, took, f": {why}" if why else "")
                continue
            try:
                ok = accept(res)
            except Exception as e:  # noqa: BLE001
                log.info("lyrics: checking %s's answer failed: %s", name, e)
                ok = False
            if ok:
                res = dict(res, source=res.get("source") or name)
                log.info("lyrics: word timing for %r - %r from %s (%.1fs, %d sources raced)", artist, title, name, time.monotonic() - started, len(active))
                return res
            log.info("lyrics: %s answered but it is not the same version; waiting for the others", name)
        return None
    finally:
        stop.set()      # the losers stop at their next step (an HTTP call in flight finishes on its own, its answer is dropped)
