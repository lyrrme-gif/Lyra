"""Word-lyric sources, second round: Apple's busy proxy, Musixmatch's two-step lookup, and "why" on every miss.

No network: every HTTP call is a fake.

    python -m pytest engine/tests/features/test_lyrics_sources_fixes.py      (or: python -m unittest ... for the class tests)
"""
import io
import threading
import urllib.error

from engine.features.music import lyrics, lyrics_race, lyrics_sources as src

# ── helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────
_ITUNES = {"results": [{"trackId": 99, "trackName": "One Kiss", "artistName": "Calvin Harris", "trackTimeMillis": 214000}]}
_APPLE = {"content": [
    {"timestamp": 1000, "endtime": 3000, "text": [{"text": "I", "timestamp": 1000, "endtime": 1400}, {"text": "know", "timestamp": 1400, "endtime": 2600}]},
    {"timestamp": 4000, "endtime": 6000, "text": [{"text": "you", "timestamp": 4000, "endtime": 4500}, {"text": "do", "timestamp": 4500, "endtime": 5500}]},
]}


def _http_error(code, retry_after=None):
    hdrs = {"Retry-After": str(retry_after)} if retry_after is not None else {}
    return urllib.error.HTTPError("http://x", code, "err", hdrs, io.BytesIO(b""))


class FakeUrlopen:
    """urlopen that plays a script of outcomes for the proxy and answers iTunes normally. Records every proxy ask."""
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.pax_calls = 0

    def __call__(self, req, timeout=0):
        url = req.full_url
        if "itunes" in url:
            return _Resp(_ITUNES)
        self.pax_calls += 1
        out = self.outcomes.pop(0) if self.outcomes else _http_error(503)
        if isinstance(out, BaseException):
            raise out
        return _Resp(out)


class _Resp:
    def __init__(self, obj):
        import json
        self._b = json.dumps(obj).encode()

    def __enter__(self): return self
    def __exit__(self, *a): return False
    def read(self): return self._b


def _setup(monkeypatch, outcomes):
    fake = FakeUrlopen(outcomes)
    waits = []
    monkeypatch.setattr(lyrics.urllib.request, "urlopen", fake)
    monkeypatch.setattr(lyrics.time, "sleep", lambda s: waits.append(s))
    monkeypatch.setattr(lyrics, "_pax_streak", 0)
    return fake, waits


# ── Apple: a busy proxy ──────────────────────────────────────────────────────────────────────────────────────────────
def test_apple_is_patient_503_then_503_then_lyrics(monkeypatch):
    fake, waits = _setup(monkeypatch, [_http_error(503), _http_error(503), _APPLE])
    r = lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    assert r["found"] and r["word_timed"] and fake.pax_calls == 3
    assert waits == [2.0, 3.0]                                  # the backoff: 2 s, then 3 s


def test_apple_busy_after_all_retries_is_a_miss_not_an_error(monkeypatch):
    fake, waits = _setup(monkeypatch, [_http_error(503)] * 5)
    r = lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)      # must NOT raise
    assert r["found"] is False and r["busy"] == 503 and "busy" in r["why"]
    assert fake.pax_calls == 5 and waits == [2.0, 3.0, 4.0, 6.0]


def test_apple_busy_does_not_count_against_the_circuit_breaker(monkeypatch):
    _setup(monkeypatch, [_http_error(503)] * 40)
    monkeypatch.setattr(lyrics, "_PAX_STREAK_MAX", 999)                  # (this test is about the breaker, not the outage guard)
    lyrics_race.reset_health()
    for _ in range(5):                                                   # five busy songs in a row ...
        lyrics_race.race([("apple", lambda t, a, d, stop: lyrics._apple_word_lookup(t, a, d, stop))], "One Kiss", "Calvin Harris", 214, lambda r: True, deadline_s=5)
    assert lyrics_race._usable("apple"), "... must not pause Apple for ten minutes"


def test_apple_a_real_failure_still_counts(monkeypatch):
    _setup(monkeypatch, [urllib.error.URLError(ConnectionRefusedError("no route"))] * 5)         # a dead network fails every ask
    try:
        lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    except urllib.error.URLError:
        return
    raise AssertionError("an unreachable network must still raise (it is an outage, not a busy proxy)")


