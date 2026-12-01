"""Lyra — extra word-by-word lyric sources for the race (lyrics_race.py).

  kugou        Kugou Music "KRC": word timing, very large catalogue (also Western pop).
  musixmatch   Musixmatch "richsync": word timing, the biggest Western catalogue. Uses the web player's own anonymous
               token, so it can be switched off by the service at any time; the race copes (circuit breaker).
               Two steps, like the players that use it: 1) find the track: the macro call macro.subtitles.get, whose
               "matcher.track.get" part names the track (calling matcher.track.get itself is a 404 on this server),
               track.search as a second try; 2) ask for that track's richsync (track.richsync.get). The macro's own
               "richsync" part never had anything in it, which is why it answered fast and never hit.

Both are unofficial, public-facing endpoints that people use for personal players. They may change or block without
notice, which is why nothing here is trusted until the caller has checked the lyrics against the line-by-line text
(lyrics._merge_words). Every function raises on a network error and returns {"found": False} for a plain miss; a miss
carries a short "why" (shown by scripts/probe_word_lyrics.py and in ui.log) so a source that never hits can be diagnosed.
Run scripts/probe_word_lyrics.py to see which of them work on your network.

This module must not import lyrics.py (lyrics.py imports this one).
"""

from __future__ import annotations

import base64
import json
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zlib

_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


# ── small shared helpers ────────────────────────────────────────────────────

