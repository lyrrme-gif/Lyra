"""Lyra — dictation text rules (pure logic: no audio, no OS calls, easy to test).

dictation.py feeds the recognizer's growing partial text into a WordStream and types
whatever it returns. WordStream decides WHICH words are safe to type yet (the last
1-2 stay pending, they can still change) and Formatter decides HOW they are written:
capital letters, "I", fillers dropped, and spoken lists:

    "note one open the door next point close the door"
        ->  "1. Open the door\\n2. Close the door"

Punctuation and self-corrections ("nine, no, ten") are left to the clean-up when you stop (dictation_clean.py).
"""

from __future__ import annotations

import re

_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
}
_FILLER = re.compile(r"^(?:uh+|um+|umm+|erm|hmm+)$", re.I)
_I_FORMS = {"i": "I", "i'm": "I'm", "i'll": "I'll", "i've": "I've", "i'd": "I'd"}
_NEXT_ITEM = ("point", "item", "note")      # "next point", "next item", "next note"


def _number(word: str) -> int | None:
    w = word.strip(".,").lower()
    if w.isdigit() and len(w) <= 2:
        return int(w)
    return _NUMBERS.get(w)


class Formatter:
    """Words in, typed text out. Keeps the list and capitalisation state of one dictation."""

    def __init__(self) -> None:
        self._list_n = 0              # 0 = no list yet, else the number of the current item
        self._has_output = False
        self._cap = True              # capitalise the next word
        self._held: str | None = None  # "note" / "next": waiting for the word that decides

    def push(self, words: list[str]) -> str:
        return "".join(self._word(w) for w in words)

    def flush(self) -> str:
        """End of the dictation: a held word that never turned into a list marker is plain text."""
        if self._held is None:
            return ""
        held, self._held = self._held, None
        return self._plain(held)

    def _word(self, w: str) -> str:
        low = w.lower()
        if self._held is not None:
            first, self._held = self._held, None
            marker = self._marker(first, low)
            if marker is not None:
                return marker
            return self._plain(first) + self._word(w)    # `w` may itself be "note" / "next"
        if low == "note" or (low == "next" and self._list_n):
            self._held = low
            return ""
        return self._plain(w)

    def _marker(self, first: str, low: str) -> str | None:
        if first == "note":
            n = _number(low)
            # "note one" starts a list; later items must follow on (2, 3, ...), so a sentence like
            # "take note 5 minutes ago" is left alone.
            if n is not None and ((not self._list_n and n == 1) or (self._list_n and n == self._list_n + 1)):
                return self._item(n)
        elif first == "next" and low in _NEXT_ITEM:
            return self._item(self._list_n + 1)
        return None

    def _item(self, n: int) -> str:
        self._list_n = n
        out = ("\n" if self._has_output else "") + f"{n}."
        self._has_output = True
        self._cap = True
        return out

    def _plain(self, w: str) -> str:
        if _FILLER.match(w):
            return ""
        w = _I_FORMS.get(w.lower(), w)
        if self._cap:
            w = w[:1].upper() + w[1:]
            self._cap = False
        out = (" " if self._has_output else "") + w
        self._has_output = True
        return out


class WordStream:
    """Turns the recognizer's growing partial text of ONE segment into text to type now."""

    def __init__(self, pending: int = 2) -> None:
        self._pending = max(0, pending)
        self._done = 0                # words of the current segment already handed out
        self._fmt = Formatter()

    def update(self, text: str, flush: bool = False) -> str:
        """`text` is the latest partial. Returns the text to type now ("" = nothing yet).
        flush=True hands out the pending words too (the speaker paused / the segment ended)."""
        words = (text or "").split()
        limit = len(words) if flush else max(0, len(words) - self._pending)
        if limit <= self._done:          # nothing new, or the recognizer shortened its guess
            return ""
        new = words[self._done:limit]
        self._done = limit
        return self._fmt.push(new)

    def end_segment(self) -> None:
        """The recognizer closed a segment and starts a new one from scratch."""
        self._done = 0

    def finish(self) -> str:
        return self._fmt.flush()
