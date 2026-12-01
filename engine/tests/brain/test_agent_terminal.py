"""Terminal access wiring: the agent's pre-check and question text, and the permission layer (always asks)."""
import pytest

from engine.actions import terminal
from engine.brain import agent
from engine.core import permissions


def step(cmd):
    return {"tool": "run_terminal", "args": {"command": cmd}}


def test_describe_shows_the_exact_command():
    text = agent._describe(step("winget install Foo.Bar -e"))
    assert "winget install Foo.Bar -e" in text and text.startswith("run this in the terminal")


def test_describe_shortens_a_very_long_command_and_keeps_it_on_one_line():
    text = agent._describe(step("echo " + "a  \n" * 200))
    assert "\n" not in text and text.endswith("...") and len(text) < 220


def test_precheck_when_switched_off(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: False)
    assert agent._terminal_precheck(step("echo hi")) == terminal.OFF_MESSAGE


def test_precheck_refuses_a_blocked_command_before_any_question(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    msg = agent._terminal_precheck(step("format c:"))
    assert msg and "won't run" in msg


def test_precheck_lets_a_normal_command_through_to_the_confirmation(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    assert agent._terminal_precheck(step("winget install Foo.Bar -e")) is None


def test_run_terminal_is_always_confirmed():
    assert "run_terminal" in permissions._ALWAYS_CONFIRM
    pm = permissions.PermissionManager()
    asked = []
    pm._prompt_user_confirmation = lambda desc, ctx=None: (asked.append(desc) or (False, "asked"))
    allowed, why = pm.check_permission("run_terminal", "run this in the terminal: echo hi", {})
    assert allowed is False and asked and "echo hi" in asked[0]


def test_planner_prompt_knows_about_the_terminal():
    assert "run_terminal" in agent._SYSTEM


def test_tool_is_registered_and_marked_confirm():
    from engine.tools.registry import get_tool
    t = get_tool("run_terminal")
    assert t is not None and t.permission_level == "CONFIRM"
    assert [p.name for p in t.parameters if p.required] == ["command"]


def test_tool_returns_the_off_message_when_disabled(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: False)
    from engine.tools.registry import call_tool
    res = call_tool("run_terminal", command="echo hi")
    assert res.success is False and res.message == terminal.OFF_MESSAGE


def test_tool_background_flag_accepts_a_string(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    seen = {}

    def fake_run(command, timeout=None, background=False, cwd=None):
        seen.update(background=background)
        return {"ok": True, "exit_code": None, "output": "", "timed_out": False, "background": background,
                "pid": 1, "log": "x"}

    monkeypatch.setattr(terminal, "run", fake_run)
    monkeypatch.setattr(terminal, "_record", lambda c, r: None)
    from engine.tools.registry import call_tool
    res = call_tool("run_terminal", command="echo hi", background="true")
    assert res.success is True and seen["background"] is True and "background" in res.message


# -- permission levels (read-only runs without a question) ---------------------------------------------------------

def test_level_of_a_read_only_command_is_read():
    assert agent._terminal_level(step("Get-PSDrive -PSProvider FileSystem")) == "read"


def test_level_of_a_changing_command_is_ask():
    assert agent._terminal_level(step("winget install Foo.Bar -e")) == "ask"


def test_level_of_a_wipe_command_is_blocked():
    assert agent._terminal_level(step("format c:")) == "blocked"


def test_level_is_ask_when_the_classifier_breaks(monkeypatch):
    def boom(_cmd):
        raise RuntimeError("x")
    monkeypatch.setattr(terminal, "classify", boom)
    assert agent._terminal_level(step("Get-PSDrive")) == "ask"


def test_a_missing_command_is_never_read():
    assert agent._terminal_level({"tool": "run_terminal", "args": {}}) != "read"
    assert agent._terminal_level({"tool": "run_terminal"}) != "read"



# -- island display of the permission decision ---------------------------------------------------------------------

@pytest.fixture
def events(monkeypatch):
    """What reaches the island, as (title, phase, subtitle)."""
    from engine.bridge import ui_events
    seen = []
    monkeypatch.setattr(ui_events, "push_activity",
                        lambda kind, title, **kw: seen.append((title, kw.get("phase"), kw.get("subtitle"))))
    return seen


def test_announce_refusal_when_off(events, monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: False)
    agent._terminal_announce(step("hostname"), "refusal")
    assert events == [("Terminal access is off", "fail", terminal.OFF_HINT)]


def test_announce_refusal_for_a_never_run_command(events, monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    agent._terminal_announce(step("format c:"), "refusal")
    assert events == [("Not allowed", "fail", "formatting a drive")]


def test_announce_waiting_and_denied_show_the_command(events):
    agent._terminal_announce(step("winget install Foo.Bar -e"), "waiting")
    agent._terminal_announce(step("winget install Foo.Bar -e"), "denied")
    assert events == [("Waiting for your OK", "info", "winget install Foo.Bar -e"),
                      ("Denied by you", "fail", "winget install Foo.Bar -e")]


def test_announce_never_raises_from_the_agent(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("x")
    monkeypatch.setattr(terminal, "announce", boom)
    monkeypatch.setattr(terminal, "announce_refusal", boom)
    agent._terminal_announce(step("hostname"), "waiting")
    agent._terminal_announce(step("hostname"), "refusal")
    agent._terminal_announce({"tool": "run_terminal"}, "denied")      # no args at all


def _pending(monkeypatch, deny=None, ran=None):
    import time
    item = {"description": "run this in the terminal: x", "created": time.time(),
            "callback": lambda: ran.append(1) if ran is not None else None}
    if deny is not None:
        item["deny_callback"] = deny
    monkeypatch.setattr(permissions, "_pending_text_confirmation", item)


def test_a_typed_no_calls_deny_callback_and_does_not_run_the_command(monkeypatch):
    denied, ran = [], []
    _pending(monkeypatch, deny=lambda: denied.append(1), ran=ran)
    assert permissions.PermissionManager.resolve_text_confirmation("no") == "Okay, cancelled."
    assert denied == [1] and ran == []


def test_a_typed_yes_runs_the_command_and_does_not_call_deny_callback(monkeypatch):
    denied, ran = [], []
    _pending(monkeypatch, deny=lambda: denied.append(1), ran=ran)
    permissions.PermissionManager.resolve_text_confirmation("yes")
    assert ran == [1] and denied == []


def test_a_typed_no_still_cancels_when_deny_callback_fails_or_is_missing(monkeypatch):
    def boom():
        raise RuntimeError("island is gone")
    _pending(monkeypatch, deny=boom)
    assert permissions.PermissionManager.resolve_text_confirmation("no") == "Okay, cancelled."
    _pending(monkeypatch)                                              # an item without deny_callback (every other tool)
    assert permissions.PermissionManager.resolve_text_confirmation("no") == "Okay, cancelled."


def test_the_queued_typed_confirmation_keeps_deny_callback(monkeypatch):
    monkeypatch.setattr(permissions, "_pending_text_confirmation", None)
    monkeypatch.setattr(permissions.ui, "print_chat", lambda *a, **k: None)
    monkeypatch.setattr(permissions.ui, "INPUT_MODE", "text")
    deny = lambda: None  # noqa: E731
    pm = permissions.PermissionManager()
    ok, why = pm._prompt_user_confirmation("run this in the terminal: x",
                                           {"confirm_callback": lambda: None, "deny_callback": deny})
    assert (ok, why) == (False, permissions.WAITING_REPLY)
    assert permissions._pending_text_confirmation["deny_callback"] is deny


# -- run_program (exe + args list, no shell) -----------------------------------------------------------------------

def prog(program, args):
    return {"tool": "run_program", "args": {"program": program, "args": args}}


def test_terminal_command_is_the_display_string_for_both_tools(monkeypatch):
    monkeypatch.setattr(terminal, "_install_options", lambda: ("", False))   # not the real Settings: no folder, silent
    assert agent._terminal_command(step("hostname")) == "hostname"
    shown = agent._terminal_command(prog("winget", ["install", "Foo.Bar"]))
    assert shown.startswith("winget install --id Foo.Bar -e --silent")
    assert agent._terminal_command({"tool": "run_program"}) is not None      # no args at all must not raise


def test_describe_shows_the_exact_argv_of_a_program_call():
    text = agent._describe(prog("winget", ["install", "Foo.Bar"]))
    assert text.startswith("run this in the terminal: winget install --id Foo.Bar -e")


def test_precheck_program_when_switched_off(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: False)
    assert agent._terminal_precheck(prog("winget", ["list"])) == terminal.OFF_MESSAGE


def test_precheck_refuses_a_program_that_is_not_allowed(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    msg = agent._terminal_precheck(prog("powershell", ["-c", "Get-Date"]))
    assert msg and "won't run" in msg
    assert agent._terminal_precheck(prog("winget", ["install", "Foo.Bar", "--override", "x"]))


def test_precheck_lets_a_good_program_call_through(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    assert agent._terminal_precheck(prog("winget", ["install", "Foo.Bar"])) is None
    assert agent._terminal_precheck(prog("winget", ["list"])) is None


def test_level_of_program_calls():
    assert agent._terminal_level(prog("winget", ["list"])) == "read"
    assert agent._terminal_level(prog("winget", ["search", "code"])) == "read"
    assert agent._terminal_level(prog("winget", ["install", "Foo.Bar"])) == "ask"
    assert agent._terminal_level(prog("powershell", ["-c", "x"])) == "blocked"


def test_a_program_call_without_args_is_never_read():
    assert agent._terminal_level({"tool": "run_program", "args": {}}) != "read"
    assert agent._terminal_level({"tool": "run_program"}) != "read"


def test_level_of_a_program_call_is_ask_when_the_classifier_breaks(monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("x")
    monkeypatch.setattr(terminal, "classify_program", boom)
    assert agent._terminal_level(prog("winget", ["list"])) == "ask"


def test_announce_waiting_and_denied_show_the_program_command(events):
    agent._terminal_announce(prog("winget", ["install", "Foo.Bar"]), "waiting")
    agent._terminal_announce(prog("winget", ["install", "Foo.Bar"]), "denied")
    cmd = agent._terminal_command(prog("winget", ["install", "Foo.Bar"]))
    assert events == [("Waiting for your OK", "info", cmd), ("Denied by you", "fail", cmd)]


def test_announce_refusal_for_a_program_that_is_not_allowed(events, monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    agent._terminal_announce(prog("powershell", ["-c", "x"]), "refusal")
    assert len(events) == 1 and events[0][0] == "Not allowed" and events[0][1] == "fail" and events[0][2]


def test_announce_refusal_for_a_program_when_off(events, monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: False)
    agent._terminal_announce(prog("winget", ["list"]), "refusal")
    assert events == [("Terminal access is off", "fail", terminal.OFF_HINT)]


def test_terminal_tools_covers_both_tools():
    assert set(agent._TERMINAL_TOOLS) == {"run_terminal", "run_program"}


def test_run_program_is_always_confirmed():
    assert "run_program" in permissions._ALWAYS_CONFIRM
    pm = permissions.PermissionManager()
    asked = []
    pm._prompt_user_confirmation = lambda desc, ctx=None: (asked.append(desc) or (False, "asked"))
    allowed, why = pm.check_permission("run_program", "run this in the terminal: winget install --id Foo.Bar", {})
    assert allowed is False and asked and "Foo.Bar" in asked[0]


def test_planner_prompt_knows_about_run_program():
    assert "run_program" in agent._SYSTEM


def test_run_program_is_registered_and_marked_confirm():
    from engine.tools.registry import get_tool
    t = get_tool("run_program")
    assert t is not None and t.permission_level == "CONFIRM"
    assert [p.name for p in t.parameters if p.required] == ["program", "args"]


def test_run_program_tool_returns_the_off_message_when_disabled(monkeypatch):
    monkeypatch.setattr(terminal, "enabled", lambda: False)
    from engine.tools.registry import call_tool
    res = call_tool("run_program", program="winget", args=["list"])
    assert res.success is False and res.message == terminal.OFF_MESSAGE


def test_run_program_tool_passes_the_argument_list_and_background_flag(monkeypatch):
    seen = {}

    def fake_execute_program(program, args=None, timeout=None, background=False):
        seen.update(program=program, args=args, background=background)
        return True, "ok", {}

    monkeypatch.setattr(terminal, "execute_program", fake_execute_program)
    from engine.tools.registry import call_tool
    res = call_tool("run_program", program="winget", args=["install", "Foo.Bar"], background="true")
    assert res.success is True
    assert seen == {"program": "winget", "args": ["install", "Foo.Bar"], "background": True}


# -- terminal questions are quiet: the island shows them, chat and voice say nothing -------------------------------

@pytest.fixture
def chat_and_voice(monkeypatch):
    """Everything written to chat or spoken by the permission layer, as ("chat" | "voice", text)."""
    said = []
    monkeypatch.setattr(permissions.ui, "print_chat", lambda who, text, *a, **k: said.append(("chat", text)))
    monkeypatch.setattr("engine.voice.voice.speak", lambda text, *a, **k: said.append(("voice", text)))
    monkeypatch.setattr(permissions, "_pending_text_confirmation", None)
    return said


def _ask(description):
    pm = permissions.PermissionManager()
    return pm._prompt_user_confirmation(description, {"confirm_callback": lambda: None})


def test_a_terminal_question_is_not_written_or_spoken(chat_and_voice):
    assert _ask("run this in the terminal: winget install --id Roblox.Roblox -e") == (False, permissions.WAITING_REPLY)
    assert chat_and_voice == []
    assert permissions.PermissionManager.pending_text_confirmation() is True      # still waiting for the card's button


def test_other_questions_are_island_cards_too_and_never_spoken(chat_and_voice):
    assert _ask("close the active window") == (False, permissions.WAITING_REPLY)
    assert chat_and_voice == []                                    # nothing written, nothing spoken, any question
    p = permissions.pending_approval()
    assert p and p["kind"] == "action" and p["command"] == "close the active window"


def test_the_agent_asks_a_terminal_question_without_saying_anything(events, chat_and_voice, monkeypatch):
    import json
    from types import SimpleNamespace
    plan = {"intent": "action", "done": True, "reply": "",
            "actions": [{"tool": "run_program", "args": {"program": "winget", "args": ["install", "Roblox.Roblox"]}}]}
    msg = SimpleNamespace(content=json.dumps(plan))
    client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(
        create=lambda **k: SimpleNamespace(choices=[SimpleNamespace(message=msg)]))))
    monkeypatch.setattr(agent, "_llm", lambda: (client, "model"))
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    monkeypatch.setattr("engine.brain.knowledge.try_knowledge_shortcut", lambda c: None)
    reply, route = agent.route_and_run("install roblox", None, force=True)
    assert (reply, route) == ("", "handled")                      # no "Please confirm: ..." line
    assert chat_and_voice == []                                    # no "Are you sure, sir?" line, nothing spoken
    assert events == []                                            # no one-line "Waiting for your OK" toast: the island's approval card replaces it
    pending = permissions.pending_approval()
    assert pending and "Roblox.Roblox" in pending["command"]       # the card's question is waiting, with the exact command


# -- an app that winget does not have (Task D): ask about the project's own installer, never about a doomed install --------

@pytest.fixture(autouse=True)
def _no_real_winget(monkeypatch):
    """No test in this file may run the real `winget show` (slow, needs the network); a test that wants an answer sets it."""
    monkeypatch.setattr(terminal, "winget_has_package", lambda pkg, timeout=25.0: None)
    monkeypatch.setattr(terminal, "winget_has_name", lambda q, timeout=25.0: None)
    monkeypatch.setattr(terminal, "_install_options", lambda: ("", False))


RIFF_URL = "https://github.com/rootscripts/riff/releases/download/v1.2.0/Riff-Setup-1.2.0.exe"
RIFF = {"app": "Riff", "repo": "rootscripts/riff", "tag": "v1.2.0", "name": "Riff-Setup-1.2.0.exe", "url": RIFF_URL, "size": 5}


def _miss(monkeypatch, info=RIFF):
    from engine.actions import installer_fallback
    monkeypatch.setattr(terminal, "winget_has_package", lambda pkg, timeout=25.0: False)
    monkeypatch.setattr(terminal, "winget_has_name", lambda q, timeout=25.0: False)
    monkeypatch.setattr(installer_fallback, "find_installer", lambda app, **k: dict(info) if info else None)


def test_fallback_does_nothing_for_other_steps_and_other_winget_commands():
    assert agent._winget_fallback(step("winget install Foo.Bar")) == ("", None)
    assert agent._winget_fallback(prog("winget", ["list"])) == ("", None)
    assert agent._winget_fallback(prog("winget", ["search", "riff"])) == ("", None)
    assert agent._winget_fallback(prog("winget", ["uninstall", "Foo.Bar"])) == ("", None)
    assert agent._winget_fallback({"tool": "run_program"}) == ("", None)


def test_fallback_does_nothing_when_winget_knows_the_app_or_cannot_say(monkeypatch):
    for answer in (True, None):
        monkeypatch.setattr(terminal, "winget_has_package", lambda pkg, timeout=25.0, a=answer: a)
        assert agent._winget_fallback(prog("winget", ["install", "Roblox.Roblox"])) == ("", None)


def test_fallback_turns_an_unknown_app_into_a_download_step(monkeypatch):
    _miss(monkeypatch)
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    app, alt = agent._winget_fallback(prog("winget", ["install", "Riff.Riff"]))
    assert app == "Riff" and alt["tool"] == "run_terminal" and alt["args"]["timeout"] == 600
    cmd = alt["args"]["command"]
    assert RIFF_URL in cmd and "Invoke-WebRequest" in cmd and "Downloads" in cmd
    assert terminal.classify(cmd) == "ask" and agent._terminal_precheck(alt) is None


def test_fallback_says_so_when_no_installer_is_found(monkeypatch):
    _miss(monkeypatch, info=None)
    assert agent._winget_fallback(prog("winget", ["install", "Riff.Riff"])) == ("Riff", None)


def test_fallback_covers_the_plain_terminal_line_the_model_writes(monkeypatch):
    """The user's screenshot: `winget install riff` as a run_terminal line (a NAME, no --id) failed after the Allow."""
    _miss(monkeypatch)
    app, alt = agent._winget_fallback(step("winget install riff"))
    assert app == "riff" and alt["tool"] == "run_terminal" and RIFF_URL in alt["args"]["command"]
    assert agent._winget_fallback(step('winget install "riff"'))[0] == "riff"
    assert agent._winget_fallback(step("winget install --id Riff.Riff -e"))[0] == "Riff"


def test_fallback_leaves_other_terminal_lines_alone(monkeypatch):
    _miss(monkeypatch)
    for cmd in ("winget install riff && calc", "winget install riff; calc", "winget upgrade riff", "winget list",
                "dir C:\\", "winget install riff --silent | more"):
        assert agent._winget_fallback(step(cmd)) == ("", None), cmd


def test_fallback_goes_on_for_a_terminal_name_winget_knows_or_cannot_say(monkeypatch):
    for answer in (True, None):
        monkeypatch.setattr(terminal, "winget_has_name", lambda q, timeout=25.0, a=answer: a)
        assert agent._winget_fallback(step("winget install roblox")) == ("", None)


def test_fallback_goes_on_as_before_when_something_breaks(monkeypatch):
    from engine.actions import installer_fallback
    monkeypatch.setattr(terminal, "winget_has_package", lambda pkg, timeout=25.0: False)

    def boom(*a, **k):
        raise RuntimeError("offline")
    monkeypatch.setattr(installer_fallback, "find_installer", boom)
    assert agent._winget_fallback(prog("winget", ["install", "Riff.Riff"])) == ("", None)


def _fake_llm(monkeypatch, plan):
    import json
    from types import SimpleNamespace
    msg = SimpleNamespace(content=json.dumps(plan))
    client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(
        create=lambda **k: SimpleNamespace(choices=[SimpleNamespace(message=msg)]))))
    monkeypatch.setattr(agent, "_llm", lambda: (client, "model"))
    monkeypatch.setattr(terminal, "enabled", lambda: True)
    monkeypatch.setattr("engine.brain.knowledge.try_knowledge_shortcut", lambda c: None)


INSTALL_RIFF = {"intent": "action", "done": True, "reply": "Installing Riff.",
                "actions": [{"tool": "run_program", "args": {"program": "winget", "args": ["install", "Riff.Riff"]}}]}


def test_the_agent_asks_about_the_download_not_about_the_install(events, chat_and_voice, monkeypatch):
    _miss(monkeypatch)
    _fake_llm(monkeypatch, INSTALL_RIFF)
    reply, route = agent.route_and_run("install riff", None, force=True)
    assert (reply, route) == ("", "handled")                              # silent: the card asks
    pending = permissions.pending_approval()
    assert pending and RIFF_URL in pending["command"] and "winget install" not in pending["command"]
    assert chat_and_voice == []


def test_the_agent_says_so_and_asks_nothing_when_there_is_no_installer(events, chat_and_voice, monkeypatch):
    _miss(monkeypatch, info=None)
    _fake_llm(monkeypatch, INSTALL_RIFF)
    ran = []
    monkeypatch.setattr(agent, "_execute_step", lambda s: ran.append(s))
    reply, route = agent.route_and_run("install riff", None, force=True)
    assert route == "handled" and reply.startswith("winget doesn't have Riff") and "Installing" not in reply
    assert ran == []                                                       # nothing was run
    assert chat_and_voice == []


def test_the_agent_still_asks_about_a_normal_winget_install(events, chat_and_voice, monkeypatch):
    monkeypatch.setattr(terminal, "winget_has_package", lambda pkg, timeout=25.0: True)
    plan = {**INSTALL_RIFF, "actions": [{"tool": "run_program", "args": {"program": "winget", "args": ["install", "Roblox.Roblox"]}}]}
    _fake_llm(monkeypatch, plan)
    reply, route = agent.route_and_run("install roblox", None, force=True)
    assert (reply, route) == ("", "handled")
    assert "winget install --id Roblox.Roblox" in permissions.pending_approval()["command"]
