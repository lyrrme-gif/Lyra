"""The word-by-word lyric race (lyrics_race.py), the extra sources' parsers (lyrics_sources.py) and the new lookup flow.
No network: every source here is a fake that answers after a chosen delay."""
import threading
import time
import unittest

from engine.features.music import lyrics, lyrics_race, lyrics_sources as src


def hit(name, n=4):
    lines = [{"t": 1000 * (i + 1), "text": f"line {i}", "words": [{"t": 1000 * (i + 1), "d": 400, "text": f"line {i}"}]} for i in range(n)]
    return {"found": True, "instrumental": False, "synced": lines, "plain": "", "word_timed": True, "source": name}


def fake(name, delay, result=None, boom=False):
    def fn(title, artist, duration, stop):
        end = time.monotonic() + delay
        while time.monotonic() < end:
            if stop.is_set():
                return {"found": False}
            time.sleep(0.01)
        if boom:
            raise OSError("down")
        return result if result is not None else {"found": False}
    return fn


class RaceTests(unittest.TestCase):
    def setUp(self):
        lyrics_race.reset_health()

    def test_fastest_good_answer_wins_and_losers_are_stopped(self):
        stopped = threading.Event()

        def slow(title, artist, duration, stop):
            stop.wait(2)
            if stop.is_set():
                stopped.set()
            return hit("slow")
        t0 = time.monotonic()
        r = lyrics_race.race([("slow", slow), ("quick", fake("quick", 0.05, hit("quick")))], "t", "a", 200, lambda r: True)
        self.assertEqual(r["source"], "quick")
        self.assertLess(time.monotonic() - t0, 1.0)
        self.assertTrue(stopped.wait(1.0), "the losing source was told to stop")

    def test_wrong_version_does_not_end_the_race(self):
        r = lyrics_race.race([("remix", fake("remix", 0.02, hit("remix"))), ("good", fake("good", 0.15, hit("good")))],
                             "t", "a", 200, lambda r: r["source"] == "good")
        self.assertEqual(r["source"], "good")

    def test_misses_and_outages_end_with_none(self):
        r = lyrics_race.race([("a", fake("a", 0.01)), ("b", fake("b", 0.01, boom=True))], "t", "a", 200, lambda r: True)
        self.assertIsNone(r)

    def test_circuit_breaker_pauses_a_dead_source(self):
        dead = fake("dead", 0.0, boom=True)
        for _ in range(3):
            lyrics_race.race([("dead", dead)], "t", "a", 200, lambda r: True)
        calls = []
        lyrics_race.race([("dead", lambda *a: calls.append(1) or {"found": False})], "t", "a", 200, lambda r: True)
        self.assertEqual(calls, [], "a source that failed three times in a row is skipped")

    def test_deadline(self):
        t0 = time.monotonic()
        r = lyrics_race.race([("slow", fake("slow", 3.0, hit("slow")))], "t", "a", 200, lambda r: True, deadline_s=0.4)
        self.assertIsNone(r)
        self.assertLess(time.monotonic() - t0, 1.5)


class ParserTests(unittest.TestCase):
    def test_krc_round_trip_and_words(self):
        text = "[id:$00]\n[ti:Song]\n[1000,2000]<0,500,0>Hel<500,500,0>lo <1000,1000,0>world\n[4000,1000]<0,1000,0>again\n[0,500]<0,500,0>作词 : someone"
        lines = src.parse_krc(src.decode_krc(src.encode_krc(text)))
        self.assertEqual([l["text"] for l in lines], ["Hello world", "again"])        # credit line dropped
        self.assertEqual(lines[0]["words"][1], {"t": 1500, "d": 500, "text": "lo "})   # offsets become absolute
        self.assertEqual(lines[1]["t"], 4000)

    def test_krc_garbage_never_raises(self):
        self.assertEqual(src.parse_krc("not krc at all\n[x]"), [])

    def test_richsync(self):
        body = '[{"ts":1.0,"te":3.0,"l":[{"c":"Hel","o":0},{"c":"lo","o":0.5},{"c":" ","o":0.9},{"c":"you","o":1.2}],"x":"Hello you"}]'
        lines = src.parse_richsync(body)
        self.assertEqual(lines[0]["text"], "Hello you")
        w = lines[0]["words"]
        self.assertEqual([x["t"] for x in w], [1000, 1500, 2200])
        self.assertEqual(w[1]["text"], "lo ")                    # the space piece is glued to the word before it
        self.assertEqual(w[2]["d"], 800)                          # last word runs to the line's end
        self.assertEqual(src.parse_richsync("{bad json"), [])

    def test_same_song_matching(self):
        self.assertTrue(src._same_song("One Kiss", "Calvin Harris, Dua Lipa", "Calvin Harris - One Kiss", ""))
        self.assertFalse(src._same_song("One Kiss", "Calvin Harris", "Totally Different", "Someone"))


