"""Music routes: lyrics, song recognition, Spotify song cards (moved out of ui_bridge.py, Tidy 4 C4).
Contract: see routes_clipboard.py. `_push_event` / `push_activity` are looked up on `ui_bridge` at call time.
"""

from __future__ import annotations

import threading
import time
from urllib.parse import parse_qs


def _ub():
    from engine.bridge import ui_bridge
    return ui_bridge


def _history(h) -> None:
    try:
        from engine.features.recognition import music_recognition
        h._json(200, {"items": music_recognition.history(), "session": music_recognition.SESSION_ID})
    except Exception as e:
        h._json(500, {"items": [], "error": str(e)})


def get(h, parsed) -> bool:
    path = parsed.path
    if path == "/lyrics":
        qs = parse_qs(parsed.query)
        q = lambda k: (qs.get(k) or [""])[0]
        try:
            dur = int(float(q("duration"))) if q("duration") else None
        except ValueError:
            dur = None
        from engine.features.music import lyrics
        h._json(200, lyrics.lookup(q("title"), q("artist"), q("album"), dur))
        return True
    if path == "/music/history":  # the island fetches this with GET
        _history(h)
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path == "/spotify/play":                # a song card on the island was tapped
        import engine.features.music.spotify_island as _si
        ref = str(msg.get("uri") or "")
        if not _si.is_song_ref(ref):
            h._json(400, {"error": "not a spotify track"})
            return True
        threading.Thread(target=_si.play, args=(ref,), daemon=True).start()   # art download must not block the tap
        h._json(200, {"ok": True})
        return True

    if path == "/music/recognize":
        ub = _ub()
        try:
            from engine.features.recognition import music_recognition
            force = bool((msg or {}).get("force_audio"))
            ub.push_activity("music_recognition", "Listening…", phase="start", subtitle="Checking a short system-audio sample.", duration_ms=12000)
            # Hard time limit: whatever hangs (capture device, network), the tab must answer.
            import concurrent.futures
            _ex = concurrent.futures.ThreadPoolExecutor(max_workers=1)
            try:
                result = _ex.submit(music_recognition.recognize, force).result(timeout=40)
            except concurrent.futures.TimeoutError:
                result = music_recognition.RecognitionResult(
                    False,
                    message="Recognition took too long. Check that audio is playing on the default output device and try again.",
                    source="timeout",
                )
            finally:
                _ex.shutdown(wait=False)
            if result.ok:
                music_recognition.save_history(result)
            ub._push_event({"type": "music_recognition", **result.to_dict(), "ts": int(time.time() * 1000)})
            h._json(200, result.to_dict())
        except Exception as e:
            h._json(500, {"ok": False, "message": str(e)})
        return True

    if path == "/music/history":
        _history(h)
        return True
    return False
