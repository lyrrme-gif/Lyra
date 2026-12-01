"""The UI event bus and every `push_*` helper (moved out of ui_bridge.py, Tidy 4 C2).

A ring buffer of events the island / settings windows poll over HTTP (`GET /events?since=N`), plus the small
functions the rest of the engine calls to tell the UI something happened (`push_notification`, `push_added`,
`push_search_results` ...). No HTTP and no handler code lives here.

`ui_bridge` re-exports every public name below (and `_push_event` / `_events_since`), so all the callers that do
`ui_bridge.push_x(...)` / `ui_bridge._push_event(...)` keep working. One consequence: the `push_*` functions look
`_push_event` up in THIS module, so a test that wants to catch their events patches
`engine.bridge.ui_events._push_event`, not `ui_bridge._push_event`.
"""

from __future__ import annotations

import threading
import time
from typing import Any

from engine.bridge import ui

log = ui.log

# Ring buffer of events for UI polling
_events: list[dict[str, Any]] = []
_events_lock = threading.Lock()
_event_seq = 0
_MAX_EVENTS = 1500


def _push_event(payload: dict) -> None:
    global _event_seq
    with _events_lock:
        # Safety net: an identical state event right after the previous one adds nothing.
        if payload.get("type") == "state" and _events and _events[-1].get("type") == "state" \
                and _events[-1].get("state") == payload.get("state") \
                and payload.get("state") in ("standby", "idle"):
            return
        _event_seq += 1
        item = dict(payload)
        item["_id"] = _event_seq
        # Let a window distinguish a just-published event from old events
        # returned by its first poll after the bridge has been running awhile.
        item.setdefault("ts", int(time.time() * 1000))
        _events.append(item)
        if len(_events) > _MAX_EVENTS:
            del _events[: len(_events) - _MAX_EVENTS]
    try:
        from engine.bridge import ui_trace
        ui_trace.event_out(item)           # live trace: what the backend pushed to the UI
    except Exception:
        pass


def _events_since(since: int) -> tuple[list[dict], int]:
    with _events_lock:
        out = [e for e in _events if int(e.get("_id", 0)) > since]
        nxt = _event_seq
    return out, nxt


def push_mascot_emote(name: str, ms: int = 3000) -> None:
    """Make the Mochi show a mood for `ms` milliseconds (only while the mascot feature is on)."""
    try:
        from engine.core import settings_store
        if settings_store.get("feature_mascot") is not True:
            return
    except Exception:
        return
    _push_event({"type": "mascot", "cmd": "emote", "name": str(name), "ms": int(ms)})


def push_notification(app: str, kind: str, sender: str, text: str, force: bool = False, chat: str = "",
                      app_name: str = "", icon: str = "") -> None:
    """Show a notification in the island's compact notch.

    app:  "discord" | "whatsapp" | "telegram" | "reminder" | "win:<name>" (any other Windows app)
    kind: "message" | "call" | "reminder"
    Called by notifications.py for Windows toasts, and by Lyra's own reminders.
    Settings (per-app switches, other apps / muted apps, calls-only, quiet hours) filter it unless `force` (test button).
    chat:  optional id of the conversation (WhatsApp): a click on the toast opens that chat on the notch.
    app_name / icon: display name and PNG data URL of an other-app toast (the tile shows the app's own icon).
    """
    app = str(app or "").lower()
    try:
        from engine.features.alerts import notification_history
        notification_history.add(app_name.lower() if app.startswith("win:") and app_name else app, kind, sender, text)
    except Exception:
        pass
    if not force:
        try:
            from engine.features.alerts import notifications
            if not notifications.should_show(app, kind, app_name):
                log.info("notification %s/%s hidden by settings", app, kind)
                return
        except Exception as e:  # a settings problem must never swallow a notification
            log.warning("notification filter failed: %s", e)
    try:
        from engine.core import settings_store
        duration_ms = int(settings_store.get("notify_toast_ms"))
    except Exception:
        duration_ms = 4000
    _push_event({
        "type": "notify",
        "app": app,
        "duration_ms": duration_ms,
        "kind": kind if kind in ("message", "call", "reminder") else "message",
        "sender": str(sender or "")[:80],
        "text": str(text or "")[:200],
        "chat": str(chat or "")[:120],
        "app_name": str(app_name or "")[:60],
        "icon_url": str(icon or "") if len(str(icon or "")) <= 200_000 else "",
        "ts": int(time.time() * 1000),   # the island ignores events older than a few seconds
    })
    if kind == "call":
        push_mascot_emote("ring", 6000)


def push_live_text(text: str, source: str = "ptt", final: bool = False, app: str = "") -> None:
    """What the user is saying RIGHT NOW, for the island: the streaming recognizer's partial words
    (final=False), or the accurate text once it is known (final=True: the island swaps its live guess
    for it). Display only: commands and pasted dictation always use the accurate transcript."""
    _push_event({
        "type": "live_text",
        "text": str(text or "")[:400],
        "source": "dictation" if source == "dictation" else "ptt",
        "final": bool(final),
        "app": str(app or "")[:60],
        "ts": int(time.time() * 1000),
    })


