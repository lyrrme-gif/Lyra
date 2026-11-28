"""Lyra — dictation self-correction.

Turns "let's meet at nine... no, ten" into "let's meet at 10" before it is typed.
Fast path: text with no correction cue is returned untouched (only filler words
like "uh"/"um" are dropped), so normal dictation stays instant. When a cue is
found, the active LLM (Settings) rewrites it; if that is unavailable or slow, a
conservative rule-based fallback is used.
"""

from __future__ import annotations

import re

# Filler sounds only (never real words).
_FILLERS = re.compile(r"\b(?:uh+|um+|umm+|erm|hmm+)\b[,.…]*\s*", re.I)

# Cues that the speaker is correcting themselves. "no" counts only when it is
# set off by a pause (comma / dots), so "I have no idea" is left alone.
_CUE = re.compile(
    r"(?:\bi\s+mean\b|\bsorry\b|\bscratch\s+that\b|\bwait\b|\bactually\b|\brather\b"
    r"|[,.…\-]\s*no\b|\bno\s*[,.…!]|\bor\s+rather\b)",
    re.I,
)

_SCRATCH = re.compile(r"^(.*?)[,.…\s]*\bscratch\s+that\b[,.…\s]*(.*)$", re.I | re.S)
_SWAP = re.compile(
    r"(\b[\w'’]+)[,.…\s]*(?:[,.…\-]\s*no|no\s*[,.…!]|i\s+mean|sorry|wait|actually|or\s+rather|rather)"
    r"[,.…\s]+(?:(?:the|a|an|my|your|his|her|our|their)\s+)?([\w'’]+)",
    re.I,
)

_NUM_WORDS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}


def has_cue(text: str) -> bool:
    return bool(_CUE.search(text or ""))


def _strip_fillers(text: str) -> str:
    return re.sub(r"\s{2,}", " ", _FILLERS.sub("", text)).strip()


def _rule_fix(text: str) -> str:
    """Conservative offline fix: 'scratch that' drops the clause before it;
    'X, no, Y' / 'X I mean Y' replaces X with Y. Number words become digits
    only for the corrected word."""
    m = _SCRATCH.match(text)
    if m:
        before, after = m.group(1).strip(), m.group(2).strip()
        # drop the last clause (after the last . ! ? or comma) of what came before
        parts = re.split(r"(?<=[.!?,])\s+", before)
        before = " ".join(parts[:-1]).strip()
        text = (before + " " + after).strip()

    def swap(m: re.Match) -> str:
        new = m.group(2)  # new word only; the original article is kept
        return str(_NUM_WORDS[new.lower()]) if new.lower() in _NUM_WORDS else new

    return _SWAP.sub(swap, text).strip()


def _llm_fix(text: str) -> str | None:
    try:
        from engine.brain import brain
        client, model = brain._get_client()
        if not client:
            return None
        client = client.with_options(timeout=4.0, max_retries=0)
        msgs = [
            {"role": "system", "content": (
                "You clean up speech-to-text dictation. Resolve spoken self-corrections "
                "('nine... no, ten' -> '10', 'at the park, I mean the mall' -> 'at the mall', "
                "'scratch that' removes the previous clause). Keep everything else word for word. "
                "Write a corrected number as digits. Reply with ONLY the final text, no quotes.")},
            {"role": "user", "content": text},
        ]
        out = (brain._chat_completion(client, model, msgs).choices[0].message.content or "").strip()
        out = out.strip('"“”')
        if not out or len(out) > len(text) * 1.5 + 20:
            return None
        return out
    except Exception:
        return None


def clean(text: str) -> str:
    """Return `text` with fillers removed and self-corrections resolved."""
    text = _strip_fillers(text or "")
    if not text or not has_cue(text):
        return text
    return _llm_fix(text) or _rule_fix(text)


# ===========================================================================================
# Phase 2: dictation preferences and the offline clean-up
# ===========================================================================================

# Every Phase 2 setting, with its default. Stored through settings_store under these names
# (namespaced p2_). Validation lives here so the Settings API and the dictation code agree.
P2_DEFAULTS: dict = {
    "p2_dictation_key": "lalt",        # the key you hold to dictate (Left Alt by default)
    "p2_talk_key": "rctrl",            # the key you hold to talk to Lyra (Right Ctrl by default)
    "p2_handsfree": True,              # double-tap the key: keep listening, tap again to paste
    "p2_output": "paste",              # always "paste": the words are pasted once when you let go
    "p2_esc_cancels": True,            # Esc throws the dictation away while it runs
    "p2_pill_position": "bottom",      # bottom | left | right
    "p2_history_enabled": True,
    "p2_history_retention_days": 30,   # 7 | 30 | 90 | 0 (forever)
}
PILL_POSITIONS = ("bottom", "left", "right")
RETENTION_CHOICES = (7, 30, 90, 0)

