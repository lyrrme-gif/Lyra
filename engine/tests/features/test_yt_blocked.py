"""Tests for videos that cannot be embedded: engine/features/watch/yt_embed.py, the filter in yt_island.py and
GET /yt/alternatives (engine/bridge/api_yt.py). No network: the oEmbed probe is replaced.

    python -m pytest engine/tests/features/test_yt_blocked.py
"""
import io
import unittest
import urllib.error
from unittest import mock

from engine.bridge import api_yt
from engine.features.watch import yt_embed, yt_island

A, B, C, D = "aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"


def _row(vid, title):
    return {"url": f"https://www.youtube.com/watch?v={vid}", "title": title, "channel": "Ch",
            "thumbnail": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg", "metadata": {"duration": "3:10"}}


class FakeHandler:
    def __init__(self, path, origin=None):
        self.path = path
        self.headers = {"Origin": origin} if origin else {}
        self.sent = None

    def _json(self, code, obj):
        self.sent = (code, obj)


class ProbeTests(unittest.TestCase):
    def setUp(self):
        yt_embed._cache.clear()

    def _probe_with(self, outcome):
        with mock.patch("urllib.request.urlopen", side_effect=outcome) if isinstance(outcome, Exception) else \
                mock.patch("urllib.request.urlopen", return_value=outcome):
            return yt_embed._probe(A)

    def test_200_is_embeddable(self):
        resp = mock.MagicMock(); resp.status = 200
        resp.__enter__.return_value = resp
        self.assertIs(self._probe_with(resp), True)

    def test_401_and_404_are_blocked(self):
        for code in (401, 403, 404):
            err = urllib.error.HTTPError("u", code, "x", {}, io.BytesIO(b""))
            self.assertIs(self._probe_with(err), False, code)

    def test_odd_answers_are_unknown(self):
        self.assertIsNone(self._probe_with(urllib.error.HTTPError("u", 500, "x", {}, io.BytesIO(b""))))
        self.assertIsNone(self._probe_with(urllib.error.URLError("offline")))

    def test_unknown_is_not_cached_but_answers_are(self):
        with mock.patch.object(yt_embed, "_probe", side_effect=[None, False]) as p:
            self.assertIsNone(yt_embed.embeddable(A))
            self.assertIs(yt_embed.embeddable(A), False)
            self.assertIs(yt_embed.embeddable(A), False)       # cached now
            self.assertEqual(p.call_count, 2)

    def test_check_many_keeps_each_answer_and_drops_duplicates(self):
        verdicts = {A: True, B: False, C: None}
        with mock.patch.object(yt_embed, "_probe", side_effect=lambda v: verdicts[v]):
            self.assertEqual(yt_embed.check_many([A, B, C, A, ""]), verdicts)
        self.assertEqual(yt_embed.check_many([]), {})


class FilterTests(unittest.TestCase):
    def setUp(self):
        yt_embed._cache.clear()

    def test_keep_playable_drops_only_blocked(self):
        rows = [_row(A, "one"), _row(B, "two"), _row(C, "three")]
        with mock.patch.object(yt_embed, "check_many", return_value={A: True, B: False, C: None}):
            kept = yt_island._keep_playable(rows)
        self.assertEqual([r["title"] for r in kept], ["one", "three"])      # unknown stays: a failed check never hides a video

    def test_setting_is_read_from_settings_store(self):
        from engine.core import settings_store
        with mock.patch.object(settings_store, "get", return_value=True):
            self.assertTrue(yt_island._only_playable())
        with mock.patch.object(settings_store, "get", return_value=False):
            self.assertFalse(yt_island._only_playable())

    def test_setting_default_is_off(self):
        from engine.core import settings_store
        self.assertIs(settings_store._DEFAULTS["yt_only_embeddable"], False)


class AlternativesTests(unittest.TestCase):
    def setUp(self):
        yt_embed._cache.clear()
        yt_island._last = [_row(A, "blocked one"), _row(B, "blocked too"), _row(C, "works"), _row(D, "unknown")]
        yt_island._last_at = __import__("time").time()
        self.addCleanup(lambda: setattr(yt_island, "_last", []))

    def _ask(self, path, origin=None):
        h = FakeHandler(path, origin)
        verdicts = {A: False, B: False, C: True, D: None}
        with mock.patch.object(yt_embed, "_probe", side_effect=lambda v: verdicts[v]):
            api_yt._send_alternatives(h)
        return h.sent

    def test_returns_playable_results_in_order_without_the_blocked_one(self):
        code, body = self._ask(f"/yt/alternatives?v={A}&tried={A}")
        self.assertEqual(code, 200)
        self.assertEqual([i["id"] for i in body["items"]], [C, D])
        self.assertEqual(body["items"][0]["title"], "works")
        self.assertEqual(body["items"][0]["duration"], "3:10")

    def test_tried_ids_are_left_out(self):
        _, body = self._ask(f"/yt/alternatives?v={B}&tried={A},{B},{C}")
        self.assertEqual([i["id"] for i in body["items"]], [D])

    def test_nothing_shown_means_nothing_to_offer(self):
        yt_island._last = []
        _, body = self._ask(f"/yt/alternatives?v={A}")
        self.assertEqual(body["items"], [])

    def test_a_foreign_web_page_is_refused(self):
        code, body = self._ask(f"/yt/alternatives?v={A}", origin="https://evil.example")
        self.assertEqual((code, body), (403, {"items": []}))

    def test_own_windows_are_allowed(self):
        code, _ = self._ask(f"/yt/alternatives?v={A}", origin=api_yt.own_origins()[0])
        self.assertEqual(code, 200)


if __name__ == "__main__":
    unittest.main()
