"""Every confirmation is an island approval card (Allow / Always allow / Deny): core/permissions.py.

Nothing is asked out loud and no typed or spoken word answers a question: only answer_approval() (the card's buttons)
does. These tests drive the real module; the events that would go to the island are recorded instead of sent."""
import threading
import time

import pytest

from engine.core import permissions


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    """A clean permission state for every test + the island events as (kind, approval id)."""
    events = []
    monkeypatch.setattr(permissions, "_pending_text_confirmation", None)
    monkeypatch.setattr(permissions, "_always_allowed", set())
    monkeypatch.setattr(permissions, "_approval_event", lambda kind, item: events.append((kind, item.get("approval_id"))))
    return events


def _wait_pending(timeout=3.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        p = permissions.pending_approval()
        if p:
            return p
        time.sleep(0.01)
    raise AssertionError("no card was shown")


def test_ask_card_shows_an_action_card_and_allow_runs_it(clean):
    ran = []
    cid = permissions.ask_card("delete the file X", lambda: ran.append("yes"))
    assert cid
    p = permissions.pending_approval()
    assert (p["id"], p["kind"], p["command"]) == (cid, "action", "delete the file X")
    assert clean == [("push", cid)]
    assert permissions.answer_approval(cid, "allow") == (True, "")
    assert ran == ["yes"]
    assert permissions.pending_approval() is None
    assert clean[-1] == ("done", cid)


def test_deny_runs_only_the_no_callback(clean):
    ran, denied = [], []
    cid = permissions.ask_card("x", lambda: ran.append(1), lambda: denied.append(1))
    assert permissions.answer_approval(cid, "deny") == (True, "Okay, cancelled.")
    assert ran == [] and denied == [1]
    assert permissions.pending_approval() is None


def test_a_stale_or_unknown_answer_does_nothing(clean):
    ran = []
    cid = permissions.ask_card("x", lambda: ran.append(1))
    assert permissions.answer_approval("nope", "allow") == (False, "")
    assert permissions.answer_approval(cid, "maybe") == (False, "")
    assert ran == [] and permissions.pending_approval()["id"] == cid
    assert permissions.answer_approval(cid, "allow")[0] is True
    assert permissions.answer_approval(cid, "allow") == (False, "")        # already answered
    assert ran == [1]


def test_always_allow_remembers_the_exact_command_for_this_run(clean):
    desc = "run this in the terminal: echo hi"
    key = permissions.approval_key("run_terminal", desc)
    cid = permissions.ask_card(desc, lambda: None, key=key)
    assert not permissions.always_allowed(key)
    assert permissions.answer_approval(cid, "always")[0] is True
    assert permissions.always_allowed(key)
    assert not permissions.always_allowed(permissions.approval_key("run_terminal", "run this in the terminal: echo bye"))
    # the next identical question needs no card any more
    ok, why = permissions.PermissionManager().check_permission("run_terminal", desc, {})
    assert (ok, why) == (True, "")
    assert permissions.pending_approval() is None


def test_a_terminal_question_is_a_terminal_card_and_replies_waiting(clean):
    pm = permissions.PermissionManager()
    ctx = {"confirm_callback": lambda: None, "approval": {"command": "echo hi", "key": "k"}}
    assert pm._prompt_user_confirmation("run this in the terminal: echo hi", ctx) == (False, permissions.WAITING_REPLY)
    p = permissions.pending_approval()
    assert (p["kind"], p["command"]) == ("terminal", "echo hi")
    assert permissions.WAITING_REPLY == "Waiting for your OK."


def test_a_caller_without_a_confirm_callback_blocks_on_the_card(clean):
    out = {}
    pm = permissions.PermissionManager()
    th = threading.Thread(target=lambda: out.setdefault("r", pm._prompt_user_confirmation("close the window", {})))
    th.start()
    p = _wait_pending()
    assert p["kind"] == "action" and p["command"] == "close the window"
    assert "r" not in out                                                  # still waiting for the card
    assert permissions.answer_approval(p["id"], "allow")[0] is True
    th.join(3)
    assert out["r"] == (True, "")


def test_a_blocked_caller_gets_not_allowed_on_deny(clean):
    out = {}
    pm = permissions.PermissionManager()
    th = threading.Thread(target=lambda: out.setdefault("r", pm._prompt_user_confirmation("close the window", {})))
    th.start()
    p = _wait_pending()
    assert permissions.answer_approval(p["id"], "deny")[0] is True
    th.join(3)
    assert out["r"] == (False, "Cancelled by user.")


def test_a_blocked_caller_times_out_and_the_card_goes_away(clean, monkeypatch):
    monkeypatch.setattr(permissions, "_APPROVAL_TTL", 0.2)
    pm = permissions.PermissionManager()
    assert pm._prompt_user_confirmation("close the window", {}) == (False, "Confirmation timed out.")
    assert permissions.pending_approval() is None
    assert clean[0][0] == "push" and clean[-1][0] == "done"


def test_a_newer_question_releases_a_blocked_older_one(clean):
    out = {}
    pm = permissions.PermissionManager()
    th = threading.Thread(target=lambda: out.setdefault("r", pm._prompt_user_confirmation("first", {})))
    th.start()
    first = _wait_pending()
    second = permissions.ask_card("second", lambda: None)
    th.join(3)
    assert out["r"] == (False, "Cancelled by user.")                       # the old caller is told "not allowed"
    assert permissions.pending_approval()["id"] == second
    assert ("done", first["id"]) in clean                                  # and the old card went away


def test_drop_approval_removes_the_card_and_runs_nothing(clean):
    ran, denied = [], []
    cid = permissions.ask_card("x", lambda: ran.append(1), lambda: denied.append(1))
    permissions.drop_approval("some-other-id")
    assert permissions.pending_approval()["id"] == cid
    permissions.drop_approval(cid)
    assert permissions.pending_approval() is None
    assert ran == [] and denied == []
    assert clean[-1] == ("done", cid)


def test_an_expired_question_cannot_be_answered(clean, monkeypatch):
    ran = []
    cid = permissions.ask_card("x", lambda: ran.append(1))
    monkeypatch.setattr(permissions, "_APPROVAL_TTL", 0.05)
    time.sleep(0.1)
    assert permissions.answer_approval(cid, "allow") == (False, "")
    assert ran == []
    assert permissions.pending_approval() is None
