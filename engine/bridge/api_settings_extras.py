"""Lyra - Settings extras (/p9/...): the activity log and a few voice-only helpers, as seen by the Settings window.

`register(bridge)` is called once from ui_bridge.py, exactly like api_dictation: the Handler's do_GET / do_POST are wrapped so
that only /p9/ paths come here. All logic lives in `handle()` (method, path, query, body -> (status, dict)).

  GET  /p9/activity?limit=&q=      {items, count, enabled}   newest first; only the command and Lyra's short reply
  POST /p9/activity                {op: "clear", confirm: true}
  GET  /p9/game-volumes            {presets: [{app, percent}], limit}      "set spotify to 20 when I play games", as a list
  POST /p9/game-volumes            {op: "set", app, percent} | {op: "delete", app} | {op: "clear", confirm: true}
  GET  /p9/downloads-sort          {can_undo}
  POST /p9/downloads-sort          {op: "preview" | "confirm" | "cancel" | "undo"}      the voice command's plan, confirm and undo
  GET  /p9/listen-summary          {busy, cancelling}
  POST /p9/listen-summary          {op: "start", seconds} | {op: "stop"}                 "summarize what I'm hearing"
  GET  /p9/game-mode               {enabled, active, fps, fps_state}                    what the game pill's frame rate is doing

Everything here stays on this PC. The routes are guarded like the other Settings routes: only Lyra's own windows may use them.
"""
from __future__ import annotations

import json
from urllib.parse import parse_qs, urlparse


def _int(v, default, lo, hi) -> int:
    try:
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return default


def _first(query: dict, key: str, default: str = "") -> str:
    v = query.get(key)
    return str(v[0]) if isinstance(v, (list, tuple)) and v else default


# -- activity log ----------------------------------------------------------------------------
def _activity(query: dict) -> dict:
    from engine.core import settings_store
    from engine.features import activity_log
    q = _first(query, "q").strip().lower()
    limit = _int(_first(query, "limit", "100"), 100, 1, 500)
    rows = sorted(activity_log.recent(0.0), key=lambda e: e.get("t", 0), reverse=True)
    if q:
        rows = [e for e in rows if q in str(e.get("cmd", "")).lower() or q in str(e.get("reply", "")).lower()
                or q in str(e.get("kind", "")).lower()]
    items = [{"id": e.get("id"), "t": e.get("t", 0), "kind": str(e.get("kind", "")), "cmd": str(e.get("cmd", "")),
              "reply": str(e.get("reply", "")), "undoable": bool(e.get("undo")) and not e.get("undone"),
              "undone": bool(e.get("undone"))} for e in rows[:limit]]
    return {"ok": True, "items": items, "count": len(rows), "enabled": settings_store.get("activity_log_enabled") is not False}


# -- voice-only helpers (Settings > Features): game volumes, sort Downloads, summarize what I'm hearing -------
def _game_volumes() -> dict:
    from engine.actions import game_volume as gv
    return {"ok": True, "presets": [{"app": a, "percent": p} for a, p in gv.presets().items()], "limit": gv.MAX_PRESETS}


def _game_volumes_op(body: dict) -> dict:
    from engine.actions import game_volume as gv
    op = body.get("op")
    if op == "set":
        gv.set_preset(body.get("app", ""), body.get("percent"))
    elif op == "delete":
        gv.delete_preset(body.get("app", ""))
    elif op == "clear":
        if body.get("confirm") is not True:
            raise ValueError("confirm required")
        gv.clear_presets()
    else:
        raise ValueError("unknown op")
    return _game_volumes()


def _downloads_sort_op(body: dict) -> dict:
    from engine.actions import downloads_sort as ds
    op = body.get("op")
    if op == "preview":
        return ds.preview()
    if op == "confirm":
        return ds.confirm()
    if op == "cancel":
        return ds.cancel()
    if op == "undo":
        return ds.undo_last()
    raise ValueError("unknown op")