def test_apple_timeouts_are_busy_too(monkeypatch):
    fake, _ = _setup(monkeypatch, [TimeoutError("read timed out")] * 5)
    r = lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    assert r["found"] is False and r["busy"] and fake.pax_calls == 5


def test_apple_404_is_a_plain_miss(monkeypatch):
    fake, _ = _setup(monkeypatch, [_http_error(404)])
    r = lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    assert r["found"] is False and "busy" not in r and fake.pax_calls == 1      # no retries for "does not exist"


def test_apple_retry_after_header_is_respected(monkeypatch):
    _, waits = _setup(monkeypatch, [_http_error(503, retry_after=6), _APPLE])
    assert lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)["found"]
    assert waits == [6.0]                                                # longer than the 2 s default


def test_apple_retry_after_is_capped(monkeypatch):
    _, waits = _setup(monkeypatch, [_http_error(503, retry_after=600), _APPLE])
    lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    assert waits == [10.0]


def test_apple_stops_waiting_when_the_race_is_over(monkeypatch):
    fake, _ = _setup(monkeypatch, [_http_error(503)] * 4)
    stop = threading.Event()
    stop.set()                                                           # another source already won
    r = lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214, stop)
    assert r == {"found": False}
    assert fake.pax_calls <= 1                                           # it never sits through the retry waits


def test_stop_interrupts_a_retry_wait_at_once(monkeypatch):
    fake, _ = _setup(monkeypatch, [_http_error(503)] * 4)
    stop = threading.Event()
    threading.Timer(0.05, stop.set).start()
    import time
    t0 = time.monotonic()
    try:
        lyrics._plain_get_json("http://x", {}, tries=4, stop=stop, backoff=(30.0,))
    except InterruptedError:
        assert time.monotonic() - t0 < 2.0                               # did not wait the 30 s
        return
    raise AssertionError("expected InterruptedError")


def test_apple_outage_guard_one_quick_ask_after_five_busy_songs(monkeypatch):
    fake, _ = _setup(monkeypatch, [_http_error(503)] * 60)
    for _ in range(lyrics._PAX_STREAK_MAX):
        lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    fake.pax_calls = 0
    lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)
    assert fake.pax_calls == 1, "a proxy that has been busy for many songs is not hammered with 4 asks per song"
    fake.outcomes = [_APPLE]
    assert lyrics._apple_word_lookup("One Kiss", "Calvin Harris", 214)["found"]
    assert lyrics._pax_streak == 0                                       # one good answer and it is back to patient


# ── Musixmatch: find the track, then ask for its richsync ─────────────────────────────────────────────────────────────
_RICH = ('[{"ts":1.0,"te":3.0,"l":[{"c":"Hel","o":0},{"c":"lo","o":0.5},{"c":" ","o":0.9},{"c":"you","o":1.2}],"x":"Hello you"},'
         '{"ts":4.0,"te":6.0,"l":[{"c":"Hi","o":0},{"c":"there","o":0.6}],"x":"Hi there"},'
         '{"ts":7.0,"te":9.0,"l":[{"c":"Bye","o":0},{"c":"now","o":0.8}],"x":"Bye now"}]')


def _ok(body):
    return {"message": {"header": {"status_code": 200}, "body": body}}


def _status(code, hint=None):
    h = {"status_code": code}
    if hint:
        h["hint"] = hint
    return {"message": {"header": h, "body": []}}                       # an error answer carries "body": []


_TRACK = {"track_id": 5, "commontrack_id": 77, "track_name": "One Kiss", "artist_name": "Calvin Harris, Dua Lipa",
          "track_length": 214, "has_richsync": 1, "instrumental": 0}


def _macro(track):
    """macro.subtitles.get's answer: several sub-calls, the one that names the track is matcher.track.get."""
    return _ok({"macro_calls": {"matcher.track.get": {"message": {"header": {"status_code": 200 if track else 404}, "body": {"track": track} if track else []}},
                                "track.subtitles.get": {"message": {"header": {"status_code": 404}, "body": []}}}})


class MxmScript:
    """Fake src._get_json: answers by Musixmatch method name, records every call."""
    def __init__(self, **by_method):
        self.by = by_method
        self.calls = []

    def __call__(self, url, params, headers=None, timeout=8.0):
        method = url.rsplit("/", 1)[-1]
        self.calls.append((method, dict(params)))
        if method == "token.get":
            return self.by.get("token.get", _ok({"user_token": "TOK"}))
        ans = self.by.get(method)
        return ans(params) if callable(ans) else (ans if ans is not None else _status(404))

    def methods(self):
        return [m for m, _ in self.calls]


