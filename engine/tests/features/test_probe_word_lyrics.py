"""scripts/probe_word_lyrics.py: the --debug mode, --only, and the busy / miss-reason verdicts. No internet: a local server."""
import importlib.util
import io
import json
import os
import threading
import urllib.error
import urllib.request
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer

from engine.features.music import lyrics as L

_PATH = os.path.join(os.path.dirname(__file__), "..", "..", "..", "scripts", "probe_word_lyrics.py")
_spec = importlib.util.spec_from_file_location("probe_word_lyrics", _PATH)
probe = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(probe)


LYRIC = "[00:01.00]" + "These are the words of a song that must never be printed in full " * 10


def test_summarize_shows_the_shape_not_the_lyrics():
    s = probe.summarize({"code": 200, "lrc": {"lyric": LYRIC, "version": 3}, "yrc": None, "songs": [{"id": 1, "name": "x"}, {"id": 2}]})
    assert "code: 200" in s and "yrc: None" in s and "songs: [2 x {id: 1, name: 'x'}]" in s
    assert "chars" in s and LYRIC not in s and len(s) < 250              # the long text is only measured, never dumped


def test_summarize_edges():
    assert probe.summarize({}) == "{}" and probe.summarize([]) == "[]"
    deep = {"a": {"b": {"c": {"d": 1}}}}
    assert "keys" in probe.summarize(deep)                                # depth limit
    assert probe.summarize({str(i): i for i in range(30)}).endswith("...+16 more}")


def test_describe_json_text_and_empty():
    assert probe.describe(b"") == "(empty body)"
    assert probe.describe(b'{"code": -460, "msg": "Cheating"}') == "{code: -460, msg: 'Cheating'}"
    assert probe.describe(b"<html>blocked   by\n firewall</html>") == "not JSON: <html>blocked by firewall</html>"


def test_redact_hides_secrets_only():
    r = probe.redact("https://x.test/ws?usertoken=SECRET123&app_id=web&accesskey=ABC&q_track=One+Kiss")
    assert "SECRET123" not in r and "ABC" not in r and "app_id=web" in r and "q_track=One+Kiss" in r and "usertoken=***" in r


def test_parse_args():
    assert probe.parse_args([]) == (False, None, probe.SONGS)
    assert probe.parse_args(["--debug"]) == (True, None, probe.SONGS[:1])                      # debug without a song: just one
    assert probe.parse_args(["--debug", "--only", "netease,Kugou", "A", "B"]) == (True, ["netease", "kugou"], [("A", "B")])
    assert probe.parse_args(["--only=apple", "Calvin Harris", "One Kiss"])[1:] == (["apple"], [("Calvin Harris", "One Kiss")])


def test_body_note():
    assert probe.body_note(None) == "" and probe.body_note(b"") == ""
    assert probe.body_note(b"s=Blinding+Lights+The+Weeknd&type=1") == "  [body: s=Blinding+Lights+The+Weeknd&type=1]"
    assert probe.body_note(b"params=" + b"A" * 300) == "  [encrypted body, 307 bytes]"           # NetEase's eapi blob is not shown
    assert probe.body_note(b"x=" + b"b" * 300).endswith("...]")


def test_judge_kinds():
    hit = {"found": True, "synced": [{"t": 1, "text": "a", "words": [{"t": 1, "d": 1, "text": "a"}]}] * 3}
    assert probe.judge(lambda *a: hit, "A", "T")[0] == "hit"
    assert probe.judge(lambda *a: {"found": False, "busy": 503, "why": "proxy busy"}, "A", "T") == ("busy", "busy", "proxy busy")
    assert probe.judge(lambda *a: {"found": False, "why": "no songs (code -460)"}, "A", "T") == ("miss", "miss", "no songs (code -460)")
    assert probe.judge(lambda *a: {"found": True, "synced": [{"t": 1, "text": "line only"}]}, "A", "T")[0] == "miss"      # found but no word timing
    kind, text, _ = probe.judge(lambda *a: (_ for _ in ()).throw(OSError("down")), "A", "T")
    assert kind == "error" and "OSError: down" in text


