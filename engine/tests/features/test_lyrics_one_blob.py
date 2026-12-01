"""A line whose real timing is ONE entry holding the whole line must come back WITHOUT "words" (the player would
light the full line at once in "word by word" mode); the UI then estimates the word times instead."""
from engine.features.music import lyrics, lyrics_sources


def test_apple_single_part_line_has_no_words():
    r = lyrics.parse_apple_lyrics({"content": [
        {"timestamp": 1000, "endtime": 4000, "text": [{"text": "Cheating on you is wrong", "timestamp": 1000, "endtime": 4000}]},
        {"timestamp": 5000, "endtime": 7000, "text": [{"text": "Hello", "timestamp": 5000, "endtime": 5500},
                                                      {"text": "world", "timestamp": 5500, "endtime": 7000}]},
    ]})
    assert r[0]["text"] == "Cheating on you is wrong" and "words" not in r[0]
    assert [w["text"] for w in r[1]["words"]] == ["Hello ", "world"]


def test_apple_single_word_line_keeps_its_timing():
    r = lyrics.parse_apple_lyrics({"content": [{"timestamp": 1000, "endtime": 2000,
                                                "text": [{"text": "Oh", "timestamp": 1000, "endtime": 2000}]}]})
    assert len(r[0]["words"]) == 1


def test_yrc_single_blob_line_has_no_words():
    r = lyrics.parse_yrc("[1000,2000](1000,2000,0)the whole line in one\n[4000,1000](4000,500,0)a (4500,500,0)b")
    assert r[0]["text"] == "the whole line in one" and "words" not in r[0]
    assert len(r[1]["words"]) == 2


def test_krc_single_blob_line_has_no_words():
    r = lyrics_sources.parse_krc("[1000,2000]<0,2000,0>the whole line in one")
    assert r and r[0]["text"] == "the whole line in one" and "words" not in r[0]
