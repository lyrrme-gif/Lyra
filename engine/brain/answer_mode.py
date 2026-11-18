"""Lyra — how should this question be answered? One decision point.

Before, three places guessed this with their own phrase lists (web_island patterns, fastpath.question_route, the
brain's search rules) and could disagree. Now `decide()` is the only place that says which of five modes a question gets:

  LOCAL    the PC, music, timers, maths, YouTube ...: another stage owns it, no web search from here
  CHAT     answer from knowledge, no search (small talk, "how does X work", "why is the sky blue")
  SEARCH   live web search done quietly (no results bar), then a spoken answer that uses the results
  CARD     a named person / place / film ("who is X", "where is X", "tell me about X"): the knowledge card and results
           bar on the island, with a spoken intro
  EXPLICIT "search Google for X": results on the island and a short spoken line

It also keeps the topic of the last answer (so "how old is he?" works), and a pending "did you mean ...?" question.
Nothing here talks to the network or the LLM: it is pure rules, fast and testable.
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass

LOCAL = "local"
CHAT = "chat"
SEARCH = "search"
CARD = "card"
EXPLICIT = "explicit_search"


@dataclass(frozen=True)
class Decision:
    mode: str
    query: str = ""      # what to search / look up (the topic is already filled in for a follow-up)
    reason: str = ""     # short label, shown in traces and used by the tests


# ── patterns (the only copy: fastpath and web_island import these) ───────────────────────────────

_END = r"[.!?]*$"
_LEAD = r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?(?:please\s+)?"

EXPLICIT_PATTERNS = [
    # "search/find/look up X on|in Google" / "... on the web|internet"
    re.compile(
        r"^(?:please\s+)?(?:look\s+for|look\s+up|search\s+for|search|find)\s+(.+?)"
        r"\s+(?:on|in)\s+(?:the\s+)?(?:google|web|internet)(?:\s+for\s+me)?" + _END, re.I),
    # "search Google for X" / "search the web for X" / "google search for X"
    re.compile(
        r"^(?:please\s+)?(?:(?:search|look\s+up|find)\s+(?:on\s+)?(?:google|the\s+web|the\s+internet|web)|google\s+search)"
        r"\s+(?:for\s+)?(.+?)" + _END, re.I),
]

_MEDIA_NOUN = r"(?:anime|movie|film|show|series|tv\s+show|tv\s+series|cartoon|manga|documentary)"
CARD_PATTERNS = [
    # "who is X" / "where is X": a person or a place. ("what is X" / "when was X" are facts: searched quietly and
    # answered out loud, they do not open the results bar.)
    re.compile(_LEAD + r"(?:who|where)\s+(?:is|was|are|were|['’]?s)\s+(.+?)[.!?]*$", re.I),
    # "tell me about X" / "give me info on X" / "do you know anything about X"
    re.compile(_LEAD + r"(?:tell\s+me\s+(?:more\s+)?about|give\s+me\s+(?:info|information)\s+(?:on|about)|"
               r"do\s+you\s+know\s+(?:anything\s+)?about)\s+(.+?)[.!?]*$", re.I),
]
MEDIA_PATTERNS = [
    # "is arcane an anime?" / "where can I watch dune?": the whole question is kept as the query
    re.compile(_LEAD + r"((?:is|was)\s+(?:the\s+)?.+?\s+(?:(?:an?|the)\s+)?" + _MEDIA_NOUN + r")[.!?\s]*$", re.I),
    re.compile(_LEAD + r"((?:where\s+(?:can|do|could|should)\s+(?:i|we|you)\s+watch|where\s+to\s+watch|how\s+(?:can|do)\s+i\s+watch)\s+.+?)[.!?\s]*$", re.I),
]

# Anything about the PC, the user, music, timers ... is never a web question.
PC_WORDS = re.compile(
    r"\b(my|me|mine|this|that|these|those|here|screen|window|windows|tab|tabs|app|apps|file|files|folder|clipboard|"
    r"battery|disk|cpu|ram|memory|volume|brightness|wifi|bluetooth|computer|pc|laptop|playing|song|music|spotify|"
    r"track|lyrics|timer|alarm|reminder|remind|note|notes|list|todo|shortcut|notification|notifications|"
    r"calendar|schedule|mail|email|message|messages|whatsapp|discord|telegram|time|date|tonight|weather|"
    r"temperature|open|close|play|pause|stop|start|set|turn|click|type|search|find|show|take|call|send|"
    r"you|your|lyra|mochi|settings|ip)\b|\b(?:am i|where am i)\b", re.I)

QUESTION_START = re.compile(
    r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?(?:who|whos|who's|whose|what|whats|what's|when|where|which|why|how|"
    r"is|are|was|were|does|did|do|has|have|will)\b", re.I)
RESEARCH_START = re.compile(
    r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?(?:who|whos|who's|whose|what|whats|what's|when|where|which)\b", re.I)
FACT_HOW = re.compile(r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?how\s+(?:much|many|old|tall|long|far|big|fast|high|deep)\b", re.I)
KNOWLEDGE_START = re.compile(
    r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?(?:why|how|explain|define|does|did|do|can|could|should|is|are|was|were|has|have|will)\b", re.I)

# Things that change: a live search, never memory.
NEEDS_FRESH = re.compile(
    r"\b(latest|news|today|tonight|tomorrow|yesterday|current(?:ly)?|right now|recent(?:ly)?|"
    r"this (?:week|month|year)|score|scores|price|prices|weather|release[ds]?|update[ds]?|"
    r"won|winner|winning|results?|stock|stocks|rate|rates|trending|breaking)\b", re.I)

_CHAT_ONLY = re.compile(
    r"^(?:(?:hey|hi|ok|okay)\s+)?(?:lyra\s*[,!]?\s*)?(?:"
    r"hi|hello|hey|hey there|how are you(?: today| doing)?|how'?s it going|what'?s up|how'?s your day|"
    r"who are you|what'?s your name|nice to meet you|"
    r"thank(?:s| you)(?: (?:so much|a lot|lyra))?|thanks lyra|"
    r"tell me (?:a|another|one more) (?:joke|riddle|fun fact|story)|make me laugh|cheer me up|"
    r"say something (?:funny|nice)|write (?:me )?(?:a|an) (?:poem|haiku|limerick|joke)|"
    r"i(?:'m| am) (?:bored|sad|tired|stressed|happy|excited)"
    r")\s*[.!?]*$", re.I)

_MATHS = re.compile(
    r"\d.*\b(plus|minus|times|multiplied|divided|over|percent|percentage|squared|cubed|root|sum|product)\b|"
    r"\d\s*[-+*/x×÷%^]\s*\d|\b(percent|percentage) of\b.*\d|\b\d+\s*(?:to the power|squared|cubed)", re.I)

# A subject that is a generic phrase, not a named thing: "the capital of france", "my battery".
_GENERIC_SUBJECT = re.compile(r"^(?:the|a|an|my|your|our|this|that|these|those|its|his|her|their|some|any|all)\b", re.I)

_BARE_PRONOUN = re.compile(r"\b(he|she|they|him|her|them|his|hers|their)\b", re.I)
_PRONOUN = re.compile(r"\b(he|she|they|him|her|them|his|hers|their|theirs|its|it|there)\b", re.I)
_FOLLOWUP_START = re.compile(
    r"^(?:(?:hey|ok|okay)\s+)?(?:lyra[,:]?\s+)?(?:and\s+|so\s+)?(?:how\s+(?:old|tall|many|much|long|big|far)|"
    r"when|where|who|what|which|is|was|did|does|do|has|have|are|were|why)\b", re.I)


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip())


def explicit_query(command: str) -> str:
    text = _norm(command)
    for pat in EXPLICIT_PATTERNS:
        m = pat.match(text)
        if m and m.group(1).strip(" ,"):
            return m.group(1).strip(" ,")
    return ""


def _local_maths(text: str) -> bool:
    return bool(_MATHS.search(text)) and bool(re.search(r"\d", text))


def decide(command: str) -> Decision:
    """The answer mode for `command`. Never raises, never does I/O."""
    try:
        text = _norm(command)
        if not text:
            return Decision(CHAT, "", "empty")
        low = text.lower()
        if re.search(r"\b(?:youtube|yt)\b", low):
            return Decision(LOCAL, "", "youtube")
        if _local_maths(low):
            return Decision(LOCAL, "", "maths")
        q = explicit_query(text)
        if q:
            return Decision(EXPLICIT, q, "explicit search")
        if _CHAT_ONLY.match(text):
            return Decision(CHAT, "", "small talk")
        # Named things first: "tell me about X", "is X an anime", "where can I watch X" never touch the PC.
        for pat in MEDIA_PATTERNS:
            m = pat.match(text)
            if m and m.group(1).strip(" ,"):
                return Decision(CARD, m.group(1).strip(" ,"), "media question")
        for i, pat in enumerate(CARD_PATTERNS):
            m = pat.match(text)
            if not m or not m.group(1).strip(" ,"):
                continue
            subject = m.group(1).strip(" ,")
            if PC_WORDS.search(subject):
                return Decision(LOCAL, "", "about the PC / the user")
            if NEEDS_FRESH.search(subject):
                return Decision(SEARCH, subject, "needs fresh data")
            if i == 0 and (_GENERIC_SUBJECT.match(subject) or len(subject.split()) > 5):     # "what is the capital of france"
                return Decision(SEARCH, text.rstrip(" .!?"), "factual question")
            return Decision(CARD, subject, "named thing")
        if PC_WORDS.search(low) and QUESTION_START.match(text):
            return Decision(LOCAL, "", "about the PC / the user")
        if QUESTION_START.match(text) and _BARE_PRONOUN.search(low):
            return Decision(CHAT, "", "pronoun without a topic")      # "how old is he" with nobody mentioned: ask who
        if NEEDS_FRESH.search(low) and QUESTION_START.match(text):
            return Decision(SEARCH, text.rstrip(" .!?"), "needs fresh data")
        if (RESEARCH_START.match(text) or FACT_HOW.match(text)) and len(text.split()) >= 3:
            return Decision(SEARCH, text.rstrip(" .!?"), "factual question")
        if KNOWLEDGE_START.match(text) and len(text.split()) >= 3:
            return Decision(CHAT, "", "knowledge question")
        return Decision(CHAT, "", "default")
    except Exception:
        return Decision(CHAT, "", "error")


def route_name(command: str) -> str | None:
    """The old fastpath.question_route() contract: "research" / "chat" for a plain question, None when the planner
    (a PC action, a command ...) must look at it."""
    d = decide(command)
    if d.mode in (SEARCH, CARD, EXPLICIT):
        return "research"
    if d.mode == CHAT and d.reason in ("knowledge question", "pronoun without a topic"):
        return "chat"
    return None


# ── topic memory: "who is Tom Holland" -> "how old is he" ────────────────────────────────────────

_TOPIC_TTL = 300.0          # five minutes of silence forgets the topic
_AMBIG_TTL = 120.0
_lock = threading.Lock()
_topic = {"text": "", "at": 0.0}
_ambig = {"options": [], "at": 0.0, "name": ""}


def set_topic(text: str) -> None:
    text = _norm(text)
    with _lock:
        _topic["text"], _topic["at"] = (text, time.time()) if text else ("", 0.0)


def get_topic() -> str:
    with _lock:
        if _topic["text"] and time.time() - _topic["at"] > _TOPIC_TTL:
            _topic["text"], _topic["at"] = "", 0.0
        return _topic["text"]


def clear_topic() -> None:
    set_topic("")


def set_ambiguity(name: str, options: list[str]) -> None:
    with _lock:
        _ambig["name"], _ambig["options"], _ambig["at"] = name, list(options or []), time.time() if options else 0.0


def clear_ambiguity() -> None:
    set_ambiguity("", [])


def pending_options() -> list[str]:
    with _lock:
        if _ambig["options"] and time.time() - _ambig["at"] > _AMBIG_TTL:
            _ambig["options"], _ambig["name"], _ambig["at"] = [], "", 0.0
        return list(_ambig["options"])


_ORDINALS = {"first": 0, "1st": 0, "second": 1, "2nd": 1, "third": 2, "3rd": 2, "fourth": 3, "4th": 3, "last": -1}


def answer_ambiguity(command: str) -> str:
    """The user answered "did you mean A, B or C?". Returns "tell me about <option>" for the matching option, or ""
    when the reply is not an answer to it (a new question, no match). The pending question is cleared either way."""
    options = pending_options()
    if not options:
        return ""
    text = _norm(command).lower().strip(" .!?")
    clear_ambiguity()
    if not text or len(text.split()) > 6:
        return ""
    if re.match(r"^(?:no|nope|nothing|never\s*mind|cancel|none)\b", text):
        return ""
    for word, idx in _ORDINALS.items():
        if re.search(rf"\b{word}\b", text):
            try:
                return f"tell me about {options[idx]}"
            except IndexError:
                break
    words = set(re.findall(r"[a-z0-9]+", text)) - {"the", "a", "an", "one", "it", "is", "that", "i", "mean", "meant", "about", "of"}
    best, score = "", 0
    for opt in options:
        opt_words = set(re.findall(r"[a-z0-9]+", opt.lower()))
        s = len(words & opt_words)
        if s > score:
            best, score = opt, s
    return f"tell me about {best}" if best else ""


def resolve_followup(command: str) -> str:
    """"how old is he" / "what's his latest movie" after a card about Tom Holland -> "how old is Tom Holland" / "what's
    Tom Holland's latest movie". Returns the rewritten command, or "" when this is not a follow-up about the topic."""
    topic = get_topic()
    text = _norm(command)
    if not topic or not text or len(text.split()) > 10:
        return ""
    if not _FOLLOWUP_START.match(text) or not _PRONOUN.search(text):
        return ""
    if re.search(r"\b(?:it|there)\b", text, re.I) and not re.search(r"\b(?:he|she|they|him|her|them|his|hers|their|its)\b", text, re.I):
        return ""        # "turn it off", "is it on" are about the PC, not the topic
    stripped = _PRONOUN.sub(" ", text)
    if PC_WORDS.search(stripped):
        return ""
    possessive = topic if topic.lower().endswith("s") else topic
    out = re.sub(r"\b(?:his|hers|their|theirs|its)\b", lambda m: possessive + "'s", text, flags=re.I)
    out = re.sub(r"\b(?:he|she|they|him|her|them)\b", topic, out, count=1, flags=re.I)
    return out if out.lower() != text.lower() else ""


