"""Settings export / import bundle (moved out of ui_bridge.py, Tidy 4 C1).

Pure functions, no HTTP and no event bus: `ui_bridge` re-exports every name below, so
`ui_bridge._export_bundle()` / `ui_bridge._import_bundle()` / `ui_bridge._SECRET_PREF_KEYS` /
`ui_bridge._ollama_configured()` keep working for the routes and for the tests.
"""

from __future__ import annotations

# Settings values that are secrets: never written into an exported settings file.
# (The Search & content keys live in the keychain through engine/core/content_keys.py and are not preferences at all;
# they are listed here too so that nothing can ever let one slip into an export.)
_SECRET_PREF_KEYS = frozenset({"ha_token", "ntfy_token", "audd_api_token", "obs_password",
                               "tavily_api_key", "serper_api_key", "tmdb_api_key", "spotify_client_secret"})

def _ollama_configured() -> bool:
    try:
        from engine.brain import ollama_support
        return ollama_support.configured()
    except Exception:
        return False


def _export_bundle() -> dict:
    """Everything Settings can restore. API keys and memory are deliberately NOT included."""
    from engine.core import settings_store; from engine.brain import llm_store
    from engine.shortcuts import settings_api
    llm = llm_store.load()
    return {
        "app": "lyra-settings",
        "version": 1,
        "prefs": {g: {k: v for k, v in settings_store.get_group(g).items() if k not in _SECRET_PREF_KEYS}
                   for g in settings_store.PREF_GROUPS},
        "llm": {k: llm.get(k) for k in ("provider", "openrouter_model", "gemini_model", "groq_model", "ollama_model")},
        "shortcuts": settings_api.list_all()["shortcuts"],
    }


def _import_bundle(data: dict) -> tuple[int, list]:
    """Apply what validates, skip the rest. Returns (applied count, skipped messages)."""
    import re as _re
    from engine.core import settings_store; from engine.brain import llm_store
    from engine.shortcuts import settings_api
    applied, skipped = 0, []

    for group, values in (data.get("prefs") or {}).items():
        if group not in settings_store.PREF_GROUPS or not isinstance(values, dict):
            continue
        for key, value in values.items():
            try:
                settings_store.update_group(group, {key: value})
                applied += 1
            except ValueError as e:
                skipped.append(str(e))

    llm = data.get("llm") if isinstance(data.get("llm"), dict) else {}
    upd = {}
    if llm.get("provider") in ("openrouter", "gemini", "groq", "ollama"):
        upd["provider"] = llm["provider"]
    for k in ("openrouter_model", "gemini_model", "groq_model"):
        if isinstance(llm.get(k), str) and _re.fullmatch(r"[\w./:\-]{1,100}", llm[k]):
            upd[k] = llm[k]
    if upd:
        llm_store.save(upd)
        applied += len(upd)


    existing = {x["id"] for x in settings_api.list_all()["shortcuts"]}
    for sc in data.get("shortcuts") or []:
        if not isinstance(sc, dict):
            continue
        try:
            sid = str(sc.get("id") or "")
            settings_api.save({**sc, "id": sid if sid in existing else ""})
            applied += 1
        except ValueError as e:
            skipped.append(f"{sc.get('name', 'shortcut')}: {e}")
    return applied, skipped
