"""Lyra — persistent user settings stored in settings.json next to this package.

Provides a simple key/value API with in-memory caching and automatic
fallback to hard-coded defaults when the JSON file is missing or corrupt.

Other modules should import the helper functions (get, set_many, wake_name,
wake_phrases) rather than reading the JSON file themselves.
"""

from __future__ import annotations  # Enables modern type hints

import json
import logging
import os
import shutil
from pathlib import Path
from typing import Any

from engine.core import paths
from engine.bridge import ui

log = ui.log  # Shared logger

# Persistent settings live outside the project so replacing/updating the Lyra ZIP
# cannot reset the user's choices. In source/dev mode we still keep a one-time
# migration path from backend/settings.json; frozen builds already use this folder.
def _persistent_settings_path() -> Path:
    if getattr(paths, "FROZEN", False):
        return paths.data_path("settings.json")
    base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
    p = Path(base) / "Lyra" / "settings.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    legacy = paths.data_path("settings.json")
    if not p.exists() and legacy.exists():
        try:
            shutil.copy2(legacy, p)
            log.info("Migrated settings.json to persistent user data: %s", p)
        except Exception as e:
            log.warning("Could not migrate legacy settings.json: %s", e)
    return p


SETTINGS_PATH = _persistent_settings_path()

# Programs that switch game mode on (the editable list in Settings -> Features -> Game mode).
GAME_MODE_APPS = (
    "valorant-win64-shipping.exe", "valorant.exe", "cs2.exe", "fortniteclient-win64-shipping.exe",
    "r5apex.exe", "apexlegends.exe", "overwatch.exe", "dota2.exe", "league of legends.exe",
    "gta5.exe", "eldenring.exe", "rocketleague.exe",
)

