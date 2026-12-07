"""Lyra ↔ Lyra UI bridge over local HTTP (more reliable than WS on Windows).

  POST http://127.0.0.1:8765/chat   body: {"text":"..."}
  GET  http://127.0.0.1:8765/events?since=0
       → {"events":[...], "next": N}

Events:
  {"type":"state","state":"thinking"}
  {"type":"chat","role":"lyra","text":"..."}

Since Tidy 4 this file is the public FACADE of the bridge: it holds the constants, the guarded-path lists, the chat
glue and the `Handler` class with its two dispatch loops. The code lives in:
  http_base.py       HandlerBase (cors, json, file helpers, raw uploads)
  routes_*.py        the routes by area: system, settings, voice, tabs, clipboard, record, apps, screen, music
  ui_events.py       the event bus + every push_* helper
  settings_bundle.py settings export / import
  bridge_boot.py     bind the port + start every watcher (start_bridge)
Every name other modules use (`ui_bridge.push_x`, `start_bridge`, `_GUARDED`, `_OWN_ORIGINS` ...) is still importable from here.
"""

from __future__ import annotations

import json
import os
import threading
import time
from urllib.parse import urlparse

from engine.bridge import ui

log = ui.log

HOST = "127.0.0.1"
PORT = 8765

_started = False
_STARTED_AT = time.time()
_PID = os.getpid()
_PREF_PATHS = ("/settings/privacy", "/settings/notifications", "/settings/ai", "/settings/voice", "/settings/advanced", "/settings/features", "/settings/recordings", "/settings/music")
# Endpoints that show or change personal data. Browsers always send Origin on cross-site
# requests, so only Lyra's own windows (and curl, which sends none) may use these.
_GUARDED = ("/clipboard", "/memory", "/shortcuts", "/settings/export", "/settings/import", 
            "/settings/reset", "/backend/", "/logs/", "/about", "/volume/", "/diagnostics", "/screen/", "/todos", "/calendar", "/schedule", "/routines", "/stats", "/controls", "/wallpaper", "/files/", "/plugins", "/apps", "/record", "/camera", "/study", "/mascot", "/dictation", "/voice/offline", "/trace", "/settings-log", "/spotify/play")
_OWN_ORIGINS = {
    "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost",
    "http://localhost:1420", "http://127.0.0.1:1420",
}
# >>> phase-8 begin
_GUARDED = _GUARDED + ("/stop",)         # Esc: only Lyra's own windows may stop her
_GUARDED = _GUARDED + ("/discord",)      # the Discord voice state + mute / deafen / leave buttons: only Lyra's own windows may use them
_GUARDED = _GUARDED + ("/approval",)     # the island's Allow / Deny / Always allow card runs a command: only Lyra's own windows may answer it
_GUARDED = _GUARDED + ("/games/",)       # the game scan lists what is installed on the PC: only Lyra's own windows may ask
_GUARDED = _GUARDED + ("/p8/",)      # updates: only Lyra's own windows may check, download or hand off an installer
# <<< phase-8 end
# Every Settings route (preferences, LLM keys, Ollama, export/import/reset): the preference groups hold tokens
# (ha_token, ntfy_token ...) and POST /settings/llm stores API keys, so a foreign web page must get 403 on all of them.
_GUARDED = _GUARDED + ("/settings/",) + _PREF_PATHS

# Settings export / import bundle: moved to engine/bridge/settings_bundle.py (Tidy 4 C1); re-exported here so
# `ui_bridge._export_bundle` etc. keep working for the routes and for the tests.
from engine.bridge.settings_bundle import (  # noqa: E402,F401
    _SECRET_PREF_KEYS, _ollama_configured, _export_bundle, _import_bundle,
)

_ctx = threading.local()   # .from_ui = True while handling a message typed in the island's chat box
_history: list = []
_chat_lock = threading.Lock()

