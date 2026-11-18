"""Lyra — incoming notifications for the island's compact notch.

Watches the Windows notification database for new toasts from EVERY app (Discord,
WhatsApp and Telegram messages and calls, reminders, and any other program: mail,
browsers, system, ...) and hands each one to the UI bridge, which filters it with
the notification settings and sends it to the island as a {"type": "notify"} event.
Other apps arrive as app key "win:<name>" with their display name and icon.

How it reads them: Windows keeps every delivered toast in
    %LOCALAPPDATA%\\Microsoft\\Windows\\Notifications\\wpndatabase.db
That file needs no permission prompt and no extra package, but Windows holds it
open, so each poll reads a private copy (db + -wal + -shm) and only when the
files changed. Nothing is ever written back.

What it needs from you: the app must still be allowed to show notifications in
Windows Settings > System > Notifications. If Windows never shows the toast, it
is never recorded, so Lyra never sees it either.

Debug on your machine (prints the last toasts Windows has stored, and what Lyra
makes of them):
    python notifications.py --dump
Turn the watcher off without touching code:  set LYRA_NOTIFY=0
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Callable

log = logging.getLogger("lyra")

POLL_SECONDS = 1.0
PREVIEW_MAX = 140          # characters kept of the message body
DEDUPE_SECONDS = 3.0       # the same toast seen twice inside this window is shown once

# Package / app-id fragments (lower-case) → app key used by the island.
_CHAT_APPS = {
    "discord": "discord",
    "whatsapp": "whatsapp",
    "telegram": "telegram",
}
# Apps whose toasts are reminders. Calendar-style toasts from any other app are
# caught by the toast's own scenario="reminder" / "alarm" attribute below.
_REMINDER_APPS = ("windows.alarms", "windowsalarms", "microsoft.todos", "todos")

_CALL_RE = re.compile(
    r"\b(is\s+calling|incoming\s+(?:voice\s+|video\s+)?call|missed\s+(?:voice\s+|video\s+)?call|"
    r"calling\s+you|appel\s+entrant|appel\s+manqu)", re.IGNORECASE,
)

# Toasts of other apps keep their own app key: "win:" + the app's normalised name ("win:googlechrome").
OTHER_PREFIX = "win:"
# Lyra's own Windows toasts (identifier com.lyra.app) are never mirrored back into the island.
_OWN_APPS = ("lyra",)
# Apps that can ring: besides scenario="incomingCall", their text is checked for "is calling" and the like.
_CALL_APPS = ("teams", "skype", "zoom", "yourphone", "phonelink", "signal", "viber", "messenger", "facetime")

# (app, kind, sender, text) for chat apps / reminders; other apps also pass app_name= and icon=.
Emit = Callable[..., None]

_labels: dict[str, str] = {}
_icons: dict[str, str] = {}


def _norm(text: str) -> str:
    """Lower-case letters and digits only: how app names are compared ("Windows Security" == "windowssecurity")."""
    return re.sub(r"[^a-z0-9]+", "", str(text or "").lower())


def _pretty(app_id: str) -> str:
    """A readable name from an app id: "Microsoft.WindowsStore_8wekyb3d8bbwe!App" -> "Windows Store"."""
    base = app_id.split("!")[0].replace("\\", "/").split("/")[-1]
    base = re.sub(r"\.exe$", "", base, flags=re.IGNORECASE).split("_")[0]
    part = base.split(".")[-1] if "." in base else base
    part = re.sub(r"(?<=[a-z])(?=[A-Z][a-z])", " ", part).replace("-", " ").strip()
    if not part or re.fullmatch(r"\{?[0-9a-fA-F-]{8,}\}?", part):
        return "App"
    return part[:40]


def app_label(app_id: str | None) -> str:
    """Display name of the app a toast came from: the name Windows registered for it, else a tidied app id."""
    ident = str(app_id or "").strip()
    if not ident:
        return "Windows"
    hit = _labels.get(ident)
    if hit:
        return hit
    name = ""
    if "\\" not in ident and "/" not in ident:
        try:
            import winreg
            for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
                try:
                    with winreg.OpenKey(hive, "Software\\Classes\\AppUserModelId\\" + ident) as key:
                        value = str(winreg.QueryValueEx(key, "DisplayName")[0] or "").strip()
                    if value and not value.startswith("@"):     # "@{...ms-resource...}" is not a name
                        name = value
                        break
                except OSError:
                    continue
        except Exception:
            pass
    name = (name or _pretty(ident))[:40]
    if len(_labels) > 300:
        _labels.clear()
    _labels[ident] = name
    return name


def _icon_for(app_id: str) -> str:
    """The app's icon as a PNG data URL ("" when Windows has none). Cached: one lookup per app."""
    if app_id in _icons:
        return _icons[app_id]
    data = ""
    try:
        from engine.features.apps import app_icons
        path = os.path.expandvars(app_id)
        if os.path.isfile(path):
            data = app_icons.icon_for_target(path, "file") or ""
        else:
            data = app_icons.icon_for_target(app_id, "uwp") or ""      # Store apps and any app with an AppUserModelID
    except Exception:
        data = ""
    if len(_icons) > 200:
        _icons.clear()
    _icons[app_id] = data
    return data