class _H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.startswith("/busy"):
            body, code = b'{"error": "try later"}', 503
        else:
            body, code = json.dumps({"code": 200, "lrc": {"lyric": LYRIC}}).encode(), 200
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def _serve():
    srv = HTTPServer(("127.0.0.1", 0), _H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def test_debug_wrapper_prints_the_exchange_and_the_caller_still_gets_everything():
    srv = _serve()
    lines = []
    undo = probe.install_http_debug(lines.append)
    try:
        base = "http://127.0.0.1:%d" % srv.server_address[1]
        with urllib.request.urlopen(urllib.request.Request(base + "/lyric?usertoken=TOPSECRET&id=7"), timeout=5) as resp:
            got = json.loads(resp.read().decode())
        assert got["lrc"]["lyric"] == LYRIC                                  # the real caller got the full, unmodified body
        out = "\n".join(lines)
        assert "GET" in out and "HTTP 200" in out and "code: 200" in out and "id=7" in out
        assert "TOPSECRET" not in out and LYRIC not in out                   # secret hidden, lyrics not dumped
    finally:
        undo()
        srv.shutdown()
    assert urllib.request.urlopen.__name__ == "urlopen"                      # and it was put back


def test_debug_wrapper_keeps_http_errors_readable_for_the_caller():
    srv = _serve()
    lines = []
    undo = probe.install_http_debug(lines.append)
    try:
        try:
            urllib.request.urlopen("http://127.0.0.1:%d/busy" % srv.server_address[1], timeout=5)
        except urllib.error.HTTPError as e:
            assert e.code == 503 and json.loads(e.read().decode())["error"] == "try later"      # body still readable after printing
        else:
            raise AssertionError("expected HTTPError")
        assert any("HTTP 503" in l and "try later" in l for l in lines)
    finally:
        undo()
        srv.shutdown()


def test_debug_wrapper_reports_a_failed_connection():
    lines = []
    undo = probe.install_http_debug(lines.append)
    try:
        try:
            urllib.request.urlopen("http://127.0.0.1:1/x", timeout=2)           # nothing listens on port 1
        except OSError:
            pass
        assert any("FAILED" in l for l in lines)
    finally:
        undo()


def _run_main(argv, providers, monkeypatch=None):
    old = L.WORD_PROVIDERS
    L.WORD_PROVIDERS = providers
    buf = io.StringIO()
    try:
        with redirect_stdout(buf):
            rc = probe.main(argv)
    finally:
        L.WORD_PROVIDERS = old
    return rc, buf.getvalue()


def test_main_prints_why_and_counts_busy_separately():
    hit = {"found": True, "synced": [{"t": 1, "text": "a", "words": [{"t": 1, "d": 1, "text": "a"}]}] * 4}
    provs = [("apple", lambda t, a, d, stop: {"found": False, "busy": 503, "why": "the Apple lyrics proxy was busy (HTTP 503) after 4 asks"}),
             ("netease", lambda t, a, d, stop: {"found": False, "why": "NetEase search returned no songs (code -460, msg 'Cheating')"}),
             ("kugou", lambda t, a, d, stop: hit),
             ("musixmatch", lambda t, a, d, stop: (_ for _ in ()).throw(RuntimeError("Musixmatch refused the token (401, captcha)")))]
    rc, out = _run_main(["Calvin Harris", "One Kiss"], provs)
    assert rc == 0
    assert "busy" in out and "why: the Apple lyrics proxy was busy" in out
    assert "why: NetEase search returned no songs (code -460" in out
    assert "HIT  (4 word-timed lines)" in out and "ERROR RuntimeError: Musixmatch refused the token" in out
    assert "Summary (hits / misses / busy / errors):" in out
    assert "apple       0 / 0 / 1 / 0" in out and "netease     0 / 1 / 0 / 0" in out and "kugou       1 / 0 / 0 / 0" in out and "musixmatch  0 / 0 / 0 / 1" in out


def test_main_only_and_unknown_source():
    called = []
    provs = [("apple", lambda *a: called.append("apple") or {"found": False}), ("netease", lambda *a: called.append("netease") or {"found": False})]
    rc, out = _run_main(["--only", "netease", "A", "B"], provs)
    assert rc == 0 and called == ["netease"]
    rc, out = _run_main(["--only", "nope", "A", "B"], provs)
    assert rc == 2 and "Unknown source(s): nope" in out and "apple, netease" in out


def test_main_debug_mode_shows_the_http_exchange_of_a_real_source_function():
    """--debug end to end: a source that does a real HTTP call (to the local server) is shown with its answer's shape."""
    srv = _serve()
    base = "http://127.0.0.1:%d" % srv.server_address[1]

    def source(title, artist, duration, stop):
        with urllib.request.urlopen(base + "/lyric?token=SECRET", timeout=5) as r:
            data = json.loads(r.read().decode())
        return {"found": False, "why": "answered with code %s" % data["code"]}
    try:
        rc, out = _run_main(["--debug", "A", "B"], [("netease", source)])
    finally:
        srv.shutdown()
    assert rc == 0
    assert "> GET http://127.0.0.1:" in out and "HTTP 200" in out and "code: 200" in out and "token=***" in out
    assert "SECRET" not in out and LYRIC not in out
    assert "why: answered with code 200" in out


def test_main_reports_how_many_songs_lyra_would_get_and_names_the_ones_nobody_has():
    hit = {"found": True, "synced": [{"t": 1, "text": "a", "words": [{"t": 1, "d": 1, "text": "a"}]}] * 4}

    def one(t, a, d, stop):
        return hit if t == "Song A" else {"found": False}
    old = L.WORD_PROVIDERS
    L.WORD_PROVIDERS = [("netease", one), ("kugou", lambda t, a, d, stop: {"found": False})]
    buf = io.StringIO()
    try:
        # two songs through main() would use parse_args; call main with a patched song list instead
        saved = probe.SONGS
        probe.SONGS = [("X", "Song A"), ("Y", "Song B")]
        with redirect_stdout(buf):
            probe.main([])
    finally:
        L.WORD_PROVIDERS, probe.SONGS = old, saved
    out = buf.getvalue()
    assert "at least one source" in out and ": 1 / 2" in out
    assert "none had it: Y - Song B" in out and "none had it: X - Song A" not in out


def test_a_hit_slower_than_lyras_search_is_marked_and_not_counted():
    hit = {"found": True, "synced": [{"t": 1, "text": "a", "words": [{"t": 1, "d": 1, "text": "a"}]}] * 4}

    def slow(t, a, d, stop):
        import time
        time.sleep(0.05)
        return hit
    old, old_limit = L.WORD_PROVIDERS, L._WORDS_DEADLINE
    L.WORD_PROVIDERS, L._WORDS_DEADLINE = [("apple", slow)], 0.01              # Lyra "gives up" after 10 ms in this test
    buf = io.StringIO()
    try:
        saved = probe.SONGS
        probe.SONGS = [("X", "Song A"), ("Y", "Song B")]
        with redirect_stdout(buf):
            probe.main([])
    finally:
        L.WORD_PROVIDERS, L._WORDS_DEADLINE, probe.SONGS = old, old_limit, saved
    out = buf.getvalue()
    assert "too slow: Lyra gives up" in out and ": 0 / 2" in out
