"""The web-search stage says a real answer: it is marked as an answer, so Mochi sounds never swallow it."""
import os
import tempfile
import types
import unittest

os.environ.setdefault("LYRA_DATA_DIR", tempfile.mkdtemp(prefix="lyra-test-"))

from engine.tools_bench import _stubs  # noqa: E402

_stubs.install()
pipeline = _stubs.import_with_stubs("engine.core.command_pipeline")
from engine.features.web import web_island  # noqa: E402


class WebStageTests(unittest.TestCase):
    def setUp(self):
        self.marked, self.said = [], []
        self.saved = (pipeline._mark_info, web_island.show)
        pipeline._mark_info = self.marked.append

    def tearDown(self):
        pipeline._mark_info, web_island.show = self.saved

    def turn(self, text):
        t = types.SimpleNamespace(command=text)
        t.say = lambda reply, **kw: self.said.append(reply) or reply
        return t

    def test_the_answer_is_marked_then_said(self):
        web_island.show = lambda q, max_results=4: "Tom Holland. Thomas Stanley Holland is a British actor."
        out = pipeline._stage_web_search(self.turn("who is tom holland"))
        self.assertEqual(out, "Tom Holland. Thomas Stanley Holland is a British actor.")
        self.assertEqual(self.marked, [out])

    def test_no_results_is_marked_too(self):
        web_island.show = lambda q, max_results=4: ""
        out = pipeline._stage_web_search(self.turn("search google for zzzz"))
        self.assertEqual(out, "I couldn't find any results for zzzz.")
        self.assertEqual(self.marked, [out])

    def test_other_commands_are_left_alone(self):
        web_island.show = lambda q, max_results=4: self.fail("must not search")
        self.assertIsNone(pipeline._stage_web_search(self.turn("what is playing right now")))
        self.assertEqual(self.marked, [])


if __name__ == "__main__":
    unittest.main()