def _listen_op(body: dict) -> dict:
    from engine.actions import listen_summary as ls
    op = body.get("op")
    if op == "start":
        return ls.start(body.get("seconds"))
    if op == "stop":
        return ls.stop()
    raise ValueError("unknown op")


def _game_mode_status() -> dict:
    """fps_state: off | starting | ok | missing | denied | error (see features/games/fps_meter.py)."""
    from engine.core import settings_store
    out: dict = {"ok": True, "enabled": settings_store.get("feature_game_mode") is not False, "active": False,
                 "fps": None, "fps_state": "off"}
    try:
        from engine.core import game_mode
        out["active"] = bool(game_mode.is_active())
    except Exception:  # noqa: BLE001
        pass
    try:
        from engine.features.games import fps_meter
        out["fps"], out["fps_state"] = fps_meter.reading()
    except Exception:  # noqa: BLE001
        out["fps"], out["fps_state"] = None, "error"
    return out


# -- routing ---------------------------------------------------------------------------------
def handle(method: str, path: str, query: dict, body: dict) -> tuple[int, dict]:
    """Route one /p9/ request. Never raises: errors become (status, {"ok": False, "error": ...})."""
    try:
        return _handle(method, path, query or {}, body or {})
    except ValueError as e:
        return 400, {"ok": False, "error": str(e)}
    except Exception as e:  # noqa: BLE001
        return 500, {"ok": False, "error": f"{e.__class__.__name__}: {e}"}


def _handle(method: str, path: str, query: dict, body: dict) -> tuple[int, dict]:
    route = path.rstrip("/")
    get = method == "GET"

    if route == "/p9/activity":
        if not get:
            if body.get("op") != "clear":
                raise ValueError("unknown op")
            if body.get("confirm") is not True:
                raise ValueError("confirm required")
            from engine.features import activity_log
            n = activity_log.clear()
            return 200, {**_activity({}), "removed": n}
        return 200, _activity(query)

    if route == "/p9/game-volumes":
        return 200, (_game_volumes() if get else _game_volumes_op(body))

    if route == "/p9/downloads-sort":
        if get:
            from engine.actions import downloads_sort as ds
            return 200, {"ok": True, "can_undo": ds.can_undo()}
        return 200, _downloads_sort_op(body)

    if route == "/p9/listen-summary":
        if get:
            from engine.actions import listen_summary as ls
            return 200, {"ok": True, **ls.status()}
        return 200, _listen_op(body)

    if route == "/p9/game-mode":
        return 200, _game_mode_status()

    return 404, {"ok": False, "error": "not found"}


def register(bridge) -> None:
    """Hook the /p9/ endpoints into ui_bridge (called once, at the end of ui_bridge.py)."""
    handler = bridge.Handler
    if getattr(handler, "_p9_wrapped", False):
        return
    bridge._GUARDED = tuple(bridge._GUARDED) + ("/p9/",)     # only Lyra's own windows may use these
    orig_get, orig_post = handler.do_GET, handler.do_POST

    def do_GET(self):
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/p9/"):
            return orig_get(self)
        if not self._own_origin(parsed.path):
            return self._json(403, {"error": "forbidden"})
        code, obj = handle("GET", parsed.path, parse_qs(parsed.query), {})
        return self._json(code, obj)

    def do_POST(self):
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/p9/"):
            return orig_post(self)
        if not self._own_origin(parsed.path):
            try:                          # read the unsent body first: closing with it unread resets the socket on Windows
                n = int(self.headers.get("Content-Length") or 0)
                if 0 < n <= 1_000_000:
                    self.rfile.read(n)
            except Exception:
                pass
            return self._json(403, {"error": "forbidden"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            msg = json.loads((self.rfile.read(length) if length else b"{}").decode("utf-8") or "{}")
            if not isinstance(msg, dict):
                raise ValueError
        except Exception:
            return self._json(400, {"error": "bad json"})
        code, obj = handle("POST", parsed.path, parse_qs(parsed.query), msg)
        return self._json(code, obj)

    handler.do_GET, handler.do_POST = do_GET, do_POST
    handler._p9_wrapped = True
