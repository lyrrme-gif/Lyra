"""Tidy 4 C4: POST /screen/analyze (routes_screen.py).

Regression test for the bug found by Mohamed: the route used `screen_capture.to_png_bytes` but `screen_capture` was
only imported inside the /screen/capture branch, so it raised UnboundLocalError and ALWAYS answered HTTP 500.
The route is driven directly with a fake handler and fake screen / vision modules (no HTTP, no screen, no model).
"""

from __future__ import annotations

import sys
import types
import unittest
from types import SimpleNamespace
from unittest import mock
from urllib.parse import urlparse


class FakeHandler:
    def __init__(self):
        self.sent = []

    def _json(self, code, obj):
        self.sent.append((code, obj))


def _fakes(frame):
    events, activities, vision = [], [], []

    watch = SimpleNamespace(ensure_context_frame=lambda: frame)
    screen_watch = types.ModuleType("engine.features.screen.screen_watch")
    screen_watch.get_watch = lambda: watch

    screen_capture = types.ModuleType("engine.features.screen.screen_capture")
    screen_capture.to_png_bytes = lambda image: b"PNG:" + str(image).encode()

    pkg = types.ModuleType("engine.features.screen")
    pkg.__path__ = []
    pkg.screen_watch, pkg.screen_capture = screen_watch, screen_capture
    features = types.ModuleType("engine.features")
    features.__path__ = []
    features.screen = pkg

    actions = types.ModuleType("engine.actions")
    actions.__path__ = []
    apps = types.ModuleType("engine.actions.apps")
    apps.analyze_image_bytes = lambda data, prompt: (vision.append((data, prompt)) or "a calculator")
    actions.apps = apps

    bridge = types.ModuleType("engine.bridge.ui_bridge")
    bridge.push_activity = lambda *a, **k: activities.append(a)
    bridge._push_event = lambda ev: events.append(ev)

    mods = {
        "engine.features": features, "engine.features.screen": pkg,
        "engine.features.screen.screen_watch": screen_watch, "engine.features.screen.screen_capture": screen_capture,
        "engine.actions": actions, "engine.actions.apps": apps, "engine.bridge.ui_bridge": bridge,
    }
    return mods, events, activities, vision


class ScreenAnalyzeRoute(unittest.TestCase):
    def _post(self, frame, msg):
        from engine.bridge import routes_screen
        mods, events, activities, vision = _fakes(frame)
        h = FakeHandler()
        with mock.patch.dict(sys.modules, mods):
            handled = routes_screen.post(h, urlparse("/screen/analyze"), msg, 0)
        return handled, h.sent, events, activities, vision

    def test_analyze_answers_200_with_the_vision_answer(self):
        handled, sent, events, activities, vision = self._post(SimpleNamespace(image="IMG"), {"prompt": "what is this"})
        self.assertTrue(handled)
        self.assertEqual(sent, [(200, {"ok": True, "answer": "a calculator"})])      # was always (500, UnboundLocalError)
        self.assertEqual(vision, [(b"PNG:IMG", "what is this")])                     # the frame went through screen_capture
        self.assertEqual(events[0]["type"], "screen_result")
        self.assertEqual(events[0]["answer"], "a calculator")
        self.assertEqual(activities[0][0], "screen_vision")

    def test_analyze_without_a_frame_is_a_clean_500(self):
        handled, sent, events, _a, vision = self._post(None, {})
        self.assertTrue(handled)
        self.assertEqual(sent[0][0], 500)
        self.assertIn("Could not capture the screen", sent[0][1]["error"])
        self.assertEqual((events, vision), ([], []))

    def test_unrelated_paths_are_left_alone(self):
        from engine.bridge import routes_screen
        h = FakeHandler()
        self.assertFalse(routes_screen.post(h, urlparse("/clipboard/copy"), {}, 0))
        self.assertFalse(routes_screen.get(h, urlparse("/record/list")))
        self.assertEqual(h.sent, [])


if __name__ == "__main__":
    unittest.main()