def remember_topic_from(decision: Decision, card: dict | None = None) -> None:
    """Keep what the answer was about. A card gives the clean title; a bare named thing gives the query."""
    title = str((card or {}).get("title") or "").strip()
    if title:
        set_topic(title)
    elif decision.mode == CARD and decision.query:
        set_topic(decision.query)


class SearchGate:
    """Holds back the first characters of a streamed reply. If the model answers "[[SEARCH: query]]" (it is not sure,
    or the fact may have changed) nothing is spoken and the app searches and asks again; otherwise the text flows on."""
    MARK = "[[SEARCH:"

    def __init__(self, sink):
        self.sink, self.buf, self.state = sink, "", "undecided"        # undecided | pass | swallow

    def feed(self, text: str) -> None:
        if self.state == "pass":
            self.sink(text)
            return
        self.buf += text
        if self.state == "swallow":
            return
        head = self.buf.lstrip()
        if len(head) < len(self.MARK) and self.MARK.startswith(head):
            return                                                      # still could be the marker: wait
        if head.startswith(self.MARK):
            self.state = "swallow"
            return
        self.state = "pass"
        self.sink(self.buf)
        self.buf = ""

    def flush(self) -> None:
        if self.state == "undecided" and self.buf:
            self.state = "pass"
            self.sink(self.buf)
            self.buf = ""