# ---------------------------------------------------------------------------
# Default values used when the JSON file is absent or a key is missing
# ---------------------------------------------------------------------------
_DEFAULTS: dict[str, Any] = {
    # >>> phase-1 begin
    "whisper_model": "base",          # tiny | base | small | medium: smaller = far less CPU per sentence, a little less exact ("small" was the old default)
    "whisper_threads": 0,             # CPU threads for the speech model; 0 = half of your cores
    "speech_idle_unload_min": 5,      # Parakeet + streaming model: free their memory after this many idle minutes (0 = never)
    "whisper_idle_unload_min": 10,    # free the speech model's memory after this many idle minutes (0 = never)
    "low_priority_backend": True,     # run Lyra's engine below normal priority so games and apps always win
    "p1_stt_engine": "parakeet",    # fixed to parakeet: Lyra works with the Parakeet voice model only (stt_engines)
    # <<< phase-1 end
    # >>> phase-7 begin
    "p7_retention_days": 30,        # notetaker: delete transcripts older than this (0 = keep)
    "p7_diarize": True,             # tell remote speakers apart when the optional model is installed
    "p7_summarize": False,          # notetaker summary + to-dos from transcript TEXT; off by default
    "p7_summary_provider": "local", # local | key
    "p7_max_hours": 4,              # recording auto-stops after this many hours
    # <<< phase-7 end
    "wake_name": "Lyra",
    "tts_voice": "en-US-JennyNeural",
    "tts_engine": "edge",                   # edge (Microsoft, default) | offline (Kokoro, optional download)
    "tts_auto_language": True,              # speak replies with a voice matching their language
    "audio_input": "Default Microphone",   # input device NAME ("Default Microphone" = system default)
    "audio_output": "Default Speaker",     # output device name for Lyra's voice
    "voice_model_note": "Local STT (faster-whisper) + OpenRouter/Gemini/Groq",
    "confirm_before_click": True,          # Settings -> Privacy: ask for a yes before clicking on screen (same default as the Settings window)
    # LLM
    "llm_provider": "openrouter",           # openrouter | gemini | groq
    "llm_model": "google/gemini-3.8-flash",   # same default as engine/brain/llm_store.py (openrouter_model) and the Settings window
    "llm_fallback_provider": "",            # "" = none | openrouter | gemini | groq
    "reply_style": "balanced",              # short | balanced | detailed
    # Voice
    # Dictation (Phase 4): hold or toggle a shortcut and Lyra types what you say into the focused window.
    "dictation_enabled": True,
    "dictation_hotkey": "ctrl+alt",         # see dictation_hotkey.HOTKEYS
    "dictation_hotkey_mode": "hold",        # hold | toggle
    "dictation_refine_early": False,        # also decode each sentence while you speak (faster end, hotter CPU)
    "dictation_refine": True,               # when you stop, re-check live typing with Parakeet/Whisper and fix it
    "mochi_sound_mode": "mochi",            # speak | mochi | both: how short acknowledgements ("Done", "Opening ...") are given
    # Notifications (island toasts)
    "notify_toast_ms": 4000,
    "notify_discord": True,
    "notify_whatsapp": True,
    "notify_telegram": True,
    "notify_reminders": True,
    "notify_calls_only": False,             # chat apps and other apps: only calls get through
    "notify_other_apps": True,              # every other Windows app's notifications (mail, browser, system ...)
    "notify_muted_apps": "",                # comma-separated names of other apps that never show ("Spotify, Windows Security")
    "notify_quiet_enabled": False,
    "notify_quiet_start": "22:00",
    "notify_quiet_end": "07:00",
    "timer_alarm_sound": True,           # play the finish chime for timers/reminders
    "activity_log_enabled": True,        # Settings -> Privacy: keep the "what did I do today" log on this PC (off = nothing new is written)
    "music_recognition_mode": "manual",  # off | manual | automatic
    "audd_api_token": "",
    "ha_token": "",                      # unused secret (nothing reads it any more): listed only so an old stored value still loads and moves to the keychain instead of being dropped
    "ntfy_token": "",                    # same as ha_token
    "ha_url": "",                         # old Home Assistant address (nothing reads it): kept so an old settings.json value is not dropped
    "watch_region": "",                  # Settings -> AI -> Search & content keys: 2-letter country for "where to watch" ("" = LYRA_REGION, then the Windows region)
    # Piper, the optional offline voice (Settings -> Voice -> Piper (advanced)). Defaults are what tts.py always used.
    "piper_model": "",                    # path of a Piper .onnx voice ("" = LYRA_PIPER_MODEL, then the first .onnx in the voices folder)
    "offline_voice": "",                  # "" = Kokoro (default) | piper
    "piper_noise": 0.85,                  # 0-2: how much the voice varies from word to word
    "piper_noise_w": 1.0,                 # 0-2: how much the rhythm varies
    "piper_length": 1.0,                  # 0.3-3: bigger = slower speech
    # Phase 4: values that used to be fixed in config.py (read through engine/core/runtime_prefs.py).
    "tts_rate_pct": 0,                    # Settings -> Voice -> Speech speed: -30..+30 %, 0 = normal (config.TTS_RATE_PCT "+0%")
    "barge_in": "",                        # Settings -> Voice: "" = follow the LYRA_BARGE_IN variable (off unless set) | on | off
    "convo_memory_turns": 6,              # Settings -> AI -> Chat memory: past turns sent to the model (config.CONVO_MEMORY_TURNS)
    "convo_idle_reset_seconds": 180,      # Settings -> AI: this long without talking = fresh chat, 0 = never (config.CONVO_IDLE_RESET_SECONDS)
    # Feature switches (Settings -> Features). Each one starts/stops a background watcher;
    # the island hides the matching tab on its own. Applied when the backend (re)starts.
    "feature_notifications": True,          # mirror Discord / WhatsApp / Telegram toasts into the island
    "feature_clipboard": True,              # clipboard session watcher (Clipboard tab)
    "feature_downloads": True,              # file + browser download progress in the island
    "feature_volume": True,                 # per-app volume / ducking watcher (Sounds tab)
    "feature_status": True,                 # battery, Wi-Fi, device and brightness watcher
    "feature_eco_mode": False,              # Eco mode: lowest CPU/GPU (no animations/shadows/eye follow in the UI, slower hotkey and screen polling)
    "feature_light_mode": True,             # Light mode: heavy models (offline voice, Parakeet) load only when needed; idle watchers poll slower
    "shortcut_wheel_combo": "ctrl+capslock",   # Settings -> Shortcuts: hold to open the tab wheel ("" = off)
    "shortcut_record_combo": "ctrl+alt+r",     # start / stop a screen recording ("" = off)
    "shortcut_pause_combo": "ctrl+alt+p",      # pause / resume the recording ("" = off)
    "shortcut_typing_combo": "ctrl+meta",  # Settings -> Shortcuts -> "Switch to typing" (opens the chat bar from anywhere)
    "shortcut_typing_enabled": True,
    "feature_circle_ask": True,             # tap Ctrl, then hold it and circle something on screen to ask about it
    "feature_tab_wheel": True,              # hold Ctrl+CapsLock: the island's tab wheel
    "proactive_enabled": True,              # low-battery and long-session heads-ups
    "feature_game_mode": True,              # while a game runs, remove Right Ctrl / Ctrl+Win / tap-and-hold Ctrl / Ctrl+CapsLock listeners
    "game_mode_apps": ", ".join(GAME_MODE_APPS),
    "feature_ollama": True,
    "feature_plugins": True,
    "plugins_disabled": [],
    "feature_proactive_extra": True,
    "proactive_deadlines": True,
    "proactive_break": True,
    "proactive_hydration": False,
    "proactive_bedtime": False,
    "proactive_resources": True,
    "proactive_break_minutes": 50,
    "proactive_hydration_minutes": 90,
    "proactive_bedtime_time": "23:00",
    "proactive_cpu_percent": 90,
    "proactive_ram_percent": 90,
    "proactive_disk_percent": 92,
    "proactive_debug_seconds": 0,
    "pomo_focus_min": 25,
    "pomo_break_min": 5,
    "pomo_long_break_min": 15,
    "yt_only_embeddable": False,
    "feature_file_search": True,
    "index_folders": None,
    "index_exclude": [],
    "feature_dev": True,
    "feature_translate": True,
    "feature_mascot": False,
    "mascot_size": "medium",
    "feature_mascot_stay": False,
    "feature_mascot_activities": True,   # the Mochi gets its own slot on the left of every Live Activity (off = it steps aside, as before)
    "mascot_shape": "cloud",
    "record_folder": "",              # where screen recordings are saved: "" = Videos\Lyra Recordings, else a folder the user chose (Settings -> Recording -> Save location)
    "obs_host": "127.0.0.1",          # screen recording goes through OBS Studio's WebSocket server (see obs_control.py)
    "obs_port": 4455,
    "obs_password": "",               # only when OBS asks for one (Tools -> WebSocket Server Settings)
    "obs_autostart": True,            # OBS not open when a recording starts: open it in the background (tray only) and leave it there
    "obs_path": "",                   # only if Lyra can't find OBS Studio by itself: the obs64.exe file or the obs-studio folder
    "obs_quality": "obs",          # obs = leave OBS's own video settings alone | high 1080p60 | medium 720p30 | low 480p30
    "feature_guide": True,
    "guide_level": "look",            # screen guide: look (point only) | step (ask before each click) | auto
    "feature_planner": True,
    "terminal_enabled": False,        # Terminal access (actions/terminal.py): OFF until the user switches it on in Settings -> Features
    "terminal_install_dir": "",       # parent folder for winget installs (--location <dir>\<PackageId>); "" = the program's own default
    "terminal_setup_window": True,    # installs run the installer's own setup window (--interactive) instead of --silent
    # Advanced
    "log_level": "INFO",                    # WARNING | INFO | DEBUG (applies to Lyra's own log, live)
}