# The UI event bus + every push_* helper: moved to engine/bridge/ui_events.py (Tidy 4 C2) and re-exported here, so
# `ui_bridge.push_x(...)` / `ui_bridge._push_event(...)` keep working for every caller. (A test that wants to catch the
# events of a push_* function patches `engine.bridge.ui_events._push_event`: they look it up in that module.)
from engine.bridge.ui_events import (  # noqa: E402,F401
    _events, _events_lock, _MAX_EVENTS, _push_event, _events_since,
    OPEN_VIEWS, ADDED_KINDS,
    push_mascot_emote, push_notification, push_live_text, push_schedule, push_todos,
    push_controls, push_appearance, push_wallpaper, push_record, push_call_record, push_open_view, push_added,
    push_translate, push_wheel, push_stats, push_search_results, push_search_dismiss, push_yt_watch,
    push_yt_browse, push_activity, push_approval, push_approval_done,
    push_terminal_run, push_discord,
)


def _on_ui_event(event: str, **kwargs) -> None:
    if event == "state":
        _push_event({"type": "state", "state": kwargs.get("state", "idle")})
    elif event == "wave":
        _push_event({
            "type": "wave",
            "levels": kwargs.get("levels") or [],
            "hz": kwargs.get("hz", 25),
            "start_ms": kwargs.get("start_ms", 0),
        })
    elif event == "chat":
        text = kwargs.get("text", "")
        if not text:
            return
        item = {
            "type": "chat",
            "role": kwargs.get("role", ""),
            "text": text,
            "detail": kwargs.get("detail") or "",
            # True only for messages the island itself typed (it already shows
            # those locally). Spoken / terminal messages are local=False, so the
            # island must display them.
            "local": bool(getattr(_ctx, "from_ui", False)),
        }
        if str(kwargs.get("role", "")).lower() == "lyra":
            # A short acknowledgement ("Opening Spotify, sir.", "Done.") can be a Mochi sound instead of
            # speech (Settings -> Voice). voice.speak() decides from the same text, see mochi_sounds.
            try:
                from engine.voice import mochi_sounds
                plan = mochi_sounds.plan(text)
            except Exception:
                plan = None
            if plan and plan["kind"] == "quiet":
                # A quiet confirmation ("Added tea to your to-do list."): the island's pill is the whole feedback.
                # No Mochi sound / emote / subtitle: the caption window and the chat tab skip a `quiet` reply.
                item.update(quiet=True, mochi_silent=True)
            elif plan:
                item.update(mochi=plan["kind"], mochi_subtitle=plan["subtitle"], mochi_silent=plan["silent"], mochi_ms=plan["ms"])
                push_mascot_emote(plan["emote"], plan["ms"])
        _push_event(item)


def _handle_chat_message(text: str) -> None:
    text = (text or "").strip()
    if not text:
        return
    with _chat_lock:
        _ctx.from_ui = True
        try:
            from engine.core import turn_control
            turn_control.begin_turn()            # Esc (cancel_turn) after this point silences this turn
            ui.set_state("thinking") 
            from engine.core import perf
            perf.begin("typed", text)
            import engine.core.main as engine
            engine.process_command_chain(text, _history)
        except Exception as e:
            log.exception("UI chat failed: %s", e)
            ui.print_chat("lyra", "Something went wrong.")
        finally:
            _ctx.from_ui = False
            ui.set_state("idle")


# The routes by area (Tidy 4 C4). Each module has get(h, parsed) -> bool and post(h, parsed, msg, length) -> bool.
# Every route is an exact path or a distinct prefix, so the order below does not change which route answers.
from engine.bridge import (  # noqa: E402
    routes_system, routes_settings, routes_voice, routes_tabs,
    routes_clipboard, routes_record, routes_apps, routes_screen, routes_music, routes_discord,
)
from engine.bridge.http_base import HandlerBase  # noqa: E402

_ROUTES = (
    routes_system, routes_settings, routes_voice, routes_tabs,
    routes_clipboard, routes_record, routes_apps, routes_screen, routes_music, routes_discord,
)


