"""Lyra — lyrics lookup for the island's Music tab.

Uses LRCLIB (https://lrclib.net): free, no account, no API key. Returns
time-synced lines when they exist so the UI can follow the song, otherwise
plain text. If LRCLIB is down (502/503/timeouts) or has no synced lyrics,
falls back to NetEase Cloud Music's public lyric endpoint. Answers are kept in
memory AND saved on disk (lyrics_store.py), so a song is only searched for once:
the next time it plays, even after a restart, the lyrics are there at once. A song saved only line by line is shown at
once too, and word-by-word timing is looked for in the background; when found, the saved lyrics become the word-by-word ones.

Called by ui_bridge:  GET /lyrics?title=...&artist=...&album=...&duration=SECONDS
"""

from __future__ import annotations

import difflib
import hashlib
import json
import queue
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from engine.bridge import ui
from engine.features.music import lyrics_race, lyrics_sources, lyrics_store

log = ui.log

_API = "https://lrclib.net/api"
_UA = "Lyra/1.0 (personal desktop assistant)"
_TIMEOUT = 8
_WORDS_WAIT = 1.0     # line-by-line lyrics never wait longer than this for word timing; a slower answer arrives later (words_pending)
_words_late: dict = {}   # song key -> word-timed result that finished AFTER lookup() answered, or False when there is none     # seconds to wait, after LRCLIB answered, for NetEase's word-timed version

_cache: dict[tuple, dict] = {}
_lock = threading.Lock()

_TS_RE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]")


_RETRY_CODES = (429, 500, 502, 503, 504)
_down_until = 0.0  # LRCLIB circuit breaker (monotonic time)


class _Outage(Exception):
    """LRCLIB is unreachable / erroring (as opposed to 'no lyrics for this song')."""


def _get_json(path: str, params: dict):
    global _down_until
    if time.monotonic() < _down_until:
        raise _Outage("LRCLIB marked down, skipping")
    url = f"{_API}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": _UA})
    last: Exception | None = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code not in _RETRY_CODES:
                raise  # e.g. 404 = genuinely no such track
            last = e
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = e
        if attempt < 2:
            time.sleep(0.5 * (attempt + 1))
    # Still failing after retries: stop hammering LRCLIB for a minute so the
    # fallback answers fast instead of every song waiting on dead retries.
    _down_until = time.monotonic() + 60
    raise _Outage(str(last))


def parse_lrc(text: str) -> list[dict]:
    """'[01:23.45] words' -> [{'t': ms, 'text': 'words'}], sorted by time."""
    out: list[dict] = []
    for raw in (text or "").splitlines():
        stamps = list(_TS_RE.finditer(raw))
        if not stamps:
            continue
        words = raw[stamps[-1].end():].strip()
        for m in stamps:
            frac = m.group(3) or "0"
            ms = int(m.group(1)) * 60000 + int(m.group(2)) * 1000 + int(frac.ljust(3, "0")[:3])
            out.append({"t": ms, "text": words})
    out.sort(key=lambda x: x["t"])
    return out


# NetEase's word-timed format ("YRC"), asked for with yv=1:
#   [lineStartMs,lineDurMs](wordStartMs,wordDurMs,0)word(wordStartMs,wordDurMs,0)next word ...
# Word starts are absolute (from the start of the song). A "word" can be one syllable; its text keeps its own spaces.
_YRC_LINE = re.compile(r"^\[(\d+),(\d+)\](.*)$")
_YRC_WORD = re.compile(r"\((\d+),(\d+),-?\d+\)")


def _one_blob(words: list) -> bool:
    """True when a line's "words" is ONE entry that holds several words (the whole line as a single timing): that is
    not word timing, the UI would light the full line at once. Such a line must be sent without "words"."""
    return len(words) == 1 and len(str(words[0].get("text") or "").split()) > 1


def parse_yrc(text: str) -> list[dict]:
    """YRC text -> [{'t': ms, 'text': 'whole line', 'words': [{'t': ms, 'd': ms, 'text': 'word '}, ...]}], sorted.
    Lines that are not word-timed (JSON credit lines, blanks) are skipped. Never raises."""
    out: list[dict] = []
    for raw in (text or "").splitlines():
        m = _YRC_LINE.match(raw.strip())
        if not m:
            continue
        body = m.group(3)
        marks = list(_YRC_WORD.finditer(body))
        words: list[dict] = []
        for i, mk in enumerate(marks):
            end = marks[i + 1].start() if i + 1 < len(marks) else len(body)
            piece = body[mk.end():end]
            if not piece.strip() and not piece:
                continue
            words.append({"t": int(mk.group(1)), "d": max(1, int(mk.group(2))), "text": piece})
        words = [w for w in words if w["text"] != ""]
        if not words:
            continue
        line = "".join(w["text"] for w in words).strip()
        out.append({"t": words[0]["t"], "text": line} if _one_blob(words) else {"t": words[0]["t"], "text": line, "words": words})
    out.sort(key=lambda x: x["t"])
    return out


