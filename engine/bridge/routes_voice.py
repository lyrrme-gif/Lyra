"""Voice, chat and notification routes (moved out of ui_bridge.py, Tidy 4 C4). Contract: see routes_clipboard.py.

`_handle_chat_message`, `push_notification`, `push_activity` are looked up on `ui_bridge` at
call time (like before the split), so a test that patches them there still works.
"""

from __future__ import annotations

import threading

from engine.bridge import ui

log = ui.log


def _ub():
    from engine.bridge import ui_bridge
    return ui_bridge


def get(h, parsed) -> bool:
    path = parsed.path
    if path.startswith("/voice/offline"):
        from engine.voice import tts_offline
        res = tts_offline.dispatch("GET", path)
        if res is not None:
            h._json(res[0], res[1])
            return True
        return False
    if path == "/voice/devices":
        # Pickers for Settings > Voice. Each list is empty if the device layer is unavailable.
        from engine.core import settings_store
        try:
            from engine.voice import mic_devices
            inputs = mic_devices.list_input_devices()
        except Exception:
            inputs = []
        try:
            from engine.voice import voice
            outputs = voice.list_output_devices()
        except Exception:
            outputs = []
        h._json(200, {"inputs": inputs, "outputs": outputs, "voices": list(settings_store.TTS_VOICES)})
        return True
    if path == "/approval/pending":
        # The island's approval card asks what is waiting (after a restart of the island, or to catch up): {id, command, ts} or null.
        from engine.core import permissions
        h._json(200, {"pending": permissions.pending_approval()})
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    ub = _ub()
    if path == "/chat":
        text = str(msg.get("text") or "").strip()
        if not text:
            h._json(400, {"error": "empty text"})
            return True
        try:
            from engine.core import turn_control
            if turn_control.is_talking():
                turn_control.stop_speech()   # a new message while she is still reading: stop the old one, go on
        except Exception:
            pass
        threading.Thread(
            target=ub._handle_chat_message,
            args=(text,),
            daemon=True,
            name="lyra-ui-chat",
        ).start()
        h._json(200, {"ok": True})
        return True

    if path == "/stop":
        # Esc: stop talking and drop the answer of the turn in progress (core/turn_control.py).
        from engine.core import turn_control
        h._json(200, {"ok": True, "stopped": bool(turn_control.cancel_turn())})
        return True

    if path == "/approval/answer":
        # A button of the island's approval card: {"id": "<approval id>", "choice": "allow" | "deny" | "always"}. It resolves the
        # SAME question a typed / spoken yes or no resolves (core/permissions.py answer_approval). "allow" runs the command, which
        # can take a while, so it runs in a thread and the card gets its answer at once. Guarded in ui_bridge.py (_GUARDED).
        from engine.core import permissions
        aid = str(msg.get("id") or "").strip()
        choice = str(msg.get("choice") or "").strip().lower()
        if not aid or choice not in ("allow", "deny", "always"):
            h._json(400, {"error": "need id and choice (allow, deny or always)"})
            return True
        cur = permissions.pending_approval()
        if not cur or cur.get("id") != aid:
            h._json(409, {"ok": False, "stale": True})     # already answered (typed / spoken / another click) or expired: nothing runs
            return True

        def _answer():
            try:
                answered, reply = permissions.answer_approval(aid, choice)
                if answered and reply:
                    ui.print_chat("lyra", reply)             # same as a typed answer: Lyra's one-line result in the chat
            except Exception as e:
                log.warning("approval answer failed: %s", e)
        threading.Thread(target=_answer, daemon=True, name="lyra-approval").start()
        h._json(200, {"ok": True})
        return True

    if path == "/notify":
        # Test hook (curl). A browser always sends Origin on cross-site posts,
        # so a web page can't make the island show fake notifications.
        if h.headers.get("Origin"):
            h._json(403, {"error": "forbidden"})
            return True
        ub.push_notification(
            str(msg.get("app") or "reminder"),
            str(msg.get("kind") or "message"),
            str(msg.get("sender") or ""),
            str(msg.get("text") or ""),
        )
        h._json(200, {"ok": True})
        return True

    if path == "/dictation/toggle":
        # The mic in the WhatsApp chat bar: dictation (it types what you say into the focused box, here the chat bar or
        # the search box) instead of talking to Lyra. One click starts it hands-free, the next click (or 8 s of silence) ends it.
        # action: "toggle" (default) | "stop" | "status".
        try:
            from engine.voice import dictation
            action = str(msg.get("action") or "toggle")
            if action == "status":
                h._json(200, {"ok": True, "active": dictation.is_active()})
            elif dictation.is_active():
                dictation.stop()
                h._json(200, {"ok": True, "active": False})
            elif action == "stop":
                h._json(200, {"ok": True, "active": False})
            else:
                # target "island": the words go back to the island's own chat box (event "dictation_result"); the island
                # shows no dictation pill and no toast and stays where it is. Default "window" = type into the focused program.
                target = "island" if str(msg.get("target") or "") == "island" else "window"
                started = dictation.start(target)
                if started:
                    dictation.set_handsfree()           # keeps listening until the next click; the words are pasted at the end
                h._json(200, {"ok": started, "active": started, "error": "" if started else dictation.last_problem()})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True

    if path == "/voice/toggle":
        try:
            from engine.voice import ptt
            h._json(200, {"ok": True, "listening": ptt.toggle_listen()})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True

    if path.startswith("/voice/offline"):
        from engine.voice import tts_offline
        res = tts_offline.dispatch("POST", path)
        if res is not None:
            h._json(res[0], res[1])
            return True
        return False

    if path == "/voice/test":
        # "Test voice": speak a sample line with the current voice, speaker and speed.
        # Optional "text": a short preview line (the setup wizard speaks "Opening Spotify"). Plain text only, capped.
        _line = " ".join(str(msg.get("text") or "").split())[:80] if isinstance(msg, dict) else ""

        def _run():
            try:
                from engine.voice import voice
                voice.test_voice(_line) if _line else voice.test_voice()
            except Exception as e:
                log.warning("test voice failed: %s", e)
        threading.Thread(target=_run, daemon=True, name="lyra-voice-test").start()
        h._json(200, {"ok": True})
        return True

    if path == "/notify/test":
        # The Settings window's "send test notification": fixed text, known apps only,
        # and it bypasses the filters so you always see how a toast looks.
        app = str(msg.get("app") or "discord").lower()
        if app not in ("discord", "whatsapp", "telegram", "reminder"):
            app = "discord"
        kind = "reminder" if app == "reminder" else "message"
        ub.push_notification(app, kind, "Lyra", "Test notification — this is how a toast looks.", force=True)
        h._json(200, {"ok": True})
        return True
    return False
