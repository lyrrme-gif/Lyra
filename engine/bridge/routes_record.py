"""Screen-recording and camera routes (moved out of ui_bridge.py, Tidy 4 C4). Contract: see routes_clipboard.py.

The raw-body upload `POST /camera/upload` stays in `Handler.do_POST` (it runs before the JSON body is read).
"""

from __future__ import annotations


def get(h, parsed) -> bool:
    from urllib.parse import parse_qs
    path = parsed.path
    if path == "/record/status":
        from engine.features.recording import screen_record
        h._json(200, screen_record.status())
        return True
    if path == "/record/hotkeys":
        from engine.features.recording import record_hotkey
        h._json(200, {"ok": True, **record_hotkey.status()})
        return True
    if path == "/record/list":
        from engine.features.recording import screen_record
        h._json(200, screen_record.list_recordings())
        return True
    if path == "/record/folder":
        from engine.features.recording import screen_record
        h._json(200, screen_record.folder_info())
        return True
    if path == "/record/thumb":
        from engine.features.recording import screen_record
        data = screen_record.thumbnail((parse_qs(parsed.query).get("name") or [""])[0])
        if data is None:
            h._json(404, {"error": "no preview"})
            return True
        h.send_response(200)
        h.send_header("Content-Type", "image/jpeg")
        h.send_header("Cache-Control", "private, max-age=3600")
        h.send_header("Content-Length", str(len(data)))
        h._cors()
        h.end_headers()
        try:
            h.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path in ("/record/delete", "/record/open", "/record/reveal"):
        from engine.features.recording import screen_record
        name = str(msg.get("name") or "")
        if path == "/record/delete":
            h._json(200, screen_record.delete_recording(name))
        else:
            h._json(200, screen_record.open_recording(name, reveal=path == "/record/reveal"))
        return True
    if path == "/record/folder":
        from engine.features.recording import screen_record
        action = str(msg.get("action") or "")
        if action == "pick":
            picked = screen_record.pick_folder()
            if picked.get("path"):
                h._json(200, {**screen_record.set_folder(picked["path"]), "picked": True})
            else:
                h._json(200, {**screen_record.folder_info(), "picked": False, **({"ok": False, "error": picked["error"]} if not picked.get("ok") else {})})
        elif action == "set":
            h._json(200, screen_record.set_folder(str(msg.get("path") or "")))
        elif action == "reset":
            h._json(200, screen_record.set_folder(""))
        else:
            h._json(400, {"ok": False, "error": "unknown action"})
        return True
    if path in ("/camera/reveal", "/camera/privacy-settings"):
        from engine.features.camera import camera_store
        h._json(200, camera_store.reveal_last() if path == "/camera/reveal" else camera_store.open_privacy_settings())
        return True
    if path == "/record/builtin-test":
        from engine.features.recording import wgc_recorder
        h._json(200, wgc_recorder.selftest())
        return True
    if path == "/record/obs-test":
        from engine.features.recording import screen_record
        h._json(200, screen_record.obs_test())
        return True
    if path in ("/record/start", "/record/stop", "/record/pause", "/record/resume", "/record/open-folder"):
        from engine.features.recording import screen_record
        if path == "/record/start":
            h._json(200, screen_record.start())
        elif path == "/record/stop":
            h._json(200, screen_record.stop())
        elif path == "/record/pause":
            h._json(200, screen_record.pause())
        elif path == "/record/resume":
            h._json(200, screen_record.resume())
        else:
            h._json(200, {"ok": screen_record.open_folder()})
        return True
    return False
