"""The Stats tab has no button anywhere: it opens ONLY when the user asks Lyra about the PC (tab_sync.view_for -> 'stats')."""
import unittest

from engine.features import tab_sync  # noqa: E402


class StatsOpensOnPcQuestions(unittest.TestCase):
    def test_pc_questions_open_stats(self):
        for q in (
            "what's the pc stats",
            "whats the pc stats",
            "hey lyra, show me my computer stats",
            "why is the pc slow",
            "why is my pc so slow",
            "why is my laptop laggy",
            "how is my pc doing",
            "how much cpu am i using",
            "how much disk space do i have",
            "what's the system performance",
        ):
            self.assertEqual(tab_sync.view_for(q), "stats", q)

    def test_other_questions_do_not(self):
        for q, want in (
            ("what's the weather", "weather"),
            ("whats on my todo list", "todo"),
            ("tell me a joke", None),
            ("open spotify", None),
            ("what is the capital of france", None),
        ):
            self.assertEqual(tab_sync.view_for(q), want, q)


if __name__ == "__main__":
    unittest.main()
