"""Island-tab data routes: timers, to-do, schedule, calendar, wallpaper, controls, stats, weather, volume, translate
(moved out of ui_bridge.py, Tidy 4 C4). Contract: see routes_clipboard.py.
"""

from __future__ import annotations

from urllib.parse import parse_qs


def get(h, parsed) -> bool:
    path = parsed.path
    if path == "/timers":
        from engine.features.timer import timers
        h._json(200, timers.snapshot())
        return True
    if path == "/todos":
        from engine.actions import notes
        h._json(200, {"ok": True, "items": notes.todo_items()})
        return True
    if path == "/schedule":
        from engine.features.schedule import scheduler
        h._json(200, {"ok": True, **scheduler.snapshot()})
        return True
    if path == "/wallpaper/raw":              # sharp copy for the Glass look (LIQUID-GLASS-2); ?w=1920&h=1080 = the monitor size
        from engine.features.wallpapers import wallpaper
        q = parse_qs(parsed.query)
        try:
            rw, rh = int((q.get("w") or [1920])[0]), int((q.get("h") or [1080])[0])
        except ValueError:
            rw, rh = 1920, 1080
        h._json(200, wallpaper.raw_backdrop(rw, rh))
        return True
    if path == "/wallpaper":
        from engine.features.wallpapers import wallpaper
        src = (parse_qs(parsed.query).get("source") or ["recent"])[0]
        h._json(200, wallpaper.snapshot(src))
        return True
    if path == "/controls":
        from engine.features.power import controls
        h._json(200, controls.snapshot())
        return True
    if path == "/stats":
        from engine.features.stats import sysstats
        h._json(200, sysstats.snapshot())
        return True
    if path == "/stats/live":                  # the game-mode pill: CPU / GPU / RAM only
        from engine.features.stats import sysstats
        h._json(200, sysstats.live())
        return True
    if path == "/stats/speedtest":
        from engine.features.stats import sysstats
        h._json(200, sysstats.speedtest_state())
        return True
    if path == "/weather":
        from engine.features.weather import weather_widget
        h._json(200, weather_widget.get((parse_qs(parsed.query).get("city") or [""])[0][:60]))
        return True
    if path == "/volume/apps":
        from engine.features.volume import app_volume
        try:
            h._json(200, {"apps": app_volume.list_apps()})
        except Exception as e:
            h._json(500, {"error": str(e)})
        return True
    if path == "/status":
        from engine.features.stats import status_watch
        h._json(200, status_watch.snapshot())
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path == "/translate":
        from engine.features.translate import translate_mode
        h._json(200, translate_mode.translate_text(str(msg.get("text") or ""), str(msg.get("to") or "English")))
        return True

    if path.startswith("/wallpaper/"):
        from engine.features.wallpapers import wallpaper
        try:
            if path == "/wallpaper/set":
                h._json(200, {"ok": wallpaper.set_wallpaper(str(msg.get("id") or ""))})
            elif path == "/wallpaper/folder":
                before = wallpaper.get_folder()
                chosen = wallpaper.choose_folder()
                h._json(200, {"ok": True, "folder": wallpaper.get_folder(), "changed": bool(chosen) and chosen != before})
            else:
                h._json(404, {"error": "unknown"})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True

    if path.startswith("/controls/"):
        from engine.features.power import controls
        try:
            if path == "/controls/toggle":
                on = msg.get("on")
                h._json(200, controls.toggle(str(msg.get("id") or ""), None if on is None else bool(on)))
            elif path == "/controls/volume":
                ok = controls.set_volume(int(msg.get("level", 0)))
                h._json(200, {"ok": ok})
            elif path == "/controls/mute":
                ok = controls.set_mute(bool(msg.get("on")))
                h._json(200, {"ok": ok})
            elif path == "/controls/power":
                h._json(200, controls.power(str(msg.get("action") or "")))
            else:
                h._json(404, {"error": "unknown"})
        except Exception as e:
            h._json(500, {"ok": False, "error": str(e)})
        return True

    if path == "/stats/speedtest":
        from engine.features.stats import sysstats
        started = sysstats.start_speedtest()
        h._json(200, {"ok": True, "started": started, **sysstats.speedtest_state()})
        return True

    if path in ("/todos/add", "/todos/toggle", "/todos/remove"):
        from engine.actions import notes
        text = str(msg.get("text") or "")
        if path == "/todos/add":
            ok = notes.todo_add(text)
        elif path == "/todos/toggle":
            ok = notes.todo_set_done(text, bool(msg.get("done")))
        else:
            ok = notes.todo_remove(text)
        h._json(200, {"ok": ok, "items": notes.todo_items()})
        return True

    if path == "/calendar/sync":
        # The Calendar tab keeps its events in the browser; the island mirrors them here so Lyra can read them out.
        from engine.features import tab_sync
        h._json(200, {"ok": True, "count": tab_sync.set_calendar_items(msg.get("items"))})
        return True

    if path in ("/schedule/remove", "/routines/toggle", "/routines/remove"):
        from engine.features.schedule import scheduler
        sid = str(msg.get("id") or "")
        if path == "/schedule/remove":
            ok = scheduler.remove_item(sid)
        elif path == "/routines/toggle":
            ok = scheduler.set_routine_enabled(sid, bool(msg.get("enabled")))
        else:
            ok = scheduler.remove_routine(sid)
        h._json(200, {"ok": ok, **scheduler.snapshot()})
        return True

    if path == "/timers/control":
        from engine.features.timer import timers
        action = str(msg.get("action") or "")
        try:
            tid = int(msg.get("id") or 0)
            secs = float(msg.get("seconds") or 0)
        except (TypeError, ValueError):
            h._json(400, {"error": "bad number"})
            return True
        if action == "pause":
            ok = timers.pause(tid)
        elif action == "resume":
            ok = timers.resume(tid)
        elif action == "cancel":
            ok = timers.cancel(tid) is not None
        elif action == "start_timer" and secs > 0:
            ok = timers.start_timer(secs, str(msg.get("label") or "")[:40]) is not None
        elif action == "start_pomodoro":
            ok = timers.start_pomodoro() is not None
        elif action == "start_stopwatch":
            ok = timers.start_stopwatch() is not None
        else:
            h._json(400, {"error": "unknown action"})
            return True
        h._json(200, {"ok": ok, **timers.snapshot()})
        return True

    if path == "/volume/app":
        from engine.features.volume import app_volume
        try:
            level = app_volume.set_app(str(msg.get("exe") or ""), float(msg.get("level")))
        except (ValueError, TypeError) as e:
            h._json(400, {"error": str(e)})
            return True
        except Exception as e:
            h._json(500, {"error": f"could not set the volume: {e}"})
            return True
        h._json(200, {"ok": True, "level": level})
        return True

    if path == "/volume/mute":
        from engine.features.volume import app_volume
        try:
            exe = str(msg.get("exe") or "")
            muted_arg = msg.get("muted")
            if muted_arg is None:
                muted = app_volume.mute_app(exe, None)
            else:
                muted = app_volume.mute_app(exe, bool(muted_arg))
        except (ValueError, TypeError) as e:
            h._json(400, {"error": str(e)})
            return True
        except Exception as e:
            h._json(500, {"error": f"could not mute: {e}"})
            return True
        h._json(200, {"ok": True, "muted": muted})
        return True
    return False
