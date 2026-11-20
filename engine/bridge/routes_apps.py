"""Plugin and chat-app routes (moved out of ui_bridge.py, Tidy 4 C4). Contract: see routes_clipboard.py.

The raw-body upload `POST /apps/upload` stays in `Handler.do_POST` (it runs before the JSON body is read).
"""

from __future__ import annotations


def get(h, parsed) -> bool:
    from urllib.parse import parse_qs
    path = parsed.path
    if path == "/plugins":
        from engine.plugins import loader
        h._json(200, loader.describe())
        return True
    if path == "/apps":
        from engine.plugins import apps
        h._json(200, apps.list_apps())
        return True
    if path == "/apps/media":        # a saved photo / voice message (guarded like every /apps call)
        from engine.plugins import apps
        qs = parse_qs(parsed.query)
        found = apps.get_media((qs.get("id") or [""])[0], (qs.get("f") or [""])[0])
        if found:
            h._file(*found)
        else:
            h._json(404, {"error": "not found"})
        return True
    if path == "/app/icon":  # icon of an installed app, by name (?name=WhatsApp)
        try:
            from engine.actions import apps as _apps
            nm = parse_qs(parsed.query).get("name", [""])[0]
            h._json(200, {"icon": _apps.app_icon_for_name(nm)})
        except Exception as e:
            h._json(200, {"icon": None, "error": str(e)})
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    if path in ("/plugins", "/plugins/reload", "/plugins/toggle"):
        from engine.plugins import loader
        action = str(msg.get("action") or ("reload" if path.endswith("reload") else ""))
        if path.endswith("toggle"):
            h._json(200, {"ok": loader.set_enabled(str(msg.get("name") or ""), bool(msg.get("enabled")))})
        elif action == "reload":
            h._json(200, loader.reload())
        elif action in ("enable", "disable"):
            h._json(200, {"ok": loader.set_enabled(str(msg.get("name") or ""), action == "enable")})
        else:
            h._json(400, {"error": "unknown plugin action"})
        return True
    if path in ("/apps/view", "/apps/action", "/apps/connect", "/apps/disconnect", "/apps/settings"):
        from engine.plugins import apps
        app_id = str(msg.get("id") or "")
        if path == "/apps/view":
            h._json(200, apps.get_view(app_id, str(msg.get("route") or ""), msg.get("params")))
        elif path == "/apps/action":
            h._json(200, apps.run_action(app_id, str(msg.get("name") or ""), msg.get("params")))
        elif path == "/apps/settings":
            h._json(200, apps.save_settings(app_id, msg.get("values")))
        elif path == "/apps/connect":
            h._json(200, apps.connect(app_id))
        else:
            h._json(200, apps.disconnect(app_id))
        return True
    return False