# edge-tts voices offered in Settings ; "" = built-in default.
TTS_VOICES: tuple[str, ...] = (
    "en-US-AriaNeural", "en-US-JennyNeural", "en-US-AvaNeural", "en-US-GuyNeural",
    "en-US-ChristopherNeural", "en-GB-SoniaNeural", "en-GB-RyanNeural",
    "en-US-AvaMultilingualNeural", "en-US-AndrewMultilingualNeural",
    "fr-FR-DeniseNeural", "fr-FR-EloiseNeural", "fr-FR-HenriNeural",
    "fr-FR-VivienneMultilingualNeural", "fr-FR-RemyMultilingualNeural",
    "es-ES-ElviraNeural", "es-ES-AlvaroNeural",
    "de-DE-KatjaNeural", "de-DE-ConradNeural",
    "it-IT-ElsaNeural", "it-IT-DiegoNeural",
    "pt-BR-FranciscaNeural", "pt-BR-AntonioNeural",
    "ar-SA-ZariyahNeural", "ar-SA-HamedNeural",
)

# Settings groups the Settings window edits over HTTP: key -> ("bool"|"time"),
# ("int", lo, hi), ("choice", options) or ("text", max_length).
PREF_GROUPS: dict[str, dict[str, tuple]] = {
    "recordings": {
        "obs_host": ("text", 120),
        "obs_port": ("int", 1, 65535),
        "obs_password": ("text", 200),
        "obs_autostart": ("bool",),
        "obs_path": ("text", 400),
        "obs_quality": ("choice", ("obs", "high", "medium", "low")),
    },
    "notifications": {
        "notify_toast_ms": ("int", 1500, 15000),
        "notify_discord": ("bool",),
        "notify_whatsapp": ("bool",),
        "notify_telegram": ("bool",),
        "notify_reminders": ("bool",),
        "notify_calls_only": ("bool",),
        "notify_other_apps": ("bool",),
        "notify_muted_apps": ("text", 2000),
        "notify_quiet_enabled": ("bool",),
        "notify_quiet_start": ("time",),
        "notify_quiet_end": ("time",),
    },
    "ai": {
        "llm_fallback_provider": ("choice", ("", "openrouter", "gemini", "groq", "ollama")),
        "reply_style": ("choice", ("short", "balanced", "detailed")),
        "watch_region": ("region",),
        "convo_memory_turns": ("int", 1, 20),
        "convo_idle_reset_seconds": ("int", 0, 86400),
    },
    "privacy": {
        "confirm_before_click": ("bool",),
        "activity_log_enabled": ("bool",),
    },
    "features": {
        "timer_alarm_sound": ("bool",),
        "feature_notifications": ("bool",),
        "feature_clipboard": ("bool",),
        "feature_downloads": ("bool",),
        "feature_volume": ("bool",),
        "feature_status": ("bool",),
        "feature_light_mode": ("bool",),
        "feature_eco_mode": ("bool",),
        "shortcut_wheel_combo": ("text", 40),
        "shortcut_record_combo": ("text", 40), "shortcut_pause_combo": ("text", 40),
        "shortcut_typing_combo": ("text", 40), "shortcut_typing_enabled": ("bool",),
        "feature_circle_ask": ("bool",),
        "feature_tab_wheel": ("bool",),
        "proactive_enabled": ("bool",),
        "feature_game_mode": ("bool",), "game_mode_apps": ("text", 8000),
        "feature_ollama": ("bool",),
        "feature_plugins": ("bool",),
        "feature_proactive_extra": ("bool",),
        "proactive_deadlines": ("bool",), "proactive_break": ("bool",),
        "proactive_hydration": ("bool",), "proactive_bedtime": ("bool",),
        "proactive_resources": ("bool",),
        "proactive_break_minutes": ("int", 10, 240),
        "proactive_hydration_minutes": ("int", 20, 240),
        "proactive_bedtime_time": ("time",),
        "proactive_cpu_percent": ("int", 50, 100),
        "proactive_ram_percent": ("int", 50, 100),
        "proactive_disk_percent": ("int", 50, 100),
        "proactive_debug_seconds": ("int", 0, 3600),
        "pomo_focus_min": ("int", 1, 180), "pomo_break_min": ("int", 1, 60),
        "pomo_long_break_min": ("int", 1, 120),
        "yt_only_embeddable": ("bool",),
        "feature_file_search": ("bool",), "feature_dev": ("bool",),
        "feature_translate": ("bool",), "feature_mascot": ("bool",),
        "mascot_size": ("choice", ("small", "medium", "large")),
        "feature_mascot_stay": ("bool",), "feature_mascot_activities": ("bool",),
                "mascot_shape": ("choice", ("cloud", "cat", "bunny", "panda", "knight", "grimm")),
        "feature_guide": ("bool",), "guide_level": ("choice", ("look", "step", "auto")), "feature_planner": ("bool",),
        "terminal_enabled": ("bool",),
        "terminal_install_dir": ("text", 200), "terminal_setup_window": ("bool",),
    },
    "advanced": {
        "log_level": ("choice", ("WARNING", "INFO", "DEBUG")),
    },
    "music": {
        "music_recognition_mode": ("choice", ("off", "manual", "automatic")),
        # audd_api_token is a secret: it is no longer a preference (it was sent back to the window and wiped by "reset").
        # It is saved through engine/core/content_keys.py -> the keychain.
    },
    "voice": {
        "audio_input": ("text", 200),
        "audio_output": ("text", 200),
        "whisper_model": ("choice", ("tiny", "base", "small", "medium")),
        "whisper_threads": ("int", 0, 64),
        "speech_idle_unload_min": ("int", 0, 240),
        "whisper_idle_unload_min": ("int", 0, 240),
        "low_priority_backend": ("bool",),
        "wake_name": ("text", 24),
        "tts_voice": ("choice", ("",) + TTS_VOICES),
        "tts_engine": ("choice", ("edge", "offline")),
        "tts_auto_language": ("bool",),
        "dictation_enabled": ("bool",),
        "dictation_hotkey": ("choice", ("ctrl+alt", "ctrl+alt+d", "ctrl+shift+d", "ctrl+alt+space", "ctrl+shift+space")),
        "dictation_hotkey_mode": ("choice", ("hold", "toggle")),
        "dictation_refine": ("bool",),
        "dictation_refine_early": ("bool",),
        "mochi_sound_mode": ("choice", ("speak", "mochi", "both")),
        "piper_model": ("text", 400),
        "offline_voice": ("choice", ("", "piper")),
        "piper_noise": ("float", 0.0, 2.0),
        "piper_noise_w": ("float", 0.0, 2.0),
        "piper_length": ("float", 0.3, 3.0),
        "tts_rate_pct": ("int", -30, 30),
        "barge_in": ("choice", ("", "on", "off")),
    },
}


