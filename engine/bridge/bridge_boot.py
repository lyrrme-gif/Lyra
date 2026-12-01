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
    # >>> phase-8 begin
    try:
        from engine.bridge import api_updates
        api_updates.start_background()          # no network until the user turns updates on
    except Exception as e:
        log.warning("update checker failed to start: %s", e)
    # <<< phase-8 end
    import engine.core.settings_store as _ss
    try:
        if _ss.feature_on("notifications"):
            from engine.features.alerts import notifications

            def _mirror(app, kind, sender, text, **kw):
                ub.push_notification(app, kind, sender, text, **kw)
                if app == "discord" and kind == "message":      # counts for the island's Discord unread chip (not in push_notification: the join / leave notices use that too)
                    try:
                        from engine.features.discord import service as _discord
                        _discord.service().note_toast_message()
                    except Exception as e:  # never lose a toast because of the chip
                        log.warning("discord unread count failed: %s", e)

            notifications.start(_mirror)
        else:
            log.info("Notification mirroring is switched off in Settings -> Features")
    except Exception as e:  # notifications are optional; never block the bridge
        log.warning("notifications watcher failed to start: %s", e)
    try:
        from engine.features.timer import timers
        # Timer state feeds the compact countdown chip; completion still uses the
        # existing notification/toast pipeline. No Timer tab is registered.
        timers.set_publisher(lambda snap: ub._push_event({"type": "timers", **snap}))
        timers.set_notifier(ub.push_notification)
    except Exception as e:  # timers are optional; never block the bridge
        log.warning("timers failed to connect to the notification bridge: %s", e)
    try:
        from engine.features.schedule import scheduler
        # Scheduled actions and routines run through the same path as a typed chat message.
        scheduler.start(ub._handle_chat_message, ub.push_notification, ub.push_schedule)
    except Exception as e:  # the scheduler is optional; never block the bridge
        log.warning("scheduler failed to start: %s", e)
    try:
        if _ss.feature_on("circle_ask"):
            from engine.features.screen import circle_ask
            # Tap Ctrl, then hold it, and circle something on screen; the answer runs as a normal command.
            circle_ask.start(on_ask=ub._handle_chat_message)
    except Exception as e:  # optional; never block the bridge
        log.warning("Circle to ask failed to start: %s", e)
    try:
        if _ss.feature_on("tab_wheel"):
            from engine.features import tab_wheel
            # Hold Ctrl+CapsLock: the island's tab wheel.
            tab_wheel.start()
    except Exception as e:  # optional; never block the bridge
        log.warning("Tab wheel shortcut failed to start: %s", e)
    try:
        from engine.core import game_mode
        # While a game runs, the key listeners (Right Ctrl, Ctrl+Win, tap-and-hold Ctrl, Ctrl+CapsLock) are removed. The watcher
        # reads the "Game mode" switch every poll, so Settings works both ways without a restart.
        game_mode.start(ub._push_event)
    except Exception as e:  # optional; never block the bridge
        log.warning("Game mode failed to start: %s", e)
    try:
        if _ss.feature_on("clipboard"):
            from engine.features.clipboard import clipboard_session
            clipboard_session.start(ub._push_event)
            log.info("Clipboard session watcher started")
    except Exception as e:
        log.warning("Clipboard session watcher failed: %s", e)
    if _ss.feature_on("downloads"):
        try:
            from engine.features.downloads import downloads_watch
            downloads_watch.start(ub._push_event)
            log.info("Downloads watcher started")
        except Exception as e:
            log.warning("downloads watcher failed to start: %s", e)
        try:
            from engine.features.downloads import browser_downloads_watch
            browser_downloads_watch.start(ub._push_event)
            log.info("Browser downloads watcher started")
        except Exception as e:
            log.warning("browser downloads watcher failed to start: %s", e)
    if _ss.feature_on("volume"):
        try:
            from engine.features.volume import app_volume
            app_volume.start(ub._push_event)
        except Exception as e:
            log.warning("app volume watch failed to start: %s", e)
    try:
        # Song recognition has its own Off / Manual / Automatic switch (Settings -> Voice).
        from engine.features.recognition import music_recognition
        music_recognition.start_auto(ub._push_event)
    except Exception as e:
        log.warning("music recognition auto failed to start: %s", e)
    if _ss.feature_on("status"):
        try:
            from engine.features.stats import status_watch
            status_watch.start(ub._push_event)
        except Exception as e:
            log.warning("status watch failed to start: %s", e)
    try:
        from engine.features.alerts import proactive
        proactive.start()
    except Exception as e:
        log.warning("proactive alerts failed to start: %s", e)
    try:
        from engine.voice import mochi_sounds
        mochi_sounds.start()                # the Mochi overheats with the CPU load the Stats tab shows
    except Exception as e:
        log.warning("mochi sounds failed to start: %s", e)
    for _feature, _module in (("file_search", "engine.features.files.file_index"), ("proactive_extra", "engine.features.alerts.proactive_extra")):
        if _ss.feature_on(_feature):
            try:
                import importlib
                importlib.import_module(_module).start()
            except Exception as e:
                log.warning("%s feature failed to start: %s", _feature, e)
    try:
        from engine.plugins import loader
        if loader.feature_enabled():
            loader.ensure_loaded()
            from engine.plugins import apps
            apps.start_polling(ub.push_notification)   # notifications from connected app plugins
    except Exception as e:
        log.warning("plugins failed to load: %s", e)
    try:
        # Discord (voice pill, call card): start the RPC thread now when the user connected it, not only when Settings ->
        # Apps polls the plugin status. A no-op when Discord was never connected.
        from engine.features.discord import service as _discord_service
        _discord_service.service().ensure_started()
    except Exception as e:
        log.warning("discord failed to start: %s", e)
    return True
