"""Lyrics saved on disk: a song is only searched for once."""
import threading
import time

from engine.features.music import lyrics, lyrics_store

LINES = [{"t": 1000 + i * 4000, "text": f"line {i}"} for i in range(6)]
SYNCED = {"found": True, "instrumental": False, "plain": "", "synced": LINES}
TIMED = {"found": True, "instrumental": False, "plain": "", "word_timed": True, "source": "apple",
         "synced": [dict(l, words=[{"t": l["t"], "d": 500, "text": l["text"]}]) for l in LINES]}


def _on(monkeypatch, tmp_path):
    monkeypatch.setenv("LYRA_LYRICS_CACHE", "1")
    monkeypatch.setattr(lyrics_store, "_dir", lambda: tmp_path)
    lyrics._cache.clear(); lyrics._words_late.clear()


def test_round_trip_ignores_case_spacing_and_small_length_differences(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    assert lyrics_store.put("Blinding Lights", "The Weeknd", 200, SYNCED)
    assert lyrics_store.get("  blinding   LIGHTS ", "the weeknd", 202) == SYNCED       # same song, 2 s apart
    assert lyrics_store.get("Blinding Lights", "The Weeknd", 0) == SYNCED              # length unknown: still the song
    assert lyrics_store.get("Blinding Lights", "The Weeknd", 230) is None              # another version (30 s longer)
    assert lyrics_store.get("Blinding Lights", "Someone Else", 200) is None


def test_answers_that_are_not_final_are_not_saved(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    assert not lyrics_store.put("A", "B", 100, dict(SYNCED, words_pending=True))
    assert not lyrics_store.put("A", "B", 100, {"found": False, "error": "HTTP 503"})
    assert not list(tmp_path.glob("*.json"))


def test_expiry(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_store.put("Timed", "X", 100, TIMED)
    lyrics_store.put("Lines", "X", 100, SYNCED)
    lyrics_store.put("Missing", "X", 100, {"found": False})
    now = time.time()
    monkeypatch.setattr(lyrics_store.time, "time", lambda: now + 13 * 3600)             # 13 hours later
    assert lyrics_store.get("Timed", "X", 100) and lyrics_store.get("Lines", "X", 100)
    assert lyrics_store.get("Missing", "X", 100) is None                                # "not found" is searched again
    monkeypatch.setattr(lyrics_store.time, "time", lambda: now + 15 * 24 * 3600)        # 15 days later
    assert lyrics_store.get("Timed", "X", 100)                                          # word timing is kept for good
    assert lyrics_store.get("Lines", "X", 100) is None


def test_broken_file_is_a_miss_not_an_error(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_store.put("A", "B", 100, SYNCED)
    (next(tmp_path.glob("*.json"))).write_text("{not json", encoding="utf-8")
    assert lyrics_store.get("A", "B", 100) is None


def test_cache_can_be_switched_off(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    monkeypatch.setenv("LYRA_LYRICS_CACHE", "0")
    assert not lyrics_store.put("A", "B", 100, SYNCED) and lyrics_store.get("A", "B", 100) is None


def test_prune_keeps_the_newest_files(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    monkeypatch.setattr(lyrics_store, "MAX_FILES", 5)
    for i in range(9):
        lyrics_store.put(f"Song {i}", "X", 100, SYNCED)
        time.sleep(0.01)
    lyrics_store._prune()
    assert len(list(tmp_path.glob("*.json"))) == 5
    assert lyrics_store.get("Song 8", "X", 100) and lyrics_store.get("Song 0", "X", 100) is None


def test_second_play_needs_no_search_even_after_a_restart(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    calls = []
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: calls.append(1) or SYNCED)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [])
    first = lyrics.lookup("Song", "Artist", "Album", 200)
    assert first["found"] and len(calls) == 1
    lyrics._cache.clear()                                                 # "Lyra restarted": memory is empty again
    again = lyrics.lookup("Song", "Artist", "Album", 200)
    assert again == first and len(calls) == 1                             # answered from the disk, no search
    assert lyrics.lookup("Song", "Artist", "Another Album", 201) == first and len(calls) == 1


def test_an_outage_is_not_saved(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    def boom(*a):
        raise OSError("network down")
    monkeypatch.setattr(lyrics, "_lrclib_lookup", boom)
    monkeypatch.setattr(lyrics, "_netease_lookup", boom)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [])
    r = lyrics.lookup("Song", "Artist", "", 200)
    assert not r["found"] and r.get("error")
    assert not list(tmp_path.glob("*.json"))


def test_word_timing_that_finishes_late_is_saved_without_a_second_ask(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    gate = threading.Event()

    def slow_apple(title, artist, duration):
        gate.wait(5)
        return TIMED
    monkeypatch.setattr(lyrics, "_apple_word_lookup", slow_apple)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: lyrics._apple_word_lookup(t, a, d))])
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: SYNCED)
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 0.05)
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first.get("words_pending")
    assert not list(tmp_path.glob("*.json"))                              # a half answer is not saved
    gate.set()
    for _ in range(200):                                                  # nobody asks again; the search ends by itself
        if list(tmp_path.glob("*.json")):
            break
        time.sleep(0.02)
    saved = lyrics_store.get("Song", "Artist", 200)
    assert saved and saved["word_timed"] and "words" in saved["synced"][0]
    lyrics._cache.clear()
    assert lyrics.lookup("Song", "Artist", "", 200)["word_timed"]         # next session: word by word, instantly


# ── a slow / failed word search must never lock a song out, and a found answer is always saved ─────────────────────────────
import json

from engine.features.music import lyrics_race


def _saved_ttl(tmp_path):
    files = list(tmp_path.glob("*.json"))
    assert len(files) == 1, files
    return json.loads(files[0].read_text(encoding="utf-8"))["ttl"]


def _wait_for_file(tmp_path, seconds=6.0):
    end = time.time() + seconds
    while time.time() < end and not list(tmp_path.glob("*.json")):
        time.sleep(0.02)


def test_race_reports_how_it_ended():
    lyrics_race.reset_health()
    def boom(t, a, d, stop):
        raise OSError("unreachable")
    o = {}
    assert lyrics_race.race([("a", boom)], "t", "a", 100, lambda r: True, deadline_s=1, outcome=o) is None
    assert o == {"timed_out": False, "errors": 1, "paused": False}
    lyrics_race.reset_health()
    o = {}
    assert lyrics_race.race([("b", lambda t, a, d, stop: (stop.wait(2) or {"found": False}))], "t", "a", 100, lambda r: True,
                            deadline_s=0.3, outcome=o) is None
    assert o["timed_out"] is True and o["errors"] == 0
    lyrics_race.reset_health()
    o = {}
    assert lyrics_race.race([("c", lambda t, a, d, stop: {"found": False})], "t", "a", 100, lambda r: True, deadline_s=1, outcome=o) is None
    assert o == {"timed_out": False, "errors": 0, "paused": False}                      # everyone answered: a final "no"


def test_lines_saved_after_a_word_search_that_ran_out_of_time_are_only_kept_briefly(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    monkeypatch.setattr(lyrics, "_WORDS_DEADLINE", 0.3)
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 0.05)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("slow", lambda t, a, d, stop: (stop.wait(3) or {"found": False}))])
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: SYNCED)
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first.get("words_pending")
    _wait_for_file(tmp_path)
    assert _saved_ttl(tmp_path) == lyrics_store.TTL_RETRY                              # 30 minutes, NOT two weeks