# Keyboard shortcuts that run an action (hotkey_defs.py / hotkeys.py): shortcut_<id>_combo, "" = off.
try:
    import engine.core.hotkey_defs as _hk
    for _a, (_l, _combo) in _hk.ACTIONS.items():
        _DEFAULTS[_hk.key_of(_a)] = _combo
        PREF_GROUPS["features"][_hk.key_of(_a)] = ("text", 40)
except Exception:  # noqa: BLE001
    pass


def _coerce(spec: tuple, value: Any) -> Any:
    kind = spec[0]
    if kind == "bool":
        if isinstance(value, bool):
            return value
        raise ValueError("expected true/false")
    if kind == "int":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("expected a number")
        return max(spec[1], min(spec[2], int(round(value))))
    if kind == "time":
        text = str(value).strip()
        h, _, m = text.partition(":")
        if h.isdigit() and m.isdigit() and 0 <= int(h) < 24 and 0 <= int(m) < 60:
            return f"{int(h):02d}:{int(m):02d}"
        raise ValueError("expected HH:MM")
    if kind == "choice":
        if isinstance(value, str) and value in spec[1]:
            return value
        raise ValueError("not an allowed choice")
    if kind == "text":
        if isinstance(value, str) and len(value.strip()) <= spec[1]:
            return value.strip()
        raise ValueError("expected short text")
    if kind == "float":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("expected a number")
        return round(max(spec[1], min(spec[2], float(value))), 3)
    if kind == "region":
        import re as _re
        text = value.strip().upper() if isinstance(value, str) else None
        if text is not None and (text == "" or _re.fullmatch(r"[A-Z]{2}", text)):
            return text
        raise ValueError("expected a 2-letter country code such as MA or US, or nothing")
    raise ValueError("unknown setting type")