def _mxm(monkeypatch, **by_method):
    s = MxmScript(**by_method)
    monkeypatch.setattr(src, "_get_json", s)
    src._mxm_forget_token()
    src._mxm_reset_decoy()
    return s


def _run_mxm(title="One Kiss", artist="Calvin Harris, Dua Lipa", duration=214):
    return src.musixmatch(title, artist, duration, threading.Event())


def test_musixmatch_finds_the_track_then_asks_for_its_richsync(monkeypatch):
    s = _mxm(monkeypatch, **{"macro.subtitles.get": _macro(_TRACK),
                             "track.richsync.get": _ok({"richsync": {"richsync_body": _RICH}})})
    r = _run_mxm()
    assert r["found"] and r["word_timed"] and r["source"] == "musixmatch"
    assert r["synced"][0]["words"][1] == {"t": 1500, "d": 700, "text": "lo "}
    assert s.methods() == ["token.get", "macro.subtitles.get", "track.richsync.get"]          # two steps, in this order
    assert "matcher.track.get" not in s.methods()                                             # that method is a 404 on this server: never called directly
    find = dict(s.calls[1][1]); rich = dict(s.calls[2][1])
    assert find["q_artist"] == "Calvin Harris" and find["q_track"] == "One Kiss" and find["q_duration"] == 214
    assert rich["commontrack_id"] == 77 and rich["track_id"] == 5 and rich["f_subtitle_length"] == 214      # step 2 uses the ids from step 1
    assert rich["usertoken"] == "TOK" and rich["app_id"] == src._MXM_APP and rich["format"] == "json"


def test_musixmatch_without_richsync_does_not_ask_for_it(monkeypatch):
    s = _mxm(monkeypatch, **{"macro.subtitles.get": _macro(dict(_TRACK, has_richsync=0))})
    r = _run_mxm()
    assert r["found"] is False and "no word timing" in r["why"]
    assert "track.richsync.get" not in s.methods()


def test_musixmatch_search_is_the_second_try_when_the_matcher_does_not_know_it(monkeypatch):
    s = _mxm(monkeypatch, **{"macro.subtitles.get": _macro(None),
                             "track.search": _ok({"track_list": [{"track": {"track_id": 1, "track_name": "Another Song", "artist_name": "Nobody", "track_length": 100}},
                                                                {"track": _TRACK}]}),
                             "track.richsync.get": _ok({"richsync": {"richsync_body": _RICH}})})
    r = _run_mxm()
    assert r["found"] is True
    assert s.methods() == ["token.get", "macro.subtitles.get", "track.search", "track.richsync.get"]
    assert s.calls[2][1]["f_has_richsync"] == 1                                               # only tracks WITH word timing
    assert s.calls[3][1]["commontrack_id"] == 77                                              # and it picked the right one of the two


def test_musixmatch_rejects_another_song(monkeypatch):
    s = _mxm(monkeypatch, **{"macro.subtitles.get": _macro(dict(_TRACK, track_name="Completely Different", artist_name="Somebody Else")),
                             "track.search": _ok({"track_list": []})})
    r = _run_mxm()
    assert r["found"] is False and "no matching track" in r["why"]
    assert "track.richsync.get" not in s.methods()


def test_musixmatch_rejects_a_very_different_length(monkeypatch):
    _mxm(monkeypatch, **{"macro.subtitles.get": _macro(dict(_TRACK, track_length=400)), "track.search": _ok({"track_list": []})})
    assert _run_mxm()["found"] is False


def test_musixmatch_richsync_404_is_a_miss_with_a_reason(monkeypatch):
    _mxm(monkeypatch, **{"macro.subtitles.get": _macro(_TRACK), "track.richsync.get": _status(404)})
    r = _run_mxm()
    assert r["found"] is False and "404" in r["why"]


