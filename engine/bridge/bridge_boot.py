"""Bridge start-up: bind the port and start every watcher (moved out of ui_bridge.py, Tidy 4 C5).

`ui_bridge` re-exports `start_bridge`, `_Server`, `_bind_server`, `_port_holder_is_lyra`, `_report_port_problem` and
`_serve`, and keeps `HOST`, `PORT`, `_started`, `Handler`, `_on_ui_event`, `_handle_chat_message` and the `push_*` names.
This module looks those up on `ui_bridge` at CALL time (never at import time: ui_bridge imports this module), and
`start_bridge` calls `_bind_server` / `_report_port_problem` / `_serve` through `ui_bridge`, so a test that patches one
of them there still works exactly like before the split.
"""

from __future__ import annotations

import json
import threading
import time
from http.server import ThreadingHTTPServer

from engine.bridge import ui

log = ui.log


def _ub():
    from engine.bridge import ui_bridge
    return ui_bridge


class _Server(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR lets a second process bind a port that is already in use,
    # which would hide a second backend / a foreign program on 8765. Keep it off.
    allow_reuse_address = False
    daemon_threads = True


def _bind_server(wait_s: float = 8.0) -> "_Server":
    """Bind 127.0.0.1:PORT, retrying briefly (a restarting backend is still releasing it)."""
    ub = _ub()
    deadline = time.time() + wait_s
    while True:
        try:
            return ub._Server((ub.HOST, ub.PORT), ub.Handler)
        except OSError:
            if time.time() >= deadline:
                raise
            time.sleep(0.5)


def _port_holder_is_lyra() -> bool:
    ub = _ub()
    try:
        import urllib.request
        with urllib.request.urlopen(f"http://{ub.HOST}:{ub.PORT}/health", timeout=1.5) as r:
            return json.loads(r.read().decode("utf-8")).get("service") == "lyra-ui-bridge"
    except Exception:
        return False


def _report_port_problem(err: Exception) -> None:
    from engine.core import paths
    from engine.core import model_setup
    ub = _ub()
    if ub._port_holder_is_lyra():
        code = "already_running"
        msg = (f"Another Lyra backend is already running on {ub.HOST}:{ub.PORT}. "
               "Quit it first (tray icon > Quit) and start Lyra again.")
    else:
        code = "port_busy"
        msg = (f"Port {ub.PORT} on {ub.HOST} is in use by another program ({err}). "
               "Lyra's UI cannot connect until it is free - close that program and restart Lyra.")
    log.error("UI bridge: %s", msg)
    model_setup.write_backend_status("error", code, msg)
    if paths.FROZEN and code == "port_busy":
        try:  # windowed build: a log line alone would go unnoticed
            import ctypes
            ctypes.windll.user32.MessageBoxW(0, msg, "Lyra", 0x10)
        except Exception:
            pass


def _serve(server: "_Server") -> None:
    ub = _ub()
    log.info("Lyra UI bridge listening on http://%s:%d", ub.HOST, ub.PORT)
    server.serve_forever()


def start_bridge() -> bool:
    """Bind the port and start serving. Returns False (and logs why) if the port is unavailable."""
    ub = _ub()
    if ub._started:
        return True
    try:
        server = ub._bind_server()
    except OSError as e:
        ub._report_port_problem(e)
        return False
    ub._started = True
    try:
        from engine.core import model_setup
        model_setup.write_backend_status("ok")
    except Exception:
        pass
    ui.add_listener(ub._on_ui_event)
    t = threading.Thread(target=ub._serve, args=(server,), name="lyra-ui-bridge", daemon=True)
    t.start()
    import engine.core.settings_store as _ss
    try:
        from engine.voice import mochi_sounds
        mochi_sounds.start()                # the Mochi overheats with the CPU load the Stats tab shows
    except Exception as e:
        log.warning("mochi sounds failed to start: %s", e)
    try:
        from engine.plugins import loader
        if loader.feature_enabled():
            loader.ensure_loaded()
            from engine.plugins import apps
            apps.start_polling(ub.push_notification)   # notifications from connected app plugins
    except Exception as e:
        log.warning("plugins failed to load: %s", e)
    return True
