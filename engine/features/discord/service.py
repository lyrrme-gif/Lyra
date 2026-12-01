"""Discord on the island: the one long-lived object behind the `discord` app plugin.

It lives here (a normal module) and NOT in engine/plugins/discord.py, because the plugin loader re-executes a plugin
file on every reload under a new module name: a singleton kept there would be duplicated (two RPC threads).

What it does: owns the DiscordRpc thread (rpc_client.py), keeps the OAuth token (+ refresh) in apps.store("discord"),
does the OAuth code -> token exchange (the RPC client has no I/O of its own for that), pushes the state to the island
(`ui_events.push_discord`, throttled), turns join / leave notices into island toasts, and runs the quick buttons
(mute / deafen / leave / answer / decline / open). Only the local Discord app is used: no user token, never.

Setup the user must do once (Settings -> Apps -> Discord): create a free Discord developer application, add the
redirect address (default http://localhost) under OAuth2 there, paste the client id + secret, press Connect, and
approve Lyra in the Discord app when it asks. NOT verified: whether a plain tester of the app is allowed the voice
scopes (the docs list rpc.voice.* as partner-only); if Discord refuses, the status line shows its message.
"""
from __future__ import annotations

import os
import threading
import time
from typing import Any, Callable, Optional

from engine.bridge import ui
from engine.features.discord import rpc_client
from engine.plugins import apps

log = ui.log

APP_ID = "discord"
TOKEN_URL = "https://discord.com/api/oauth2/token"
DEFAULT_REDIRECT = "http://localhost"
PUSH_MIN_S = 0.15                    # at most ~6 state pushes a second (speaking rings flicker a lot)
REFRESH_BEFORE_S = 300               # refresh a token that runs out within 5 minutes
ACTIONS = ("mute", "deafen", "leave", "answer", "decline", "open")


def _short(text: Any, limit: int = 120) -> str:
    t = " ".join(str(text or "").split())
    return t if len(t) <= limit else t[:limit - 1] + "…"