def test_musixmatch_refused_token_is_an_error_and_is_forgotten(monkeypatch):
    s = _mxm(monkeypatch, **{"macro.subtitles.get": _status(401, "captcha")})
    try:
        _run_mxm()
    except RuntimeError as e:
        assert "401" in str(e) and "captcha" in str(e)
    else:
        raise AssertionError("a refused token must raise (the race counts it as a failed source)")
    _run_after = _mxm(monkeypatch, **{"macro.subtitles.get": _macro(_TRACK), "track.richsync.get": _ok({"richsync": {"richsync_body": _RICH}})})
    assert _run_mxm()["found"] and "token.get" in _run_after.methods()                         # a new token was asked for


def test_musixmatch_token_failure_says_why(monkeypatch):
    _mxm(monkeypatch, **{"token.get": _status(401, "captcha")})
    try:
        _run_mxm()
    except RuntimeError as e:
        assert "401" in str(e) and "captcha" in str(e)
        return
    raise AssertionError("expected RuntimeError")


# ── misses say why ──────────────────────────────────────────────────────────────────────────────────────────────────
def test_netease_blocked_search_says_so(monkeypatch):
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: {"code": -460, "msg": "Cheating"})
    r = lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)
    assert r["found"] is False and "-460" in r["why"] and "Cheating" in r["why"]


def test_netease_song_without_word_timing_says_what_it_answered(monkeypatch):
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: {"result": {"songs": [
        {"id": 7, "name": "Blinding Lights", "artists": [{"name": "The Weeknd"}], "duration": 200000}]}})
    monkeypatch.setattr(lyrics, "_eapi_lyric", lambda sid: {"code": 200, "lrc": {"lyric": "[00:01.00]hi"}, "tlyric": {}})
    r = lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)
    assert r["found"] is False and "no word timing" in r["why"] and "code 200" in r["why"] and "lrc" in r["why"]


def test_netease_search_with_no_match_says_so(monkeypatch):
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: {"result": {"songs": [
        {"id": 7, "name": "Other", "artists": [{"name": "Someone"}], "duration": 200000}]}})
    r = lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)
    assert "none matched" in r["why"]


def test_race_logs_the_reason_for_a_miss(monkeypatch):
    lines = []
    monkeypatch.setattr(lyrics_race, "log", type("L", (), {"info": staticmethod(lambda fmt, *a: lines.append(fmt % a))})())
    lyrics_race.reset_health()
    lyrics_race.race([("netease", lambda t, a, d, stop: {"found": False, "why": "NetEase search returned no songs (code -460)"})],
                     "T", "A", 100, lambda r: True, deadline_s=3)
    assert any("-460" in l for l in lines), lines


# ── what the first real run showed: HTTP 404 on every Musixmatch call ───────────────────────────────────────────────────
def _http404(*a, **k):
    raise urllib.error.HTTPError("http://x", 404, "Not Found", {}, io.BytesIO(b""))


def test_musixmatch_a_missing_method_is_a_miss_not_a_crash(monkeypatch):
    """The server answers HTTP 404 for a method it does not have: that is a miss with a reason, never 'ERROR HTTPError'."""
    calls = []

    def get_json(url, params, headers=None, timeout=8.0):
        m = url.rsplit("/", 1)[-1]
        calls.append(m)
        if m == "token.get":
            return _ok({"user_token": "TOK"})
        raise urllib.error.HTTPError(url, 404, "Not Found", {}, io.BytesIO(b""))
    monkeypatch.setattr(src, "_get_json", get_json)
    src._mxm_forget_token()
    r = _run_mxm()
    assert r["found"] is False and "no matching track" in r["why"] and "404" in r["why"]
    assert calls == ["token.get", "macro.subtitles.get", "track.search"]        # it tried the second way too


def test_musixmatch_other_http_errors_name_the_call(monkeypatch):
    def get_json(url, params, headers=None, timeout=8.0):
        if url.endswith("token.get"):
            return _ok({"user_token": "TOK"})
        raise urllib.error.HTTPError(url, 503, "Unavailable", {}, io.BytesIO(b""))
    monkeypatch.setattr(src, "_get_json", get_json)
    src._mxm_forget_token()
    try:
        _run_mxm()
    except RuntimeError as e:
        assert "macro.subtitles.get" in str(e) and "503" in str(e)
        return
    raise AssertionError("a 503 is an outage and must raise, naming the call")


