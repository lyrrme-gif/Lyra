"""Lyra - find out which word-by-word lyrics sources work on YOUR network.

Runs every word-timing source of engine/features/music/lyrics.py (WORD_PROVIDERS) for a few well-known songs and prints,
per source, a verdict: HIT (word-timed lines), miss (with the reason), busy (proxy overloaded) or ERROR. At the end it
prints a table per source and how many songs Lyra would get word timing for.

From the Lyra folder:

    python scripts/probe_word_lyrics.py                         # all active sources, the built-in songs
    python scripts/probe_word_lyrics.py "Calvin Harris" "One Kiss"   # one song: artist, then title
    python scripts/probe_word_lyrics.py --only netease,kugou    # only these sources (also the switched-off musixmatch)
    python scripts/probe_word_lyrics.py --debug "Calvin Harris" "One Kiss"   # show every HTTP request + the SHAPE of the answer

--debug never prints lyrics (long texts are only measured) and hides tokens / keys in URLs.
Tested by engine/tests/features/test_probe_word_lyrics.py (no internet: a local server).
"""
import io
import json
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from engine.features.music import lyrics as L                    # noqa: E402
from engine.features.music import lyrics_sources                 # noqa: E402

# (artist, title). Well-known songs that the word-timing sources are likely to have.
SONGS = [
    ("Calvin Harris", "One Kiss"),
    ("The Weeknd", "Blinding Lights"),
    ("Dua Lipa", "Levitating"),
    ("Ed Sheeran", "Shape of You"),
    ("Adele", "Easy On Me"),
]

_MAX_KEYS = 14          # keys shown per dict
_MAX_DEPTH = 3          # deeper dicts are only counted
_LONG_TEXT = 40         # longer strings are measured, never printed


# ── showing the SHAPE of an answer, never the lyrics ─────────────────────────────────────────────────────────────────────

def summarize(obj, depth=0):
    """A short description of a decoded JSON value: keys, types and sizes. Long texts become '<N chars>'."""
    if isinstance(obj, dict):
        if not obj:
            return "{}"
        if depth >= _MAX_DEPTH:
            return "{%d keys}" % len(obj)
        items = list(obj.items())
        parts = ["%s: %s" % (k, summarize(v, depth + 1)) for k, v in items[:_MAX_KEYS]]
        if len(items) > _MAX_KEYS:
            parts.append("...+%d more" % (len(items) - _MAX_KEYS))
        return "{" + ", ".join(parts) + "}"
    if isinstance(obj, (list, tuple)):
        if not obj:
            return "[]"
        return "[%d x %s]" % (len(obj), summarize(obj[0], depth + 1))
    if isinstance(obj, str):
        return "<%d chars>" % len(obj) if len(obj) > _LONG_TEXT else repr(obj)
    if isinstance(obj, (bytes, bytearray)):
        return "<%d bytes>" % len(obj)
    return repr(obj)


def describe(body):
    """What an HTTP body looks like: its JSON shape, or the start of the text if it is not JSON (a block page, say)."""
    if not body:
        return "(empty body)"
    text = body.decode("utf-8", "replace") if isinstance(body, (bytes, bytearray)) else str(body)
    try:
        return summarize(json.loads(text))
    except ValueError:
        return "not JSON: " + " ".join(text.split())[:160]


_SECRET = re.compile(r"(?i)\b((?:user)?token|access_?key|secret|signature|api_?key|password)=[^&\s#]*")


def redact(url):
    """The URL with the values of secret parameters replaced by ***."""
    return _SECRET.sub(lambda m: m.group(1) + "=***", str(url))


def body_note(body):
    """A request body as a short note for the debug output ('' when there is none)."""
    if not body:
        return ""
    if isinstance(body, str):
        body = body.encode("utf-8", "replace")
    if body.startswith(b"params="):                      # NetEase's eapi blob: encrypted, nothing to read
        return "  [encrypted body, %d bytes]" % len(body)
    text = redact(body.decode("utf-8", "replace"))
    if len(text) > 200:
        return "  [body: %s...]" % text[:200]
    return "  [body: %s]" % text


# ── --debug: print every HTTP exchange of urllib while a source runs ────────────────────────────────────────────────────

class _Replay:
    """The response after its body was read for printing: the caller can still read the full, unmodified body."""

    def __init__(self, resp, body):
        self._resp = resp
        self._buf = io.BytesIO(body)

    def read(self, *a):
        return self._buf.read(*a)

    def readline(self, *a):
        return self._buf.readline(*a)

    def __iter__(self):
        return iter(self._buf)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        try:
            self._resp.close()
        except Exception:  # noqa: BLE001
            pass
        return False

    def __getattr__(self, name):          # status, headers, getcode(), geturl(), info() ...
        return getattr(self._resp, name)


