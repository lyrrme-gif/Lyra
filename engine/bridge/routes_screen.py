"""Screen and web-search routes (moved out of ui_bridge.py, Tidy 4 C4). Contract: see routes_clipboard.py.

`push_activity` / `_push_event` are looked up on `engine.bridge.ui_bridge` at call time (like before the split), so a
test that patches them there still catches the events.

FIX made while moving: `POST /screen/analyze` used `screen_capture.to_png_bytes` but only the `/screen/capture` branch
imported `screen_capture`, so the route raised UnboundLocalError and always answered HTTP 500. It is imported here now.
"""

from __future__ import annotations

import time


def _ub():
    from engine.bridge import ui_bridge
    return ui_bridge


def get(h, parsed) -> bool:
    if parsed.path == "/screen/monitors":
        try:
            from engine.features.screen import screen_capture
            mons = screen_capture.monitors()
            h._json(200, {"ok": True, "monitors": [{**m, "number": m["index"] + 1, "label": screen_capture.screen_label(m, mons)} for m in mons]})
        except Exception as e:
            h._json(500, {"ok": False, "monitors": [], "error": str(e)})
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path == "/screen/capture":
        try:
            from engine.features.screen import screen_capture
            mode = str(msg.get("mode") or "full")
            monitor = int(msg.get("monitor") or 0)
            region = msg.get("region")
            reg = tuple(int(x) for x in region) if isinstance(region, (list, tuple)) and len(region) == 4 else None
            result = screen_capture.capture(mode, monitor=monitor, region=reg, keep_context=True)
            if result.get("ok"):
                _ub().push_activity("screen_capture", "Screen captured", phase="success", subtitle=f"{result.get('width')}×{result.get('height')}", duration_ms=1600)
            h._json(200, result)
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True

    if path == "/search":
        from engine.brain import search
        query = str(msg.get("query") or "").strip()
        if not query:
            h._json(400, {"ok": False, "error": "empty query"})
            return True
        try:
            rows = search.web_search_results(query, max_results=max(1, min(int(msg.get("limit") or 5), 8)))
            h._json(200, {"ok": bool(rows), "query": query, "results": rows, "provider": rows[0].get("provider") if rows else ""})
        except Exception as e:
            h._json(500, {"ok": False, "query": query, "results": [], "error": str(e)})
        return True
    return False
