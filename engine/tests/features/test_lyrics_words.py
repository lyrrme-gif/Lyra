"""Word-timed lyrics (NetEase YRC): parsing only. The live service is not called here."""
from engine.features.music import lyrics

SAMPLE = """{"t":0,"c":[{"tx":"credit"}]}
[16210,3460](16210,670,0)I (16880,410,0)don't (17290,500,0)want (19670,0,0)Christ(19900,400,0)mas
[23000,2000](23000,500,0)There (23500,1500,0)is
not a lyric line
"""


def test_parse_yrc_lines_and_words():
    r = lyrics.parse_yrc(SAMPLE)
    assert [l["t"] for l in r] == [16210, 23000]
    assert r[0]["text"] == "I don't want Christmas"
    assert [w["text"] for w in r[0]["words"]] == ["I ", "don't ", "want ", "Christ", "mas"]
    assert r[0]["words"][3]["d"] == 1                      # a 0 ms word becomes 1 ms


def test_parse_yrc_ignores_garbage():
    assert lyrics.parse_yrc("") == []
    assert lyrics.parse_yrc("[1,2]x\n{}\nhello") == []


# ── NetEase answers with odd shapes: must never raise "'str' object has no attribute 'get'" ──
_YRC = "[1000,2000](1000,500,0)Hello (1500,500,0)world"
_HIT = {"result": {"songs": [{"id": 1, "name": "Taste", "artists": [{"name": "Sabrina Carpenter"}], "duration": 157000}]}}


def _lookup_with(search, lyric):
    old, old_eapi = lyrics._ne_json, lyrics._eapi_lyric
    lyrics._ne_json = lambda url, data=None: search if "search" in url else lyric
    lyrics._eapi_lyric = lambda sid: lyrics._as_dict(lyric)        # word timing now comes from the eapi call
    try:
        return lyrics._netease_lookup("Taste", "Sabrina Carpenter", 157, want_words=True)
    finally:
        lyrics._ne_json, lyrics._eapi_lyric = old, old_eapi


def test_netease_odd_shapes_do_not_raise():
    assert _lookup_with("blocked", None)["found"] is False                       # result is a string
    assert _lookup_with({"result": {"songs": ["abc"]}}, None)["found"] is False   # songs are strings
    assert _lookup_with(_HIT, "oops")["found"] is False                            # lyric reply is a string
    assert _lookup_with(_HIT, {"yrc": _YRC}) ["found"] is True                      # yrc given as a bare string


def test_netease_artists_as_strings_and_good_reply_keep_word_timing():
    odd = {"result": {"songs": [{"id": 1, "name": "Taste", "artists": ["Sabrina Carpenter"], "duration": 157000}]}}
    for search in (odd, _HIT):
        r = _lookup_with(search, {"yrc": {"lyric": _YRC}})
        assert r["found"] and r["word_timed"]
        assert [w["text"] for w in r["synced"][0]["words"]] == ["Hello ", "world"]


# ── Word timing only replaces the line-timed lyrics when it is the SAME lyrics on the SAME clock ──
def _lines(texts, start=10000, step=4000, shift=0, words=False):
    out = []
    for i, tx in enumerate(texts):
        t = start + i * step + shift
        line = {"t": t, "text": tx}
        if words:
            line["words"] = [{"t": t, "d": 500, "text": tx + " "}]
        out.append(line)
    return out


_TEXTS = ["Your dreams don't live at home", "Maybe tonight, we don't gotta run away", "It's all a lie",
          "The baddest ones ain't in LA", "Enjoy the ride", "I know that you might wanna escape"]


def test_same_lyrics_same_clock_is_accepted():
    have = _lines(_TEXTS)
    cand = _lines([t.upper() + "!" for t in _TEXTS], shift=300, words=True)     # case / punctuation / 0.3 s off: fine
    assert lyrics.same_lyrics(have, cand) is True


def test_same_lyrics_other_clock_is_refused():
    have = _lines(_TEXTS)
    cand = _lines(_TEXTS, shift=8000, words=True)         # another edit: same lines, 8 s later
    assert lyrics.same_lyrics(have, cand) is False


def test_other_lyrics_are_refused():
    have = _lines(_TEXTS)
    cand = _lines(["la la la", "na na na", "hey hey", "oh oh oh", "yeah yeah", "uh uh uh"], words=True)
    assert lyrics.same_lyrics(have, cand) is False


