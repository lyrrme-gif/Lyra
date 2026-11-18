"""Lyra - the keys behind web search, posters and song recognition (Settings -> AI -> "Search & content keys").

One place that answers "what is the key for X?". The order is always the same:
  1. the value saved in Settings (OS keychain through secrets_store; Lyra's own fallback file when there is no keychain;
     never settings.json)
  2. the environment variable the key always came from (TAVILY_API_KEY, SERPER_API_KEY, TMDB_API_KEY ...)
  3. nothing: Lyra falls back (DuckDuckGo for search, no posters / where-to-watch, Shazam alone for songs ...)

    stored(key) -> str       what Settings holds (no environment variable)
    get(key) -> str          stored(key), else the environment variable, else ""
    set_key(key, value)      -> (ok, error)      an empty value removes the key
    clear_key(key)           -> (ok, error)
    status() -> dict         what the Settings card shows. NEVER carries a key value.

Keys: tavily, serper, tmdb, audd, spotify_client_id, spotify_client_secret.
This module logs key NAMES only, never values. It stays light: everything heavy is imported when needed.
"""
from __future__ import annotations

import importlib.util
import logging
import os
import re
import subprocess
import time
from typing import Any

_log = logging.getLogger("lyra")

_TTL = 5.0                                    # seconds a lookup is remembered (a search asks 3-4 times)
_cache: dict[str, tuple[float, str]] = {}

# id -> label, where it is stored, name in the store, environment variable, whether it is a secret, and the two
# plain-words sentences the Settings card shows: what it unlocks and what happens without it.
_KEYS: dict[str, dict[str, Any]] = {
    "tavily": dict(
        label="Tavily key", store="secret", name="tavily_api_key", env="TAVILY_API_KEY", secret=True,
        unlocks="A second web-search service for Lyra's searches, used when Google results (Serper) are not set up or fail.",
        without="Lyra searches with DuckDuckGo instead.",
    ),
    "serper": dict(
        label="Serper key (Google results)", store="secret", name="serper_api_key", env="SERPER_API_KEY", secret=True,
        unlocks="Real Google results and Google's knowledge panel for Lyra's web searches. A free starter key is at serper.dev.",
        without="Lyra tries Tavily, then DuckDuckGo.",
    ),
    "tmdb": dict(
        label="TMDB key", store="secret", name="tmdb_api_key", env="TMDB_API_KEY", secret=True,
        unlocks="Posters, cast, social links and \u201cwhere to watch\u201d on the cards for films, series, anime and actors. Free at themoviedb.org.",
        without="The cards still show Wikipedia's text and picture, just no poster, cast or where-to-watch.",
    ),
    "audd": dict(
        label="AudD token", store="secret", name="audd_api_token", env="", secret=True,
        unlocks="A second song recogniser, tried only when Shazam does not find the song.",
        without="Shazam does the job alone, so little changes.",
    ),
    "spotify_client_id": dict(
        label="Spotify client ID", store="llm", name="spotify_client_id", env="SPOTIFY_CLIENT_ID", secret=False,
        unlocks="Needs the client secret below as well. Together they let Lyra search songs through Spotify itself.",
        without="Lyra finds songs with a web search of open.spotify.com and Spotify's public preview data instead.",
    ),
    "spotify_client_secret": dict(
        label="Spotify client secret", store="llm", name="spotify_client_secret", env="SPOTIFY_CLIENT_SECRET", secret=True,
        unlocks="Needs the client ID above as well. Song cards on the island then come straight from Spotify's own search.",
        without="Lyra finds songs with a web search of open.spotify.com and Spotify's public preview data instead.",
    ),
}

KEY_IDS = tuple(_KEYS)


def _reset_for_tests() -> None:
    _cache.clear()


def _env(key: str) -> str:
    name = _KEYS[key]["env"]
    return os.environ.get(name, "").strip() if name else ""


def _legacy_audd() -> str:
    """An AudD token that an older Lyra left in settings.json (plain text, or the keychain through the settings hook)."""
    try:
        from engine.core import settings_store
        return str(settings_store.get("audd_api_token") or "").strip()
    except Exception:
        return ""


def stored(key: str) -> str:
    """The value saved in Settings ("" = none). Does not look at the environment."""
    spec = _KEYS.get(key)
    if spec is None:
        return ""
    if spec["store"] == "llm":
        try:
            from engine.brain import llm_store
            return str(llm_store.get().get(spec["name"]) or "").strip()
        except Exception:
            return ""
    now = time.monotonic()
    hit = _cache.get(key)
    if hit and now - hit[0] < _TTL:
        return hit[1]
    value = ""
    try:
        from engine.core import secrets_store
        value = secrets_store.get(spec["name"]).strip()
    except Exception as e:                       # type only: never anything that could hold a value
        _log.debug("content key %s: store unavailable (%s)", key, type(e).__name__)
    if not value and key == "audd":
        value = _legacy_audd()
    _cache[key] = (now, value)
    return value


def get(key: str) -> str:
    """Settings first, then the environment variable, then ''."""
    if key not in _KEYS:
        return ""
    return stored(key) or _env(key)


def _blank_legacy_audd() -> None:
    """Without a keychain an old plain-text AudD token may still sit in settings.json: blank it."""
    try:
        from engine.core import secrets_store, settings_store
        if secrets_store.keyring_available():
            return                                # the settings hook keeps it in the keychain already
        if str(settings_store.get_all().get("audd_api_token") or ""):
            settings_store.set_many({"audd_api_token": ""})
    except Exception:
        pass