def push_schedule(open_view: bool = False) -> None:
    """Tell the island the scheduled actions / routines changed (and optionally to show them)."""
    _push_event({"type": "schedule", "open": bool(open_view), "ts": int(time.time() * 1000)})


def push_todos(open_view: bool = False) -> None:
    """Tell the island the to-do list changed; open_view=True also shows the To-do view."""
    _push_event({"type": "todos", "open": bool(open_view), "ts": int(time.time() * 1000)})


def push_controls(open_view: bool = False) -> None:
    """Tell the island the quick controls changed (by voice); open_view=True also shows the Controls tab."""
    _push_event({"type": "controls", "open": bool(open_view), "ts": int(time.time() * 1000)})


def push_appearance(fields: dict) -> None:
    """Tell the UI to change theme / accent / density / motion / island_theme (by voice). The island applies it."""
    _push_event({"type": "appearance", "fields": dict(fields), "ts": int(time.time() * 1000)})


def push_wallpaper(open_view: bool = False) -> None:
    """Tell the island the wallpaper changed (by voice); open_view=True also shows the Wallpaper tab."""
    _push_event({"type": "wallpaper", "open": bool(open_view), "ts": int(time.time() * 1000)})


def push_record(recording: bool, started_at_ms: int = 0, paused: bool = False, elapsed_ms: int = 0) -> None:
    """Tell the island a SCREEN recording started / paused / stopped (the red pill). It used to find out only from a
    30 s poll, so the pill appeared late and stayed after the recording had ended. `started_at_ms` is the moment
    that makes now - started_at = the recorded time (pauses excluded); while `paused` the pill shows `elapsed_ms` frozen."""
    ev = {"type": "record", "recording": bool(recording), "started_at": int(started_at_ms), "ts": int(time.time() * 1000)}
    if paused:
        ev.update({"paused": True, "elapsed_ms": int(elapsed_ms)})
    _push_event(ev)


def push_call_record(recording: bool, started_at_ms: int = 0) -> None:
    """Tell the island a Notetaker call recording started / stopped, so it does not have to ask."""
    _push_event({"type": "call_record", "recording": bool(recording), "started_at": int(started_at_ms),
                 "ts": int(time.time() * 1000)})


def push_discord(state: dict) -> None:
    """The Discord voice state changed (channel, who is in it, who is talking, own mute / deafen, unread count). `state` is
    DiscordService.snapshot(); the island redraws its voice pill from it. Display only: nothing is controlled from here."""
    _push_event({"type": "discord", "state": dict(state or {}), "ts": int(time.time() * 1000)})


# The tabs the island knows (ids = the island's view names; see ui/src/core/destinations.ts).
OPEN_VIEWS = ("overview", "music", "prompt", "timer", "calendar", "todo", "weather", "stats",
              "controls", "volume", "recognition", "clipboard", "camera", "wallpaper", "translate", "record", "apps")


def push_open_view(view: str) -> None:
    """Show a tab on the island (a backend feature that needs one can call this)."""
    if view not in OPEN_VIEWS:
        return
    _push_event({"type": "open_view", "view": view, "ts": int(time.time() * 1000)})


ADDED_KINDS = ("todo", "reminder", "alarm", "timer", "stopwatch", "focus", "event")


def push_added(view: str, text: str = "", kind: str = "", status: str = "ok") -> None:
    """Something was added by voice (a to-do, a reminder, an alarm, a timer, an event): the island opens that
    tab and plays the matching animation with `text` in it. `kind` picks the animation (ADDED_KINDS; empty =
    the tab's default); `status` is "ok" (success) or "fail" (it could not be added: red pill + shake).
    See tab_sync.py."""
    if view not in OPEN_VIEWS:
        return
    _push_event({"type": "added", "view": view, "text": str(text or "")[:90],
                 "kind": kind if kind in ADDED_KINDS else "",
                 "status": "fail" if status == "fail" else "ok",
                 "ts": int(time.time() * 1000)})


def push_translate(src: str, dst: str, text: str, translation: str) -> None:
    """Show a translation on the island's Translate tab (opens it): what was said, the language it was
    in, the target language and the result."""
    _push_event({"type": "translate", "src": str(src or "")[:24], "dst": str(dst or "")[:24],
                 "text": str(text or "")[:1500], "result": str(translation or "")[:1500],
                 "ts": int(time.time() * 1000)})


def push_wheel(action: str) -> None:
    """Drive the tab wheel (a circle of tabs in its own window): open | stay | commit come from the
    held shortcut (it appears at the cursor), show from voice (middle of the screen), close."""
    if action not in ("open", "stay", "commit", "show", "close"):
        return
    _push_event({"type": "wheel", "action": action, "ts": int(time.time() * 1000)})