# Lyra's features are always on: Settings has no switch for these any more, so an old settings file that still says
# "off" is ignored. (Game mode, Eco mode, the Mochi switches and the Smart heads-up kinds keep their own switches.)
_ALWAYS_ON = frozenset({
    "notifications", "clipboard", "downloads", "volume", "status", "light_mode", "circle_ask", "tab_wheel", "ollama",
    "plugins", "proactive_extra", "file_search", "dev", "translate", "guide", "planner",
})


def feature_on(name: str) -> bool:
    """True unless the feature is one of the few that still has a switch (game mode, Eco mode, the Mochi) and it is off.
    `name` is the part after "feature_" (e.g. "clipboard"). Missing/odd values mean on."""
    if name in _ALWAYS_ON:
        return True
    try:
        return get(f"feature_{name}") is not False
    except Exception:
        return True


_eco_cache: tuple[float, bool] = (0.0, False)


def eco_on() -> bool:
    """True while Eco mode (Settings -> Features) is on. Cached for 2 s so polling loops can call it freely."""
    global _eco_cache
    import time as _t
    now = _t.monotonic()
    if now - _eco_cache[0] < 2.0:
        return _eco_cache[1]
    try:
        v = get("feature_eco_mode") is True
    except Exception:
        v = False
    _eco_cache = (now, v)
    return v


