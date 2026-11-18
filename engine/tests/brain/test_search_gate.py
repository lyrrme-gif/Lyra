"""The model may answer "[[SEARCH: query]]" when it is unsure: nothing is spoken, the app searches and asks again."""
import unittest

from engine.brain.answer_mode import SearchGate as _SearchGate


class SearchGateTests(unittest.TestCase):
    def run_gate(self, chunks):
        spoken = []
        gate = _SearchGate(spoken.append)
        for c in chunks:
            gate.feed(c)
        gate.flush()
        return gate, "".join(spoken)

    def test_a_normal_reply_flows_through_unchanged(self):
        gate, spoken = self.run_gate(["Paris ", "is the capital ", "of France."])
        self.assertEqual(spoken, "Paris is the capital of France.")
        self.assertEqual(gate.state, "pass")

    def test_a_short_reply_is_not_lost(self):
        _, spoken = self.run_gate(["Yes."])
        self.assertEqual(spoken, "Yes.")

    def test_the_marker_is_swallowed_even_when_split(self):
        gate, spoken = self.run_gate(["[[SE", "ARCH: lakers score", " tonight]]"])
        self.assertEqual(spoken, "")
        self.assertEqual(gate.state, "swallow")
        self.assertIn("lakers score", gate.buf)

    def test_something_that_only_looks_like_the_marker_is_spoken(self):
        _, spoken = self.run_gate(["[[ok, ", "so]] it works"])
        self.assertEqual(spoken, "[[ok, so]] it works")


if __name__ == "__main__":
    unittest.main()