def test_very_different_line_count_is_refused():
    have = _lines(_TEXTS * 3)
    cand = _lines(_TEXTS, words=True)
    assert lyrics.same_lyrics(have, cand) is False


def test_repeated_chorus_line_uses_the_nearest_time():
    chorus = ["Hold on", "Hold on", "Hold on", "Verse line one", "Verse line two", "Hold on"]
    have = _lines(chorus)
    cand = _lines(chorus, shift=200, words=True)
    assert lyrics.same_lyrics(have, cand) is True


def _lookup_merge(lrclib, netease):
    old = (lyrics._lrclib_lookup, lyrics._netease_lookup)
    lyrics._cache.clear()
    lyrics._lrclib_lookup = lambda *a, **k: lrclib
    lyrics._netease_lookup = lambda *a, **k: netease
    providers = lyrics.WORD_PROVIDERS
    lyrics.WORD_PROVIDERS = [("netease", lambda t, a, d, stop: lyrics._netease_lookup(t, a, d, want_words=True))]   # no real network
    try:
        return lyrics.lookup("Ain't In LA", "ADELA", "PRIMA", 190)
    finally:
        lyrics._lrclib_lookup, lyrics._netease_lookup = old
        lyrics.WORD_PROVIDERS = providers
        lyrics._cache.clear()


def _found(synced, **extra):
    return {"found": True, "instrumental": False, "synced": synced, "plain": "", **extra}


def test_lookup_uses_word_timing_for_the_same_version():
    r = _lookup_merge(_found(_lines(_TEXTS)), _found(_lines(_TEXTS, shift=200, words=True), word_timed=True))
    assert r.get("word_timed") and "words" in r["synced"][0]


def test_lookup_stays_line_by_line_for_another_version():
    plain_lines = _lines(_TEXTS)
    r = _lookup_merge(_found(plain_lines), _found(_lines(_TEXTS, shift=9000, words=True), word_timed=True))
    assert not r.get("word_timed")
    assert all("words" not in l for l in r["synced"])
    assert r["synced"] == plain_lines


def test_lookup_without_word_timing_stays_line_by_line():
    r = _lookup_merge(_found(_lines(_TEXTS)), {"found": False})
    assert not r.get("word_timed") and len(r["synced"]) == len(_TEXTS)


def test_eapi_params_decrypt_back_to_the_signed_request():
    import hashlib
    from cryptography.hazmat.primitives import padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    payload = {"id": 123, "yv": 0}
    hexed = lyrics._eapi_params("/api/song/lyric/v1", payload)
    dec = Cipher(algorithms.AES(lyrics._EAPI_KEY), modes.ECB()).decryptor()
    un = padding.PKCS7(128).unpadder()
    plain = un.update(dec.update(bytes.fromhex(hexed)) + dec.finalize()) + un.finalize()
    path, text, digest = plain.decode().split("-36cd479b6b5-")
    assert path == "/api/song/lyric/v1" and text == '{"id":123,"yv":0}'
    assert digest == hashlib.md5(f"nobody{path}use{text}md5forencrypt".encode()).hexdigest()


def test_netease_lookup_returns_word_timed_lines(monkeypatch):
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: {"result": {"songs": [
        {"id": 7, "name": "Fool", "artists": [{"name": "Frankie Cosmos"}], "duration": 120000}]}})
    monkeypatch.setattr(lyrics, "_eapi_lyric", lambda sid: {"yrc": {"lyric": SAMPLE}})
    r = lyrics._netease_lookup("Fool", "Frankie Cosmos", 120, want_words=True)
    assert r["found"] and r["word_timed"] and r["synced"][0]["words"][0]["text"] == "I "


def test_netease_word_lookup_without_yrc_is_not_a_hit(monkeypatch):
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: {"result": {"songs": [
        {"id": 7, "name": "Fool", "artists": [{"name": "Frankie Cosmos"}], "duration": 120000}]}})
    monkeypatch.setattr(lyrics, "_eapi_lyric", lambda sid: {"lrc": {"lyric": "[00:01.00]hi"}})
    assert lyrics._netease_lookup("Fool", "Frankie Cosmos", 120, want_words=True)["found"] is False


