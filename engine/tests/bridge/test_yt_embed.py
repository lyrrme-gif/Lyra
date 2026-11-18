"""YouTube Watch view, engine side.

    python -m unittest engine.tests.bridge.test_yt_embed -v

No network and no YouTube: the page is only served and inspected, the video picks are fakes.
"""
import http.client
import sys
import threading
import types
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

from engine.bridge import api_yt
from engine.features.watch import yt_island


class _Base(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(404)
        self.end_headers()

    def log_message(self, *a):
        pass


class PageServing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        class H(_Base):
            pass
        api_yt.register(H)
        api_yt.register(H)                       # idempotent: registering twice must not double-wrap
        cls.srv = HTTPServer(("127.0.0.1", 0), H)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def get(self, path):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request("GET", path)
        r = c.getresponse()
        return r.status, {k.lower(): v for k, v in r.getheaders()}, r.read().decode("utf-8")

    def test_serves_the_player_page(self):
        st, h, body = self.get("/yt/embed?v=dQw4w9WgXcQ&parent=http%3A%2F%2Ftauri.localhost")
        self.assertEqual(st, 200)
        self.assertIn("text/html", h["content-type"])
        self.assertEqual(h["cache-control"], "no-store")
        self.assertEqual(h["referrer-policy"], "strict-origin-when-cross-origin")
        # the official player, from the privacy-enhanced host, told its real origin
        self.assertIn("https://www.youtube.com/iframe_api", body)
        self.assertIn("https://www.youtube-nocookie.com", body)
        self.assertIn("origin: location.origin", body)
        self.assertIn("widget_referrer", body)

    def test_only_lyras_own_windows_may_frame_it(self):
        _, h, body = self.get("/yt/embed")
        csp = h["content-security-policy"]
        self.assertTrue(csp.startswith("frame-ancestors "))
        for o in ("http://tauri.localhost", "tauri://localhost", "http://localhost:1420"):
            self.assertIn(o, csp)
            self.assertIn('"%s"' % o, body)      # and the page only accepts messages from those origins
        self.assertNotIn("*", csp)

    def test_other_paths_fall_through(self):
        st, _, _ = self.get("/nope")
        self.assertEqual(st, 404)

    def test_page_does_not_download_or_strip_anything(self):
        body = api_yt.page_html().lower()
        for bad in ("yt-dlp", "youtube-dl", "googlevideo", "adblock", "block_ads", "display:none"):
            self.assertNotIn(bad, body)


class VoicePick(unittest.TestCase):
    ROW = {"title": "A talk", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "channel": "Chan", "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"}

    def setUp(self):
        yt_island._last, yt_island._last_at = [dict(self.ROW)], time.time()
        self.apps = types.ModuleType("engine.actions.apps")
        self.apps.open_url = mock.Mock()
        patcher = mock.patch.dict(sys.modules, {"engine.actions": types.ModuleType("engine.actions"), "engine.actions.apps": self.apps})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_youtube_id_parsing(self):
        ok = {
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ": "dQw4w9WgXcQ",
            "https://www.youtube.com/watch?feature=x&v=dQw4w9WgXcQ&t=5": "dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ?t=3": "dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ": "dQw4w9WgXcQ",
        }
        for url, want in ok.items():
            self.assertEqual(yt_island.youtube_id(url), want, url)
        for url in ("https://www.youtube.com/@somechannel", "https://example.com/watch?v=dQw4w9WgXcQ", "", "https://www.youtube.com/watch?v=short"):
            self.assertEqual(yt_island.youtube_id(url), "", url)

    def test_voice_pick_goes_through_the_island_not_the_browser(self):
        import engine.bridge.ui_bridge as ui
        with mock.patch.object(ui, "push_yt_watch") as push, mock.patch.object(self.apps, "open_url") as opened:
            reply = yt_island.play_pick(1)
        push.assert_called_once_with(self.ROW["url"], "A talk", "Chan", self.ROW["thumbnail"])
        opened.assert_not_called()
        self.assertEqual(reply, "Playing A talk.")

    def test_falls_back_to_the_browser_if_the_island_cannot_be_told(self):
        import engine.bridge.ui_bridge as ui
        with mock.patch.object(ui, "push_yt_watch", side_effect=RuntimeError("no bridge")), \
                mock.patch.object(ui, "push_search_dismiss"), mock.patch.object(self.apps, "open_url") as opened:
            reply = yt_island.play_pick(1)
        opened.assert_called_once_with(self.ROW["url"])
        self.assertTrue(reply.startswith("Playing"))

    def test_non_video_results_still_open_the_browser(self):
        yt_island._last = [{"title": "An article", "url": "https://example.com/a"}]
        import engine.bridge.ui_bridge as ui
        with mock.patch.object(ui, "push_yt_watch") as push, mock.patch.object(ui, "push_search_dismiss"), \
                mock.patch.object(self.apps, "open_url") as opened:
            yt_island.play_pick(1)
        push.assert_not_called()
        opened.assert_called_once()


if __name__ == "__main__":
    unittest.main()
