"""DiscordService (engine/features/discord/service.py): buttons, state pushes, notices, token handling.

No Discord and no network: a fake RPC object stands in for the pipe thread, a dict-backed store for apps.store("discord"),
and the island events / toasts are captured by patching engine.bridge.ui_events (the push_* helpers look `_push_event`
up there).
"""
from __future__ import annotations

import time

import pytest

from engine.features.discord import service as svc


class FakeStore:
    def __init__(self):
        self.data = {}

    def get(self, key, default=None):
        return self.data.get(key, default)

    def set(self, key, value):
        self.data[key] = value

    def delete(self, key):
        self.data.pop(key, None)


class FakeRpc:
    created = []

    def __init__(self, client_id, token_load, token_save, exchange_code, on_change=None, on_notice=None, on_status=None,
                 on_notification=None, on_call=None, on_debug=None, ask_extended=None, on_extended_declined=None):
        self.client_id = client_id
        self.on_notification = on_notification
        self.on_call = on_call
        self.ask_extended = ask_extended
        self.on_extended_declined = on_extended_declined
        self.calls = []
        self.started = 0
        self.stopped = False
        self.snap = {"connected": True, "inVoice": True, "channelId": "1", "channel": "Lounge", "members": [],
                     "selfMute": False, "selfDeaf": False, "unread": 0}
        FakeRpc.created.append(self)

    def start(self):
        self.started += 1

    def stop(self):
        self.stopped = True

    def mute(self, b):
        self.calls.append(("mute", b))

    def deafen(self, b):
        self.calls.append(("deafen", b))

    def leave(self):
        self.calls.append(("leave",))

    def clear_unread(self):
        self.calls.append(("clear_unread",))
        self.snap["unread"] = 0

    def snapshot(self):
        return dict(self.snap)


@pytest.fixture
def env(monkeypatch):
    FakeRpc.created = []
    settings = {"client_id": "123", "client_secret": "shh", "notices": True}
    events, toasts = [], []
    monkeypatch.setattr(svc.apps, "setting", lambda app_id, key, default="": settings.get(key, default))
    monkeypatch.setattr("engine.bridge.ui_events._push_event", events.append)
    monkeypatch.setattr("engine.bridge.ui_events.push_notification", lambda *a, **k: toasts.append(a))
    service = svc.DiscordService(store=FakeStore(), rpc_factory=FakeRpc)
    yield service, settings, events, toasts
    # a throttle timer left running by one test must not push into the next test's captured events
    timer = service._timer
    if timer is not None:
        timer.cancel()


def _started(env):
    service, _settings, _events, _toasts = env
    service.store.set("enabled", True)
    service.ensure_started()
    return service.rpc


def test_connect_needs_client_id_and_secret(env):
    service, settings, *_ = env
    settings["client_secret"] = ""
    out = service.connect()
    assert "client ID" in out["message"]
    assert service.enabled() is False
    assert FakeRpc.created == []


def test_connect_starts_one_rpc_even_when_called_often(env):
    service, *_ = env
    service.connect()
    service.ensure_started()
    service.status()
    assert service.enabled() is True
    assert len(FakeRpc.created) == 1
    assert FakeRpc.created[0].client_id == "123"


def test_changed_client_id_restarts_the_rpc(env):
    service, settings, *_ = env
    first = _started(env)
    settings["client_id"] = "456"
    service.ensure_started()
    assert first.stopped is True
    assert len(FakeRpc.created) == 2 and service.rpc.client_id == "456"


def test_no_rpc_before_connect(env):
    service, *_ = env
    service.ensure_started()
    assert service.rpc is None


def test_mute_and_deafen_toggle_the_current_state(env):
    service, *_ = env
    rpc = _started(env)
    assert service.control("mute")["ok"] is True
    rpc.snap["selfMute"] = True
    service.control("mute")
    assert service.control("deafen")["ok"] is True
    assert rpc.calls == [("mute", True), ("mute", False), ("deafen", True)]


def test_leave_only_when_in_a_voice_channel(env):
    service, *_ = env
    rpc = _started(env)
    rpc.snap["inVoice"] = False
    out = service.control("leave")
    assert out["ok"] is False and rpc.calls == []
    rpc.snap["inVoice"] = True
    assert service.control("leave")["ok"] is True
    assert rpc.calls == [("leave",)]


def test_buttons_refuse_when_discord_is_not_connected(env):
    service, *_ = env
    rpc = _started(env)
    rpc.snap["connected"] = False
    out = service.control("mute")
    assert out["ok"] is False and rpc.calls == []


def test_unknown_action_is_refused(env):
    service, *_ = env
    assert service.control("format-disk")["ok"] is False


def test_answer_and_decline_go_through_control_call(env, monkeypatch):
    service, *_ = env
    seen = []
    monkeypatch.setattr("engine.actions.apps.control_call", lambda action, app, *a, **k: seen.append((action, app)) or "Done.")
    assert service.control("answer")["ok"] is True
    assert service.control("decline")["ok"] is True
    assert seen == [("answer", "discord"), ("decline", "discord")]