# ── Apple Music (through the paxsenix proxy) ──
_APPLE = {"content": [
    {"timestamp": 1000, "endtime": 3000, "text": [
        {"text": "I", "timestamp": 1000, "endtime": 1400},
        {"text": "don", "timestamp": 1400, "endtime": 1700, "part": True},
        {"text": "'t", "timestamp": 1700, "endtime": 1900},
        {"text": "know", "timestamp": 1900, "endtime": 2600}]},
    {"timestamp": 4000, "text": [{"text": "plain line only"}]},
    {"timestamp": 5000, "background": True, "text": [], "backgroundText": [{"text": "ooh", "timestamp": 5000}]},
]}


def test_parse_apple_lyrics_words_and_syllables():
    r = lyrics.parse_apple_lyrics(_APPLE)
    assert r[0]["t"] == 1000 and r[0]["text"] == "I don't know"
    assert [w["text"] for w in r[0]["words"]] == ["I ", "don", "'t ", "know"]       # "don" + "'t" are one word, no space
    assert r[0]["words"][0]["d"] == 400 and r[0]["words"][-1]["d"] == 700
    assert "words" not in r[1] and r[1]["text"] == "plain line only"                 # line-timed only: no words
    assert len(r) == 2                                                               # backing-vocal row skipped


def test_parse_apple_lyrics_survives_garbage():
    for bad in (None, "x", [], {"content": "x"}, {"content": [1, "a", {}]}, {"content": [{"timestamp": "no"}]}):
        assert lyrics.parse_apple_lyrics(bad) == []


def test_apple_word_lookup_end_to_end(monkeypatch):
    def fake(url, params, timeout=8, tries=1, **kw):
        if "itunes" in url:
            return {"results": [{"trackId": 99, "trackName": "One Kiss", "artistName": "Calvin Harris", "trackTimeMillis": 214000}]}
        assert params == {"id": 99}
        return _APPLE
    monkeypatch.setattr(lyrics, "_plain_get_json", fake)
    r = lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    assert r["found"] and r["word_timed"] and r["synced"][0]["words"][0]["text"] == "I "


def test_apple_word_lookup_no_match(monkeypatch):
    monkeypatch.setattr(lyrics, "_plain_get_json", lambda url, params, timeout=8, tries=1, **kw: {"results": []})
    assert lyrics._apple_word_lookup("x", "y", 100)["found"] is False


def test_text_shift_same_text_on_another_clock():
    have = [{"t": 10000 + i * 4000, "text": tx} for i, tx in enumerate(_TEXTS)]
    cand = [{"t": 2000 + i * 4000, "text": tx} for i, tx in enumerate(_TEXTS)]          # same lines, 8 s earlier
    same, shift = lyrics.text_shift(have, cand)
    assert same and shift == -8000
    assert lyrics.same_lyrics(have, cand) is False                                       # the old check refuses it
    assert lyrics.text_shift(have, [{"t": 1, "text": "totally different words here"}] * 6)[0] is False