class LookupFlowTests(unittest.TestCase):
    def setUp(self):
        lyrics_race.reset_health()
        lyrics._cache.clear()
        lyrics._words_late.clear()
        self._saved = (lyrics.WORD_PROVIDERS, lyrics._lrclib_lookup, lyrics._netease_lookup)

    def tearDown(self):
        lyrics.WORD_PROVIDERS, lyrics._lrclib_lookup, lyrics._netease_lookup = self._saved

    def synced(self, n=4):
        return {"found": True, "instrumental": False, "plain": "", "synced": [{"t": 1000 * (i + 1), "text": f"line {i}"} for i in range(n)]}

    def test_line_by_line_is_instant_and_words_arrive_later(self):
        lyrics._lrclib_lookup = lambda *a: self.synced()
        lyrics.WORD_PROVIDERS = [("slow", fake("slow", 1.5, hit("slow")))]
        t0 = time.monotonic()
        r = lyrics.lookup("S", "A", "", 200)
        self.assertLess(time.monotonic() - t0, 1.4)                  # did not wait for the slow word source
        self.assertTrue(r.get("words_pending"))
        self.assertFalse(r["synced"][0].get("words"))
        time.sleep(1.8)
        r2 = lyrics.lookup("S", "A", "", 200)                         # the player asks again: the word-timed version is there
        self.assertTrue(r2["synced"][0].get("words"))
        self.assertFalse(r2.get("words_pending"))

    def test_first_matching_word_source_wins(self):
        lyrics._lrclib_lookup = lambda *a: self.synced()
        other = hit("other"); other["synced"] = [dict(l, text="completely different text " + str(i)) for i, l in enumerate(other["synced"])]
        lyrics.WORD_PROVIDERS = [("remix", fake("remix", 0.01, other)), ("good", fake("good", 0.2, hit("good")))]
        r = lyrics.lookup("S", "A", "", 200)
        r = lyrics.lookup("S", "A", "", 200) if r.get("words_pending") else r
        self.assertEqual(r.get("source"), "good")

    def test_netease_joins_when_lrclib_is_slow(self):
        def slow_lrclib(*a):
            time.sleep(3)
            return {"found": False}
        lyrics._lrclib_lookup = slow_lrclib
        lyrics._netease_lookup = lambda *a, **k: self.synced()
        lyrics.WORD_PROVIDERS = []
        t0 = time.monotonic()
        r = lyrics.lookup("S2", "A2", "", 200)
        self.assertLess(time.monotonic() - t0, 2.8)                   # answered by NetEase after the head start, not LRCLIB
        self.assertTrue(r["found"] and r["synced"])

    def test_outage_is_reported_and_not_cached(self):
        def down(*a, **k):
            raise OSError("down")
        lyrics._lrclib_lookup = down
        lyrics._netease_lookup = down
        lyrics.WORD_PROVIDERS = []
        r = lyrics.lookup("S3", "A3", "", 200)
        self.assertFalse(r["found"])
        self.assertIn("error", r)
        self.assertEqual(len(lyrics._cache), 0)

    def test_word_timing_replaces_missing_line_lyrics(self):
        lyrics._lrclib_lookup = lambda *a: {"found": False}
        lyrics._netease_lookup = lambda *a, **k: {"found": False}
        lyrics.WORD_PROVIDERS = [("only", fake("only", 0.05, hit("only")))]
        r = lyrics.lookup("S4", "A4", "", 200)
        r = lyrics.lookup("S4", "A4", "", 200) if r.get("words_pending") or not r.get("found") else r
        self.assertTrue(r.get("found"))


if __name__ == "__main__":
    unittest.main()