def test_musixmatch_the_track_comes_from_the_macros_matcher_part(monkeypatch):
    s = _mxm(monkeypatch, **{"macro.subtitles.get": _macro(_TRACK), "track.richsync.get": _ok({"richsync": {"richsync_body": _RICH}})})
    _run_mxm()
    macro = dict(s.calls[1][1])
    assert macro["namespace"] == "lyrics_richsynched" and macro["subtitle_format"] == "mxm"
    assert "optional_calls" not in macro                                          # the old way of asking for the richsync inside the macro


# ── NetEase: the "/web" search answered 200 with no songs for every song on a real run ──────────────────────────────────
_SONG = {"id": 7, "name": "Blinding Lights", "artists": [{"name": "The Weeknd"}], "duration": 200000}
_YRC = "[1000,2000](1000,500,0)Hello (1500,500,0)world"


def test_netease_tries_the_other_search_endpoints_when_the_first_is_empty(monkeypatch):
    asked = []

    def ne(url, data=None):
        asked.append(urllib_path(url))
        if "search" in url:
            return {"code": 200, "result": {"songs": [_SONG], "songCount": 1}} if url.endswith("/api/search/pc") else {"code": 200, "result": {}}
        return {}
    monkeypatch.setattr(lyrics, "_ne_json", ne)
    monkeypatch.setattr(lyrics, "_eapi_lyric", lambda sid: {"yrc": {"lyric": _YRC}})
    r = lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)
    assert r["found"] and r["word_timed"]
    assert asked == ["/api/search/get/web", "/api/search/pc"]                    # in this order, and it stopped at the first that had songs


def urllib_path(url):
    return lyrics.urllib.parse.urlsplit(url).path


def test_netease_working_first_search_does_not_touch_the_others(monkeypatch):
    asked = []
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: asked.append(url) or {"result": {"songs": [_SONG]}})
    monkeypatch.setattr(lyrics, "_eapi_lyric", lambda sid: {"yrc": {"lyric": _YRC}})
    assert lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)["found"]
    assert len(asked) == 1


def test_netease_every_search_empty_lists_what_each_said(monkeypatch):
    monkeypatch.setattr(lyrics, "_ne_json", lambda url, data=None: {"code": 200, "result": {}})
    r = lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)
    assert r["found"] is False
    for path in ("/api/search/get/web", "/api/search/pc", "/api/search/get"):
        assert path in r["why"]
    assert r["why"].count("code 200") == 3


def test_netease_one_broken_endpoint_does_not_stop_the_next(monkeypatch):
    def ne(url, data=None):
        if url.endswith("csrf_token="):
            raise ValueError("not json: <html>blocked</html>")
        return {"result": {"songs": [_SONG]}}
    monkeypatch.setattr(lyrics, "_ne_json", ne)
    monkeypatch.setattr(lyrics, "_eapi_lyric", lambda sid: {"yrc": {"lyric": _YRC}})
    assert lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)["found"]


def test_netease_all_endpoints_down_is_still_an_outage(monkeypatch):
    def down(url, data=None):
        raise urllib.error.URLError("no network")
    monkeypatch.setattr(lyrics, "_ne_json", down)
    try:
        lyrics._netease_lookup("Blinding Lights", "The Weeknd", None, want_words=True)
    except urllib.error.URLError:
        return
    raise AssertionError("when no endpoint answers at all it is an outage and must raise (the breaker counts it)")


def test_netease_classic_endpoints_get_the_desktop_cookie_and_the_primary_does_not(monkeypatch):
    seen = {}

    class R:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b"{}"

    def fake_urlopen(req, timeout=0):
        seen[req.full_url] = req.get_header("Cookie")
        return R()
    monkeypatch.setattr(lyrics.urllib.request, "urlopen", fake_urlopen)
    for u in lyrics._NE_SEARCH_URLS:
        lyrics._ne_json(u, {"s": "x"})
    first, pc, get = lyrics._NE_SEARCH_URLS
    assert seen[first] is None and "appver" in seen[pc] and "appver" in seen[get]


# ── the why of a Musixmatch rejection (the first real run: both calls 200, no track accepted, and no idea why) ───────────
def test_musixmatch_why_names_the_track_the_server_offered_and_the_failed_check(monkeypatch):
    _mxm(monkeypatch, **{"macro.subtitles.get": _macro(dict(_TRACK, track_name="Another Tune", artist_name="Someone Else")),
                         "track.search": _ok({"track_list": [{"track": dict(_TRACK, track_length=400)}]})})
    why = _run_mxm(duration=214)["why"]
    assert "'Another Tune' by 'Someone Else'" in why                       # what the macro offered ...
    assert "another song" in why                                           # ... and the check that turned it down
    assert "1 result(s), the first was turned down: length 400s, wanted about 214s" in why


