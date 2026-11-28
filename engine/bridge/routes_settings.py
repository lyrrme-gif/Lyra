"""Settings routes: LLM keys, Ollama, preference groups, export / import / reset, shortcuts, memory
(moved out of ui_bridge.py, Tidy 4 C4). Contract: see routes_clipboard.py.

`_PREF_PATHS`, `_ollama_configured`, `_export_bundle`, `_import_bundle` are looked up on `ui_bridge` at call time.
"""

from __future__ import annotations

from urllib.parse import parse_qs

from engine.bridge import ui

log = ui.log


def _ub():
    from engine.bridge import ui_bridge
    return ui_bridge


def get(h, parsed) -> bool:
    path = parsed.path
    ub = _ub()
    if path == "/settings/ollama":
        from engine.brain import ollama_support
        qs = parse_qs(parsed.query)
        h._json(200, ollama_support.status(probe=(qs.get("probe") or [""])[0] in ("1", "true")))
        return True
    if path == "/settings/llm/models":
        from engine.brain.llm_store import list_models
        qs = parse_qs(parsed.query)
        h._json(200, list_models(str(qs.get("provider", [""])[0] or "") or None))
        return True
    if path == "/settings/llm":
        from engine.brain.llm_store import load
        data = load()
        # mask keys
        out = {
            "provider": data.get("provider", "openrouter"),
            "openrouter_model": data.get("openrouter_model"),
            "gemini_model": data.get("gemini_model"),
            "groq_model": data.get("groq_model"),
            "ollama_model": data.get("ollama_model", ""),
            "ollama_vision_model": data.get("ollama_vision_model", ""),
            "ollama_base_url": data.get("ollama_base_url", "http://localhost:11434"),
            "ollama_timeout": data.get("ollama_timeout", 25),
            "ollama_keep_alive": data.get("ollama_keep_alive", "1m"),
            "has_openrouter": bool(data.get("openrouter_api_key")),
            "has_gemini": bool(data.get("gemini_api_key")),
            "has_groq": bool(data.get("groq_api_key")),
            "has_ollama": ub._ollama_configured(),
        }
        h._json(200, out)
        return True
    if path in ub._PREF_PATHS:
        from engine.core import settings_store
        _g = path.rsplit("/", 1)[1]
        _d = settings_store.get_group(_g)
        if _g == "music":
            _d.pop("audd_api_token", None)        # the AudD key is a secret: Settings only needs the recognition mode
        h._json(200, _d)
        return True
    if path == "/shortcuts":
        from engine.shortcuts import settings_api
        h._json(200, settings_api.list_all())
        return True
    if path == "/memory":
        from engine.brain import memory
        h._json(200, memory.snapshot())
        return True
    if path == "/settings/export":
        h._json(200, ub._export_bundle())
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    path = parsed.path
    ub = _ub()
    if path == "/settings/terminal-folder":
        # Settings -> Features -> Terminal access -> Install folder -> "Change folder...": the Windows folder window.
        # Only picks and checks the folder; the page saves it with the other preferences (terminal_install_dir).
        from engine.actions import terminal
        from engine.features.recording import screen_record
        from engine.core import settings_store
        cur = settings_store.get(terminal.INSTALL_DIR_KEY)
        picked = screen_record.pick_folder("Choose the folder Lyra installs apps into", cur if isinstance(cur, str) else "")
        if not picked.get("ok"):
            h._json(200, {"ok": False, "picked": False, "path": "", "error": picked.get("error") or "Couldn't open the folder window."})
            return True
        chosen = str(picked.get("path") or "").strip()
        if not chosen:                                   # the window was cancelled: nothing changes
            h._json(200, {"ok": True, "picked": False, "path": ""})
            return True
        why = terminal.install_dir_problem(chosen)
        if why:
            h._json(200, {"ok": False, "picked": False, "path": "", "error": f"That folder can't be used: {why}."})
        else:
            h._json(200, {"ok": True, "picked": True, "path": chosen})
        return True
    if path == "/settings/llm":
        from engine.brain.llm_store import save, load
        updates = {}
        for k in (
            "provider", "openrouter_api_key", "gemini_api_key", "groq_api_key",
            "openrouter_model", "gemini_model", "groq_model",
            "ollama_model", "ollama_vision_model", "ollama_base_url", "ollama_timeout", "ollama_keep_alive",
        ):
            if k in msg and msg[k] is not None:
                val = str(msg[k]).strip()
                # empty key string means "don't change" for secrets unless clear=true
                if k.endswith("_api_key") and val == "" and not msg.get("clear"):
                    continue
                updates[k] = val
        if msg.get("clear_provider_key"):
            prov = str(msg.get("provider") or load().get("provider") or "openrouter")
            key_map = {
                "openrouter": "openrouter_api_key",
                "gemini": "gemini_api_key",
                "groq": "groq_api_key",
            }
            updates[key_map.get(prov, "openrouter_api_key")] = ""
        data = save(updates)
        h._json(200, {
            "ok": True,
            "provider": data.get("provider"),
            "has_openrouter": bool(data.get("openrouter_api_key")),
            "has_gemini": bool(data.get("gemini_api_key")),
            "has_groq": bool(data.get("groq_api_key")),
            "has_ollama": ub._ollama_configured(),
        })
        return True

    if path in ub._PREF_PATHS:
        from engine.core import settings_store
        group = path.rsplit("/", 1)[1]
        try:
            data = settings_store.update_group(group, msg)
        except ValueError as e:
            h._json(400, {"error": str(e)})
            return True
        if any(k in msg for k in ("shortcut_record_combo", "shortcut_pause_combo")):
            try:
                from engine.features.recording import record_hotkey
                record_hotkey.apply()
            except Exception as e:
                log.warning("record hotkeys apply failed: %s", e)
        if any(str(k).startswith("shortcut_") and str(k).endswith("_combo") for k in msg):
            try:
                from engine.core import hotkeys
                hotkeys.apply()
            except Exception as e:
                log.warning("keyboard shortcuts apply failed: %s", e)
        if group == "music":
            data.pop("audd_api_token", None)
        h._json(200, {"ok": True, **data})
        return True

    if path == "/shortcuts/save":
        from engine.shortcuts import settings_api
        try:
            h._json(200, {"ok": True, "shortcut": settings_api.save(msg)})
        except ValueError as e:
            h._json(400, {"error": str(e)})
        return True

    if path == "/shortcuts/delete":
        from engine.shortcuts import settings_api
        h._json(200, {"ok": settings_api.delete(str(msg.get("id") or ""))})
        return True

    if path == "/memory/forget":
        from engine.brain import memory
        ok = memory.forget(str(msg.get("kind") or ""), str(msg.get("key") or ""))
        h._json(200, {"ok": ok})
        return True

    if path == "/memory/clear":
        from engine.brain import memory
        kind = msg.get("kind")
        if kind not in (None, *memory.KINDS):
            h._json(400, {"error": "unknown memory kind"})
            return True
        n = memory.clear(kind)
        log.info("memory cleared from Settings: %s (%d items)", kind or "everything", n)
        h._json(200, {"ok": True, "removed": n})
        return True

    if path == "/settings/import":
        if length > 1_000_000:
            h._json(413, {"error": "file too large"})
            return True
        if msg.get("app") != "lyra-settings":
            h._json(400, {"error": "this is not a Lyra settings file"})
            return True
        applied, skipped = ub._import_bundle(msg)
        h._json(200, {"ok": True, "applied": applied, "skipped": skipped[:10]})
        return True

    if path == "/settings/reset":
        from engine.core import settings_store
        n = settings_store.reset_prefs()
        log.info("Settings reset to defaults from the Settings window (%d values)", n)
        h._json(200, {"ok": True, "reset": n})
        return True

    if path == "/settings/llm/test":
        # "Test connection": asks the provider whether the saved key is accepted (no tokens used).
        from engine.brain.llm_store import test_connection
        h._json(200, test_connection(str(msg.get("provider") or "") or None))
        return True
    return False