def _clean_title(title: str) -> str:
    """'Song - Remastered 2011' / 'Song (feat. X)' -> 'Song' for the fallback search."""
    t = re.sub(r"\s*[\(\[].*?[\)\]]", "", title or "")
    t = re.sub(r"\s+-\s+.*$", "", t)
    return t.strip() or (title or "").strip()


def _shape(rec: dict) -> dict:
    if rec.get("instrumental"):
        return {"found": True, "instrumental": True, "synced": [], "plain": ""}
    synced = parse_lrc(rec.get("syncedLyrics") or "")
    plain = (rec.get("plainLyrics") or "").strip()
    if not synced and not plain:
        return {"found": False}
    return {"found": True, "instrumental": False, "synced": synced, "plain": plain}


# ── Fallback: NetEase Cloud Music (public endpoints, no key) ────────────────
_NE_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Referer": "https://music.163.com/",
}
_NE_CREDIT = re.compile(r"^\s*(作词|作曲|编曲|制作人|混音|母带|监制|录音|词|曲)\s*[:：]")


_norm = lyrics_sources.fold                # accents folded, every script kept (it used to delete accented letters and Hangul / kana / Cyrillic)


_NE_COOKIE = {"Cookie": "os=pc; appver=1.5.0.75771"}      # the classic search endpoints below expect the desktop app's cookie


def _ne_json(url: str, data: dict | None = None):
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    classic = "/api/search/pc" in url or url.endswith("/api/search/get")
    req = urllib.request.Request(url, data=body, headers={**_NE_HEADERS, **(_NE_COOKIE if classic else {})})
    with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _as_dict(x) -> dict:
    """NetEase sometimes answers with a string / list / None where an object is expected (rate limit, region block,
    changed shape). Treat anything that is not a dict as empty instead of crashing on .get()."""
    return x if isinstance(x, dict) else {}


def _as_list(x) -> list:
    return x if isinstance(x, list) else []


# Word-by-word lyrics are NOT served by the plain /api/song/lyric endpoint (that one is line-by-line only, whatever flags
# are added). They come from NetEase's own app endpoint /eapi/song/lyric/v1, whose request is AES-encrypted the way the
# NetEase desktop app does it. Needs the optional "cryptography" package (requirements-optional.txt).
_EAPI_URL = "https://interface3.music.163.com/eapi/song/lyric/v1"
_EAPI_PATH = "/api/song/lyric/v1"
_EAPI_KEY = b"e82ckenh8dichen8"
_EAPI_COOKIE = "os=pc; appver=2.10.2.200154; osver=Microsoft-Windows-10-Professional-build-19045-64bit; channel=netease; __csrf="
_EAPI_UA = ("Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 "
            "Chrome/91.0.4472.164 NeteaseMusicDesktop/2.10.2.200154")


def _eapi_params(path: str, payload: dict) -> str:
    """The encrypted `params` value of an eapi request (hex, upper case)."""
    from cryptography.hazmat.primitives import padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    text = json.dumps(payload, separators=(",", ":"))
    digest = hashlib.md5(f"nobody{path}use{text}md5forencrypt".encode()).hexdigest()
    data = f"{path}-36cd479b6b5-{text}-36cd479b6b5-{digest}".encode()
    padder = padding.PKCS7(128).padder()
    padded = padder.update(data) + padder.finalize()
    enc = Cipher(algorithms.AES(_EAPI_KEY), modes.ECB()).encryptor()
    return (enc.update(padded) + enc.finalize()).hex().upper()