def test_musixmatch_why_says_when_a_track_has_no_ids(monkeypatch):
    _mxm(monkeypatch, **{"macro.subtitles.get": _macro({"track_name": "One Kiss", "artist_name": "Calvin Harris", "weird_key": 1}),
                         "track.search": _ok({"track_list": []})})
    why = _run_mxm()["why"]
    assert "no track_id / commontrack_id" in why and "weird_key" in why and "track.search (status 200): no results" in why


def test_musixmatch_why_says_when_the_macro_had_no_matcher_part(monkeypatch):
    _mxm(monkeypatch, **{"macro.subtitles.get": _ok({"macro_calls": {"track.lyrics.get": {}}}), "track.search": _status(404)})
    why = _run_mxm()["why"]
    assert "no track in its matcher part" in why and "track.lyrics.get" in why


# ── a server that answers every query with the same unrelated track (the real run) ───────────────────────────────────────
_NOKIA = {"track_id": 999, "commontrack_id": 888, "track_name": "NOKIA", "artist_name": "Drake", "track_length": 200, "has_richsync": 1}
_SONGS = [("Blinding Lights", "The Weeknd"), ("Levitating", "Dua Lipa"), ("Shape of You", "Ed Sheeran"), ("Anti-Hero", "Taylor Swift")]


def _decoy_server(monkeypatch):
    return _mxm(monkeypatch, **{"macro.subtitles.get": _macro(_NOKIA), "track.search": _ok({"track_list": [{"track": dict(_NOKIA, track_name="Casual", artist_name="Doja Cat")}]})})


def test_musixmatch_ignoring_the_search_terms_is_reported_as_a_failure(monkeypatch):
    _decoy_server(monkeypatch)
    for title, artist in _SONGS[:2]:                                   # the first two songs: plain misses
        assert src.musixmatch(title, artist, None, threading.Event())["found"] is False
    try:
        src.musixmatch(*_SONGS[2], None, threading.Event())          # the third different song with the same offered track
    except RuntimeError as e:
        assert "ignoring the search terms" in str(e) and "NOKIA" in str(e) and "Drake" in str(e)
        return
    raise AssertionError("the same unrelated track for three different songs must raise")


def test_musixmatch_asking_the_same_song_again_is_not_a_decoy(monkeypatch):
    _decoy_server(monkeypatch)
    for _ in range(6):                                                # the player re-asks the same song: no streak
        assert src.musixmatch("Blinding Lights", "The Weeknd", None, threading.Event())["found"] is False


def test_musixmatch_a_real_match_resets_the_decoy_streak(monkeypatch):
    s = _decoy_server(monkeypatch)
    for title, artist in _SONGS[:2]:
        src.musixmatch(title, artist, None, threading.Event())
    s.by["macro.subtitles.get"] = _macro(_TRACK)                      # the server is right for once
    s.by["track.richsync.get"] = _ok({"richsync": {"richsync_body": _RICH}})
    assert src.musixmatch("One Kiss", "Calvin Harris, Dua Lipa", 214, threading.Event())["found"] is True
    s.by["macro.subtitles.get"] = _macro(_NOKIA)
    for title, artist in _SONGS[:2]:                                  # two more decoys: still below the limit
        assert src.musixmatch(title, artist, None, threading.Event())["found"] is False


def test_musixmatch_decoys_pause_the_source_through_the_circuit_breaker(monkeypatch):
    _decoy_server(monkeypatch)
    lyrics_race.reset_health()
    provider = [("musixmatch", lambda t, a, d, stop: src.musixmatch(t, a, d, stop))]
    for i in range(8):                                                # more songs than the limit needs
        title, artist = _SONGS[i % 4][0] + str(i), _SONGS[i % 4][1]
        lyrics_race.race(provider, title, artist, 200, lambda r: True, deadline_s=5)
    assert not lyrics_race._usable("musixmatch"), "a source that only ever offers decoys must pause itself"


