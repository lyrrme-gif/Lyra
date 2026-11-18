"""The pipeline stage that rewrites "how old is he" and "the planet" (after "did you mean ...?") before any other stage."""
import os
import tempfile
import types
import unittest

os.environ.setdefault("LYRA_DATA_DIR", tempfile.mkdtemp(prefix="lyra-test-"))

from engine.tools_bench import _stubs  # noqa: E402

_stubs.install()
pipeline = _stubs.import_with_stubs("engine.core.command_pipeline")
from engine.brain import answer_mode  # noqa: E402


class StageTests(unittest.TestCase):
    def setUp(self):
        answer_mode.clear_topic()
        answer_mode.clear_ambiguity()

    def turn(self, text):
        return types.SimpleNamespace(command=text)

    def test_the_stage_runs_early(self):
        names = [f.__name__ for f in pipeline._EARLY_STAGES]
        self.assertIn("_stage_topic_followup", names)
        self.assertLess(names.index("_stage_pending_followup"), names.index("_stage_topic_followup"))

    def test_followup_is_rewritten(self):
        answer_mode.set_topic("Tom Holland")
        t = self.turn("how old is he")
        self.assertIsNone(pipeline._stage_topic_followup(t))
        self.assertEqual(t.command, "how old is Tom Holland")

    def test_a_pc_command_is_left_alone(self):
        answer_mode.set_topic("Tom Holland")
        t = self.turn("turn it off")
        pipeline._stage_topic_followup(t)
        self.assertEqual(t.command, "turn it off")

    def test_the_answer_to_did_you_mean(self):
        answer_mode.set_ambiguity("mercury", ["Mercury (planet)", "Mercury (element)"])
        t = self.turn("the planet")
        pipeline._stage_topic_followup(t)
        self.assertEqual(t.command, "tell me about Mercury (planet)")


if __name__ == "__main__":
    unittest.main()