def test_a_final_no_from_every_source_is_kept_for_two_weeks(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 2.0)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("quick", lambda t, a, d, stop: {"found": False})])
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: SYNCED)
    r = lyrics.lookup("Song", "Artist", "", 200)
    assert r["found"] and not r.get("words_pending")
    assert _saved_ttl(tmp_path) == 14 * 24 * 3600


def test_too_many_word_searches_at_once_are_skipped_and_looked_at_again_soon(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    called = []
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("x", lambda t, a, d, stop: called.append(1) or {"found": False})])
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: SYNCED)
    taken = 0
    while lyrics._word_slots.acquire(blocking=False):                                   # use up every slot
        taken += 1
    try:
        r = lyrics.lookup("Song", "Artist", "", 200)
    finally:
        for _ in range(taken):
            lyrics._word_slots.release()
    assert r["found"] and not called                                                    # lines only, no word search started
    assert _saved_ttl(tmp_path) == lyrics_store.TTL_RETRY


def test_the_player_asks_for_as_long_as_the_search_can_run():
    assert lyrics._WORDS_DEADLINE == float("inf")                                       # patient: slow proxies get all the time they need


# ── lines only on the disk: show them at once, look for word timing, and when it is found the saved lyrics become word by word ──
def _wait(cond, seconds=6.0):
    end = time.time() + seconds
    while time.time() < end and not cond():
        time.sleep(0.02)
    return cond()