_QUERY = (
    "SELECT n.rowid, h.PrimaryId, n.Payload FROM Notification n "
    "LEFT JOIN NotificationHandler h ON h.RecordId = n.HandlerId "
    "WHERE n.Type = 'toast' AND n.rowid > ? ORDER BY n.rowid"
)


def _db_path() -> Path | None:
    base = os.environ.get("LOCALAPPDATA")
    if not base:
        return None
    return Path(base) / "Microsoft" / "Windows" / "Notifications" / "wpndatabase.db"


def _decode(payload) -> str:
    if payload is None:
        return ""
    if isinstance(payload, str):
        return payload
    return bytes(payload).decode("utf-8-sig", errors="replace").strip("\x00")


def parse_toast(app_id: str | None, payload) -> tuple[str, str, str, str] | None:
    """Turn one stored toast into (app, kind, sender, text), or None to ignore it.

    Discord / WhatsApp / Telegram keep their own keys, reminders are "reminder", and every
    other app becomes "win:<name>" (see app_label). Only toasts without text and Lyra's own
    are ignored. Whether one is actually shown is decided by should_show().
    """
    xml = _decode(payload)
    if not xml:
        return None
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return None

    texts: list[str] = []
    for node in root.iter("text"):
        if (node.get("placement") or "").lower() == "attribution":
            continue
        value = " ".join((node.text or "").split())
        if value:
            texts.append(value)
    if not texts:
        return None
    sender, body = texts[0], " ".join(texts[1:])
    scenario = (root.get("scenario") or "").lower()
    ident = (app_id or "").lower()

    app = next((key for frag, key in _CHAT_APPS.items() if frag in ident), None)
    if app:
        is_call = scenario == "incomingcall" or bool(_CALL_RE.search(f"{sender} {body}"))
        return app, "call" if is_call else "message", sender, body[:PREVIEW_MAX]

    if scenario in ("reminder", "alarm") or any(frag in ident for frag in _REMINDER_APPS):
        return "reminder", "reminder", sender, body[:PREVIEW_MAX]

    # Any other app: its toast goes to the notch too.
    if not ident or any(frag in ident for frag in _OWN_APPS):
        return None
    is_call = scenario == "incomingcall" or (
        any(frag in ident for frag in _CALL_APPS) and bool(_CALL_RE.search(f"{sender} {body}"))
    )
    key = _norm(app_label(app_id)) or "app"
    return OTHER_PREFIX + key, "call" if is_call else "message", sender, body[:PREVIEW_MAX]


def _snapshot(db: Path, tmp: Path) -> Path | None:
    """Copy the database (and its WAL files) somewhere Windows isn't holding open."""
    target = tmp / db.name
    for suffix in ("", "-wal", "-shm"):
        src = Path(str(db) + suffix)
        dst = Path(str(target) + suffix)
        if src.exists():
            shutil.copyfile(src, dst)
        elif dst.exists():
            dst.unlink()
    return target if target.exists() else None


