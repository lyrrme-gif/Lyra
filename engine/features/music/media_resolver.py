"""Network-assisted media resolvers. No browser automation required."""
from urllib.parse import quote_plus
import re
import webbrowser

_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
       "Chrome/124.0 Safari/537.36")


def _youtube_scrape(query: str):
    """Read the first real video (not an ad / short / channel) off YouTube's results page."""
    try:
        import requests
        r = requests.get(
            "https://www.youtube.com/results",
            params={"search_query": query, "hl": "en"},
            headers={"User-Agent": _UA, "Accept-Language": "en-US,en;q=0.9"},
            cookies={"CONSENT": "YES+1"},
            timeout=8,
        )
        m = re.search(r'"videoRenderer":\{"videoId":"([\w-]{11})"', r.text)
        if m:
            return f"https://www.youtube.com/watch?v={m.group(1)}"
    except Exception:
        pass
    return None


def youtube_first(query: str):
    u = _youtube_scrape(query)
    if u:
        return u
    try:
        from ddgs import DDGS
        with DDGS() as d:
            rows = list(d.text(f"site:youtube.com/watch {query}", max_results=5))
        for r in rows:
            u = str(r.get("href") or r.get("url") or "")
            if "youtube.com/watch" in u:
                return u
    except Exception:
        pass
    return None


def open_youtube_video(query: str):
    """Prefer the island Watch view; only open the browser if the island push fails entirely."""
    u = youtube_first(query)
    if not u:
        return False, f"I couldn't find a video for {query} on YouTube."
    # Try island first (same path as yt_island.play_query).
    try:
        from engine.features.watch import yt_island
        import engine.bridge.ui_bridge as _ui_bridge
        title = ""
        channel = ""
        thumb = ""
        try:
            import engine.brain.search as _search
            rows = _search.youtube_search_results(query, max_results=1)
            if rows:
                title = str(rows[0].get("title") or "")
                channel = str(rows[0].get("channel") or "")
                thumb = str(rows[0].get("thumbnail") or "")
                u = str(rows[0].get("url") or u)
        except Exception:
            pass
        _ui_bridge.push_yt_watch(u, title, channel, thumb)
        return True, u
    except Exception:
        pass
    # Island unavailable: do not open the browser for voice play — return failure.
    return False, f"I found a video for {query} but couldn't play it on the island."


def _spotify_track_via_search(query: str):
    """No-credentials fallback: find the track id through a web search of open.spotify.com."""
    try:
        from ddgs import DDGS
        with DDGS() as d:
            rows = list(d.text(f"site:open.spotify.com/track {query}", max_results=5))
        for r in rows:
            u = str(r.get("href") or r.get("url") or "")
            m = re.search(r"open\.spotify\.com/(?:intl-[a-z]+/)?track/([A-Za-z0-9]{22})", u)
            if m:
                return "spotify:track:" + m.group(1)
    except Exception:
        pass
    # ddgs missing or blocked: ask DuckDuckGo's plain HTML page directly.
    try:
        import requests
        from urllib.parse import unquote
        r = requests.post("https://html.duckduckgo.com/html/",
                          data={"q": f"site:open.spotify.com/track {query}"},
                          headers={"User-Agent": _UA}, timeout=8)
        mm = re.search(r"open\.spotify\.com/(?:intl-[a-z]+/)?track/([A-Za-z0-9]{22})", unquote(r.text))
        if mm:
            return "spotify:track:" + mm.group(1)
    except Exception:
        pass
    return None


def spotify_track_uri(query: str):
    import requests
    from engine.core import content_keys   # Settings -> AI -> Search & content keys first, then SPOTIFY_CLIENT_ID / _SECRET
    # Client credentials are optional; without them the web-search fallback below is used. No secrets are invented.
    cid, secret = content_keys.get("spotify_client_id"), content_keys.get("spotify_client_secret")
    if not cid or not secret: return _spotify_track_via_search(query)
    try:
        tok=requests.post("https://accounts.spotify.com/api/token",data={"grant_type":"client_credentials"},auth=(cid,secret),timeout=8).json().get("access_token")
        if not tok: return _spotify_track_via_search(query)
        data=requests.get("https://api.spotify.com/v1/search",params={"q":query,"type":"track","limit":1},headers={"Authorization":f"Bearer {tok}"},timeout=8).json()
        item=(data.get("tracks",{}).get("items") or [None])[0]
        if item and item.get("id"): return "spotify:track:"+item["id"]
    except Exception:
        return _spotify_track_via_search(query)
    return _spotify_track_via_search(query)
