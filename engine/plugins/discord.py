"""Discord on the notch (app plugin): voice pill, mute / deafen / leave buttons, join / leave notices, call card, unread chip.

Thin on purpose: everything lives in engine/features/discord/service.py (a plugin file is re-executed on every reload, so
a long-lived RPC connection must not be kept here). It talks to the Discord desktop app on this PC through its local RPC
pipe, with a free Discord developer application you create yourself (client id + secret). No user token, no
self-bot: only what the Discord app itself allows.

Setup (Settings -> Apps -> Discord): 1) discord.com/developers/applications -> New Application. 2) OAuth2: add the
redirect address shown below (default http://localhost) and, under App Testers, add your own account. 3) Paste the client ID
and the client secret here, press Connect, and click Authorize in the Discord app when it asks.
Discord may keep the voice scopes for approved partners; if so the status line shows what Discord answered.
"""
from __future__ import annotations

from engine.features.discord.service import service

APP_ID = "discord"


def _view(route: str, params: dict) -> dict:
    st = service().status()
    if st["connected"]:
        snap = service().snapshot()
        text = (f"In voice: {snap['channel']}." if snap["inVoice"] else "Connected. Join a voice channel and it shows up on the notch.")
        return {"type": "message", "title": "Discord", "text": text}
    return {"type": "message", "title": "Discord", "text": st["message"] or "Press Connect to link Discord."}


PLUGIN = {
    "name": "Discord",
    "description": "Your Discord voice channel on the notch: who is in it and who is talking, mute / deafen / leave buttons, "
                   "join and leave notices, an incoming-call card and an unread chip. Uses the Discord app on this PC.",
    "app": {
        "id": APP_ID,
        "title": "Discord",
        "icon": "messageFill",
        "accent": "#5865f2",
        "description": "Voice channel pill, quick buttons, join / leave notices, call card and unread count. Needs a free Discord developer app (see hints).",
        "settings": [
            {"key": "client_id", "type": "text", "label": "Client ID",
             "hint": "From discord.com/developers/applications -> your app -> OAuth2. Add your own account as an App Tester."},
            {"key": "client_secret", "type": "text", "secret": True, "label": "Client secret",
             "hint": "Same page (Reset Secret). Stays on this PC."},
            {"key": "redirect_uri", "type": "text", "label": "Redirect address",
             "hint": "Leave empty for http://localhost. Whatever you use must also be added under OAuth2 -> Redirects in the Developer Portal."},
            {"key": "notices", "type": "toggle", "default": True, "label": "Show join / leave notices",
             "hint": "A short toast when someone joins or leaves your voice channel."},
        ],
        "status": lambda: service().status(),
        "connect": lambda: service().connect(),
        "disconnect": lambda: service().disconnect(),
        "view": _view,
        "action": lambda name, params: service().control(name),
    },
}
