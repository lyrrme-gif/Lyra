"""Lyra — web searches shown as result cards on the island.

"Search the web for X" / "search X on Google" fetch real results and push them to
the island, exactly like yt_island does for YouTube. The results are remembered by
ui_bridge.push_search_results, so "open the second one" works on them too.
Only explicit web/Google phrasing is matched, so "search Amazon for X",
"open Google Chrome" and similar commands keep their normal behaviour.
"""

from __future__ import annotations

import re

from engine.brain import answer_mode


def parse_query(command: str) -> str:
    """Return the query if `command` asks for the web result card, else ''. "search Google for X" and named things
    ("who is X", "tell me about X", "is X an anime") get the card; the rules live in answer_mode.decide()."""
    d = answer_mode.decide(command)
    return d.query if d.mode in (answer_mode.EXPLICIT, answer_mode.CARD) else ""


_CACHE: dict = {}              # clean query -> (time, rows, card): a repeat or a follow-up answers at once
_CACHE_TTL = 600.0
_CACHE_MAX = 8


def _cache_get(key):
    import time as _t
    hit = _CACHE.get(key)
    if hit and _t.time() - hit[0] < _CACHE_TTL:
        return hit[1], hit[2]
    return None


def _cache_put(key, rows, card):
    import time as _t
    if len(_CACHE) >= _CACHE_MAX:
        _CACHE.pop(min(_CACHE, key=lambda k: _CACHE[k][0]), None)
    _CACHE[key] = (_t.time(), rows, card)


def gather(query: str, max_results: int = 4, want_card: bool = True):
    """Run the web search and (in parallel) build the knowledge card for `query`.

    Returns (rows, card). `rows` already excludes the card's own page, so the island never
    lists the same Wikipedia article twice. Shared by "search the web for X" and by plain
    questions such as "who's X?", so both give the same result on the island. `want_card=False` skips the card
    (a plain fact question gets sources, not a picture card). The last few searches are kept for ten minutes."""
    key = (query.strip().lower(), bool(want_card), max_results)
    hit = _cache_get(key)
    if hit is not None:
        return hit
    import engine.brain.search as _search
    import engine.features.web.web_card as _web_card
    from concurrent.futures import ThreadPoolExecutor
    ex = ThreadPoolExecutor(max_workers=1)
    try:
        fut = ex.submit(_web_card.build, query) if want_card else None  # runs while the web search runs
        # "is X an anime?" / "where can I watch X?" are searched as asked; other questions by their bare subject.
        q = query if _web_card.is_media_question(query) else (_web_card.clean_query(query) or query)
        rows = _search.web_search_results(q, max_results=max_results + 1)
        card = None
        if fut is not None:
            try:
                card = fut.result(timeout=6)
            except Exception:
                card = None
    finally:
        ex.shutdown(wait=False)
    shown = list(rows or [])
    if card:
        page = (card.get("url") or "").rstrip("/")
        shown = [r for r in shown if str(r.get("url") or "").rstrip("/") != page]
    out = shown[:3 if card else max_results], card
    if out[0] or out[1]:
        _cache_put(key, out[0], out[1])
    return out


def _web_card_clean(query: str) -> str:
    """The query exactly as gather() searched it, so the cached Google answer is found again."""
    import engine.features.web.web_card as _web_card
    return query if _web_card.is_media_question(query) else (_web_card.clean_query(query) or query)


def _first_sentence(text: str, limit: int = 220) -> str:
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    text = re.sub(r"\s*\u2026\s*$", "", text)
    if not text:
        return ""
    parts = re.split(r"(?<=[.!?])\s+", text)
    first = parts[0].strip()
    if len(first) > limit:
        first = first[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "."
    elif first[-1] not in ".!?":
        first += "."
    return first


def spoken_summary(query: str, card: dict | None, rows: list | None = None) -> str:
    """What Lyra says while the result is on screen: a real answer, never "searching ...". With a knowledge card
    (a person, place, film ...) the first sentences about it; otherwise the first sentence of the best result."""
    extract = re.sub(r"\s+", " ", str((card or {}).get("extract") or "")).strip()
    if extract:
        cut = extract.endswith("\u2026")                       # the card text was shortened mid-sentence
        extract = extract.rstrip("\u2026 ").strip()
        sentences = re.split(r"(?<=[.!?])\s+", extract)
        if cut and len(sentences) > 1:
            sentences = sentences[:-1]                        # drop the half sentence
        text = " ".join(sentences[:2]).strip()
        if len(text) > 300:
            text = sentences[0].strip()
        if text:
            if text[-1] not in ".!?":
                text += "."
            title = str((card or {}).get("title") or "").strip()
            return text if not title or title.lower() in text.lower() else f"{title}. {text}"
    for r in rows or []:
        sentence = _first_sentence(r.get("description") or "")
        if len(sentence) >= 25:
            source = str(r.get("source") or "").strip()
            return f"According to {source}: {sentence}" if source else sentence
    n = len(rows or [])
    return f"I found {n} result{'s' if n != 1 else ''} for {query}." if n else f"Here is what I found for {query}."


def show(query: str, max_results: int = 4) -> str:
    """Search the web and push the results to the island, with a knowledge card above them
    when the query is about a known person / place / film... Returns the sentence Lyra should
    say while they are on screen, or '' when there were no results / it failed.
    A bare name that means several things ("Mercury") makes her ask which one."""
    try:
        import engine.bridge.ui_bridge as _ui_bridge
        shown, card = gather(query, max_results)
        if not shown and not card:
            return ""
        try:
            import engine.brain.search as _search
            related = _search.google_related(_web_card_clean(query))
        except Exception:
            related = []
        _ui_bridge.push_search_results(query, shown, (shown[0].get("provider", "") if shown else ""), card=card, related=related)
        decision = answer_mode.Decision(answer_mode.CARD, query)
        if card is None and len(query.split()) <= 3:
            try:
                import engine.features.web.web_card as _web_card
                options = _web_card.disambiguation(_web_card_clean(query))
            except Exception:
                options = []
            if len(options) >= 2:
                answer_mode.set_ambiguity(query, options)
                return f"{query.strip().capitalize()} can mean a few things. Do you mean " + ", ".join(options[:-1]) + f", or {options[-1]}?"
        answer_mode.remember_topic_from(decision, card)
        return spoken_summary(query, card, shown)
    except Exception as e:
        try:
            from engine.bridge import ui
            ui.log.warning("web island search failed: %s", e)
        except Exception:
            pass
        return ""