class DiscordService:
    """`store` and `rpc_factory` can be replaced (tests use a temp store and a fake RPC)."""

    def __init__(self, store: Optional[apps.AppStore] = None, rpc_factory: Optional[Callable[..., Any]] = None):
        self.store = store or apps.store(APP_ID)
        self._factory = rpc_factory or rpc_client.DiscordRpc
        self.rpc: Optional[Any] = None
        self._client_id = ""
        self._status = ""                          # last line from the RPC thread ("Discord is not running", ...)
        self._toast_unread = 0                     # Discord message toasts counted by the notification mirror
        self._lock = threading.RLock()
        self._latest: Optional[dict] = None
        self._last_pushed: Optional[dict] = None
        self._last_push_at = 0.0
        self._timer: Optional[threading.Timer] = None

    # ── Settings (Settings -> Apps -> Discord) ───────────────────────────────

    def _setting(self, key: str, default: Any = "") -> Any:
        return apps.setting(APP_ID, key, default)

    def client_id(self) -> str:
        return str(self._setting("client_id", "") or "").strip()

    def redirect_uri(self) -> str:
        return str(self._setting("redirect_uri", "") or "").strip() or DEFAULT_REDIRECT

    def enabled(self) -> bool:
        """True after the user pressed Connect (kept across restarts); False after Disconnect."""
        return bool(self.store.get("enabled", False))

    # ── Token (access + refresh) ─────────────────────────────────────────────

    def _token_request(self, data: dict) -> dict:
        import requests
        secret = str(self._setting("client_secret", "") or "").strip()
        body = dict(data, client_id=self.client_id(), client_secret=secret)
        r = requests.post(TOKEN_URL, data=body, headers={"Content-Type": "application/x-www-form-urlencoded"}, timeout=10)
        try:
            js = r.json()
        except ValueError:
            js = {}
        if r.status_code != 200 or not js.get("access_token"):
            raise RuntimeError(f"HTTP {r.status_code} {_short(js.get('error_description') or js.get('error'), 90)}".strip())
        return js

    def _keep_tokens(self, js: dict) -> str:
        tok = {"access_token": str(js["access_token"]), "refresh_token": str(js.get("refresh_token") or ""),
               "expires_at": time.time() + float(js.get("expires_in") or 0)}
        self.store.set("token", tok)
        return tok["access_token"]

    def exchange_code(self, code: str) -> str:
        """AUTHORIZE code -> access token (the redirect_uri must match one entered in the Developer Portal)."""
        return self._keep_tokens(self._token_request(
            {"grant_type": "authorization_code", "code": code, "redirect_uri": self.redirect_uri()}))

    def load_token(self) -> str:
        """The stored access token ("" = none: the RPC client then asks the user to authorize). Refreshed when it is
        about to run out; a token that cannot be refreshed is forgotten."""
        tok = self.store.get("token")
        if not isinstance(tok, dict) or not tok.get("access_token"):
            return ""
        if float(tok.get("expires_at") or 0) - time.time() < REFRESH_BEFORE_S:
            if not tok.get("refresh_token"):
                self.store.delete("token")
                return ""
            try:
                return self._keep_tokens(self._token_request(
                    {"grant_type": "refresh_token", "refresh_token": tok["refresh_token"]}))
            except Exception as e:  # noqa: BLE001 - network / revoked: fall back to asking the user again
                log.warning("discord: token refresh failed: %s", e)
                self.store.delete("token")
                return ""
        return str(tok["access_token"])

    def save_token(self, token: str) -> None:
        """Called by the RPC thread: "" = the stored token was rejected. (A fresh token is already kept by exchange_code.)"""
        if not token:
            self.store.delete("token")

    def ask_extended(self) -> bool:
        """False once the user refused the extra scopes (notifications, messages): then Lyra stops asking on every connect.
        Disconnect forgets the refusal, so pressing Connect again offers them once more."""
        return not bool(self.store.get("extended_declined", False))

    def _on_extended_declined(self) -> None:
        if not self.store.get("extended_declined", False):
            self.store.set("extended_declined", True)
            log.info("discord: the extra scopes (notifications, messages) were not granted; not asking again")

    # ── Start / stop ─────────────────────────────────────────────────────────

    def ensure_started(self) -> None:
        """Start the RPC thread when the user connected and a client id is set; restart it if the client id changed.
        Cheap and safe to call often (the plugin's status() does, every poll)."""
        cid = self.client_id()
        with self._lock:
            if not cid or not self.enabled():
                return
            if self.rpc is not None and cid != self._client_id:
                self.rpc.stop()
                self.rpc = None
            if self.rpc is None:
                self._client_id = cid
                self.rpc = self._factory(cid, self.load_token, self.save_token, self.exchange_code,
                                         on_change=self._on_change, on_notice=self._on_notice, on_status=self._on_status,
                                         on_notification=self._on_notification, on_call=self._on_call,
                                         on_debug=self._on_debug, ask_extended=self.ask_extended,
                                         on_extended_declined=self._on_extended_declined)
            self.rpc.start()

    def connect(self) -> dict:
        if not self.client_id() or not str(self._setting("client_secret", "") or "").strip():
            return {"message": "Paste your Discord client ID and client secret above first (see the hint), then press Connect."}
        self.store.set("enabled", True)
        self.ensure_started()
        return {"message": "Connecting. Discord may ask you to approve Lyra: click Authorize."}

    def disconnect(self) -> None:
        with self._lock:
            self.store.set("enabled", False)
            self.store.delete("token")
            self.store.delete("extended_declined")
            rpc, self.rpc = self.rpc, None
            self._toast_unread = 0
        if rpc:
            rpc.stop()
        self._on_status("")
        self._on_change(rpc_client.DiscordState().snapshot())

    def status(self) -> dict:
        self.ensure_started()
        if not self.client_id():
            return {"connected": False, "account": "", "message": "Paste your Discord client ID and secret, then press Connect."}
        if not self.enabled():
            return {"connected": False, "account": "", "message": "Press Connect."}
        snap = self.snapshot()
        if snap["connected"]:
            return {"connected": True, "account": "Discord", "message": ""}
        msg = self._status
        if msg == "Connecting":
            msg = "Waiting for Discord. If it asks, click Authorize."
        return {"connected": False, "account": "", "message": msg or "Connecting…"}

    # ── State -> island ──────────────────────────────────────────────────────

    def note_toast_message(self) -> None:
        """A Discord message toast was shown (the Windows-toast mirror calls this): counts for the unread chip.
        Ignored until the user pressed Connect, so nobody who never set Discord up gets a chip."""
        if not self.enabled():
            return
        with self._lock:
            self._toast_unread += 1
        self._on_change(self.snapshot_raw())

    def snapshot_raw(self) -> dict:
        return self.rpc.snapshot() if self.rpc else rpc_client.DiscordState().snapshot()

    def snapshot(self) -> dict:
        snap = self.snapshot_raw()
        snap["unread"] = max(int(snap.get("unread") or 0), self._toast_unread)      # both sources can see one mention
        snap["configured"] = bool(self.client_id())
        return snap

    def _on_status(self, text: str) -> None:
        self._status = text

    def _on_change(self, _snap: dict) -> None:
        """The RPC thread says the state changed: push the newest state, at most every PUSH_MIN_S."""
        with self._lock:
            now = time.time()
            wait = PUSH_MIN_S - (now - self._last_push_at)
            if wait <= 0:
                self._flush_locked()
            elif self._timer is None:
                self._timer = threading.Timer(wait, self._flush)
                self._timer.daemon = True
                self._timer.start()

    def _flush(self) -> None:
        with self._lock:
            self._timer = None
            self._flush_locked()

    def _flush_locked(self) -> None:
        snap = self.snapshot()
        self._last_push_at = time.time()
        if snap == self._last_pushed:
            return
        self._last_pushed = snap
        try:
            from engine.bridge import ui_events
            ui_events.push_discord(snap)
        except Exception as e:  # noqa: BLE001 - a UI problem must never stop the RPC thread
            log.warning("discord: could not push the state: %s", e)

    def _on_notice(self, text: str, channel: str) -> None:
        """Someone joined / left the user's voice channel: a short island toast (switch in Settings -> Apps -> Discord)."""
        if not bool(self._setting("notices", True)):
            return
        try:
            from engine.bridge import ui_events
            ui_events.push_notification("discord", "message", channel or "Discord", text)
        except Exception as e:  # noqa: BLE001
            log.warning("discord: could not show a notice: %s", e)

    def _on_notification(self, title: str, body: str) -> None:
        """Discord's own RPC NOTIFICATION_CREATE: log it so we can SEE what Discord sends (e.g. for a call)."""
        log.info("discord: notification title=%r body=%r", _short(title, 80), _short(body, 120))

    def _on_debug(self, evt: str, data: Any) -> None:
        """Diagnostics: every RPC event except SPEAKING_* goes to %APPDATA%\\Lyra\\discord_events.log (engine logs only go
        to the console), so we can see what Discord really sends, e.g. during a call. Capped at ~200 KB (then restarted)."""
        try:
            import json
            path = os.path.join(os.environ.get("APPDATA") or ".", "Lyra", "discord_events.log")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            mode = "a"
            if os.path.exists(path) and os.path.getsize(path) > 200_000:
                mode = "w"
            line = json.dumps(data, ensure_ascii=False, default=str)
            with open(path, mode, encoding="utf-8") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {evt} {_short(line, 600)}\n")
        except Exception:  # noqa: BLE001 - diagnostics only
            pass

    def _on_call(self, title: str, body: str) -> None:
        """The RPC notification looks like a ringing call: show the call card (Windows made no toast for it)."""
        try:
            from engine.bridge import ui_events
            ui_events.push_notification("discord", "call", _short(title, 60) or "Discord", _short(body, 120) or "Incoming call")
        except Exception as e:  # noqa: BLE001
            log.warning("discord: could not show the call card: %s", e)

    # ── Quick buttons ────────────────────────────────────────────────────────

    def control(self, action: str) -> dict:
        """mute | deafen | leave (RPC), answer | decline (the call toast, through the window-control helper), open
        (opens Discord and clears the unread chip). Returns {"ok", "message"}."""
        action = str(action or "")
        if action not in ACTIONS:
            return {"ok": False, "message": "Unknown action."}
        snap = self.snapshot()
        if action == "open":
            return self._open()
        if action in ("answer", "decline"):
            return self._call(action)
        if not snap["connected"] or not self.rpc:
            return {"ok": False, "message": "Discord is not connected."}
        if action == "mute":
            self.rpc.mute(not snap["selfMute"])
        elif action == "deafen":
            self.rpc.deafen(not snap["selfDeaf"])
        elif action == "leave":
            if not snap["inVoice"]:
                return {"ok": False, "message": "You are not in a voice channel."}
            self.rpc.leave()
        return {"ok": True, "message": ""}

    def _open(self) -> dict:
        with self._lock:
            self._toast_unread = 0
        if self.rpc:
            self.rpc.clear_unread()
        self._on_change(self.snapshot_raw())
        opener = getattr(os, "startfile", None)
        if opener is None:
            return {"ok": False, "message": "Opening Discord is only supported on Windows."}
        try:
            opener("discord://")
        except OSError as e:
            log.warning("discord: could not open Discord: %s", e)
            return {"ok": False, "message": "Could not open Discord."}
        return {"ok": True, "message": ""}

    def _call(self, action: str) -> dict:
        try:
            from engine.actions import apps as app_actions
            result = app_actions.control_call(action, "discord")
        except Exception as e:  # noqa: BLE001
            log.warning("discord: %s call failed: %s", action, e)
            return {"ok": False, "message": f"Could not {action} the call."}
        return {"ok": True, "message": _short(result, 160) if isinstance(result, str) else ""}


_service: Optional[DiscordService] = None


def service() -> DiscordService:
    global _service
    if _service is None:
        _service = DiscordService()
    return _service