def _eapi_lyric(song_id) -> dict:
    """NetEase's lyric/v1 answer (has "yrc" when the song has word-by-word lyrics). Raises on any failure."""
    payload = {
        "id": song_id, "cp": False, "tv": 0, "lv": 0, "rv": 0, "kv": 0, "yv": 0, "ytv": 0, "yrv": 0,
        "csrf_token": "",
        "header": {"os": "pc", "appver": "2.10.2.200154", "osver": "Microsoft-Windows-10-Professional-build-19045-64bit",
                   "channel": "netease", "__csrf": "", "requestId": str(int(time.time() * 1000))},
    }
    body = urllib.parse.urlencode({"params": _eapi_params(_EAPI_PATH, payload)}).encode()
    req = urllib.request.Request(_EAPI_URL, data=body, headers={
        "User-Agent": _EAPI_UA, "Referer": "https://music.163.com/", "Cookie": _EAPI_COOKIE,
        "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=_TIMEOUT) as resp:
        return _as_dict(json.loads(resp.read().decode("utf-8")))


# ── Word-by-word from Apple Music's lyrics, through the community proxy lyrics.paxsenix.org (no account, no key) ──
# 1) iTunes search (public) finds the Apple track id, 2) the proxy returns Apple's syllable-timed lyrics for that id.
# Third-party service: it can change or go down; every failure here is logged and simply leaves the song line by line.
_PAX_URL = "https://lyrics.paxsenix.org/apple-music/lyrics"
_ITUNES_URL = "https://itunes.apple.com/search"
_NO_SPACE_BEFORE = (",", ".", "?", "!", ":", ";", ")", "]", "}", "'", "\u2019")


_BUSY_CODES = (429, 502, 503, 504)       # "busy / try again later": not a missing song, and not a dead network


def _retry_after(e: Exception) -> float:
    """Seconds a 'Retry-After' header asks for (0 when absent or not a number)."""
    try:
        return max(0.0, float(getattr(e, "headers", None).get("Retry-After")))
    except (AttributeError, TypeError, ValueError):
        return 0.0


def _is_timeout(e: Exception) -> bool:
    return isinstance(e, TimeoutError) or (isinstance(e, urllib.error.URLError) and isinstance(e.reason, TimeoutError))


def _plain_get_json(url: str, params: dict, timeout: float = 8, tries: int = 1, stop: "threading.Event | None" = None,
                    backoff: tuple = (0.8,)):
    """GET -> JSON. `tries` > 1 retries busy answers (429/5xx) and timeouts (the community proxy is flaky).
    `backoff`: seconds to wait before the 2nd, 3rd ... attempt (the last value repeats); a Retry-After header can make a
    wait longer (never beyond 10 s). `stop` ends the waits at once with InterruptedError (the race is over)."""
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params), headers={"User-Agent": _UA})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.HTTPError, TimeoutError, urllib.error.URLError, OSError) as e:
            retryable = not isinstance(e, urllib.error.HTTPError) or e.code >= 500 or e.code == 429
            if attempt + 1 >= tries or not retryable:
                raise
            wait = max(backoff[min(attempt, len(backoff) - 1)], min(_retry_after(e), 10.0))
            if stop is not None:
                if stop.wait(wait):
                    raise InterruptedError("stopped while waiting to retry") from e
            else:
                time.sleep(wait)


def _num(*vals):
    for v in vals:
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return int(v)
    return None