# ── accents: "Titi Me Pregunto" and "Titi Me Preguntó" are one song (they compared as different, accents were deleted) ──────
def test_accents_fold_in_both_matchers():
    for a, b in (("Tití Me Preguntó", "Titi Me Pregunto"), ("Beyoncé", "Beyonce"), ("Motörhead", "Motorhead"), ("Les Misérables", "Les Miserables")):
        assert lyrics._norm(a) == lyrics._norm(b) == src._norm(b) == src._norm(a), (a, b)
    assert src._same_song("Tití Me Preguntó", "Bad Bunny", "Titi Me Pregunto", "Bad Bunny")
    assert not src._same_song("Believer", "Imagine Dragons", "Levitating", "Dua Lipa")        # folding must not make different songs equal


def test_other_scripts_are_kept_not_deleted():
    """A Hangul / kana / Cyrillic / Arabic title used to normalise to '' in lyrics.py, which switched the title check OFF."""
    for t in ("너와 함께", "ありがとう", "Привет", "مرحبا", "你好世界"):
        assert lyrics._norm(t) and lyrics._norm(t) == src.fold(t), t
    assert lyrics._norm("너와 함께") != lyrics._norm("나와 함께")                               # and two different Korean titles differ


def test_apple_matches_a_track_whose_accents_differ(monkeypatch):
    itunes = {"results": [{"trackId": 5, "trackName": "Titi Me Pregunto", "artistName": "Bad Bunny", "trackTimeMillis": 243000}]}
    monkeypatch.setattr(lyrics, "_plain_get_json", lambda url, params, timeout=8, tries=1, **kw: itunes)
    assert lyrics._apple_track_id("Tití Me Preguntó", "Bad Bunny", None) == 5


def test_a_korean_title_no_longer_accepts_any_song(monkeypatch):
    itunes = {"results": [{"trackId": 1, "trackName": "Totally Different Song", "artistName": "BLACKPINK", "trackTimeMillis": 200000}]}
    monkeypatch.setattr(lyrics, "_plain_get_json", lambda url, params, timeout=8, tries=1, **kw: itunes)
    assert lyrics._apple_track_id("너와 함께", "BLACKPINK", None) is None         # before: the empty title skipped the check and took this


# ── Musixmatch is switched off but not gone ─────────────────────────────────────────────────────────────────────────────
def test_musixmatch_is_not_in_the_active_list_but_is_kept():
    assert [n for n, _ in lyrics.WORD_PROVIDERS] == ["apple", "netease", "kugou"]
    assert [n for n, _ in src.DISABLED_PROVIDERS] == ["musixmatch"]


# ── slow Apple answers must not be thrown away (24.1 s measured for two songs, the old limit was 24 s) ──────────────────────
import os
import re

_MUSIC_TS = os.path.join(os.path.dirname(__file__), "..", "..", "..", "desktop", "src", "windows", "island", "tabs", "music", "music.ts")


def test_the_word_search_has_no_time_limit():
    assert lyrics._WORDS_DEADLINE == float("inf"), "a slow word-timing answer (Apple needed 24 s, sometimes minutes) must never be thrown away"
    assert lyrics._BASE_WAIT is None, "a word-timed answer waits for the line text however long it takes"


def test_the_player_keeps_asking_for_as_long_as_the_engine_says_pending():
    """The player re-asks while words are pending, with NO cap: the engine's word search has no time limit, so a cap in the
    player would mean a slow answer is found but nobody ever picks it up."""
    ts = open(_MUSIC_TS, encoding="utf-8").read()
    assert re.search(r"if \(pending\) \{", ts), "the re-ask must depend on `pending` alone"
    assert not re.search(r"if \(pending && attempt <", ts), "no cap on the number of re-asks"
    assert re.search(r"void loadLyrics\(attempt \+ 1\); \}, (\d+)\)", ts)             # still polite: one ask every few seconds


def test_a_hit_after_the_old_24s_limit_is_still_accepted(monkeypatch):
    """End to end through the race with the real deadline: a source that answers at 'late' (scaled down) still wins."""
    import time
    lyrics_race.reset_health()
    hit = {"found": True, "synced": [{"t": 1, "text": "a", "words": [{"t": 1, "d": 1, "text": "a"}]}] * 3, "word_timed": True}

    def slow(t, a, d, stop):
        time.sleep(0.4)
        return hit
    res = lyrics_race.race([("apple", slow)], "T", "A", 100, lambda r: True, deadline_s=2.0)
    assert res is not None and res["found"] and res["source"] == "apple"
