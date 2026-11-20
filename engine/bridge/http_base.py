"""HTTP plumbing shared by the bridge's request handler (moved out of ui_bridge.py, Tidy 4 C3).

`HandlerBase` holds the small helpers every route uses: `_cors`, `_json`, `_file`, `_note_slow`, the three raw-body
upload endpoints and `do_OPTIONS`. It knows no routes. `ui_bridge.Handler(HandlerBase)` keeps the name, the routes
(`do_GET` / `do_POST`) and `_own_origin`: that one reads `ui_bridge._GUARDED` / `_OWN_ORIGINS` at call time, and
`api_dictation` / `api_settings_extras` ... add their own prefixes to `ui_bridge._GUARDED` when they register, so it
must stay next to those constants.
"""

from __future__ import annotations

import json
import time
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs

from engine.bridge import ui

log = ui.log


class HandlerBase(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quieter
        log.debug("http " + fmt, *args)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _note_slow(self) -> None:
        """Trace only: how long the BACKEND needed for this request (from do_GET/do_POST until the reply was
        written). The "(NNN ms)" in the UI's http lines also counts time the page spent too busy to read the
        answer, so it cannot tell a slow backend from a busy page. Quiet unless it took 40 ms or more, so a
        log with no http-slow line for a request means the backend answered fast."""
        try:
            t0 = getattr(self, "_t0", None)
            if t0 is None:
                return
            ms = (time.perf_counter() - t0) * 1000.0
            if ms < 40.0:
                return
            from engine.core import dbg
            if dbg.on() and self.path.split("?")[0] not in ("/trace", "/events", "/pidprobe", "/status", "/settings-log"):
                dbg.ev("http-slow", f"backend needed {ms:.0f} ms for {self.command} {self.path.split('?')[0]}")
        except Exception:
            pass

    def _apps_upload(self, parsed):
        """POST /apps/upload?id=<app>&name=<file name>, raw file bytes as the body (the + button of a chat app)."""
        from engine.plugins import apps
        q = parse_qs(parsed.query)
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > apps.UPLOAD_MAX_BYTES:
            self.close_connection = True
            self._json(413, {"ok": False, "error": "That file is empty or larger than 16 MB."})
            return
        data = self.rfile.read(length)
        self._json(200, apps.save_upload((q.get("id") or [""])[0], (q.get("name") or ["file"])[0], data))

    def _file(self, path: str, ctype: str):
        """Send one saved photo / voice message (GET /apps/media). Never cached by shared caches, never sniffed."""
        try:
            with open(path, "rb") as f:
                body = f.read()
        except OSError:
            self._json(404, {"error": "not found"})
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "private, max-age=3600")
        self._cors()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def _json(self, code: int, obj: dict):
        if code >= 400:
            try:
                from engine.bridge import ui_trace
                ui_trace.http_error(self.command, self.path, code, obj)
            except Exception:
                pass
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._cors()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # A webview often cancels an in-flight settings request while
            # navigating or closing. The request is already over; don't emit
            # an exception traceback from the server thread.
            return
        self._note_slow()

    def _serve_clipboard_file(self, parsed):
        """Streams a stored Clipboard-tab file (used to drag it out of the island)."""
        import mimetypes
        import shutil
        from urllib.parse import quote
        from engine.features.clipboard import clipboard_session
        qs = parse_qs(parsed.query)
        try:
            iid = int((qs.get("id") or ["0"])[0])
            idx = int((qs.get("i") or ["0"])[0])
        except ValueError:
            self._json(400, {"error": "bad request"})
            return
        path = clipboard_session.file_path(iid, idx)
        if path is None:
            self._json(404, {"error": "not found"})
            return
        try:
            size = path.stat().st_size
            f = open(path, "rb")
        except OSError:
            self._json(404, {"error": "not found"})
            return
        with f:
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(path.name))
            self._cors()
            self.end_headers()
            try:
                shutil.copyfileobj(f, self.wfile, 1 << 20)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _clipboard_upload(self, parsed):
        """POST /clipboard/upload?name=<file name>, raw file bytes as the body."""
        from engine.features.clipboard import clipboard_session
        name = (parse_qs(parsed.query).get("name") or ["file"])[0]
        raw_len = self.headers.get("Content-Length")
        try:
            length = int(raw_len) if raw_len is not None else None
        except ValueError:
            length = None
        try:
            item = clipboard_session.add_upload(name, self.rfile, length)
        except clipboard_session.UploadError as e:
            self.close_connection = True
            self._json(413, {"ok": False, "error": str(e)})
            return
        except Exception as e:
            log.exception("clipboard upload failed: %s", e)
            self.close_connection = True
            self._json(500, {"ok": False, "error": str(e)})
            return
        self._json(200, {"ok": True, "id": item["id"], "items": clipboard_session.snapshot()})

    def _camera_upload(self, parsed):
        """POST /camera/upload?kind=photo|video&ext=png|jpg|webp|mp4|webm, raw file bytes as the body."""
        from engine.features.camera import camera_store
        q = parse_qs(parsed.query)
        kind = (q.get("kind") or ["photo"])[0]
        ext = (q.get("ext") or [""])[0]
        raw_len = self.headers.get("Content-Length")
        try:
            length = int(raw_len) if raw_len is not None else None
        except ValueError:
            length = None
        try:
            self._json(200, camera_store.save_stream(kind, ext, self.rfile, length))
        except camera_store.CameraSaveError as e:
            self.close_connection = True
            self._json(413 if "large" in str(e) else 400, {"ok": False, "error": str(e)})
        except Exception as e:
            log.exception("camera upload failed: %s", e)
            self.close_connection = True
            self._json(500, {"ok": False, "error": str(e)})

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()
