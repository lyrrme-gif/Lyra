"""Phase 2: history_store (temp files only)."""
import time
import unittest


import engine.voice.history_store as hs  # noqa: E402
from engine.tests.voice.test_dictation_env import isolated  # noqa: E402


class HistoryTests(unittest.TestCase):
    def test_add_search_last_delete(self):
        with isolated():
            a = hs.add("buy milk and eggs", "notepad", "streaming", "en", 2.5)
            b = hs.add("call the dentist", "outlook", "whisper", "en", 1.0)
            self.assertEqual(hs.count(), 2)
            self.assertEqual(hs.last()["text"], "call the dentist")
            self.assertEqual([r["id"] for r in hs.search("milk")], [a])
            self.assertEqual([r["id"] for r in hs.search("OUTLOOK")], [b])       # app names are searchable too
            self.assertEqual(hs.search("milk")[0]["words"], 4)
            self.assertTrue(hs.delete(a))
            self.assertFalse(hs.delete(a))
            self.assertEqual(hs.count(), 1)

    def test_search_treats_percent_and_underscore_literally(self):
        with isolated():
            hs.add("100% sure", "", "", "", 0)
            hs.add("sure thing", "", "", "", 0)
            self.assertEqual(len(hs.search("100%")), 1)
            self.assertEqual(len(hs.search("_")), 0)

    def test_newest_first_and_paging(self):
        with isolated():
            for i in range(5):
                hs.add(f"entry {i}", "", "", "", 0)
            self.assertEqual([r["text"] for r in hs.search("", limit=2)], ["entry 4", "entry 3"])
            self.assertEqual([r["text"] for r in hs.search("", limit=2, offset=2)], ["entry 2", "entry 1"])

    def test_blank_text_is_not_stored(self):
        with isolated():
            self.assertIsNone(hs.add("   ", "", "", "", 0))
            self.assertEqual(hs.count(), 0)

    def test_history_can_be_switched_off(self):
        with isolated({"p2_history_enabled": False}):
            self.assertIsNone(hs.add("secret words here", "", "", "", 0))
            self.assertEqual(hs.count(), 0)

    def test_retention_purges_old_entries_only(self):
        with isolated({"p2_history_retention_days": 7}):
            hs.add("fresh", "", "", "", 0)
            hs.add("stale", "", "", "", 0)
            con = hs._connect()
            con.execute("UPDATE entries SET ts = ? WHERE text = 'stale'", (time.time() - 8 * 86400,))
            con.commit(); con.close()
            self.assertEqual(hs.purge_expired(), 1)
            self.assertEqual([r["text"] for r in hs.search("")], ["fresh"])

    def test_forever_never_purges(self):
        with isolated({"p2_history_retention_days": 0}):
            hs.add("old", "", "", "", 0)
            con = hs._connect()
            con.execute("UPDATE entries SET ts = 1"); con.commit(); con.close()
            self.assertEqual(hs.purge_expired(), 0)
            self.assertEqual(hs.count(), 1)

    def test_clear_erases_everything(self):
        with isolated():
            hs.add("one", "", "", "", 0); hs.add("two", "", "", "", 0)
            self.assertEqual(hs.clear(), 2)
            self.assertEqual(hs.count(), 0)


if __name__ == "__main__":
    unittest.main()
