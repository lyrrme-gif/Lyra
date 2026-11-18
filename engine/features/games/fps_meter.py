"""Lyra - the game's frame rate, for the game-mode pill.

Another program's FPS cannot be read from Lyra's own process. Windows publishes every Present() call of every program
as an ETW event; Intel's open-source PresentMon (MIT, engine/bin/PresentMon.exe) listens to those events and prints one
CSV line per frame. This module runs it only while game mode is on, for the game's own exe, and keeps the average of the
last second. It only LISTENS: nothing is injected into the game and no keyboard / mouse hook is installed, so it does
not touch an anti-cheat.

Windows only needs one thing from you: ETW sessions are allowed for administrators and for the "Performance Log Users"
group. Without that PresentMon exits at once; reading() then says state "denied" and the pill shows "--".

    start("eldenring.exe")   game mode on          stop()   game mode off
    reading() -> (fps | None, state)   state: "off" | "starting" | "ok" | "missing" | "denied" | "error"
"""
from __future__ import annotations

import csv
import os
import shutil
import subprocess
import sys
import threading
import time
from collections import deque

from engine.bridge import ui

log = ui.log

WINDOW_S = 1.0                 # the number shown is the average over this many seconds
STALE_S = 3.0                  # no frame for this long: no number (loading screen, game minimised)
_SESSION = "LyraFPS"
_CREATE_NO_WINDOW = 0x08000000
_COLUMNS = ("msbetweenpresents", "frametime")          # PresentMon 2.x / older name, lower case


class FpsWindow:
    """Frames of the last WINDOW_S seconds. A game can have several swap chains (launcher, overlay, game): the one with
    the most frames is the game's."""

    def __init__(self, window: float = WINDOW_S):
        self.window = window
        self._frames: deque = deque()          # (time, ms, swap chain key)

    def add(self, t: float, ms: float, key: str = "") -> None:
        if ms > 0:
            self._frames.append((t, ms, key))

    def fps(self, now: float) -> float | None:
        fr = self._frames
        while fr and now - fr[0][0] > self.window:
            fr.popleft()
        if not fr or now - fr[-1][0] > STALE_S:
            return None
        by_key: dict[str, list[float]] = {}
        for _t, ms, key in fr:
            by_key.setdefault(key, []).append(ms)
        best = max(by_key.values(), key=len)
        total = sum(best)
        return 1000.0 * len(best) / total if total > 0 else None


def find_presentmon() -> str | None:
    """engine/bin/PresentMon.exe (or next to the installed backend), LYRA_PRESENTMON, or PresentMon on the PATH."""
    cands = [os.environ.get("LYRA_PRESENTMON", "")]
    here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    cands.append(os.path.join(here, "bin", "PresentMon.exe"))
    base = getattr(sys, "_MEIPASS", "")
    if base:
        cands += [os.path.join(base, "bin", "PresentMon.exe"), os.path.join(base, "PresentMon.exe")]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return shutil.which("PresentMon.exe") or shutil.which("PresentMon")


def parse_header(line: str) -> tuple[int, int, int] | None:
    """Column positions (ms between presents, process id, swap chain) from PresentMon's CSV header line, or None."""
    try:
        cols = next(csv.reader([line]))
    except Exception:
        return None
    low = [c.strip().lower() for c in cols]
    ms = next((low.index(n) for n in _COLUMNS if n in low), -1)
    if ms < 0:
        return None
    pid = low.index("processid") if "processid" in low else -1
    sc = low.index("swapchainaddress") if "swapchainaddress" in low else -1
    return ms, pid, sc


def parse_row(line: str, cols: tuple[int, int, int]) -> tuple[float, str] | None:
    try:
        r = next(csv.reader([line]))
        ms = float(r[cols[0]])
    except Exception:
        return None
    key = "|".join(r[i] for i in cols[1:] if 0 <= i < len(r))
    return ms, key


_lock = threading.Lock()
_proc: subprocess.Popen | None = None
_thread: threading.Thread | None = None
_win = FpsWindow()
_state = "off"
_exe = ""


def reading() -> tuple[int | None, str]:
    with _lock:
        state = _state
    if state != "ok":
        return None, state
    v = _win.fps(time.monotonic())
    return (int(round(v)) if v else None), state


def _set_state(s: str) -> None:
    global _state
    with _lock:
        _state = s


def _run(exe: str, game: str) -> None:
    global _proc
    cmd = [exe, "--process_name", game, "--output_stdout", "--no_console_stats", "--terminate_on_proc_exit",
           "--stop_existing_session", "--session_name", _SESSION]
    try:
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1,
                             creationflags=_CREATE_NO_WINDOW if sys.platform == "win32" else 0)
    except Exception as e:  # noqa: BLE001
        log.info("fps: could not start PresentMon (%s)", e)
        _set_state("error")
        return
    _proc = p
    cols = None
    frames = 0
    started = time.monotonic()
    try:
        for raw in p.stdout:                                   # type: ignore[union-attr]
            line = raw.strip()
            if not line:
                continue
            if cols is None:
                cols = parse_header(line)
                continue
            row = parse_row(line, cols)
            if row:
                with _lock:
                    _win.add(time.monotonic(), row[0], row[1])
                if frames == 0:
                    log.info("fps: PresentMon is reporting frames for %s", game)
                frames += 1
                if _state != "ok":
                    _set_state("ok")
    except Exception as e:  # noqa: BLE001
        log.info("fps: reading PresentMon failed (%s)", e)
    finally:
        try:
            err = (p.stderr.read() or "")[:400] if p.stderr else ""      # type: ignore[union-attr]
        except Exception:
            err = ""
        code = p.poll()
        with _lock:
            wanted = _proc is p and _state != "off"
        if wanted and frames == 0:
            low = err.lower()
            denied = any(w in low for w in ("elevat", "administrator", "privilege", "access", "performance log users"))
            log.info("fps: PresentMon stopped without frames after %.1fs (exit %s)%s. %s", time.monotonic() - started, code,
                     " - it needs administrator rights or the 'Performance Log Users' group" if denied else "", err.strip()[:200])
            _set_state("denied" if denied else "error")


def start(game_exe: str) -> None:
    """Game mode went on. `game_exe` is the running game's file name (e.g. 'eldenring.exe')."""
    global _thread, _exe
    if not game_exe or not game_exe.lower().endswith(".exe") or sys.platform != "win32":
        return
    stop()
    exe = find_presentmon()
    if not exe:
        log.info("fps: PresentMon.exe not found (engine/bin/PresentMon.exe): no FPS in the game pill")
        _set_state("missing")
        return
    _exe = game_exe
    _win.__init__()                                            # forget the previous game's frames
    _set_state("starting")
    _thread = threading.Thread(target=_run, args=(exe, game_exe), name="lyra-fps", daemon=True)
    _thread.start()


def stop() -> None:
    """Game mode went off (or Lyra closes): end PresentMon."""
    global _proc
    p = _proc
    _set_state("off")
    _proc = None
    if p is not None:
        try:
            p.terminate()
        except Exception:
            pass