def set_key(key: str, value: Any) -> tuple[bool, str]:
    spec = _KEYS.get(key)
    if spec is None:
        return False, "Unknown key."
    text = "" if value is None else str(value).strip()
    if not text:
        return clear_key(key)
    if len(text) > 600 or re.search(r"\s", text):
        return False, "That does not look like a key: no spaces, up to 600 characters."
    ok = False
    try:
        if spec["store"] == "llm":
            from engine.brain import llm_store
            llm_store.save({spec["name"]: text})
            ok = True
        else:
            from engine.core import secrets_store
            ok = bool(secrets_store.set(spec["name"], text))
            if ok and key == "audd":
                _blank_legacy_audd()
    except Exception as e:
        _log.warning("content key %s: save failed (%s)", key, type(e).__name__)
        ok = False
    _cache.pop(key, None)
    if ok:
        _log.info("content key %s saved", key)
    return ok, "" if ok else "Could not save the key."


def clear_key(key: str) -> tuple[bool, str]:
    spec = _KEYS.get(key)
    if spec is None:
        return False, "Unknown key."
    ok = False
    try:
        if spec["store"] == "llm":
            from engine.brain import llm_store
            llm_store.save({spec["name"]: ""})
            ok = True
        else:
            from engine.core import secrets_store
            ok = bool(secrets_store.delete(spec["name"]))
            if key == "audd":
                _blank_legacy_audd()
    except Exception as e:
        _log.warning("content key %s: remove failed (%s)", key, type(e).__name__)
        ok = False
    _cache.pop(key, None)
    if ok:
        _log.info("content key %s removed", key)
    return ok, "" if ok else "Could not remove the key."


def _where(spec: dict[str, Any], has_value: bool) -> str:
    """'keychain' | 'file' | 'none' (never the value)."""
    if not has_value:
        return "none"
    if not spec["secret"]:
        return "file"                             # a client ID is not a secret: it lives in llm_keys.json
    try:
        from engine.core import secrets_store
        w = secrets_store.where(spec["name"])
        return w if w != "none" else "file"       # a plain copy from an older Lyra
    except Exception:
        return "file"


# ── region ("where to watch") ────────────────────────────────────────────────────────────────

def region_info() -> dict[str, str]:
    """{"override", "env", "auto", "effective", "source"}: the 2-letter country used for "where to watch"."""
    override = env = auto = ""
    try:
        from engine.features.web import web_card
        override = web_card._region_setting()
        env = web_card._cfg("WATCH_REGION").strip().upper()
        env = env if re.fullmatch(r"[A-Z]{2}", env) else ""
        auto = web_card.auto_region()
    except Exception:
        pass
    effective = override or env or auto or "US"
    source = "your choice" if override else "LYRA_REGION" if env else "detected from this PC"
    return {"override": override, "env": env, "auto": auto, "effective": effective, "source": source}


# ── Piper ────────────────────────────────────────────────────────────────────────────────────

def piper_info() -> dict[str, Any]:
    """Which Piper voice file Lyra would use right now, and whether the piper package is installed."""
    resolved = ""
    try:
        import sys
        tts = sys.modules.get("engine.voice.tts")      # already loaded in the running backend; never imported just for this
        if tts is not None:
            resolved = tts._piper_model() or ""
        else:
            from engine.core import settings_store
            cand = str(settings_store.get("piper_model") or "").strip() or os.environ.get("LYRA_PIPER_MODEL", "").strip()
            resolved = cand if cand and os.path.isfile(cand) else ""
    except Exception:
        resolved = ""
    try:
        package_ok = importlib.util.find_spec("piper") is not None
    except Exception:
        package_ok = False
    return {"resolved": resolved, "exists": bool(resolved), "package_ok": package_ok}


def pick_model_file() -> dict[str, Any]:
    """Native "choose a file" window for a Piper voice (.onnx). Windows only. Does not save anything."""
    if os.name != "nt":
        return {"picked": False, "path": "", "error": "The file window only exists on Windows. Type the path instead."}
    ps = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$o = New-Object System.Windows.Forms.Form; $o.TopMost = $true; "
        "$d = New-Object System.Windows.Forms.OpenFileDialog; "
        "$d.Title = 'Choose a Piper voice (.onnx)'; "
        "$d.Filter = 'Piper voice (*.onnx)|*.onnx|All files (*.*)|*.*'; "
        "if ($d.ShowDialog($o) -eq [System.Windows.Forms.DialogResult]::OK) "
        "{ [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $d.FileName }"
    )
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", ps], capture_output=True, text=True,
                           encoding="utf-8", timeout=300, creationflags=0x08000000)
    except Exception as e:
        _log.warning("piper file window failed (%s)", type(e).__name__)
        return {"picked": False, "path": "", "error": "Could not open the file window."}
    lines = [ln.strip() for ln in (r.stdout or "").splitlines() if ln.strip()]
    path = lines[-1] if lines else ""
    return {"picked": bool(path), "path": path}


# ── status for the Settings card ────────────────────────────────────────────────────────────

def status() -> dict[str, Any]:
    """Everything the card shows. Never a key value: only whether one exists and where it lives."""
    items = []
    for key, spec in _KEYS.items():
        has = bool(stored(key))
        env = bool(_env(key))
        items.append({
            "id": key, "label": spec["label"], "secret": spec["secret"],
            "stored": has, "where": _where(spec, has), "env": env, "env_name": spec["env"],
            "dot": "green" if (has or env) else "red",
            "unlocks": spec["unlocks"], "without": spec["without"],
        })
    keychain = False
    try:
        from engine.core import secrets_store
        keychain = secrets_store.keyring_available()
    except Exception:
        pass
    return {"keychain": keychain, "items": items, "region": region_info(), "piper": piper_info()}
