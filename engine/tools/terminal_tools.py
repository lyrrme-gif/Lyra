"""Registers the terminal tool (`run_terminal`) for the agent. The policy and the runner are in actions/terminal.py.

Off unless Settings -> Features -> "Terminal access" is on, and always confirmed first (permissions.py lists
`run_terminal` in _ALWAYS_CONFIRM; agent.py shows the exact command in the question).
"""
from engine.tools.base import ToolDefinition, ToolParameter, ToolCategory, ToolResult
from engine.tools.registry import register_tool


def _truthy(v) -> bool:
    return v is True or str(v).strip().lower() in ("true", "yes", "1")


def _run_terminal(command, timeout=None, background=False, cwd=""):
    from engine.actions import terminal
    ok, msg, res = terminal.execute(str(command or ""), timeout=timeout, background=_truthy(background), cwd=cwd or None)
    return ToolResult(ok, msg, data=res or None, verified=None)


register_tool(ToolDefinition(
    "run_terminal", "Run Terminal Command",
    "Run a PowerShell command (winget install, download, delete/move files, other PC tasks). Read-only commands "
    "(disk space, installed apps, system info) run at once; anything that changes something asks the user first. "
    "Use other tools when they fit; for apps prefer winget (search first if unsure of the id); for a long install set background=true.",
    ToolCategory.SYSTEM,
    [ToolParameter("command", "string", "PowerShell command, e.g. winget install <app>"),
     ToolParameter("timeout", "number", "Seconds before it is stopped (max 900)", False, 120),
     ToolParameter("background", "boolean", "true for long installs/downloads", False, False),
     ToolParameter("cwd", "string", "Folder to run in", False, "")],
    "CONFIRM", _run_terminal))


def _run_program(program, args=None, timeout=None, background=False):
    from engine.actions import terminal
    ok, msg, res = terminal.execute_program(program, args, timeout=timeout, background=_truthy(background))
    return ToolResult(ok, msg, data=res or None, verified=None)


register_tool(ToolDefinition(
    "run_program", "Run Program (no shell)",
    "Run winget directly with an argument list, no PowerShell: args ['list'] / ['search','vscode'] / ['show','Id'] run at once; "
    "['install','Publisher.App'] / ['uninstall','Publisher.App'] / ['upgrade','Publisher.App'] ask the user first. "
    "Prefer this over run_terminal for installing, removing or updating apps; for a long install set background=true.",
    ToolCategory.SYSTEM,
    [ToolParameter("program", "string", "Program to run; only 'winget' is allowed"),
     ToolParameter("args", "array", "Arguments as a list of strings, e.g. [\"install\", \"Roblox.Roblox\"]"),
     ToolParameter("timeout", "number", "Seconds before it is stopped (max 900)", False, 120),
     ToolParameter("background", "boolean", "true for long installs", False, False)],
    "CONFIRM", _run_program))