def install_http_debug(emit):
    """Make urllib.request.urlopen print each request and the shape of its answer through emit(line). Returns undo()."""
    original = urllib.request.urlopen

    def urlopen(url, *args, **kwargs):
        is_request = isinstance(url, urllib.request.Request)
        target = url.full_url if is_request else str(url)
        data = args[0] if args else kwargs.get("data")
        if data is None and is_request:
            data = url.data
        method = url.get_method() if is_request else ("POST" if data is not None else "GET")
        emit("  > %s %s%s" % (method, redact(target), body_note(data)))
        try:
            resp = original(url, *args, **kwargs)
        except urllib.error.HTTPError as e:
            body = b""
            try:
                body = e.read()
            except Exception:  # noqa: BLE001
                pass
            emit("  < HTTP %s  %s" % (e.code, describe(body)))
            raise urllib.error.HTTPError(e.url, e.code, e.msg, e.headers, io.BytesIO(body)) from None     # body still readable
        except OSError as e:               # URLError, timeouts, refused connections
            emit("  < FAILED %s: %s" % (type(e).__name__, e))
            raise
        body = resp.read()
        emit("  < HTTP %s  %s" % (getattr(resp, "status", "?"), describe(body)))
        return _Replay(resp, body)

    urllib.request.urlopen = urlopen

    def undo():
        urllib.request.urlopen = original
    return undo


# ── judging one source ───────────────────────────────────────────────────────────────────────────────────────────────────

def _timed_lines(result):
    return sum(1 for l in (result.get("synced") or []) if isinstance(l, dict) and l.get("words"))


def judge(fn, artist, title):
    """Run one word-timing source. Returns (kind, text, why): kind is hit | miss | busy | error."""
    try:
        r = fn(title, artist, None, threading.Event())
    except Exception as e:  # noqa: BLE001
        return "error", "ERROR %s: %s" % (type(e).__name__, str(e)[:160]), ""
    if not isinstance(r, dict):
        return "miss", "miss", "the source returned nothing"
    if r.get("busy"):
        return "busy", "busy", str(r.get("why") or "busy")
    if r.get("found"):
        n = _timed_lines(r)
        if n >= 3:
            return "hit", "HIT  (%d word-timed lines)" % n, ""
        return "miss", "miss", str(r.get("why") or "found, but without word-by-word timing")
    return "miss", "miss", str(r.get("why") or "")


# ── command line ────────────────────────────────────────────────────────────────────────────────────────────────────────

def parse_args(argv):
    """-> (debug, only, songs). `only` is a lowercase list of source names or None; songs is [(artist, title)]."""
    debug, only, words = False, None, []
    args = list(argv)
    i = 0
    while i < len(args):
        a = args[i]
        if a == "--debug":
            debug = True
        elif a == "--only" and i + 1 < len(args):
            i += 1
            only = [x.strip().lower() for x in args[i].split(",") if x.strip()]
        elif a.startswith("--only="):
            only = [x.strip().lower() for x in a[len("--only="):].split(",") if x.strip()]
        else:
            words.append(a)
        i += 1
    if len(words) >= 2:
        songs = [(words[0], words[1])]
    elif debug:
        songs = SONGS[:1]                                  # debug output is long: one song unless asked
    else:
        songs = SONGS
    return debug, only, songs


def main(argv=None):
    debug, only, songs = parse_args(sys.argv[1:] if argv is None else argv)
    pool = list(L.WORD_PROVIDERS)
    active = [n for n, _ in pool]
    for name, fn in lyrics_sources.DISABLED_PROVIDERS:      # switched off for Lyra, but the probe may still try them
        if name not in active:
            pool.append((name, fn))
    if only:
        unknown = [o for o in only if o not in [n for n, _ in pool]]
        if unknown:
            print("Unknown source(s): " + ", ".join(unknown))
            print("Available: " + ", ".join(n for n, _ in pool))
            return 2
        providers = [(n, f) for n, f in pool if n in only]
    else:
        providers = list(L.WORD_PROVIDERS)

    limit = L._WORDS_DEADLINE                                # Lyra gives up on a word search after this many seconds
    stats = {n: [0, 0, 0, 0] for n, _ in providers}          # hits / misses / busy / errors
    nobody = []
    got = 0
    undo = install_http_debug(print) if debug else None
    try:
        for artist, title in songs:
            print("\n%s - %s" % (artist, title))
            hit_any = False
            for name, fn in providers:
                t0 = time.monotonic()
                kind, text, why = judge(fn, artist, title)
                took = time.monotonic() - t0
                if kind == "hit" and took > limit:           # an answer Lyra would no longer be waiting for
                    text = "%s but too slow: Lyra gives up after %gs (this took %.1fs)" % (text.strip(), limit, took)
                    kind = "slow"
                print("  %-12s%s  (%.1fs)" % (name, text, took))
                if why:
                    print("      why: " + why)
                row = stats[name]
                if kind == "hit":
                    row[0] += 1
                    hit_any = True
                elif kind == "busy":
                    row[2] += 1
                elif kind == "error":
                    row[3] += 1
                else:
                    row[1] += 1
            if hit_any:
                got += 1
            else:
                nobody.append((artist, title))
    finally:
        if undo:
            undo()

    print("\nSummary (hits / misses / busy / errors):")
    for name, _ in providers:
        print("  %-12s%d / %d / %d / %d" % ((name,) + tuple(stats[name])))
    print("Songs that would get word timing from at least one source: %d / %d" % (got, len(songs)))
    for artist, title in nobody:
        print("  none had it: %s - %s" % (artist, title))
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    sys.exit(main())