def get_group(group: str) -> dict[str, Any]:
    """Current values of one settings group (see PREF_GROUPS)."""
    return {k: get(k) for k in PREF_GROUPS[group]}


def update_group(group: str, updates: dict[str, Any]) -> dict[str, Any]:
    """Validate and save the known keys of `updates`; unknown keys are ignored.
    Raises ValueError (with the key name) on a bad value."""
    spec = PREF_GROUPS[group]
    clean: dict[str, Any] = {}
    for key, value in updates.items():
        if key in spec:
            try:
                clean[key] = _coerce(spec[key], value)
            except ValueError as e:
                raise ValueError(f"{key}: {e}") from None
    if clean:
        set_many(clean)
        if "log_level" in clean:
            apply_log_level()
    return get_group(group)


def apply_log_level() -> None:
    """Make Lyra's own logger (ui.log) use the saved level. Safe to call at any time."""
    level = getattr(logging, str(get("log_level") or "INFO").upper(), logging.INFO)
    log.setLevel(level)


def reset_prefs() -> int:
    """Put every Settings-window preference back to its default (the groups in PREF_GROUPS).
    Leaves API keys, mods, shortcuts, memory and other settings.json keys (wake name,
    screen watch...) alone. Returns how many keys were reset."""
    keys = {k for spec in PREF_GROUPS.values() for k in spec}
    set_many({k: _DEFAULTS[k] for k in keys})
    apply_log_level()
    return len(keys)

# In-memory cache so we do not re-read the file on every get()
_cache: dict[str, Any] | None = None



def _migrate(data: dict, raw: dict) -> None:
    """Old saved values that no longer exist are mapped to their closest survivor (never an error)."""
    if "shortcut_record_combo" not in raw and raw.get("record_hotkeys") is not True:
        # The recording shortcuts used to be off unless switched on: keep them off for people who never did.
        data["shortcut_record_combo"] = ""
        data["shortcut_pause_combo"] = ""
    if data.get("mascot_shape") in ("fox", "hornet", "lantern"):
        data["mascot_shape"] = "cloud"               # these Mochi characters were removed: fall back to the default one