def _read_new(db: Path, tmp: Path, after: int) -> tuple[list[tuple[int, str | None, object]], int]:
    """Rows newer than `after`, plus the highest rowid in the table."""
    snap = _snapshot(db, tmp)
    if snap is None:
        return [], after
    con = sqlite3.connect(f"file:{snap.as_posix()}?mode=ro", uri=True)
    try:
        top = con.execute("SELECT COALESCE(MAX(rowid), 0) FROM Notification").fetchone()[0]
        rows = con.execute(_QUERY, (after,)).fetchall()
    finally:
        con.close()
    return rows, int(top)


class Watcher(threading.Thread):
    def __init__(self, emit: Emit, db: Path | None = None):
        super().__init__(name="lyra-notifications", daemon=True)
        self._emit = emit
        self._db = db or _db_path()
        self._stop_event = threading.Event()
        self._recent: dict[tuple, float] = {}
        self._handled: dict[tuple, None] = {}
        self._warned: set[str] = set()

    def stop(self) -> None:
        self._stop_event.set()

    def _warn_once(self, msg: str) -> None:
        if msg not in self._warned:
            self._warned.add(msg)
            log.warning("notifications: %s", msg)

    def _already(self, rowid, payload) -> bool:
        """True if this exact stored toast (row id + content) was already handled. Bounded memory."""
        key = (int(rowid), hash(payload if isinstance(payload, (str, bytes)) else str(payload)))
        if key in self._handled:
            return True
        self._handled[key] = None
        while len(self._handled) > 500:
            self._handled.pop(next(iter(self._handled)))
        return False

    def _fresh(self, key: tuple) -> bool:
        now = time.monotonic()
        self._recent = {k: t for k, t in self._recent.items() if now - t < DEDUPE_SECONDS}
        if key in self._recent:
            return False
        self._recent[key] = now
        return True

    def run(self) -> None:
        if self._db is None or not self._db.exists():
            log.warning("notifications: Windows notification database not found (%s) — watcher off", self._db)
            return
        tmp = Path(tempfile.mkdtemp(prefix="lyra-wpn-"))
        last_seen = -1          # -1 = baseline not taken yet: old toasts must not replay
        last_sig = None
        try:                    # the shell calls that fetch app icons need COM on this thread
            import ctypes
            ctypes.windll.ole32.CoInitialize(None)
        except Exception:
            pass
        try:
            while not self._stop_event.is_set():
                try:
                    sig = tuple(
                        (p.stat().st_mtime_ns, p.stat().st_size) if p.exists() else None
                        for p in (self._db, Path(str(self._db) + "-wal"))
                    )
                    if sig != last_sig:
                        last_sig = sig
                        rows, top = _read_new(self._db, tmp, max(last_seen, 0))
                        if last_seen < 0:
                            last_seen = top            # first read = baseline only
                        else:
                            if top < last_seen:        # the newest stored toast was removed (dismissed / expired) or Windows reset the database
                                last_seen = top        # re-baseline only: re-reading from 0 used to replay every old toast still stored
                                rows = []
                            for rowid, app_id, payload in rows:
                                last_seen = max(last_seen, int(rowid))
                                if self._already(rowid, payload):   # never show the same stored toast twice
                                    continue
                                self._on_toast(app_id, payload)
                except Exception as e:  # never let the watcher die
                    self._warn_once(f"read failed: {e!r}")
                self._stop_event.wait(POLL_SECONDS)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def _on_toast(self, app_id, payload) -> None:
        parsed = parse_toast(app_id, payload)
        if not parsed:
            return
        app, kind, sender, text = parsed
        if not self._fresh((app, kind, sender, text)):
            return
        log.info("notification: %s/%s from %r", app, kind, sender)
        if app.startswith(OTHER_PREFIX):
            label = app_label(app_id)
            icon = _icon_for(str(app_id)) if should_show(app, kind, label) else ""   # no icon work for a muted app
            self._emit(app, kind, sender, text, app_name=label, icon=icon)
            return
        self._emit(app, kind, sender, text)


