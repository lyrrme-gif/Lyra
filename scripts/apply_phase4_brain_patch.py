"""One-time patch for engine/brain/brain.py (Phase 4: "Chat memory turns" setting).

brain.py uses CRLF line endings and the editing tool I have would turn them into LF, so this script changes the
two needed spots as raw bytes and leaves every other byte alone. Safe to run twice (it says "already patched").

    python scripts/apply_phase4_brain_patch.py

Delete this file afterwards.
"""
from pathlib import Path
import sys

TARGET = Path(__file__).resolve().parent.parent / "engine" / "brain" / "brain.py"

EDITS = [
    (b"from engine.core import perf\r\n",
     b"from engine.core import perf, runtime_prefs\r\n"),
    (b"for turn in history[-CONVO_MEMORY_TURNS:]:",
     b"for turn in history[-runtime_prefs.memory_turns(CONVO_MEMORY_TURNS):]:"),
]


def main() -> int:
    data = TARGET.read_bytes()
    before_crlf, before_lf = data.count(b"\r\n"), data.count(b"\n")
    changed = 0
    for old, new in EDITS:
        if new in data:
            continue
        if data.count(old) != 1:
            print(f"STOP: expected exactly one match for {old!r}, found {data.count(old)}. Nothing written.")
            return 1
        data = data.replace(old, new)
        changed += 1
    if not changed:
        print("brain.py is already patched.")
        return 0
    TARGET.write_bytes(data)
    after_crlf = data.count(b"\r\n")
    print(f"brain.py patched ({changed} change(s)). Line endings kept: "
          f"{before_crlf} CRLF before, {after_crlf} after (of {before_lf} lines).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