class Handler(HandlerBase):
    """Request handler. The plumbing (`_cors`, `_json`, `_file`, uploads, `do_OPTIONS`) is in http_base.HandlerBase;
    `_own_origin` stays here because it reads `_GUARDED` / `_OWN_ORIGINS`, which the api_* modules extend."""

    def _own_origin(self, path: str) -> bool:
        if not path.startswith(_GUARDED):
            return True
        origin = self.headers.get("Origin")
        return not origin or origin in _OWN_ORIGINS

    def do_GET(self):
        self._t0 = time.perf_counter()      # server-side clock for the trace (see _note_slow)
        parsed = urlparse(self.path)
        if not self._own_origin(parsed.path):
            self._json(403, {"error": "forbidden"})
            return
        try:
            from engine.bridge import ui_trace
            ui_trace.http_in("GET", parsed.path)     # live trace: what the UI asked for
        except Exception:
            pass
        for route in _ROUTES:
            if route.get(self, parsed):
                return
        self._json(404, {"error": "not found"})

    def do_POST(self):
        self._t0 = time.perf_counter()
        parsed = urlparse(self.path)
        if not self._own_origin(parsed.path):
            try:                          # read the unsent body first: closing with it unread resets the socket on Windows
                _n = int(self.headers.get("Content-Length") or 0)
                if 0 < _n <= 1_000_000:
                    self.rfile.read(_n)
            except Exception:
                pass
            self._json(403, {"error": "forbidden"})
            return
        if parsed.path == "/clipboard/upload":
            self._clipboard_upload(parsed)
            return
        if parsed.path == "/camera/upload":
            self._camera_upload(parsed)
            return
        if parsed.path == "/apps/upload":
            self._apps_upload(parsed)
            return
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            msg = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            self._json(400, {"error": "bad json"})
            return

        if routes_system.post_early(self, parsed, msg):    # /trace, /games/scan, /settings-log: not traced themselves
            return
        try:
            from engine.bridge import ui_trace
            ui_trace.http_in("POST", parsed.path, msg)   # live trace: what the UI asked the backend to do
        except Exception:
            pass
        for route in _ROUTES:
            if route.post(self, parsed, msg, length):
                return
        self._json(404, {"error": "not found"})


# >>> phase-1 begin
try:
    from engine.bridge.api_voice_engine import register as _p1_register
    _p1_register(Handler)          # /p1/voice/* routes for the voice-engine settings panel
except Exception as _e:
    log.warning("voice engine API not loaded: %s", _e)
# <<< phase-1 end
# >>> phase-3 begin
from engine.bridge.api_dictation_stats import register as _p3_register; _p3_register(Handler)
# <<< phase-3 end
# >>> phase-7 begin
try:
    from engine.bridge.api_notetaker import register as _p7_register
    _p7_register(Handler)          # /p7/notetaker/* routes for the Notetaker panel
except Exception as _e:
    log.warning("notetaker API not loaded: %s", _e)
# <<< phase-7 end
try:
    from engine.bridge.api_yt import register as _yt_register
    _yt_register(Handler)          # GET /yt/embed: the local page that hosts YouTube's official player (island Watch view)
except Exception as _e:
    log.warning("YouTube player page not loaded: %s", _e)

# Server start-up (bind the port, start every watcher): moved to engine/bridge/bridge_boot.py (Tidy 4 C5) and
# re-exported here. bridge_boot looks HOST / PORT / _started / Handler / _on_ui_event / push_* up on THIS module at call time.
from engine.bridge.bridge_boot import (  # noqa: E402,F401
    _Server, _bind_server, _port_holder_is_lyra, _report_port_problem, _serve, start_bridge,
)


# >>> phase-0 begin
try:  # key-storage status endpoints (/p0/...) + log redaction; Handler is defined above
    import sys as _p0_sys
    from engine.bridge.api_keys import register as _p0_register
    _p0_register(_p0_sys.modules[__name__])
except Exception as _p0_err:  # never stop the bridge for this
    log.warning("phase 0 (secret storage endpoints) not loaded: %s", type(_p0_err).__name__)
# <<< phase-0 end
# >>> phase-2 begin
try:
    import sys as _sys_p2
    from engine.bridge.api_dictation import register as _register_p2
    _register_p2(_sys_p2.modules[__name__])      # /p2/... endpoints (dictation polish)
except Exception as _e_p2:
    log.warning("Phase 2 dictation API unavailable: %s", _e_p2)
# <<< phase-2 end
# >>> phase-9 begin
try:
    import sys as _sys_p9
    from engine.bridge.api_settings_extras import register as _register_p9
    _register_p9(_sys_p9.modules[__name__])      # /p9/... endpoints (activity log, game volumes, Downloads sort, listen summary)
except Exception as _e_p9:
    log.warning("Settings extras API unavailable: %s", _e_p9)
# <<< phase-9 end
