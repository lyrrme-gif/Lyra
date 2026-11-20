"""The mic in the island's own chat bar: dictation for the island (target "island"). The words come back as an event;
nothing is pasted anywhere and the island shows no dictation pill, no toast and no "listening" state (that would close the chat)."""
import unittest

from engine.tests.voice.test_dictation_pipeline import Rig, session
from engine.voice import dictation


class IslandTargetTests(unittest.TestCase):
    def setUp(self):
        self.results = []
        self._saved = (dictation._island_result, dictation._why_not, dictation._Session.run, dictation._session, dictation._live)
        dictation._island_result = self.results.append
        self.live = []
        dictation._live = lambda text, final=False: self.live.append(text)

    def tearDown(self):
        dictation._island_result, dictation._why_not, dictation._Session.run, dictation._session, dictation._live = self._saved

    def test_the_text_goes_back_to_the_chat_box_and_is_never_pasted(self):
        with Rig() as rig:
            sess = session(words=("hello world",))
            sess.to_island = True
            sess._finish_paste(1.0)
            self.assertEqual(rig.pasted, [])
        self.assertEqual(len(self.results), 1)
        self.assertTrue(self.results[0].lower().startswith("hello world"))

    def test_the_island_shows_nothing_while_it_happens(self):
        with Rig() as rig:
            sess = session(words=("hello world",))
            sess.to_island = True
            sess._pill("listening")
            sess._pill("processing")
            sess._note("Dictation pasted", "success", 1600)
            sess._show_live("hello", final=False)
            sess._finish_paste(1.0)
            self.assertEqual((rig.pills, rig.notes, self.live), ([], [], []))

    def test_a_normal_dictation_still_shows_its_pill_and_toast(self):
        with Rig() as rig:
            sess = session(words=("hello world",))
            sess._pill("processing")
            sess._finish_paste(1.0)
            self.assertIn("processing", rig.pills)
            self.assertTrue(rig.pasted)
            self.assertEqual(self.results, [])

    def test_nothing_heard_just_ends_quietly(self):
        with Rig() as rig:
            sess = session(words=())
            sess.to_island = True
            sess._finish_paste(1.0)
            self.assertEqual((rig.notes, rig.pasted), ([], []))
        self.assertEqual(self.results, [""])

    def test_start_for_the_island_makes_an_island_session_without_a_toast(self):
        with Rig() as rig:
            dictation._why_not = lambda: ""
            dictation._Session.run = lambda self: None
            self.assertTrue(dictation.start("island"))
            self.assertTrue(dictation._session.to_island)
            self.assertEqual(dictation.last_problem(), "")
            dictation._session = None
            dictation._why_not = lambda: "Dictation model is still loading"
            self.assertFalse(dictation.start("island"))
            self.assertEqual(dictation.last_problem(), "Dictation model is still loading")
            self.assertEqual(rig.notes, [])                     # the chat bar says it itself; no toast on the island
            self.assertFalse(dictation.start("window"))
            self.assertEqual(len(rig.notes), 1)


if __name__ == "__main__":
    unittest.main()