def parse_apple_lyrics(resp) -> list[dict]:
    """Paxsenix/Apple answer -> [{'t', 'text', 'words': [{'t','d','text'}]}] (same shape as parse_yrc). Lines Apple gives
    without per-word times come back without "words". Backing-vocal rows are left out. Never raises."""
    rows = _as_list(_as_dict(resp).get("content") if isinstance(resp, dict) else resp)
    out: list[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        row_t = _num(row.get("timestamp"), row.get("start"))
        row_end = _num(row.get("endtime"), row.get("end"))
        if row_t is None or row.get("background") is True and not row.get("text"):
            continue
        parts = [p for p in _as_list(row.get("text")) if isinstance(p, dict) and str(p.get("text") or "").strip()]
        if not parts:
            continue
        words: list[dict] = []
        for i, p in enumerate(parts):
            t = _num(p.get("timestamp"), p.get("start"))
            if t is None:
                words = []
                break
            nxt = _num(parts[i + 1].get("timestamp"), parts[i + 1].get("start")) if i + 1 < len(parts) else None
            end = _num(p.get("endtime"), p.get("end"), nxt, row_end)
            body = str(p.get("text"))
            attached = bool(p.get("part"))            # "part": this piece continues into the next one (a syllable)
            more = i + 1 < len(parts)
            if more and not attached and not str(parts[i + 1].get("text")).startswith(_NO_SPACE_BEFORE):
                body += " "
            words.append({"t": t, "d": max(1, (end - t) if end is not None else 300), "text": body})
        text = "".join(str(p.get("text")) if (i + 1 < len(parts) and parts[i].get("part")) else str(p.get("text")) + " "
                       for i, p in enumerate(parts)).strip()
        line = {"t": words[0]["t"] if words else row_t, "text": "".join(w["text"] for w in words).strip() if words else text}
        if words and not _one_blob(words):
            line["words"] = words
        out.append(line)
    out.sort(key=lambda x: x["t"])
    return out


_APPLE_STOREFRONTS = ("US", "GB", "FR", "DE", "JP", "BR")      # tried in this order, only while the earlier ones have no match


def _apple_track_id(title: str, artist: str, duration: int | None, country: str = "US"):
    res = _as_dict(_plain_get_json(_ITUNES_URL, {"term": f"{_clean_title(title)} {artist}", "entity": "song",
                                                  "limit": 8, "country": country}))
    want_a = _norm(artist.split(",")[0].split("&")[0])
    want_t = _norm(_clean_title(title))
    for s in _as_list(res.get("results")):
        if not isinstance(s, dict):
            continue
        got_a, got_t = _norm(str(s.get("artistName") or "")), _norm(str(s.get("trackName") or ""))
        if want_a and got_a and want_a not in got_a and got_a not in want_a:
            continue
        if want_t and got_t and want_t not in got_t and got_t not in want_t:
            continue
        ms = s.get("trackTimeMillis")
        if duration and isinstance(ms, (int, float)) and abs(ms / 1000 - duration) > 12:
            continue
        if s.get("trackId") is not None:
            return s["trackId"]
    return None


# The proxy answers 503 / is slow for songs it has not cached yet (it starts fetching them on the first ask), so a
# busy answer is retried patiently: 5 asks with 2 s, 3 s, 4 s and 6 s in between. Still busy after that is a MISS, not a
# failure: the race's circuit breaker must not switch Apple off for 10 minutes because a few songs were slow. Only when
# the proxy has been busy for _PAX_STREAK_MAX songs in a row (it is probably down) does a song get a single quick ask.
_PAX_TRIES = 5
_PAX_BACKOFF = (2.0, 3.0, 4.0, 6.0)
_PAX_TIMEOUT = 20
_PAX_STREAK_MAX = 5
_pax_lock = threading.Lock()
_pax_streak = 0                                   # songs in a row that ended busy


def _pax_note(busy: bool) -> None:
    global _pax_streak
    with _pax_lock:
        _pax_streak = _pax_streak + 1 if busy else 0


def _pax_tries() -> int:
    with _pax_lock:
        return _PAX_TRIES if _pax_streak < _PAX_STREAK_MAX else 1


def _apple_word_lookup(title: str, artist: str, duration: int | None, stop: "threading.Event | None" = None) -> dict:
    asked: set = set()
    for country in _APPLE_STOREFRONTS:
        if stop is not None and stop.is_set():
            return {"found": False}               # another source already won: nothing to report
        tid = _apple_track_id(title, artist, duration, country)
        if tid is None or tid in asked:
            continue
        asked.add(tid)
        tries = _pax_tries()
        try:
            resp = _plain_get_json(_PAX_URL, {"id": tid}, timeout=_PAX_TIMEOUT, tries=tries, stop=stop, backoff=_PAX_BACKOFF)
        except InterruptedError:                  # another source already won
            return {"found": False}
        except (urllib.error.HTTPError, TimeoutError, urllib.error.URLError) as e:
            code = e.code if isinstance(e, urllib.error.HTTPError) else None
            if code == 404:                       # the proxy has no lyrics for this id: a plain miss
                _pax_note(False)
                return {"found": False, "why": "the Apple lyrics proxy has no lyrics for this id (404)"}
            if (code in _BUSY_CODES) or _is_timeout(e):
                _pax_note(True)
                what = f"HTTP {code}" if code else "no answer in time"
                log.info("lyrics: Apple Music proxy busy for %r (%s, %d ask%s); counted as a miss", title, what, tries, "" if tries == 1 else "s")
                return {"found": False, "busy": code or 408, "why": f"the Apple lyrics proxy was busy ({what}) after {tries} ask{'' if tries == 1 else 's'}"}
            raise
        _pax_note(False)
        lines = parse_apple_lyrics(resp)
        timed = sum(1 for l in lines if l.get("words"))
        log.info("lyrics: Apple Music %s track %s for %r: %d lines, %d word-timed", country, tid, title, len(lines), timed)
        if timed:
            return {"found": True, "instrumental": False, "synced": lines, "plain": "", "word_timed": True, "source": "apple"}
        if len(asked) >= 2:                       # at most two ids go to the community proxy
            return {"found": False, "why": f"Apple has the song (id {tid}) but no word timing for it"}
    if not asked:
        log.info("lyrics: Apple Music: no matching track for %r - %r", artist, title)
        return {"found": False, "why": "iTunes search found no matching track"}
    return {"found": False, "why": "Apple has the song but no word timing for it"}


# The "/web" search answered every song with HTTP 200 and an EMPTY result on a real run (probe: "no songs (code 200)"). The
# classic search endpoints next to it are tried one after the other, only while the one before had no songs; the first
# that has songs is used (and logged, so ui.log says which one works).
_NE_SEARCH_URLS = (
    "https://music.163.com/api/search/get/web?csrf_token=",
    "https://music.163.com/api/search/pc",
    "https://music.163.com/api/search/get",
)


def _ne_search(term: str) -> tuple[list, str]:
    """-> (songs, why). Raises only when EVERY endpoint failed to answer at all (an outage); an endpoint that answers with
    no songs just moves on to the next one."""
    tried: list[str] = []
    first_exc: Exception | None = None
    answered = False
    for url in _NE_SEARCH_URLS:
        path = urllib.parse.urlsplit(url).path
        try:
            res = _as_dict(_ne_json(url, {"s": term, "type": 1, "offset": 0, "limit": 8}))
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:      # ValueError: an HTML block page, not JSON
            first_exc = first_exc or e
            tried.append(f"{path}: {type(e).__name__}")
            continue
        answered = True
        songs = _as_list(_as_dict(res.get("result")).get("songs"))
        if songs:
            if url != _NE_SEARCH_URLS[0]:
                log.info("lyrics: NetEase search answered on %s (the first endpoint had no songs)", path)
            return songs, ""
        tried.append(f"{path}: code {res.get('code')!r}" + (f", msg {res.get('msg')!r}" if res.get("msg") else "") + ", no songs")
    if not answered and first_exc is not None:
        raise first_exc
    return [], "NetEase search returned no songs (" + "; ".join(tried) + ")"


def _netease_lookup(title: str, artist: str, duration: int | None, want_words: bool = False) -> dict:
    """Search NetEase for the track and return its LRC in the same shape as _shape().
    With want_words, only a result that has word-by-word timing counts (lines carry a "words" list).
    Defensive on purpose: every part of the response is checked for its type (see _as_dict)."""
    # Say WHY a miss is a miss (shown by scripts/probe_word_lyrics.py and in ui.log): a search that is blocked or answers
    # in a new shape looks exactly like "no such song" otherwise.
    songs, why = _ne_search(f"{_clean_title(title)} {artist}")
    if songs:
        why = f"{len(songs)} song(s) in the search, none matched the artist / title / length"
    want_a = _norm(artist.split(",")[0].split("&")[0])
    want_t = _norm(_clean_title(title))
    for sng in songs:
        if not isinstance(sng, dict):
            continue
        arts = _as_list(sng.get("artists") or sng.get("ar"))
        names = [_norm(a.get("name", "") if isinstance(a, dict) else str(a)) for a in arts]
        if want_a and not any(want_a in n or n in want_a for n in names if n):
            continue
        got_t = _norm(str(sng.get("name") or ""))
        if want_t and got_t and want_t not in got_t and got_t not in want_t:
            continue
        dur_ms = sng.get("duration") or sng.get("dt")
        if duration and isinstance(dur_ms, (int, float)) and abs(dur_ms / 1000 - duration) > 8:
            continue
        sid = sng.get("id")
        if sid is None:
            continue
        ev = _eapi_lyric(sid)                       # word-by-word (raises when cryptography is missing / the call fails)
        y = ev.get("yrc")
        ytxt = y.get("lyric") if isinstance(y, dict) else (y if isinstance(y, str) else "")
        yrc = [l for l in parse_yrc(ytxt if isinstance(ytxt, str) else "") if not _NE_CREDIT.match(l["text"])]
        log.info("lyrics: NetEase word timing for %r: song %s, keys=%s, word-timed lines=%d",
                 title, sid, sorted(ev.keys())[:8], len(yrc))
        if yrc:
            return {"found": True, "instrumental": False, "synced": yrc, "plain": "", "word_timed": True}
        why = (f"NetEase song {sid}: the lyric answer has no word timing (code {ev.get('code')!r}, "
               f"keys {sorted(ev.keys())[:8]}{', yrc present but empty' if y else ''})")
        if want_words:
            continue
        lyr = _as_dict(_ne_json(
            "https://music.163.com/api/song/lyric?" + urllib.parse.urlencode({"id": sid, "lv": 1, "kv": 1, "tv": -1})))
        lrc = _as_dict(lyr.get("lrc")).get("lyric")
        synced = [l for l in parse_lrc(lrc if isinstance(lrc, str) else "") if not _NE_CREDIT.match(l["text"])]
        if synced:
            return {"found": True, "instrumental": False, "synced": synced, "plain": ""}
    return {"found": False, "why": why}


def _lrclib_lookup(title: str, artist: str, album: str, duration: int | None) -> dict:
    result: dict = {"found": False}
    # 1) exact match (title + artist + album + duration)
    params = {"track_name": title, "artist_name": artist}
    if album:
        params["album_name"] = album
    if duration:
        params["duration"] = int(duration)
    try:
        result = _shape(_get_json("get", params))
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise _Outage(str(e))

    # 2) looser search (handles "- Remastered", "(feat. ...)", album mismatches)
    if not result.get("found") or (not result.get("synced") and not result.get("instrumental")):
        hits = _get_json("search", {"track_name": _clean_title(title), "artist_name": artist})
        best = None
        for h in hits if isinstance(hits, list) else []:
            if duration and h.get("duration") and abs(float(h["duration"]) - duration) > 6:
                continue
            shaped = _shape(h)
            if not shaped.get("found"):
                continue
            if shaped.get("synced"):
                best = shaped
                break
            best = best or shaped
        if best and (not result.get("found") or best.get("synced")):
            result = best
    return result


def _norm_line(text: str) -> str:
    """A lyric line reduced to its letters and digits (any language), lower case: 'Ain't In LA!' -> 'aintinla'."""
    return re.sub(r"[\W_]+", "", (text or "").lower())


def _same_line(a: str, b: str) -> bool:
    if not a or not b:
        return False
    if a == b:
        return True
    short, long_ = (a, b) if len(a) <= len(b) else (b, a)
    if len(short) < 6:
        return False
    if len(short) >= 0.7 * len(long_) and short in long_:      # '(oh)' on one side only
        return True
    # The same line written a little differently by two services: an ad-lib ('Uh, back it up' / 'Back it up'), a spelling
    # ("doin'" / 'doing'), a trailing word, a clean / explicit word. Measured on real pairs: those score 0.71-0.95, two different
    # lines of a song 0.19-0.50. One line proves nothing: a whole song still has to clear _SAME_MIN_MATCH of its lines.
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return sm.real_quick_ratio() >= _SAME_LINE_RATIO and sm.quick_ratio() >= _SAME_LINE_RATIO and sm.ratio() >= _SAME_LINE_RATIO


# Word timing is only trusted when it is the SAME lyrics on the SAME clock as the line-timed ones.
_SAME_LINE_RATIO = 0.70        # two lines "read the same" when this much of their letters agree (see _same_line)
_SAME_MIN_MATCH = 0.6          # share of the candidate's lines that read the same as one of ours
_SAME_MAX_SHIFT_MS = 2500      # median distance between a matched line's two time stamps


def same_lyrics(have: list[dict], cand: list[dict]) -> bool:
    """Is `cand` (NetEase, word-timed) the same lyrics as `have` (LRCLIB, line-timed), on the same clock?

    A similar number of lines is not enough: another edit, a remix or a live version has similar lines at other
    times, and word timing from it would fill the words at the wrong moment. So most lines must read the same AND their
    time stamps must agree. When this says no, the song stays line by line: nothing is guessed."""
    if not have or not cand:
        return False
    if abs(len(cand) - len(have)) > max(2, len(have) // 4):
        return False
    ours = [(_norm_line(l.get("text", "")), int(l.get("t", 0))) for l in have]
    ours = [(n, t) for n, t in ours if n]
    deltas: list[int] = []
    wanted = 0
    for l in cand:
        n = _norm_line(l.get("text", ""))
        if not n:
            continue
        wanted += 1
        t = int(l.get("t", 0))
        near = [abs(t - ot) for on, ot in ours if _same_line(n, on)]      # a repeated chorus line: the nearest one counts
        if near:
            deltas.append(min(near))
    if not wanted or len(deltas) < _SAME_MIN_MATCH * wanted:
        return False
    deltas.sort()
    return deltas[len(deltas) // 2] <= _SAME_MAX_SHIFT_MS


def text_shift(have: list[dict], cand: list[dict]):
    """(same_text, median_shift_ms): do most lines of `cand` read like lines of `have`, whatever their clock, and how far
    apart (median, ms; cand minus have) are the matching lines. Used for Apple Music, whose clock is the streaming master's."""
    if not have or not cand or abs(len(cand) - len(have)) > max(2, len(have) // 4):
        return False, 0
    ours = [(_norm_line(l.get("text", "")), int(l.get("t", 0))) for l in have]
    ours = [(n, t) for n, t in ours if n]
    shifts: list[int] = []
    wanted = 0
    for l in cand:
        n = _norm_line(l.get("text", ""))
        if not n:
            continue
        wanted += 1
        t = int(l.get("t", 0))
        near = [t - ot for on, ot in ours if _same_line(n, on)]
        if near:
            shifts.append(min(near, key=abs))
    if not wanted or len(shifts) < _SAME_MIN_MATCH * wanted:
        return False, 0
    shifts.sort()
    return True, shifts[len(shifts) // 2]


def _merge_words(result: dict, wr: dict, artist: str, title: str) -> dict:
    """Swap in the word-timed lyrics `wr` when it is really the same song (see text_shift / same_lyrics)."""
    if not wr or result.get("instrumental"):
        return result
    have = result.get("synced") or []
    if wr.get("source") == "apple" and have:
        # Apple's clock is the streaming master's (the one Spotify plays), LRCLIB's may be another edit: when the
        # text is the same, Apple's times win even if the two clocks disagree.
        same, shift = text_shift(have, wr["synced"])
        if same:
            log.info("lyrics: using Apple Music timing for %r - %r (it differs from LRCLIB by %+d ms)", artist, title, shift)
            return wr
        log.info("lyrics: Apple Music lyrics for %r - %r read differently from LRCLIB; staying line by line", artist, title)
        return result
    if not have or same_lyrics(have, wr["synced"]):
        return wr
    log.info("lyrics: word timing for %r - %r is another version of the song; staying line by line", artist, title)
    return result


# Every word-by-word source, raced (lyrics_race.py). Same signature: fn(title, artist, duration, stop).
WORD_PROVIDERS = [
    ("apple", lambda t, a, d, stop: _apple_word_lookup(t, a, d, stop)),    # looked up by name when called, so tests can replace them
    ("netease", lambda t, a, d, stop: _netease_lookup(t, a, d, want_words=True)),
    *lyrics_sources.PROVIDERS,
]
_LINES_HEAD_START = 2.0       # NetEase joins the line-by-line search when LRCLIB has not answered after this many seconds
_BASE_WAIT = None             # a word-timed answer waits for the line-by-line text it must be checked against, however long that takes (None = no limit;
                              # the line search always ends: lookup() sets base_ready in a finally)
_WORDS_DEADLINE = float("inf")   # NO time limit for word timing: the race ends when a source has an answer that passes, or when every source has answered
                         # (each one has its own network timeouts, so it always ends). Apple's proxy needs 15-25 s for songs it has not cached and
                         # sometimes much longer; the lines are on screen at once, so a slow word-timing answer is fine. The search runs in the
                         # background and the answer is SAVED (lyrics_store.py) when it arrives, even if nobody is looking any more. The player keeps
                         # asking for as long as the answer says words_pending: see loadLyrics() in desktop/src/windows/island/views/music.ts (no cap).
_word_slots = threading.BoundedSemaphore(3)   # at most this many word searches at once (skipping through a playlist must not flood the sources)


def _line_search(title: str, artist: str, album: str, duration: int | None) -> tuple[dict, str | None]:
    """Line-by-line lyrics as fast as possible. LRCLIB goes first; NetEase joins when LRCLIB is slow (or has nothing synced),
    and whichever has time-synced lines first wins. Returns (result, error): error only when nothing was found AND a
    service failed (so the caller does not cache an outage)."""
    q: "queue.Queue[tuple[str, dict | None, Exception | None]]" = queue.Queue()

    def run(name, fn):
        try:
            q.put((name, fn(), None))
        except Exception as e:  # noqa: BLE001
            q.put((name, None, e))

    def start(name, fn):
        threading.Thread(target=run, args=(name, fn), name=f"lyra-lyrics-{name}", daemon=True).start()

    start("lrclib", lambda: _lrclib_lookup(title, artist, album, duration))
    started = {"lrclib"}
    got: dict = {}
    t0 = time.monotonic()
    while True:
        wait = None if "netease" in started else max(0.05, _LINES_HEAD_START - (time.monotonic() - t0))
        try:
            name, res, err = q.get(timeout=wait)
        except queue.Empty:                                   # LRCLIB is slow: NetEase joins in
            start("netease", lambda: _netease_lookup(title, artist, duration))
            started.add("netease")
            continue
        got[name] = (res, err)
        if err is not None:
            log.warning("lyrics: %s failed for %r - %r: %s", name, artist, title, err)
        if res and res.get("found") and (res.get("synced") or res.get("instrumental")):
            return res, None                                  # synced lines (or a known instrumental): done
        if "netease" not in started:                          # LRCLIB answered without synced lines: fall back as before
            start("netease", lambda: _netease_lookup(title, artist, duration))
            started.add("netease")
        if len(got) >= len(started):
            break
    for name in ("netease", "lrclib"):                        # nothing synced: plain text if anyone has it
        res = (got.get(name) or (None, None))[0]
        if res and res.get("found"):
            return res, None
    errs = [str(e) for _, e in got.values() if e is not None]
    return {"found": False}, (errs[0] if errs else None)


def _upgrade_from_disk(key: tuple, title: str, artist: str, duration: int | None, base: dict) -> dict:
    """`base` was saved line by line (no word timing). Show it at once and look for word-by-word timing in the background:
    found -> the saved file becomes the word-by-word version and the player gets it on its next ask (it asks again while the
    answer says words_pending); not found -> the lines stay, and the song is not searched again for lyrics_store.WORDS_RECHECK."""
    if not WORD_PROVIDERS or not _word_slots.acquire(blocking=False):      # nothing to ask, or too many searches running: next play
        with _lock:
            _cache[key] = base
        return base
    pending = dict(base, words_pending=True)
    with _lock:
        _words_late.pop(key, None)                  # an old answer of this process must not be mistaken for this search
        _cache[key] = pending

    def job() -> None:
        outcome: dict = {}
        wr = None
        try:
            wr = lyrics_race.race(WORD_PROVIDERS, title, artist, duration, lambda r: _merge_words(base, r, artist, title) is r,
                                  deadline_s=_WORDS_DEADLINE, outcome=outcome)
        except Exception as e:  # noqa: BLE001
            outcome["errors"] = outcome.get("errors", 0) + 1
            log.info("lyrics: no word timing for %r - %r: %s: %s", artist, title, type(e).__name__, str(e)[:120])
        finally:
            _word_slots.release()
            final = _merge_words(base, wr, artist, title) if wr else base
            with _lock:
                _cache[key] = final                 # no longer pending: the player's next ask gets the final answer
            try:
                if final.get("word_timed"):
                    lyrics_store.put(title, artist, duration, final)               # the saved lines become word by word, for good
                elif not (outcome.get("timed_out") or outcome.get("errors") or outcome.get("paused")):
                    lyrics_store.mark_words_checked(title, artist, duration)        # every source answered "no": rest for a while
            except Exception:  # noqa: BLE001
                pass

    threading.Thread(target=job, name="lyra-lyrics-upgrade", daemon=True).start()
    return pending


def lookup(title: str, artist: str, album: str = "", duration: int | None = None) -> dict:
    title, artist, album = (title or "").strip(), (artist or "").strip(), (album or "").strip()
    if not title or not artist:
        return {"found": False}
    key = (title.lower(), artist.lower(), album.lower(), duration or 0)
    persist_late = None
    with _lock:
        hit = _cache.get(key)
        if hit is not None and hit.get("words_pending"):
            late = _words_late.get(key)
            if late is not None:                            # the slow word-timing lookup has finished since
                hit = _merge_words({k: v for k, v in hit.items() if k != "words_pending"}, late, artist, title) if late else \
                      {k: v for k, v in hit.items() if k != "words_pending"}
                _cache[key] = hit
                persist_late = hit
    if hit is not None:
        if persist_late is not None:
            lyrics_store.put(title, artist, duration, persist_late,
                             ttl=None if persist_late.get("word_timed") else lyrics_store.TTL_RETRY)     # saved for next time
        return hit

    # Saved on disk from an earlier session (or earlier today): no network, no waiting.
    saved = lyrics_store.get_entry(title, artist, duration)
    if saved is not None:
        have, meta = saved
        if lyrics_store.needs_words(have, meta):
            return _upgrade_from_disk(key, title, artist, duration, have)      # lines now, word timing when it turns up
        with _lock:
            _cache[key] = have
        return have

    base_box: dict = {}
    base_ready = threading.Event()
    words_box: dict = {}
    outcome: dict = {}                     # how the word race ended (lyrics_race.race): timed_out / errors / paused / skipped
    late_state: dict = {"base": None}      # set when lookup() answered line by line and the word search is still running

    def _accept(wr: dict) -> bool:
        """A word-timed answer counts once it is checked against the line-by-line text (same song, same clock)."""
        if not base_ready.wait(timeout=_BASE_WAIT):
            return False
        base = base_box.get("r") or {"found": False}
        if base.get("instrumental"):
            return False
        return _merge_words(base, wr, artist, title) is wr

    def _inconclusive() -> bool:
        """The word search did not really finish (ran out of time, a source unreachable, no free slot): a lines-only answer is
        then only kept for a short while, so the song is searched again soon instead of being locked out for two weeks."""
        return bool(outcome.get("timed_out") or outcome.get("errors") or outcome.get("paused") or outcome.get("skipped"))

    def _save(res: dict, unsure: bool = False) -> None:
        retry_soon = bool(res.get("found")) and not res.get("word_timed") and (unsure or _inconclusive())
        checked = time.time() if res.get("found") and not res.get("word_timed") and not retry_soon else None   # every source said no
        lyrics_store.put(title, artist, duration, res, ttl=lyrics_store.TTL_RETRY if retry_soon else None, words_checked=checked)

    def _finish_late() -> None:
        """The word search ended AFTER lookup() had answered line by line: settle the song now (merge the words, or keep
        the lines) and save it, so it never has to be searched again, even if the player does not ask a second time."""
        with _lock:
            base = late_state["base"]
        if base is None:
            return
        wr = words_box.get("r")
        final = _merge_words(base, wr, artist, title) if wr else base
        with _lock:
            _cache[key] = final
        _save(final)

    def _words_job() -> None:       # every word-by-word source races from the first moment, next to the line-by-line search
        try:
            wr = lyrics_race.race(WORD_PROVIDERS, title, artist, duration, _accept, deadline_s=_WORDS_DEADLINE, outcome=outcome)
            if wr:
                words_box["r"] = wr
        except Exception as e:  # noqa: BLE001
            outcome["errors"] = outcome.get("errors", 0) + 1
            hint = " (install it: pip install cryptography)" if isinstance(e, ImportError) else ""
            log.info("lyrics: no word timing for %r - %r: %s: %s%s", artist, title, type(e).__name__, str(e)[:120], hint)
        finally:
            _word_slots.release()
            _words_late[key] = words_box.get("r") or False       # also when it finishes after lookup() has answered
            _finish_late()

    words_thread = None
    if _word_slots.acquire(blocking=False):
        words_thread = threading.Thread(target=_words_job, name="lyra-lyrics-words", daemon=True)
        words_thread.start()
    else:
        outcome["skipped"] = True                                # too many word searches running: lines only, looked at again soon
        log.info("lyrics: %d word searches already running; %r - %r stays line by line for now", 3, artist, title)

    try:
        result, lrclib_err = _line_search(title, artist, album, duration)
        base_box["r"] = result
    finally:
        base_ready.set()                                     # also when the line search crashed: the word search must never wait for ever

    if lrclib_err and not result.get("found"):
        # Do not cache outages: the next attempt should retry.
        return {"found": False, "error": lrclib_err}

    # Word-by-word timing: the first source that is the same song on the same clock. Otherwise the song stays line by line
    # (the player never guesses where the words fall inside a line).
    if words_thread is not None:
        words_thread.join(timeout=_WORDS_WAIT)
    still_searching = words_thread is not None and words_thread.is_alive()
    wr = words_box.get("r")                                # read AFTER the check: a search that ended in between has its answer here
    if wr:
        result = _merge_words(result, wr, artist, title)
    elif still_searching and not result.get("instrumental"):
        # Still searching: answer now (line by line, plain text, or "nothing yet" when no line source has the song: a word-timed
        # source can still turn it up) and tell the player to ask again shortly. Never dropped, however long the search takes.
        with _lock:
            late_state["base"] = result
        result = dict(result, words_pending=True)

    with _lock:
        _cache[key] = result
    _save(result)                                          # ignored while words_pending: saved when the word search ends
    return result