def test_plain_get_json_retries_503(monkeypatch):
    import io, urllib.error
    calls = []

    class R:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b'{"ok": 1}'

    def fake_urlopen(req, timeout=0):
        calls.append(1)
        if len(calls) == 1:
            raise urllib.error.HTTPError("u", 503, "Service Unavailable", {}, io.BytesIO(b""))
        return R()
    monkeypatch.setattr(lyrics.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(lyrics.time, "sleep", lambda s: None)
    assert lyrics._plain_get_json("http://x", {}, tries=2) == {"ok": 1} and len(calls) == 2


def test_slow_word_timing_arrives_on_a_second_lookup(monkeypatch):
    import threading
    lyrics._cache.clear(); lyrics._words_late.clear()
    gate = threading.Event()
    line = [{"t": 1000 + i * 4000, "text": tx} for i, tx in enumerate(_TEXTS)]
    timed = {"found": True, "instrumental": False, "plain": "", "word_timed": True, "source": "apple",
             "synced": [dict(l, words=[{"t": l["t"], "d": 500, "text": l["text"]}]) for l in line]}

    def slow_apple(title, artist, duration):
        gate.wait(5)
        return timed
    monkeypatch.setattr(lyrics, "_apple_word_lookup", slow_apple)
    monkeypatch.setattr(lyrics, "WORD_PROVIDERS", [("apple", lambda t, a, d, stop: lyrics._apple_word_lookup(t, a, d))])   # only this source
    monkeypatch.setattr(lyrics, "_lrclib_lookup", lambda *a: {"found": True, "instrumental": False, "plain": "", "synced": line})
    monkeypatch.setattr(lyrics, "_WORDS_WAIT", 0.05)
    first = lyrics.lookup("Song", "Artist", "", 200)
    assert first.get("words_pending") and "words" not in first["synced"][0]      # answered at once, line by line
    gate.set()
    for _ in range(100):
        if lyrics._words_late.get(("song", "artist", "", 200)) is not None:
            break
        import time as _t; _t.sleep(0.02)
    second = lyrics.lookup("Song", "Artist", "", 200)
    assert not second.get("words_pending") and second["word_timed"] and "words" in second["synced"][0]
    lyrics._cache.clear(); lyrics._words_late.clear()


# ── the same song worded a little differently by two services (ad-libs, spellings): Ain't In LA by ADÉLA was refused at 58% < 60% ──
_REWORDED = [
    ("Uh, back it up, subwoofers in the trunk", "Back it up, subwoofers in the trunk, and the"),
    ("And the, uh, gemstones in the teeth, goin' dumb", "Gemstones in the teeth go dumb, and the"),
    ("Uh, Honda Civic doin' donuts in the rain", "Honda Civic doing donuts in the rain"),
    ("It's all a lie, the baddest bitches ain't in LA", "The baddest ladies ain't in L.A."),      # explicit / clean edit
]


def test_a_line_worded_a_little_differently_is_still_the_same_line():
    for ours, theirs in _REWORDED:
        assert lyrics._same_line(lyrics._norm_line(ours), lyrics._norm_line(theirs)), (ours, theirs)


def test_different_lines_of_a_song_are_still_told_apart():
    pairs = [("Back it up, subwoofers in the trunk, and the", "Maybe tonight, we don't gotta run away"),
             ("Honda Civic doing donuts in the rain", "Gemstones in the teeth go dumb, and the"),
             ("Enjoy the ride", "Maybe tonight, we don't gotta run away"),
             ("la la la la la la la", "na na na na na na na")]
    for a, b in pairs:
        assert not lyrics._same_line(lyrics._norm_line(a), lyrics._norm_line(b)), (a, b)


def _adela_like(reworded_side: int):
    """20 lines at the same times; 10 read exactly the same, 10 are the reworded chorus lines. Exact matching alone: 50% < 60%."""
    same = [f"verse number {i} walks down the long road alone" for i in range(10)]
    ours, theirs = [], []
    for i, text in enumerate(same):
        ours.append({"t": 1000 * i, "text": text})
        theirs.append({"t": 1000 * i, "text": text, "words": [{"t": 1000 * i, "text": text}]})
    for k in range(10):
        a, b = _REWORDED[k % 4]
        ours.append({"t": 20000 + 1000 * k, "text": a})
        theirs.append({"t": 20000 + 1000 * k, "text": b, "words": [{"t": 20000 + 1000 * k, "text": b}]})
    return ours, theirs


def test_apple_word_timing_with_reworded_lines_is_accepted():
    ours, theirs = _adela_like(0)
    ok, shift = lyrics.text_shift(ours, theirs)
    assert ok and shift == 0
    wr = {"found": True, "word_timed": True, "source": "apple", "synced": theirs}
    assert lyrics._merge_words({"found": True, "synced": ours}, wr, "ADÉLA", "Ain't In LA") is wr


def test_reworded_lines_also_pass_for_the_other_sources_when_the_clock_agrees():
    ours, theirs = _adela_like(0)
    assert lyrics.same_lyrics(ours, theirs)
    late = [dict(l, t=l["t"] + 9000) for l in theirs]                    # another clock: still refused
    assert not lyrics.same_lyrics(ours, late)


def test_another_song_with_similar_line_count_is_still_refused():
    ours, _ = _adela_like(0)
    other = [{"t": 1000 * i, "text": f"nothing alike here at all, {i} different thing entirely"} for i in range(20)]
    assert lyrics.text_shift(ours, other) == (False, 0)
    assert not lyrics.same_lyrics(ours, other)