def _ensure_loaded() -> dict[str, Any]:
    """Load settings from disk (once) and return the cached dict.

    Always starts from a copy of _DEFAULTS, then overlays any keys that
    actually exist in the JSON file. Corrupt / missing files are logged
    but never raise — the defaults are used instead.
    """
    global _cache
    if _cache is not None:
        return _cache  # Already loaded this process
    data = dict(_DEFAULTS)  # Start with a fresh copy of the defaults
    needs_write = not SETTINGS_PATH.exists()
    if SETTINGS_PATH.exists():
        try:
            raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                # Only accept keys that we know about (ignore unknown keys).
                # p2_* (dictation preferences) are not in _DEFAULTS but must survive a restart.
                data.update({k: raw[k] for k in raw if k in _DEFAULTS or str(k).startswith("p2_")})
                # Persist newly introduced defaults too. This prevents a new
                # preference such as speech_idle_unload_min from reverting to
                # its default after a restart/update.
                needs_write = any(k not in raw for k in _DEFAULTS)
                _migrate(data, raw)
        except Exception as e:
            log.warning("Could not read settings.json: %s", e)
            needs_write = True
    _cache = data
    if needs_write:
        try:
            SETTINGS_PATH.write_text(
                json.dumps(data, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
            log.info("Initialized persistent settings at %s", SETTINGS_PATH)
        except Exception as e:
            log.error("Failed to initialize settings.json: %s", e)
    # >>> phase-0 begin
    try:
        from engine.core import secrets_store
        secrets_store.settings_migrate(_cache, SETTINGS_PATH)   # tokens: settings.json -> OS keychain (one time)
    except Exception:
        pass
    # <<< phase-0 end
    return _cache


def get(key: str, default: Any = None) -> Any:
    """Return the value for *key*, falling back to the supplied default
    or the hard-coded default from _DEFAULTS.
    """
    if key == "proactive_enabled" or (key.startswith("feature_") and key[len("feature_"):] in _ALWAYS_ON):
        return True                                  # not switches any more (see _ALWAYS_ON)
    data = _ensure_loaded()
    # >>> phase-0 begin
    try:
        from engine.core import secrets_store
        _v = secrets_store.settings_get(key)        # ha_token / ntfy_token / audd_api_token come from the keychain
        if _v is not None:
            return _v
    except Exception:
        pass
    # <<< phase-0 end
    return data.get(key, default if default is not None else _DEFAULTS.get(key))


def get_all() -> dict[str, Any]:
    """Return a shallow copy of the entire settings dictionary."""
    return dict(_ensure_loaded())


def set_many(updates: dict[str, Any]) -> None:
    """Update one or more settings and immediately write them to disk.

    The in-memory cache is updated first so subsequent get() calls see
    the new values even if the disk write fails.
    """
    global _cache
    data = _ensure_loaded()
    data.update(updates)
    # >>> phase-0 begin
    try:
        from engine.core import secrets_store
        secrets_store.settings_set_many(data, updates)  # secret keys go to the keychain, blank in the file
    except Exception:
        pass
    # <<< phase-0 end
    _cache = data
    try:
        SETTINGS_PATH.write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        log.info("Settings saved to %s", SETTINGS_PATH)
    except Exception as e:
        log.error("Failed to save settings.json: %s", e)


def wake_name() -> str:
    """Return the configured display name of the assistant (never empty)."""
    name = str(get("wake_name") or "Lyra").strip()
    return name or "Lyra"


def wake_phrases() -> list[str]:
    """The ways the assistant's name can start a spoken command ("hey lyra", "lyra"), from the configured name."""
    name = wake_name()
    low = name.lower().strip()
    phrases = [
        f"hey {low}",                                    # "hey lyra"
        low,                                             # bare name
        f"hey {low}a" if not low.endswith("a") else f"hey {low}",  # phonetic padding
    ]
    # De-duplicate while preserving order
    seen = set()
    out = []
    for p in phrases:
        p = p.strip().lower()
        if p and p not in seen:
            seen.add(p)
            out.append(p)
    return out


apply_log_level()  # honour the saved level from the first moment settings are loaded