def _record(tmp_path):
    files = list(tmp_path.glob("*.json"))
    assert len(files) == 1, files
    return json.loads(files[0].read_text(encoding="utf-8"))


def _pending(key):
    return bool((lyrics._cache.get(key) or {}).get("words_pending"))


KEY = ("song", "artist", "", 200)


def _lines_saved_a_while_ago(monkeypatch, tmp_path, providers):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", providers)
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: (_ for _ in ()).throw(AssertionError("no line search: the lines are on the disk")))
    assert lyrics_store.put("Song", "Artist", 200, SYNCED, words_checked=time.time() - 7 * 3600)      # last looked for words 7 h ago


def test_saved_lines_are_shown_at_once_and_become_word_by_word_when_found(monkeypatch, tmp_path):
    gate, called = threading.Event(), []

    def apple(t, a, d, stop):
        called.append(1)
        gate.wait(5)
        return TIMED
    _lines_saved_a_while_ago(monkeypatch, tmp_path, [("apple", apple)])
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first["found"] and first["synced"] == LINES and first.get("words_pending")            # the lines, now; words are being looked for
    assert not first.get("word_timed")
    gate.set()
    assert _wait(lambda: not _pending(KEY))
    assert _wait(lambda: _record(tmp_path)["result"].get("word_timed"))                          # the saved lyrics are now word by word
    assert _record(tmp_path)["ttl"] == 0                                                         # ... for good
    again = lyrics.lookup("Song", "Artist", "", 200)                                             # the player asks again: it gets the words
    assert again["word_timed"] and not again.get("words_pending")
    lyrics._cache.clear()
    assert lyrics.lookup("Song", "Artist", "", 200)["word_timed"] and len(called) == 1           # next session: instantly, no search


def test_saved_word_timing_is_the_one_that_plays_and_is_never_searched_again(monkeypatch, tmp_path):
    called = []
    _on(monkeypatch, tmp_path)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("x", lambda t, a, d, stop: called.append(1) or TIMED)])
    assert lyrics_store.put("Song", "Artist", 200, TIMED)
    r = lyrics.lookup("Song", "Artist", "", 200)
    assert r["word_timed"] and not r.get("words_pending") and not called


def test_a_lines_only_save_never_replaces_saved_word_timing(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    assert lyrics_store.put("Song", "Artist", 200, TIMED)
    assert not lyrics_store.put("Song", "Artist", 200, SYNCED)
    assert not lyrics_store.put("Song", "Artist", 201, {"found": False})
    assert lyrics_store.get("Song", "Artist", 200)["word_timed"]


def test_lines_checked_for_words_a_short_while_ago_are_not_searched_again(monkeypatch, tmp_path):
    called = []
    _lines_saved_a_while_ago(monkeypatch, tmp_path, [("x", lambda t, a, d, stop: called.append(1) or TIMED)])
    assert lyrics_store.put("Song", "Artist", 200, SYNCED, words_checked=time.time() - 60)       # looked for words a minute ago
    r = lyrics.lookup("Song", "Artist", "", 200)
    assert r["found"] and not r.get("words_pending") and not called


def test_a_search_that_really_finds_no_words_keeps_the_lines_and_rests(monkeypatch, tmp_path):
    called = []
    _lines_saved_a_while_ago(monkeypatch, tmp_path, [("x", lambda t, a, d, stop: called.append(1) or {"found": False})])
    before = _record(tmp_path)
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first.get("words_pending") and first["synced"] == LINES
    assert _wait(lambda: not _pending(KEY))
    assert _wait(lambda: _record(tmp_path).get("words_checked", 0) > before.get("words_checked", 0))
    rec = _record(tmp_path)
    assert rec["result"] == SYNCED and rec["ttl"] == before["ttl"] and rec["saved"] == before["saved"]    # same lyrics, same expiry
    lyrics._cache.clear()
    r = lyrics.lookup("Song", "Artist", "", 200)
    assert r["found"] and not r.get("words_pending") and len(called) == 1                         # rests: not asked again now


def test_a_word_search_that_could_not_finish_is_tried_again_on_the_next_play(monkeypatch, tmp_path):
    called = []

    def down(t, a, d, stop):
        called.append(1)
        raise OSError("unreachable")
    _lines_saved_a_while_ago(monkeypatch, tmp_path, [("x", down)])
    before = _record(tmp_path).get("words_checked", 0)
    lyrics.lookup("Song", "Artist", "", 200)
    assert _wait(lambda: not _pending(KEY))
    time.sleep(0.1)
    assert _record(tmp_path).get("words_checked", 0) == before                                   # not marked: the sources never answered
    lyrics._cache.clear()
    lyrics_race.reset_health()
    lyrics.lookup("Song", "Artist", "", 200)
    assert _wait(lambda: len(called) == 2)                                                       # looked for again


def test_no_free_search_slot_just_shows_the_saved_lines(monkeypatch, tmp_path):
    called = []
    _lines_saved_a_while_ago(monkeypatch, tmp_path, [("x", lambda t, a, d, stop: called.append(1) or TIMED)])
    taken = 0
    while lyrics._word_slots.acquire(blocking=False):
        taken += 1
    try:
        r = lyrics.lookup("Song", "Artist", "", 200)
    finally:
        for _ in range(taken):
            lyrics._word_slots.release()
    assert r["found"] and not r.get("words_pending") and not called
    assert not _pending(KEY)


def test_a_song_only_word_timing_has_is_shown_and_saved_when_it_arrives(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    gate = threading.Event()
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 0.05)
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: {"found": False})
    monkeypatch.setattr(lyrics, "_netease_lookup", lambda *a, **k: {"found": False})
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: (gate.wait(5), TIMED)[1])])
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert not first["found"] and first.get("words_pending")                                     # not "no lyrics" for good: the player asks again
    assert not list(tmp_path.glob("*.json"))
    gate.set()
    assert _wait(lambda: lyrics_store.get("Song", "Artist", 200) is not None)
    assert lyrics_store.get("Song", "Artist", 200)["word_timed"]
    lyrics._cache.clear()
    assert lyrics.lookup("Song", "Artist", "", 200)["word_timed"]