_settings_get = None             # tests replace these two
_settings_set = None


def _sget(key: str):
    if _settings_get is not None:
        return _settings_get(key)
    from engine.core import settings_store
    return settings_store.get(key, None)


def _sset(updates: dict) -> None:
    if _settings_set is not None:
        _settings_set(updates)
        return
    from engine.core import settings_store
    settings_store.set_many(updates)


def _coerce_p2(key: str, value):
    default = P2_DEFAULTS[key]
    if isinstance(default, bool):
        if isinstance(value, bool):
            return value
        raise ValueError("expected true/false")
    if key == "p2_output":
        if value == "paste":
            return value
    elif key == "p2_pill_position":
        if value in PILL_POSITIONS:
            return value
    elif key == "p2_history_retention_days":
        if isinstance(value, (int, float)) and not isinstance(value, bool) and int(value) in RETENTION_CHOICES:
            return int(value)
    elif key in ("p2_dictation_key", "p2_talk_key"):
        if isinstance(value, str) and len(value) <= 40:
            from engine.voice import dictation_hotkey
            default = "lalt" if key == "p2_dictation_key" else "rctrl"
            text = value.strip().lower() or default
            spec = dictation_hotkey.parse_hotkey(text)
            if spec is None:
                raise ValueError("that key combination is not allowed")
            if key == "p2_talk_key" and (spec.main is not None or not spec.chord):
                raise ValueError("the talk key must be a modifier key, for example Right Ctrl or Left Alt")
            other = "p2_talk_key" if key == "p2_dictation_key" else "p2_dictation_key"
            try:
                stored = _sget(other)                      # the raw value: pref() would validate it again (and loop)
            except Exception:
                stored = None
            if str(stored or P2_DEFAULTS[other]).strip().lower() == text:
                raise ValueError("that key is already used for " + ("talking to Lyra" if other == "p2_talk_key" else "dictation"))
            return text
    raise ValueError("not an allowed value")


def pref(key: str):
    """Current value of a Phase 2 setting (its default when never set or unreadable)."""
    try:
        v = _sget(key)
    except Exception:
        v = None
    if v is None:
        return P2_DEFAULTS[key]
    try:
        return _coerce_p2(key, v)
    except ValueError:
        return P2_DEFAULTS[key]


def all_prefs() -> dict:
    return {k: pref(k) for k in P2_DEFAULTS}


def set_prefs(updates: dict) -> dict:
    """Validate and save the known Phase 2 keys. Raises ValueError('<key>: ...') on a bad value."""
    clean = {}
    for key, value in (updates or {}).items():
        if key in P2_DEFAULTS:
            try:
                clean[key] = _coerce_p2(key, value)
            except ValueError as e:
                raise ValueError(f"{key}: {e}") from None
    if clean:
        _sset(clean)
    return all_prefs()


def reset_prefs() -> None:
    _sset(dict(P2_DEFAULTS))


# -- app names -----------------------------------------------------------------------------
def app_key(name: str) -> str:
    """Process name -> lower case without .exe ("WINWORD.EXE" -> "winword")."""
    n = str(name or "").strip().lower()
    return n[:-4] if n.endswith(".exe") else n


# -- clean-up ------------------------------------------------------------------------------
_REPEAT = re.compile(r"\b([\w'’]+)(?:[,.…]?\s+\1\b)+", re.I)
_REPEAT_KEEP = frozenset({"had", "that", "very", "bye", "no", "so", "ha", "knock", "go", "yeah"})
_SPACE_BEFORE_PUNCT = re.compile(r"\s+([,.!?;:])")


def rule_cleanup(text: str) -> str:
    """Offline clean-up that never changes meaning: fillers out, immediate repeats collapsed
    ("the the" -> "the"), spacing tidied."""
    out = _strip_fillers(text or "")

    def collapse(m: re.Match) -> str:
        w = m.group(1)
        return m.group(0) if w.lower() in _REPEAT_KEEP else w

    out = _REPEAT.sub(collapse, out)
    out = _SPACE_BEFORE_PUNCT.sub(r"\1", out).strip()
    return out


def cleanup(text: str) -> tuple[str, str]:
    """The whole clean-up for one dictation: (text, how) where how is "rules" or "none".
    Runs locally; no LLM is involved."""
    base = rule_cleanup(text)
    return base, ("rules" if base != (text or "").strip() else "none")
