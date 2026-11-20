"""Clipboard-tab routes (moved out of ui_bridge.py, Tidy 4 C4).

Contract shared by every `routes_*.py` module: `get(h, parsed) -> bool` and `post(h, parsed, msg, length) -> bool`.
`h` is the request handler (it has `_json`, `headers`, ...); a route that answered returns True, anything else False
so the next module gets a turn. The raw-body upload `POST /clipboard/upload` is NOT here: `Handler.do_POST` runs it
before the JSON body is read (`HandlerBase._clipboard_upload`).
"""

from __future__ import annotations


def get(h, parsed) -> bool:
    path = parsed.path
    if path == "/clipboard/file":
        h._serve_clipboard_file(parsed)
        return True
    if path == "/clipboard/session":
        try:
            from engine.features.clipboard import clipboard_session
            h._json(200, {"ok": True, "items": clipboard_session.snapshot()})
        except Exception as e:
            h._json(500, {"ok": False, "items": [], "error": str(e)})
        return True
    if path == "/clipboard":
        try:
            from engine.features.clipboard import clipboard_history
            h._json(200, clipboard_history.snapshot())
        except Exception as e:
            h._json(200, {"kind": "empty", "text": "", "files": [], "error": str(e)})
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path == "/clipboard/capture":
        try:
            from engine.features.clipboard import clipboard_session
            ok = clipboard_session.capture()
            h._json(200, {"ok": ok, "items": clipboard_session.snapshot()})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True
    if path == "/clipboard/capture-files":
        try:
            from engine.features.clipboard import clipboard_session
            ok, items = clipboard_session.capture_files(msg.get("paths") or [])
            h._json(200, {"ok": ok, "items": items})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True
    if path == "/clipboard/restore":
        try:
            from engine.features.clipboard import clipboard_session
            ok, note = clipboard_session.restore(int(msg.get("id") or 0), str(msg.get("action") or "copy"))
            h._json(200, {"ok": ok, "message": note, "items": clipboard_session.snapshot()})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True
    if path == "/clipboard/clear":
        try:
            from engine.features.clipboard import clipboard_session
            clipboard_session.clear()
            h._json(200, {"ok": True, "items": clipboard_session.snapshot()})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True
    if path == "/clipboard/copy":
        try:
            from engine.features.clipboard import clipboard_history
            ok = clipboard_history.set_text(str(msg.get("text") or ""))
            h._json(200, {"ok": ok})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True
    if path == "/clipboard/keep":
        from engine.features.clipboard import clipboard_session
        clipboard_session.set_keep(bool(msg.get("keep")))
        h._json(200, {"ok": True})
        return True
    return False
