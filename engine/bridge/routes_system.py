"""System routes: health, events, diagnostics, logs, restart, files, updates (moved out of ui_bridge.py, Tidy 4 C4).
Contract: see routes_clipboard.py. Names that live in `ui_bridge` (`_PID`, `_STARTED_AT`, `_events_since`, `_push_event`)
are looked up there at call time.

`post_early` holds the three POST routes that used to run BEFORE the UI trace line (`ui_trace.http_in`): the trace
endpoint itself, the settings-log snapshot and the game scan. `Handler.do_POST` calls it first.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from urllib.parse import parse_qs

from engine.bridge import ui

log = ui.log


def _ub():
    from engine.bridge import ui_bridge
    return ui_bridge


def get(h, parsed) -> bool:
    path = parsed.path
    if path in ("/", "/health"):
        downloading = False
        try:
            from engine.core import model_setup
            downloading = bool(model_setup.state()["downloading"])
        except Exception:
            pass
        h._json(200, {"ok": True, "service": "lyra-ui-bridge", "pid": _ub()._PID,
                      "downloading_models": downloading})
        return True
    if path == "/diagnostics":
        try:
            from engine.core import model_setup
            h._json(200, model_setup.diagnostics())
        except Exception as e:
            h._json(500, {"ok": False, "problems": [str(e)], "error": str(e)})
        return True
    if path == "/events":
        qs = parse_qs(parsed.query)
        since = int((qs.get("since") or ["0"])[0] or 0)
        events, nxt = _ub()._events_since(since)
        h._json(200, {"events": events, "next": nxt})
        return True
    if path.startswith("/files/"):
        from engine.features.files import file_index
        code, obj = file_index.http("GET", path, {})
        h._json(code, obj)
        return True
    # >>> phase-8 begin
    if path.startswith("/p8/"):
        from engine.bridge import api_updates
        code, obj = api_updates.http("GET", path, {})
        h._json(code, obj)
        return True
    # <<< phase-8 end
    if path == "/settings-log":             # per-tab CPU/GPU/loading table of the Settings window
        from engine.core import settings_log
        h._json(200, settings_log.http_get())
        return True
    if path == "/pidprobe":                 # window <-> process mapping (dbg.py)
        from engine.core import dbg
        h._json(200, dbg.pidprobe((parse_qs(parsed.query).get("win") or [""])[0][:20]))
        return True
    if path == "/about":
        import platform
        from engine.bridge.ui import LOG_PATH
        try:
            log_kb = round(LOG_PATH.stat().st_size / 1024)
        except OSError:
            log_kb = 0
        h._json(200, {
            "python": platform.python_version(),
            "os": platform.platform(),
            "pid": os.getpid(),
            "uptime_s": int(time.time() - _ub()._STARTED_AT),
            "log_path": str(LOG_PATH),
            "log_kb": log_kb,
        })
        return True
    return False


def post_early(h, parsed, msg) -> bool:
    path = parsed.path
    if path == "/ui-probe":                # FlIpPy: island/shimmerProbe.ts writes ONE line per island settle here (always on, unlike /trace which needs LYRA_TRACE=1). Delete with the probe.
        text = str(msg.get("text", "")) if isinstance(msg, dict) else ""
        log.info("[probe] %s", text[:1500])
        h._json(200, {"ok": True})
        return True
    if path == "/trace":                   # the UI's own click / state / error trace (ui/src/core/trace.ts)
        from engine.bridge import ui_trace
        ui_trace.ingest(msg)
        try:
            from engine.core import dbg
            off = not dbg.on()
        except Exception:
            off = False
        h._json(200, {"ok": True, "off": off})   # off: LYRA_TRACE=0, the page stops its own tracer
        return True
    if path == "/games/scan":              # Settings -> Features -> Game mode -> "Scan for games"
        from engine.core import settings_store
        from engine.features.games import game_scan
        games = game_scan.scan()
        current = str(settings_store.get("game_mode_apps") or "")
        text, added = game_scan.merge(current, games)
        h._json(200, {"ok": True, "found": len(games), "added": added, "list": text})
        return True
    if path == "/settings-log":            # snapshot of the Settings window (ui/src/settings/settingsLog.ts)
        from engine.core import settings_log
        h._json(200, settings_log.ingest(msg))
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path.startswith("/files/"):
        from engine.features.files import file_index
        code, obj = file_index.http("POST", path, msg)
        h._json(code, obj)
        return True
    # >>> phase-8 begin
    if path.startswith("/p8/"):
        from engine.bridge import api_updates
        code, obj = api_updates.http("POST", path, msg)
        h._json(code, obj)
        return True
    # <<< phase-8 end
    if path == "/mascot":
        if not isinstance(msg, dict) or msg.get("type") != "mascot":
            h._json(400, {"error": "expected a mascot event"})
            return True
        _ub()._push_event(msg)
        h._json(200, {"ok": True})
        return True
    if path == "/logs/open":
        # Opens Explorer with ui.log selected. Fixed path, nothing from the request is used.
        import subprocess
        from engine.bridge.ui import LOG_PATH
        try:
            if LOG_PATH.exists():
                subprocess.Popen(["explorer", "/select,", str(LOG_PATH)])
            else:
                os.startfile(str(LOG_PATH.parent))  # type: ignore[attr-defined]
            h._json(200, {"ok": True})
        except Exception as e:
            h._json(500, {"error": f"could not open the log folder: {e}"})
        return True
    if path == "/backend/restart":
        # Start a fresh copy of this same command, then exit. The new copy needs a few
        # seconds to load, by which time this one has released the port and the microphone.
        import subprocess
        import sys

        def _restart():
            time.sleep(0.5)  # let the HTTP reply go out first
            try:
                if getattr(sys, "frozen", False):
                    # Installed build: sys.executable IS lyra-backend.exe and argv[0] is that
                    # same exe, so relaunch it bare. No console, and not detached from the
                    # parent's job so the UI can still stop it on quit.
                    cmd = [sys.executable]
                    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
                else:
                    _spec = getattr(sys.modules.get("__main__"), "__spec__", None)
                    if _spec is not None and _spec.name:         # started as `python -m engine.core.main`: relaunch the same way
                        cmd = [sys.executable, "-m", _spec.name, *sys.argv[1:]]
                    else:
                        cmd = [sys.executable, *sys.argv]
                    flags = getattr(subprocess, "CREATE_NEW_CONSOLE", 0)
                subprocess.Popen(cmd, cwd=os.getcwd(), creationflags=flags, close_fds=True)
            except Exception as e:
                log.error("backend restart failed: %s", e)
                return
            log.info("Backend restarting from the Settings window")
            logging.shutdown()
            os._exit(0)

        threading.Thread(target=_restart, daemon=True, name="lyra-restart").start()
        h._json(200, {"ok": True})
        return True
    return False