def _in_quiet_hours(start: str, end: str, now=None) -> bool:
    """True if the local time is inside [start, end) — the window may wrap past midnight."""
    from datetime import datetime
    def mins(t: str) -> int:
        h, _, m = t.partition(":")
        return int(h) * 60 + int(m)
    try:
        a, b = mins(start), mins(end)
    except ValueError:
        return False
    n = now or datetime.now()
    cur = n.hour * 60 + n.minute
    if a == b:
        return False
    return a <= cur < b if a < b else (cur >= a or cur < b)


def should_show(app: str, kind: str, label: str = "") -> bool:
    """Settings filter applied to every notification before it reaches the island:
    per-app switches, the "all other apps" switch and the muted-apps list, calls-only,
    and quiet hours. `label` is the display name of an other-app toast (for the muted list)."""
    try:
        import engine.core.settings_store as st
    except Exception:
        return True                      # never lose a notification because settings broke
    # Discord / WhatsApp / Telegram have no per-app switch any more: they always show (Only calls, quiet hours and the
    # Messages activity switch still apply). Only reminders keep their own switch.
    per_app = {"reminder": "notify_reminders"}
    key = per_app.get(app)
    if key and not st.get(key):
        return False
    if app.startswith(OTHER_PREFIX):
        if st.get("notify_other_apps") is False:
            return False
        muted = {_norm(x) for x in str(st.get("notify_muted_apps") or "").replace(";", ",").replace("\n", ",").split(",")}
        muted.discard("")
        if muted and (app[len(OTHER_PREFIX):] in muted or _norm(label) in muted):
            return False
        if st.get("notify_calls_only") and kind != "call":
            return False
    if st.get("notify_calls_only") and app in _CHAT_APPS.values() and kind != "call":
        return False
    if st.get("notify_quiet_enabled") and _in_quiet_hours(
        str(st.get("notify_quiet_start")), str(st.get("notify_quiet_end"))
    ):
        return False
    return True


def recent(limit: int = 15) -> list[dict]:
    """Newest-first chat / reminder toasts Windows has stored (read-only snapshot).

    Used when Lyra is asked "any notifications?" and her own in-memory history is empty
    because she was started after those toasts arrived.
    """
    db = _db_path()
    if db is None or not db.exists():
        return []
    tmp = Path(tempfile.mkdtemp(prefix="lyra-wpn-"))
    try:
        rows, _top = _read_new(db, tmp, 0)
    except Exception as e:
        log.warning("notifications: could not read stored history: %s", e)
        return []
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    out: list[dict] = []
    for _rowid, app_id, payload in reversed(rows):
        parsed = parse_toast(app_id, payload)
        if not parsed:
            continue
        app, kind, sender, text = parsed
        label = app_label(app_id) if app.startswith(OTHER_PREFIX) else ""
        if not should_show(app, kind, label):
            continue
        out.append({"app": label.lower() if label else app, "kind": kind, "sender": sender, "text": text, "time": ""})
        if len(out) >= max(1, int(limit)):
            break
    return out


_watcher: Watcher | None = None


def start(emit: Emit) -> None:
    """Start the background watcher once. `emit(app, kind, sender, text)` is called per toast."""
    global _watcher
    if _watcher is not None:
        return
    if os.environ.get("LYRA_NOTIFY", "1") == "0":
        log.info("notifications: disabled (LYRA_NOTIFY=0)")
        return
    _watcher = Watcher(emit)
    _watcher.start()
    log.info("notifications: watching %s", _watcher._db)


def _dump() -> None:
    """Print the last stored toasts and how Lyra would classify each one."""
    db = _db_path()
    if db is None or not db.exists():
        print("wpndatabase.db not found:", db)
        return
    tmp = Path(tempfile.mkdtemp(prefix="lyra-wpn-"))
    try:
        rows, top = _read_new(db, tmp, 0)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"{len(rows)} toast(s) stored, newest rowid {top}\n")
    for rowid, app_id, payload in rows[-15:]:
        print(f"#{rowid}  app={app_id}")
        print("   lyra sees:", parse_toast(app_id, payload) or "(ignored)")


if __name__ == "__main__":
    import sys

    if "--dump" in sys.argv:
        _dump()
    else:
        print(__doc__)