def _get_json(url: str, params: dict, headers: "dict | None" = None, timeout: float = 8.0):
    req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params), headers={"User-Agent": _UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def _d(x) -> dict:
    return x if isinstance(x, dict) else {}


def _l(x) -> list:
    return x if isinstance(x, list) else []


def _clean(title: str) -> str:
    t = re.sub(r"\s*[\(\[].*?[\)\]]", "", title or "")
    t = re.sub(r"\s+-\s+.*$", "", t)
    return t.strip() or (title or "").strip()


def fold(x: str) -> str:
    """A title / artist reduced for comparing: lower case, accents folded (e -> e, i -> i, o -> o), everything that is not a
    letter or digit of ANY script removed. 'Titi Me Pregunto' and 'Titi Me Preguntó' are the same song, and the same word
    in Hangul, kana, Cyrillic or Arabic stays itself (it used to be deleted, so such a title compared as empty)."""
    out = []
    for ch in (x or "").lower():
        if ch.isascii():
            out.append(ch)
            continue
        base = "".join(c for c in unicodedata.normalize("NFKD", ch) if not unicodedata.combining(c))
        out.append(base if base and base.isascii() else ch)      # only Latin accents fold; kana, Hangul, CJK ... stay as they are
    return re.sub(r"[\W_]+", "", "".join(out))


_norm = fold


def _same_song(want_title: str, want_artist: str, got_title: str, got_artist: str = "") -> bool:
    """Loose match: the wanted title and first artist each appear in what the service calls the song (either direction)."""
    wt, wa = _norm(_clean(want_title)), _norm(want_artist.split(",")[0].split("&")[0])
    gt, ga = _norm(got_title), _norm(got_artist)
    if wt and gt and wt not in gt and gt not in wt:
        return False
    if wa and ga and wa not in ga and ga not in wa and wa not in gt:     # Kugou often puts "Artist - Title" in the title
        return False
    return True


_CREDIT = re.compile(r"^\s*(作词|作曲|编曲|制作人|混音|母带|监制|录音|词|曲|lyrics?|music|composer|producer|arranger|written)\s*[:：]", re.I)


# ── Kugou KRC ───────────────────────────────────────────────────────────────
# KRC text:  [lineStartMs,lineDurMs]<offsetMs,durMs,0>word<offsetMs,durMs,0>next ...   (offsets are from the line's start)
_KRC_KEY = bytes([0x40, 0x47, 0x61, 0x77, 0x5E, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2D, 0xCE, 0xD2, 0x6E, 0x69])
_KRC_LINE = re.compile(r"^\[(\d+),(\d+)\](.*)$")
_KRC_WORD = re.compile(r"<(\d+),(\d+),-?\d+>")


def decode_krc(content_b64: str) -> str:
    """The `content` of Kugou's download answer -> KRC text. 'krc1' + bytes xor-ed with a fixed 16 byte key, then zlib."""
    raw = base64.b64decode(content_b64)
    if raw[:4] == b"krc1":
        raw = raw[4:]
    plain = bytes(b ^ _KRC_KEY[i % len(_KRC_KEY)] for i, b in enumerate(raw))
    return zlib.decompress(plain).decode("utf-8", "replace")


def encode_krc(text: str) -> str:
    """Inverse of decode_krc (only used by the tests, to prove the round trip)."""
    z = zlib.compress(text.encode("utf-8"))
    return base64.b64encode(b"krc1" + bytes(b ^ _KRC_KEY[i % len(_KRC_KEY)] for i, b in enumerate(z))).decode("ascii")


def _one_blob(words: list) -> bool:
    """One "words" entry that holds several words = the whole line as one timing, not word timing (see lyrics._one_blob)."""
    return len(words) == 1 and len(str(words[0].get("text") or "").split()) > 1


def parse_krc(text: str) -> list:
    """KRC text -> [{'t', 'text', 'words': [{'t','d','text'}]}] sorted, same shape as lyrics.parse_yrc. Never raises."""
    out: list = []
    for raw in (text or "").splitlines():
        m = _KRC_LINE.match(raw.strip())
        if not m:
            continue
        start, body = int(m.group(1)), m.group(3)
        marks = list(_KRC_WORD.finditer(body))
        words: list = []
        for i, mk in enumerate(marks):
            end = marks[i + 1].start() if i + 1 < len(marks) else len(body)
            piece = body[mk.end():end]
            if piece == "":
                continue
            words.append({"t": start + int(mk.group(1)), "d": max(1, int(mk.group(2))), "text": piece})
        if not words:
            continue
        line = "".join(w["text"] for w in words).strip()
        if line and not _CREDIT.match(line):
            out.append({"t": words[0]["t"], "text": line} if _one_blob(words) else {"t": words[0]["t"], "text": line, "words": words})
    out.sort(key=lambda x: x["t"])
    return out


def kugou(title: str, artist: str, duration: "int | None", stop: threading.Event) -> dict:
    kw = f"{_clean(title)} {artist.split(',')[0]}".strip()
    res = _d(_get_json("https://mobileservice.kugou.com/api/v3/search/song",
                       {"format": "json", "keyword": kw, "page": 1, "pagesize": 8, "showtype": 1}))
    tried = 0
    songs = _l(_d(res.get("data")).get("info"))
    why = "Kugou search returned no songs" if not songs else "no song in the results matched the title / artist / length"
    for s in songs:
        if stop.is_set() or tried >= 3:
            break
        if not isinstance(s, dict) or not s.get("hash"):
            continue
        if not _same_song(title, artist, str(s.get("songname") or ""), str(s.get("singername") or "")):
            continue
        dur = s.get("duration")
        if duration and isinstance(dur, (int, float)) and dur > 0 and abs(dur - duration) > 12:
            continue
        tried += 1
        why = "the matching Kugou song has no lyrics candidates"
        cands = _l(_d(_get_json("https://lyrics.kugou.com/search", {
            "ver": 1, "man": "yes", "client": "pc", "keyword": kw, "duration": int((dur or duration or 0) * 1000), "hash": s["hash"]})).get("candidates"))
        for c in cands[:2]:
            if stop.is_set():
                return {"found": False}
            if not isinstance(c, dict) or not c.get("id") or not c.get("accesskey"):
                continue
            dl = _d(_get_json("https://lyrics.kugou.com/download", {
                "ver": 1, "client": "pc", "id": c["id"], "accesskey": c["accesskey"], "fmt": "krc", "charset": "utf8"}))
            if not dl.get("content"):
                why = "Kugou's download answer had no lyrics content"
                continue
            lines = parse_krc(decode_krc(str(dl["content"])))
            if sum(1 for l in lines if l.get("words")) >= 3:
                return {"found": True, "instrumental": False, "synced": lines, "plain": "", "word_timed": True, "source": "kugou"}
            why = "the Kugou lyrics have no word timing"
    return {"found": False, "why": why}


# ── Musixmatch richsync ─────────────────────────────────────────────────────
_MXM = "https://apic-desktop.musixmatch.com/ws/1.1/"
_MXM_APP = "web-desktop-app-v1.0"
_MXM_HEADERS = {"authority": "apic-desktop.musixmatch.com", "cookie": "AWSELBCORS=0; AWSELB=0"}
_mxm_token: "list" = ["", 0.0]
_mxm_lock = threading.Lock()


def _mxm_user_token() -> str:
    with _mxm_lock:
        if _mxm_token[0] and time.monotonic() < _mxm_token[1]:
            return _mxm_token[0]
        res = _d(_get_json(_MXM + "token.get", {"user_language": "en", "app_id": _MXM_APP, "t": int(time.time() * 1000)}, _MXM_HEADERS))
        msg = _d(res.get("message"))
        head = _d(msg.get("header"))
        tok = str(_d(msg.get("body")).get("user_token") or "")
        if not tok or tok.lower().startswith("upgrade"):
            hint = f" ({head.get('status_code')}{', ' + str(head.get('hint')) if head.get('hint') else ''})" if head else ""
            raise RuntimeError("Musixmatch gave no token" + hint + " (it may be blocking this app id)")
        _mxm_token[0], _mxm_token[1] = tok, time.monotonic() + 600
        return tok


def _mxm_forget_token() -> None:
    with _mxm_lock:
        _mxm_token[0], _mxm_token[1] = "", 0.0


def parse_richsync(body: "str | list") -> list:
    """Musixmatch richsync body (a JSON text, or the list itself) -> [{'t','text','words':[{'t','d','text'}]}].
    Each row: {"ts": lineStartSec, "te": lineEndSec, "l": [{"c": piece, "o": offsetSec}, ...], "x": "the line"}.
    Space-only pieces are glued to the previous word so the spacing survives. Never raises."""
    try:
        rows = json.loads(body) if isinstance(body, str) else body
    except ValueError:
        return []
    out: list = []
    for row in _l(rows):
        r = _d(row)
        try:
            ts, te = float(r.get("ts")), float(r.get("te", r.get("ts")))
        except (TypeError, ValueError):
            continue
        pieces = [(str(p.get("c", "")), float(p.get("o", 0))) for p in _l(r.get("l")) if isinstance(p, dict)]
        words: list = []
        for c, o in pieces:
            if c.strip() == "":
                if words and c:
                    words[-1]["text"] += c
                continue
            words.append({"t": int(round((ts + o) * 1000)), "d": 1, "text": c})
        for i, w in enumerate(words):
            nxt = words[i + 1]["t"] if i + 1 < len(words) else int(round(te * 1000))
            w["d"] = max(1, nxt - w["t"])
        if not words:
            continue
        text = str(r.get("x") or "").strip() or "".join(w["text"] for w in words).strip()
        out.append({"t": words[0]["t"], "text": text} if _one_blob(words) else {"t": words[0]["t"], "text": text, "words": words})
    out.sort(key=lambda x: x["t"])
    return out


def _mxm_call(method: str, params: dict, timeout: float = 10.0) -> "tuple[int, dict]":
    """One Musixmatch call -> (status, body). `status` is the service's own message.header.status_code: 200 ok, 404 there
    is no such thing, 0 when the answer had no header. Raises on a network error and when the token is refused (401: expired
    or a captcha), after forgetting the token so the next song asks for a new one."""
    tok = _mxm_user_token()
    try:
        res = _d(_get_json(_MXM + method, {"format": "json", "app_id": _MXM_APP, "usertoken": tok, "t": int(time.time() * 1000), **params},
                           _MXM_HEADERS, timeout))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return 404, {}                      # no such method on this server / no such thing: a miss, the caller decides
        raise RuntimeError(f"Musixmatch {method}: HTTP {e.code}") from e     # name the call (the bare error never said which one)
    msg = _d(res.get("message"))
    head = _d(msg.get("header"))
    try:
        status = int(head.get("status_code") or 0)
    except (TypeError, ValueError):
        status = 0
    if status == 401:
        _mxm_forget_token()
        raise RuntimeError(f"Musixmatch refused the token (401{', ' + str(head.get('hint')) if head.get('hint') else ''})")
    return status, _d(msg.get("body"))        # an error answer has "body": [] : _d() makes that {}


# A real run showed the server answering EVERY query with the same unrelated track ("NOKIA" by Drake from the macro, "Casual"
# by Doja Cat from the search): it ignores the search terms for this client. A plain miss would hide that, and every song
# would keep costing a token and two or three calls for nothing. So when the same unrelated track is offered for _MXM_DECOY_AT
# different songs in a row, musixmatch() raises: that is a failure to the race, whose circuit breaker then pauses the source
# for ten minutes (and tries it again afterwards, in case it recovers).
_MXM_DECOY_AT = 2                          # the third different song with the same offered track raises
_mxm_decoy = {"id": None, "query": "", "streak": 0}


def _mxm_note_offer(track_id, query: str) -> int:
    """Remember which track the macro offered for which song; returns how many DIFFERENT songs in a row got that same track."""
    with _mxm_lock:
        d = _mxm_decoy
        if track_id and track_id == d["id"]:
            if query != d["query"]:
                d["streak"] += 1                      # the same song asked again (a re-ask) proves nothing
        else:
            d["streak"] = 0
        d["id"], d["query"] = track_id, query
        return d["streak"]


def _mxm_reset_decoy() -> None:
    with _mxm_lock:
        _mxm_decoy.update(id=None, query="", streak=0)


def _mxm_find_track(title: str, artist: str, duration: "int | None") -> "tuple[dict, str]":
    """Step 1: the Musixmatch track for this song -> (track, "") or ({}, why). The why says what the server offered and
    which check turned it down, so a source that never hits can be diagnosed from one probe run."""
    first = artist.split(",")[0].strip()
    q = {"q_artist": first, "q_track": _clean(title)}
    if duration:
        q["q_duration"] = int(duration)

    def reject(tr: dict) -> str:
        """"" when the track is usable, otherwise the reason it is not."""
        if not tr:
            return "empty"
        if not tr.get("track_id") and not tr.get("commontrack_id"):
            return "no track_id / commontrack_id (keys: %s)" % sorted(tr.keys())[:10]
        if not _same_song(title, artist, str(tr.get("track_name") or ""), str(tr.get("artist_name") or "")):
            return "another song (%r by %r)" % (tr.get("track_name"), tr.get("artist_name"))
        ln = tr.get("track_length")
        if duration and isinstance(ln, (int, float)) and ln > 0 and abs(ln - duration) > 12:
            return "length %ss, wanted about %ss" % (int(ln), int(duration))
        return ""

    # The macro call answers with several sub-calls; the one that names the track is "matcher.track.get".
    status, body = _mxm_call("macro.subtitles.get", {**q, "namespace": "lyrics_richsynched", "subtitle_format": "mxm"})
    calls = _d(body.get("macro_calls"))
    part = _d(_d(calls.get("matcher.track.get")).get("message"))
    tr = _d(_d(part.get("body")).get("track"))
    why_macro = reject(tr)
    if not why_macro:
        _mxm_reset_decoy()
        return tr, ""
    offered = tr.get("track_id") or tr.get("commontrack_id")
    if offered and _mxm_note_offer(offered, _norm(title + artist)) >= _MXM_DECOY_AT:
        raise RuntimeError("Musixmatch is ignoring the search terms: it offered the same unrelated track (%r by %r) for different songs"
                           % (tr.get("track_name"), tr.get("artist_name")))
    if not tr:
        why_macro = "no track in its matcher part (header %s; parts: %s)" % (part.get("header") or "missing", sorted(calls.keys())[:8])
    # The macro did not know it (or gave another song): a search that only lists tracks WITH word timing.
    status2, body2 = _mxm_call("track.search", {**q, "f_has_richsync": 1, "page_size": 5, "page": 1, "s_track_rating": "desc"})
    items = _l(body2.get("track_list"))
    why_search = "no results"
    for n, item in enumerate(items):
        cand = _d(_d(item).get("track"))
        r = reject(cand)
        if not r:
            return cand, ""
        if n == 0:
            why_search = "%d result(s), the first was turned down: %s" % (len(items), r)
    return {}, "no matching track: macro.subtitles.get (status %s): %s; track.search (status %s): %s" % (status, why_macro, status2, why_search)


def musixmatch(title: str, artist: str, duration: "int | None", stop: threading.Event) -> dict:
    tr, why = _mxm_find_track(title, artist, duration)
    if not tr:
        return {"found": False, "why": why}
    if stop.is_set():
        return {"found": False}
    if tr.get("instrumental"):
        return {"found": False, "why": "Musixmatch lists it as an instrumental"}
    if "has_richsync" in tr and not tr.get("has_richsync"):
        return {"found": False, "why": "Musixmatch has the song but no word timing (has_richsync=0)"}
    length = tr.get("track_length") if isinstance(tr.get("track_length"), (int, float)) and tr.get("track_length") > 0 else duration
    params = {k: tr[k] for k in ("commontrack_id", "track_id") if tr.get(k)}
    if length:
        params["f_subtitle_length"] = int(length)        # picks the richsync that fits this length (there can be several edits)
        params["q_duration"] = int(length)
    status, body = _mxm_call("track.richsync.get", params)           # step 2
    rs = _d(body.get("richsync")) if status == 200 else {}
    if not rs.get("richsync_body"):
        return {"found": False, "why": f"track.richsync.get gave no richsync (status {status})"}
    lines = parse_richsync(rs["richsync_body"])
    if sum(1 for l in lines if l.get("words")) >= 3:
        return {"found": True, "instrumental": False, "synced": lines, "plain": "", "word_timed": True, "source": "musixmatch"}
    return {"found": False, "why": "the Musixmatch richsync could not be read (fewer than 3 word-timed lines)"}


# name -> provider. lyrics.py adds the older sources (apple, netease) to this list.
PROVIDERS = [("kugou", kugou)]

# Switched off: on a real run Musixmatch answered EVERY query with the same unrelated track (it ignores the search terms for this
# anonymous client), so it never had a single hit. The code stays; to try it again move the line below into PROVIDERS. The probe
# script can still run it:  scripts/probe_word_lyrics.py --only musixmatch
DISABLED_PROVIDERS = [("musixmatch", musixmatch)]
