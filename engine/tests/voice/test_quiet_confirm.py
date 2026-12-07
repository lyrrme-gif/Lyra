"""Quiet confirmations: "Added tea to your to-do list." / "Timer set for 5 minutes." is NEVER spoken, has no subtitle and no
Mochi sound. The island's small pill (tab_sync.open_for -> push_added) is the only feedback. Only in mode "mochi"."""
import unittest
from unittest import mock

import engine.voice.mochi_sounds as ms  # noqa: E402


class IsQuiet(unittest.TestCase):
    def test_added_and_set_replies_are_quiet(self):
        for text in (
            "Added tea to your to-do list.",
            "Timer set for 5 minutes.",
            "Reminder set for 3 PM.",
            "Alarm set for 7 AM.",
            "Stopwatch started.",
            "Focus session started.",
            "Added dentist to your calendar, tomorrow at 9:00.",
            "Okay, I'll remind you in 10 minutes.",
        ):
            self.assertTrue(ms.is_quiet(text), text)

    def test_everything_else_is_not_quiet(self):
        for text in (
            "",
            "Done.",
            "Opening Spotify, sir.",
            "Okay, I'll be quiet.",
            "I couldn't add that.",
            "Paris is the capital of France.",
            "Added tea to your shopping list.",
            "Timer set for 5 minutes. I'll tell you when it ends.",     # a second sentence is information: it stays spoken
        ):
            self.assertFalse(ms.is_quiet(text), text)


class QuietPlan(unittest.TestCase):
    def setUp(self):
        ms._info.clear()
        ms._recent.clear()

    def _mode(self, value):
        p = mock.patch.object(ms, "mode", return_value=value)
        p.start()
        self.addCleanup(p.stop)

    def test_mochi_mode_is_silent_with_no_sound_and_no_subtitle(self):
        self._mode("mochi")
        p = ms.plan("Added tea to your to-do list.")
        self.assertEqual(p["kind"], "quiet")
        self.assertTrue(p["silent"])
        self.assertEqual((p["subtitle"], p["emote"], p["ms"]), ("", "", 0))
        self.assertTrue(ms.silences("Added tea to your to-do list."))

    def test_speak_mode_is_not_quiet(self):
        self._mode("speak")
        self.assertIsNone(ms.plan("Added tea to your to-do list."))
        self.assertFalse(ms.silences("Added tea to your to-do list."))

    def test_both_mode_is_not_quiet(self):
        self._mode("both")
        p = ms.plan("Added tea to your to-do list.")
        self.assertTrue(p is None or p["kind"] != "quiet")
        self.assertFalse(ms.silences("Added tea to your to-do list."))

    def test_a_failed_add_is_still_an_error_sound(self):
        self._mode("mochi")
        self.assertEqual(ms.plan("I couldn't add that.")["kind"], "error")

    def test_the_approval_card_wait_is_unchanged(self):
        self._mode("speak")
        self.assertEqual(ms.plan(ms.WAITING_REPLY)["kind"], "question")
        self.assertTrue(ms.silences(ms.WAITING_REPLY))


if __name__ == "__main__":
    unittest.main()
