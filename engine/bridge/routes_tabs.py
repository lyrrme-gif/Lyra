"""Island data routes that Islet does not cover itself: PC stats, status and translate. Contract: see routes_screen.py."""

from __future__ import annotations


def get(h, parsed) -> bool:
    path = parsed.path
    if path == "/stats":
        from engine.features.stats import sysstats
        h._json(200, sysstats.snapshot())
        return True
    if path == "/stats/live":
        from engine.features.stats import sysstats
        h._json(200, sysstats.live())
        return True
    if path == "/stats/speedtest":
        from engine.features.stats import sysstats
        h._json(200, sysstats.speedtest_state())
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path == "/translate":
        from engine.features.translate import translate_mode
        h._json(200, translate_mode.translate_text(str(msg.get("text") or ""), str(msg.get("to") or "English")))
        return True
    if path == "/stats/speedtest":
        from engine.features.stats import sysstats
        started = sysstats.start_speedtest()
        h._json(200, {"ok": True, "started": started, **sysstats.speedtest_state()})
        return True
    return False
