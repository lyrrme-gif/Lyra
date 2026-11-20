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
    if path == "/screen/watch":
        from engine.features.screen import screen_watch
        try:
            mode = str(msg.get("mode") or "").strip().lower()
            if mode:
                selected = screen_watch.set_mode(mode)
            else:
                selected = screen_watch.get_watch().mode()
            h._json(200, {"ok": True, "mode": selected, "status": screen_watch.get_watch().status_text()})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True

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

    if path == "/screen/changed":
        try:
            from engine.features.screen import screen_watch
            frame = screen_watch.get_watch().ensure_context_frame()
            if frame is None:
                h._json(200, {"ok": False, "changed": False, "error": "No screen frame available."})
                return True
            changed = screen_watch.get_watch().compare_with_previous(frame.image)
            h._json(200, {"ok": True, "changed": bool(changed)})
        except Exception as e:
            h._json(500, {"ok": False, "changed": False, "error": str(e)})
        return True

    if path == "/screen/analyze":
        try:
            from engine.features.screen import screen_capture, screen_watch      # screen_capture was missing here: always HTTP 500
            frame = screen_watch.get_watch().ensure_context_frame()
            if frame is None:
                raise RuntimeError("Could not capture the screen.")
            prompt = str(msg.get("prompt") or "What am I looking at? Describe the important visible UI and answer briefly.")
            from engine.actions.apps import analyze_image_bytes
            ub = _ub()
            ub.push_activity("screen_vision", "Analyzing screen…", phase="start", subtitle="Using the latest local screen frame.", duration_ms=9000)
            answer = analyze_image_bytes(screen_capture.to_png_bytes(frame.image), prompt)
            ub._push_event({"type": "screen_result", "ok": True, "answer": answer, "ts": int(time.time() * 1000)})
            h._json(200, {"ok": True, "answer": answer})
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