def test_rpc_callbacks_are_wired_and_a_call_shows_the_call_card(env):
    service, _settings, _events, toasts = env
    rpc = _started(env)
    assert rpc.on_notification is not None and rpc.on_call is not None
    rpc.on_notification("Ann", "hello")                      # only logged: no toast
    assert toasts == []
    rpc.on_call("Ann", "Ann is calling you")
    assert toasts == [("discord", "call", "Ann", "Ann is calling you")]


def test_unread_takes_the_larger_of_rpc_and_toast_counts(env):
    service, *_ = env
    rpc = _started(env)
    rpc.snap["unread"] = 1
    service.note_toast_message()
    service.note_toast_message()
    assert service.snapshot()["unread"] == 2
    rpc.snap["unread"] = 5
    assert service.snapshot()["unread"] == 5


def test_open_clears_unread(env, monkeypatch):
    service, *_ = env
    rpc = _started(env)
    opened = []
    monkeypatch.setattr(svc.os, "startfile", lambda target: opened.append(target), raising=False)
    service.note_toast_message()
    assert service.control("open")["ok"] is True
    assert opened == ["discord://"]
    assert service.snapshot()["unread"] == 0 and ("clear_unread",) in rpc.calls


def test_extended_scopes_are_asked_until_declined_and_disconnect_forgets_the_refusal(env):
    service, *_ = env
    rpc = _started(env)
    assert rpc.ask_extended() is True                       # the RPC thread asks the service on every connect
    rpc.on_extended_declined()
    assert service.store.get("extended_declined") is True and rpc.ask_extended() is False
    rpc.on_extended_declined()                              # a second refusal changes nothing
    assert service.ask_extended() is False
    service.disconnect()
    assert service.store.get("extended_declined") is None and service.ask_extended() is True


def test_state_push_is_throttled_and_deduplicated(env):
    service, _settings, events, _toasts = env
    rpc = _started(env)
    service._on_change({})
    assert len(events) == 1 and events[0]["type"] == "discord"
    rpc.snap["channel"] = "Gaming"
    service._on_change({})                       # inside the throttle window: waits, does not push yet
    assert len(events) == 1
    time.sleep(svc.PUSH_MIN_S + 0.3)
    assert len(events) == 2 and events[1]["state"]["channel"] == "Gaming"
    service._on_change({})                       # nothing changed: no new event
    time.sleep(svc.PUSH_MIN_S + 0.3)
    assert len(events) == 2


def test_join_notice_becomes_a_toast_and_can_be_switched_off(env):
    service, settings, _events, toasts = env
    service._on_notice("Sara joined", "Lounge")
    assert toasts == [("discord", "message", "Lounge", "Sara joined")]
    settings["notices"] = False
    service._on_notice("Sara left", "Lounge")
    assert len(toasts) == 1


def test_disconnect_forgets_everything_and_pushes_an_empty_state(env):
    service, _settings, events, _toasts = env
    rpc = _started(env)
    service.store.set("token", {"access_token": "a"})
    service.disconnect()
    assert rpc.stopped is True and service.rpc is None
    assert service.enabled() is False and service.store.get("token") is None
    assert events and events[-1]["state"]["connected"] is False


def test_load_token_returns_a_fresh_token_untouched(env):
    service, *_ = env
    service.store.set("token", {"access_token": "abc", "refresh_token": "r", "expires_at": time.time() + 3600})
    assert service.load_token() == "abc"


def test_load_token_refreshes_one_that_is_about_to_expire(env, monkeypatch):
    service, *_ = env
    service.store.set("token", {"access_token": "old", "refresh_token": "r1", "expires_at": time.time() + 10})
    monkeypatch.setattr(service, "_token_request",
                        lambda data: {"access_token": "new", "refresh_token": "r2", "expires_in": 3600})
    assert service.load_token() == "new"
    assert service.store.get("token")["refresh_token"] == "r2"


def test_load_token_forgets_an_expired_token_that_cannot_be_refreshed(env, monkeypatch):
    service, *_ = env
    service.store.set("token", {"access_token": "old", "refresh_token": "", "expires_at": time.time() - 5})
    assert service.load_token() == ""
    assert service.store.get("token") is None
    service.store.set("token", {"access_token": "old", "refresh_token": "r1", "expires_at": time.time() - 5})

    def boom(data):
        raise RuntimeError("HTTP 400")
    monkeypatch.setattr(service, "_token_request", boom)
    assert service.load_token() == ""
    assert service.store.get("token") is None


def test_status_lines(env):
    service, settings, *_ = env
    assert service.status()["message"] == "Press Connect."
    rpc = _started(env)
    rpc.snap["connected"] = False
    service._on_status("Discord is not running")
    assert service.status() == {"connected": False, "account": "", "message": "Discord is not running"}
    rpc.snap["connected"] = True
    assert service.status()["connected"] is True
    settings["client_id"] = ""
    assert "client ID" in service.status()["message"]


def test_toast_messages_do_not_count_before_connect(env):
    service, *_ = env
    service.note_toast_message()
    assert service.snapshot()["unread"] == 0
    service.store.set("enabled", True)
    service.note_toast_message()
    assert service.snapshot()["unread"] == 1
