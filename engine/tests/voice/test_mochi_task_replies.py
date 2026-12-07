"""Only short "done" replies are Mochi sounds + a subtitle; every answer, explanation and offer stays spoken.
Confirmations are never spoken at all: they are island cards, and their "Waiting for your OK." reply is a quiet Mochi question."""
import unittest
from unittest import mock


import engine.voice.mochi_sounds as ms  # noqa: E402


class TaskReplies(unittest.TestCase):
    def setUp(self):
        self.p = mock.patch.object(ms, "mode", return_value="mochi")
        self.p.start()
        ms._info.clear()
        ms._recent.clear()

    def tearDown(self):
        self.p.stop()

    def test_stock_acknowledgements_keep_their_kinds(self):
        self.assertEqual(ms.plan("Opening Spotify, sir.")["kind"], "opened")
        self.assertEqual(ms.plan("Done.")["kind"], "done")

    def test_only_the_done_kind_of_reply_is_a_sound(self):
        # CHANGED on purpose (the owner's rule): a longer task result used to be a silent "info" Mochi sound; now it is spoken.
        text = "Timer set for 5 minutes. I'll tell you when it ends."
        self.assertIsNone(ms.plan(text))
        self.assertFalse(ms.silences(text))
        p = ms.plan("Timer set for 5 minutes.")
        # CHANGED on purpose (user 2026-12-01): an "it was added / set" confirmation is a QUIET one: the island's pill is
        # the whole feedback, so it is silent AND has no Mochi sound / subtitle (see test_quiet_confirm.py).
        self.assertEqual((p["kind"], p["silent"]), ("quiet", True))

    def test_answers_are_never_swallowed(self):
        for answer in (
            "According to en.wikipedia.org: Thomas Stanley Holland (born 1 June 1996) is a British actor.",
            "Tom Holland is 30 years old.",
            "His most recent releases are the 2026 films Spider-Man: Brand New Day and The Odyssey.",
            "Tom Holland. Thomas Stanley Holland is a British actor.",
            "Paris is the capital of France.",
            "I found 3 results for cats.",
        ):
            self.assertIsNone(ms.plan(answer), answer)
            self.assertFalse(ms.silences(answer), answer)

    def test_an_answer_that_says_it_found_nothing_is_spoken_not_an_error_sound(self):
        text = "I couldn't find a reliable answer to that online, so I won't guess."
        ms.mark_info(text)
        self.assertIsNone(ms.plan(text))
        self.assertFalse(ms.silences(text))

    def test_a_failed_task_is_still_an_error_sound_even_in_two_sentences(self):
        p = ms.plan("I couldn't find that file. Try another name.")
        self.assertEqual((p["kind"], p["subtitle"]), ("error", "I couldn't find that file"))

    def test_failures_are_errors(self):
        self.assertEqual(ms.plan("I couldn't find that file. Try another name.")["kind"], "error")

    def test_offers_and_questions_are_still_spoken(self):
        self.assertIsNone(ms.plan("Do you want me to delete it?"))
        self.assertIsNone(ms.plan("Which of the three files did you mean, the quarterly report or the invoice or the meeting notes from Tuesday?"))

    def test_long_or_multiline_text_is_still_spoken(self):
        self.assertIsNone(ms.plan("x" * 300))
        self.assertIsNone(ms.plan("line one\nline two"))

    def test_real_answers_are_spoken_unless_they_are_a_stock_acknowledgement(self):
        ms.mark_info("Paris is the capital of France.")
        self.assertIsNone(ms.plan("Paris is the capital of France."))
        self.assertFalse(ms.silences("Paris is the capital of France."))
        ms.mark_info("You're welcome, sir.")
        self.assertEqual(ms.plan("You're welcome, sir.")["kind"], "happy")

    def test_the_waiting_reply_is_a_quiet_question_in_every_mode(self):
        # The island card (Allow / Always allow / Deny) is the question: "Waiting for your OK." is never spoken, not even in "speak".
        for m in ("speak", "mochi", "both"):
            with mock.patch.object(ms, "mode", return_value=m):
                p = ms.plan(ms.WAITING_REPLY)
                self.assertEqual((p["kind"], p["silent"], p["subtitle"]), ("question", True, "Waiting for your OK"), m)
                self.assertTrue(ms.silences(ms.WAITING_REPLY), m)

    def test_lock_and_dark_mode_replies_are_silent_done_sounds(self):
        # "lock my pc" -> "Locking the screen." and "set dark mode" -> "Dark mode is on." are plain done-commands: no voice.
        for reply in ("Locking the screen.", "Dark mode is on.", "Light mode is on."):
            p = ms.plan(reply)
            self.assertEqual((p["kind"], p["silent"]), ("done", True), reply)
            self.assertTrue(ms.silences(reply), reply)

    def test_dark_mode_that_windows_refused_stays_spoken(self):
        # The fallback tells the person something went only half way, so it is not a silent "done".
        text = "Dark mode is on for Lyra (Windows wouldn't switch)."
        self.assertIsNone(ms.plan(text))
        self.assertFalse(ms.silences(text))

    def test_speak_mode_never_silences(self):
        with mock.patch.object(ms, "mode", return_value="speak"):
            self.assertIsNone(ms.plan("Volume is at 40%."))
            self.assertFalse(ms.silences("Volume is at 40%."))

    def test_speech_follows_the_decision_made_for_the_chat_line(self):
        ms.plan("Volume is at 40%.")
        self.assertTrue(ms.silences("Volume is at 40%."))
        with mock.patch.object(ms, "mode", return_value="both"):       # the setting changed in between
            self.assertFalse(ms.silences("Volume is at 40%."))


if __name__ == "__main__":
    unittest.main()
