"""Discord routes for the island's voice pill and quick buttons. Contract: see routes_clipboard.py.

  GET  /discord/state    -> DiscordService.snapshot() (the same dict the `discord` event carries; the island asks once
                            when it starts, after that it follows the events)
  POST /discord/control  {action: mute | deafen | leave | answer | decline | open} -> {"ok": bool, "message": str}

Both are guarded (`/discord` in ui_bridge._GUARDED): only Lyra's own windows may use them. The logic lives in
engine/features/discord/service.py.
"""

from __future__ import annotations


def get(h, parsed) -> bool:
    if parsed.path == "/discord/state":
        from engine.features.discord import service
        h._json(200, service.service().snapshot())
        return True
    return False


def post(h, parsed, msg, length) -> bool:
    if parsed.path == "/discord/control":
        from engine.features.discord import service
        h._json(200, service.service().control(str(msg.get("action") or "")))
        return True
    return False