def push_stats(open_view: bool = True) -> None:
    """Show the Stats tab on the island (\"show my stats\")."""
    _push_event({"type": "stats", "open": bool(open_view), "ts": int(time.time() * 1000)})


def push_search_results(query: str, results: list[dict], provider: str = "", card: dict | None = None,
                        related: list[str] | None = None, more: list[dict] | None = None,
                        more_title: str = "") -> None:
    """Publish structured real search results to the Island."""
    try:
        from engine.features.watch import yt_island
        yt_island.remember(results)  # so "open the second one" can pick from them
    except Exception:
        pass
    _push_event({
        "type": "web_search",
        "query": query,
        "provider": provider,
        "results": results[:8],
        "card": card or None,
        "related": [str(x)[:80] for x in (related or [])[:4]],
        "more": (more or [])[:3],
        "more_title": str(more_title or "")[:80],
        "ts": int(time.time() * 1000),
    })


def push_search_dismiss() -> None:
    """Tell the island the results on screen are finished (a result was opened by voice)."""
    _push_event({"type": "search_dismiss", "ts": int(time.time() * 1000)})


def push_yt_watch(url: str, title: str = "", channel: str = "", thumbnail: str = "") -> None:
    """A YouTube video was picked by voice. The island decides what to do with it from the "YouTube videos" setting
    (play it in the Watch view, or open it on YouTube straight away); the engine does not know that setting."""
    _push_event({
        "type": "yt_watch",
        "url": str(url)[:300], "title": str(title)[:200], "channel": str(channel)[:120], "thumbnail": str(thumbnail)[:300],
        "ts": int(time.time() * 1000),
    })


def push_yt_browse(url: str) -> None:
    """Open this YouTube address in the island's YouTube tab (the Browser tab) instead of the system browser. A video that
    starts playing there goes fullscreen by itself (desktop/src/windows/island/views/browser.ts)."""
    _push_event({"type": "yt_browse", "url": str(url)[:500], "ts": int(time.time() * 1000)})


def push_activity(
    kind: str,
    title: str,
    *,
    phase: str = "info",
    subtitle: str | None = None,
    app: str | None = None,
    duration_ms: int = 2800,
    icon_url: str | None = None,
    url: str | None = None,
) -> None:
    """Reusable Island activity feedback (app launch, recognition, etc.).

    kind:   logical category, e.g. "app_launch", "music_recognition"
    phase:  "start" | "success" | "fail" | "info"
    title:  primary label shown on the Island (e.g. "Opening Discord…")
    Never claim success unless the backend action actually succeeded.
    """
    payload = {
        "type": "activity",
        "kind": str(kind or "info"),
        "phase": str(phase or "info"),
        "title": str(title or "")[:80],
        "subtitle": (str(subtitle)[:120] if subtitle else None),
        "app": (str(app).lower()[:40] if app else None),
        "icon_url": (str(icon_url)[:2_000_000] if icon_url else None),
        "url": (str(url)[:500] if url else None),
        "duration_ms": int(duration_ms),
        "ts": int(time.time() * 1000),
    }
    _push_event(payload)



def push_approval(approval_id: str, command: str, kind: str = "terminal") -> None:
    """An action is waiting for the user's OK: the island shows the approval card (Deny / Always allow / Allow).
    `kind` is "terminal" (`command` is a terminal command, shown as code) or "action" (`command` is plain text, e.g.
    "delete the file X"). The answer comes back through POST /approval/answer (routes_voice.py); a typed yes / no
    resolves the same question, and then `push_approval_done` removes the card. `command` is shown as is (capped),
    never run from here. Nothing is ever asked out loud."""
    _push_event({
        "type": "approval",
        "id": str(approval_id)[:60],
        "command": str(command)[:600],
        "kind": "action" if kind == "action" else "terminal",
        "ts": int(time.time() * 1000),
    })


def push_approval_done(approval_id: str) -> None:
    """The approval question is over (answered by a button, typed or spoken, replaced by a newer one, or expired): remove its card."""
    _push_event({"type": "approval_done", "id": str(approval_id)[:60], "ts": int(time.time() * 1000)})


def push_terminal_run(run_id: str, command: str, phase: str, lines: list[str] | None = None, note: str = "") -> None:
    """A terminal command is running / finished: the island shows its live output (last lines) in an expanded card.
    phase: "running" | "done" | "failed". `lines` = the newest output lines (capped here), `note` = a short result line.
    Display only: nothing is run from here."""
    _push_event({
        "type": "terminal_run",
        "id": str(run_id)[:60],
        "command": str(command)[:600],
        "phase": phase if phase in ("running", "done", "failed") else "running",
        "lines": [str(x)[:200] for x in (lines or [])[-12:]],
        "note": str(note or "")[:200],
        "ts": int(time.time() * 1000),
    })