"""Lyra - Phase 4: values that used to be fixed in config.py, now also changeable in Settings.

    speech_rate_pct(config_rate)  Settings -> Voice -> Speech speed        (-30..+30 %, 0 = normal)
    edge_rate(config_rate)        the same as the "+10%" / "-5%" text edge-tts wants
    kokoro_speed()                the same as a 0.7 .. 1.3 factor for the offline Kokoro voice
    barge_in(env_default)         Settings -> Voice -> Interrupt Lyra while she speaks (on / off / follow the variable)
    memory_turns(fallback)        Settings -> AI -> Chat memory            (1-20 past turns sent to the model)
    idle_reset_seconds(fallback)  Settings -> AI -> Reset chat after idle  (0 = never)

The order is always: the value saved in Settings when it differs from its shipped default, else the old value
(the config.py constant, or the LYRA_BARGE_IN environment variable), else the default. The shipped defaults are exactly
the old config.py values, so nobody notices anything until they change a setting. One consequence, on purpose: putting a
setting back to its default hands control back to config.py / the environment variable.

Light on purpose (no heavy imports), so it is unit-tested without the speech stack.
"""
from __future__ import annotations

from typing import Any


def _settings() -> Any:
    from engine.core import settings_store
    return settings_store


def _override(key: str, fallback: Any) -> Any:
    """The Settings value when it was changed from the shipped default, else `fallback`."""
    try:
        s = _settings()
        value = s.get(key)
        default = s._DEFAULTS.get(key)
    except Exception:                                   # settings unreadable: behave exactly like before
        return fallback
    return fallback if value is None or value == default else value


def _pct(text: Any) -> int:
    """'+15%' -> 15, '-10%' -> -10, 5 -> 5, anything unreadable -> 0."""
    try:
        return int(str(text).replace("%", "").replace("+", "").strip() or 0)
    except (TypeError, ValueError):
        return 0


def speech_rate_pct(config_rate: Any = "+0%") -> int:
    base = _pct(config_rate)
    try:
        return int(_override("tts_rate_pct", base))
    except (TypeError, ValueError):
        return base


def edge_rate(config_rate: Any = "+0%") -> str:
    """edge-tts wants a signed percentage text: '+0%', '+15%', '-10%'."""
    return f"{speech_rate_pct(config_rate):+d}%"


def kokoro_speed() -> float:
    """Kokoro takes a factor, 1.0 = normal. Only the Settings slider moves it (config.TTS_RATE_PCT never did)."""
    try:
        pct = int(_settings().get("tts_rate_pct") or 0)
    except Exception:
        pct = 0
    return round(max(0.5, min(1.5, 1.0 + pct / 100.0)), 2)


def barge_in(env_default: bool = False) -> bool:
    """'on' / 'off' in Settings win. Empty (the default) follows the LYRA_BARGE_IN variable (`env_default`), else off."""
    try:
        mode = str(_settings().get("barge_in") or "").strip().lower()
    except Exception:
        mode = ""
    if mode == "on":
        return True
    if mode == "off":
        return False
    return bool(env_default)


def memory_turns(fallback: int = 6) -> int:
    try:
        return max(1, int(_override("convo_memory_turns", fallback)))
    except (TypeError, ValueError):
        return max(1, int(fallback))


def idle_reset_seconds(fallback: float = 180) -> float:
    try:
        return max(0.0, float(_override("convo_idle_reset_seconds", fallback)))
    except (TypeError, ValueError):
        return float(fallback)
