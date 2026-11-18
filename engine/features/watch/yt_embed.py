"""Lyra - can this YouTube video be played in an embedded player?

Some owners switch embedding off ("This video can't play here"). YouTube's own oEmbed endpoint tells us that
beforehand, with no key and no scraping: it answers 200 for a video that may be embedded and 401 when the owner
turned embedding off (404 for a removed / private one). Anything else (offline, timeout, odd answer) is "unknown",
and unknown is treated as playable: a failed check must never hide a video.

Used by yt_island.py (leave out blocked videos when the setting is on) and bridge/api_yt.py (GET /yt/alternatives:
the next result that can play after one was blocked). Nothing is downloaded and the player is YouTube's own.
"""

from __future__ import annotations

import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

_TTL = 6 * 3600                                   # seconds an answer is kept
_cache: dict[str, tuple[float, bool | None]] = {}


def _probe(video_id: str) -> bool | None:
    url = "https://www.youtube.com/oembed?format=json&url=" + quote(f"https://www.youtube.com/watch?v={video_id}", safe="")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Lyra)"})
        with urllib.request.urlopen(req, timeout=3) as r:
            return True if r.status == 200 else None
    except urllib.error.HTTPError as e:
        return False if e.code in (401, 403, 404) else None
    except Exception:
        return None


def embeddable(video_id: str) -> bool | None:
    """True = can play in an embedded player, False = blocked / removed, None = could not tell."""
    hit = _cache.get(video_id)
    if hit and time.time() - hit[0] < _TTL:
        return hit[1]
    res = _probe(video_id)
    if res is not None:                           # an unknown answer is not remembered: ask again next time
        _cache[video_id] = (time.time(), res)
    return res


def check_many(video_ids: list[str]) -> dict[str, bool | None]:
    """embeddable() for several videos at once (about as slow as the slowest one, 3 s at most)."""
    ids = [v for v in dict.fromkeys(video_ids) if v]
    if not ids:
        return {}
    with ThreadPoolExecutor(max_workers=min(8, len(ids))) as pool:
        return dict(zip(ids, pool.map(embeddable, ids)))