# ── no limit: a word-timed answer found late is never thrown away ─────────────────────────────────────────────────────────────
PLAIN = {"found": True, "instrumental": False, "plain": "line 0\nline 1\nline 2", "synced": []}


def test_plain_text_lyrics_get_their_word_timing_when_it_arrives_late(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    gate = threading.Event()
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 0.05)
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: PLAIN)
    monkeypatch.setattr(lyrics, "_netease_lookup", lambda *a, **k: {"found": False})
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: (gate.wait(5), TIMED)[1])])
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first["found"] and first.get("words_pending")                                 # plain text now, and "ask again": words may come
    assert not list(tmp_path.glob("*.json"))
    gate.set()
    assert _wait(lambda: lyrics_store.get("Song", "Artist", 200) is not None)
    assert lyrics_store.get("Song", "Artist", 200)["word_timed"]
    assert lyrics.lookup("Song", "Artist", "", 200)["word_timed"]                        # the player's next ask gets the words


def test_word_timing_that_takes_a_long_time_to_arrive_is_still_used(monkeypatch, tmp_path):
    """No deadline: the real value is used here (not a shortened one), the source answers well after lookup() has answered."""
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 0.05)
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: SYNCED)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: (time.sleep(1.2), TIMED)[1])])
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first.get("words_pending")
    assert _wait(lambda: not _pending(KEY), 10)
    assert lyrics.lookup("Song", "Artist", "", 200)["word_timed"]
    assert lyrics_store.get("Song", "Artist", 200)["word_timed"]


def test_word_timing_waits_for_a_slow_line_search_instead_of_being_dropped(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: (time.sleep(0.5), SYNCED)[1])      # lines are slower than the words
    monkeypatch.setattr(lyrics, "_netease_lookup", lambda *a, **k: {"found": False})
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: TIMED)])
    r = lyrics.lookup("Song", "Artist", "", 200)
    assert r["word_timed"]


def test_a_crashed_line_search_never_blocks_a_word_search_for_ever(monkeypatch, tmp_path):
    _on(monkeypatch, tmp_path)
    lyrics_race.reset_health()
    monkeypatch.setattr(lyrics, "_line_search", lambda *a: (_ for _ in ()).throw(RuntimeError("boom")))
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: TIMED)])
    try:
        lyrics.lookup("Song", "Artist", "", 200)
    except RuntimeError:
        pass

    def all_slots_free():
        got = 0
        while lyrics._word_slots.acquire(blocking=False):
            got += 1
        for _ in range(got):
            lyrics._word_slots.release()
        return got == 3
    assert _wait(all_slots_free)                                                         # the word search ended; its slot came back
