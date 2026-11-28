"""Lyra - terminal access: run a PowerShell command when you ask ("delete that folder", "download Roblox").

This module is the policy + the runner. The agent tool that exposes it is `engine/tools/terminal_tools.py`.

Safety rules, all enforced here and not only in a prompt:
  * OFF by default. It runs only when Settings -> Features -> "Terminal access" (pref `terminal_enabled`) is on.
  * Every command is confirmed first through permissions.PermissionManager (id `run_terminal`, listed in
    `_ALWAYS_CONFIRM`), and the confirmation shows the exact command. The confirmation is not in this file.
  * `blocked_reason()` refuses, even after a "yes": wiping or formatting disks, deleting a drive root / Windows /
    Program Files / the whole user folder, switching off Defender or the firewall, adding admin users,
    "download and run" one-liners (`iwr ... | iex`) and encoded commands.
  * Output is capped, a foreground command is stopped after a timeout (its whole process tree), a background
    command writes to a log file in the data folder (terminal_logs/).
  * stdin is closed (a command that waits for a key press fails instead of hanging), no console window flashes.
  * Every run (and every refusal) is written to the activity log (command text + short result only).
"""
from __future__ import annotations

import ntpath
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid

PREF_KEY = "terminal_enabled"
DEFAULT_TIMEOUT_S = 120
MAX_TIMEOUT_S = 900
MAX_COMMAND_CHARS = 2000
MAX_OUTPUT_CHARS = 6000        # kept in ToolResult.data
SPEAK_OUTPUT_CHARS = 300       # what goes into the short reply (the reply is read out loud)

_IS_WIN = sys.platform == "win32"
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_DETACHED = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


# -- switch -----------------------------------------------------------------------------------------------------

def enabled() -> bool:
    """True only when the user switched Terminal access on. Any error means off."""
    try:
        from engine.core import settings_store
        return settings_store.get(PREF_KEY) is True
    except Exception:
        return False


OFF_MESSAGE = "Terminal access is off. You can turn it on in Settings, under Features."

INSTALL_DIR_KEY = "terminal_install_dir"       # Settings -> Features -> Terminal access -> Install folder ("" = the program's own default)
SETUP_WINDOW_KEY = "terminal_setup_window"     # Settings -> Features -> Terminal access -> Run the setup (installs use --interactive, not --silent)


def _install_options() -> tuple[str, bool]:
    """(custom install folder or "", show the installer's setup window?) from Settings. Any error = no folder, silent."""
    try:
        from engine.core import settings_store
        folder = settings_store.get(INSTALL_DIR_KEY)
        window = settings_store.get(SETUP_WINDOW_KEY)
        return (folder.strip() if isinstance(folder, str) else ""), window is True
    except Exception:
        return "", False


def install_dir_problem(folder: str) -> str:
    """"" when `folder` is fine as the parent of an install folder, else why not. Checked again before every install,
    whatever the Settings page let through."""
    f = (folder or "").strip()
    if not re.match(r"^[A-Za-z]:[\\/]", f):
        return "the install folder must be a full path on a drive, like D:\\Apps"
    if len(f) > 200 or re.search(r"[<>|?*\"\x00-\x1f]", f):
        return "the install folder has characters that are not allowed"
    if any(part == ".." for part in re.split(r"[\\/]+", f)):
        return "the install folder may not contain .."
    norm = ntpath.normcase(ntpath.normpath(f)).rstrip("\\") + "\\"
    for var in ("WINDIR", "SystemRoot"):
        win = os.environ.get(var)
        if win:
            w = ntpath.normcase(ntpath.normpath(win)).rstrip("\\") + "\\"
            if norm.startswith(w):
                return "the install folder may not be inside the Windows folder"
    return ""


# -- what is never allowed ---------------------------------------------------------------------------------------

_BLOCKED = [
    (r"\bformat(?:\.com)?\s+[a-z]:", "formatting a drive"),
    (r"\bformat-volume\b", "formatting a drive"),
    (r"\b(?:diskpart|clear-disk|initialize-disk|remove-partition|mbr2gpt|bcdedit)\b", "changing disks or the boot setup"),
    (r"\bcipher\s+/w", "wiping free disk space"),
    (r"\b(?:vssadmin|wbadmin)\s+delete\b", "deleting backups or restore points"),
    (r"\bset-mppreference\b[^\n]*\bdisable", "switching off Windows Defender"),
    (r"\badd-mppreference\b[^\n]*\bexclusion", "adding a Defender exclusion"),
    (r"\bnetsh\s+advfirewall\s+set\s+\w+\s+state\s+off", "switching off the firewall"),
    (r"\bset-netfirewallprofile\b[^\n]*-enabled\s+(?:false|0)", "switching off the firewall"),
    (r"\breg(?:\.exe)?\s+delete\s+hk(?:lm|cr|u)\b", "deleting registry keys"),
    (r"\bnet\s+user\b[^\n]*/add\b", "adding a user account"),
    (r"\bnet\s+localgroup\s+administrators\b", "changing administrators"),
    (r"(?:-enc\b|-encodedcommand\b)", "an encoded (hidden) command"),
    (r"\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)\b[^\n|]*\|\s*(?:iex|invoke-expression)\b",
     "downloading and running code in one step"),
    (r"\b(?:iex|invoke-expression)\b[^\n]*\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring|webclient)\b",
     "downloading and running code in one step"),
]
_BLOCKED_RX = [(re.compile(p, re.I), why) for p, why in _BLOCKED]

_DELETE_WORDS = {"remove-item", "ri", "rm", "del", "erase", "rd", "rmdir"}
_TOKEN = re.compile(r"\"[^\"]*\"|'[^']*'|[^\s;|&]+")


def _env(name: str) -> str:
    return os.environ.get(name) or os.environ.get(name.upper()) or ""


def _expand(tok: str) -> str:
    t = tok.strip().strip("\"'").strip(",)(")
    if t == "~" or t.startswith("~\\") or t.startswith("~/"):
        t = os.path.expanduser("~") + t[1:]
    t = re.sub(r"\$env:(\w+)", lambda m: _env(m.group(1)) or m.group(0), t, flags=re.I)
    t = re.sub(r"%(\w+)%", lambda m: _env(m.group(1)) or m.group(0), t)
    t = t.replace("/", "\\").rstrip("\\")
    if t.endswith("\\*"):
        t = t[:-2].rstrip("\\")
    return os.path.normcase(t).rstrip("\\")


def _protected_roots() -> set[str]:
    home = os.path.expanduser("~")
    roots = {_env("WINDIR"), _env("SYSTEMROOT"), _env("PROGRAMFILES"), _env("PROGRAMFILES(X86)"), _env("PROGRAMDATA"),
             _env("USERPROFILE"), home, os.path.join(home, "AppData"), (_env("SYSTEMDRIVE") or "C:") + "\\Users"}
    return {os.path.normcase(r).rstrip("\\") for r in roots if r}


def _is_protected(tok: str) -> bool:
    p = _expand(tok)
    if not p or "$" in p or "%" in p:
        return False
    if re.fullmatch(r"[a-z]:", p):
        return True                                   # a whole drive
    if p in _protected_roots():
        return True
    win = os.path.normcase(_env("WINDIR") or _env("SYSTEMROOT") or r"c:\windows").rstrip("\\")
    return p.startswith(win + "\\")                   # anything inside the Windows folder


def _tokens(cmd: str) -> list[str]:
    """Words of the command. A quoted string that holds several words (`cmd /c "rd /s /q C:\\"`) is also split, so a
    delete hidden inside quotes is still seen; the whole quoted string stays a token too (paths with spaces)."""
    out: list[str] = []
    for t in _TOKEN.findall(cmd):
        out.append(t)
        inner = t.strip("\"'")
        if t[:1] in ("\"", "'") and re.search(r"\s", inner):
            out.extend(_TOKEN.findall(inner))
    return out


def blocked_reason(command: str) -> str | None:
    """Why this command is never run (even after a yes), or None when it may be offered for confirmation."""
    cmd = (command or "").strip()
    if not cmd:
        return "there is no command"
    if len(cmd) > MAX_COMMAND_CHARS:
        return "the command is too long to check safely"
    for rx, why in _BLOCKED_RX:
        if rx.search(cmd):
            return why
    tokens = _tokens(cmd)
    if any(t.strip("\"'").lower() in _DELETE_WORDS for t in tokens):
        for t in tokens:
            if t.strip("\"'").lower() in _DELETE_WORDS or t.startswith(("-", "/")):
                continue
            if _is_protected(t):
                return "deleting a drive, a system folder or your whole user folder"
    return None


# -- permission levels ---------------------------------------------------------------------------------------------
#   "blocked" (level 3): never runs, even after a yes (blocked_reason above).
#   "read"    (level 1): only looks (storage, installed apps, system info): runs WITHOUT a question.
#   "ask"     (level 2): everything else: the exact command is shown and needs a yes first.
# "read" is deliberately narrow: ONE statement, an allowlisted command, plain words only. Whatever is not clearly
# read-only falls back to "ask", so a mistake here can only cost an extra question, never a silent change.

_READ_CMDLETS = {
    "get-psdrive", "get-volume", "get-disk", "get-physicaldisk", "get-partition", "get-computerinfo",
    "get-ciminstance", "get-process", "get-service", "get-hotfix", "get-date", "get-appxpackage", "get-package",
    "get-netadapter",
}
_READ_PIPE = {"select-object", "sort-object", "format-table", "format-list", "measure-object"}
_READ_WINGET = {"list", "search", "show"}
_READ_NO_ARGS = {"systeminfo", "hostname", "whoami"}                   # `systeminfo /s host` reaches other PCs: no arguments
_READ_BAD_PARAMS = ("-computername", "-cimsession", "-credential", "-session")
_READ_FORBIDDEN = re.compile(r"[;&<>`${}()@\r\n]")                    # chaining, redirects, variables, script blocks, sub-expressions
_READ_TOKEN = re.compile(r"\"[^\"]*\"|'[^']*'|[A-Za-z0-9_.,:\\*/+#=-]+")


def _read_tokens(segment: str) -> list[str] | None:
    """The words of one statement when every word is plain, else None."""
    rest, out = segment.strip(), []
    while rest:
        m = _READ_TOKEN.match(rest)
        if not m or (m.end() < len(rest) and not rest[m.end()].isspace()):
            return None
        out.append(m.group(0))
        rest = rest[m.end():].lstrip()
    return out or None


def _is_read_only(command: str) -> bool:
    cmd = (command or "").strip()
    if not cmd or len(cmd) > MAX_COMMAND_CHARS or _READ_FORBIDDEN.search(cmd):
        return False
    segments = cmd.split("|")
    for i, seg in enumerate(segments):
        toks = _read_tokens(seg)
        if not toks:
            return False
        head, args = toks[0].lower(), [t.lower() for t in toks[1:]]
        if any(a.startswith(_READ_BAD_PARAMS) for a in args):
            return False
        if i > 0:
            if head not in _READ_PIPE:
                return False
        elif head in _READ_CMDLETS:
            pass
        elif head == "winget":
            if not args or args[0] not in _READ_WINGET:
                return False
        elif head in _READ_NO_ARGS:
            if args:
                return False
        elif head == "ipconfig":
            if args not in ([], ["/all"]):
                return False
        else:
            return False
    return True


def classify(command: str) -> str:
    """The permission level of a command: "blocked", "read" or "ask" (see the block above)."""
    if blocked_reason(command):
        return "blocked"
    return "read" if _is_read_only(command) else "ask"


# -- island display -------------------------------------------------------------------------------------------------
# What the island shows while a terminal command goes through its permission decision and its run. Display only:
# any problem here is swallowed, so a broken display can never stop (or change) a command.

OFF_HINT = "Turn it on in Settings > Features"
_EVENTS = {                                  # event -> (activity phase, title)
    "waiting": ("info", "Waiting for your OK"),
    "running": ("start", "Running"),
    "done": ("success", "Done"),
    "failed": ("fail", "Failed"),
    "denied": ("fail", "Denied by you"),
    "blocked": ("fail", "Not allowed"),
    "off": ("fail", "Terminal access is off"),
}


def announce(event: str, command: str = "", detail: str = "") -> None:
    """Show one step of a terminal command on the island (`ui_events.push_activity`, kind "terminal").
    event: waiting | running | done | failed | denied | blocked | off. `detail` is the second line (the command
    itself is the second line when there is no detail, except for running/failed/blocked/off)."""
    try:
        from engine.bridge import ui_events
        phase, title = _EVENTS[event]
        cmd = " ".join((command or "").split())
        if event == "running" and cmd:
            title = f"Running: {cmd}"
        sub = detail or (cmd if event in ("waiting", "done", "denied") else "")
        ui_events.push_activity("terminal", title, phase=phase, subtitle=sub or None,
                                duration_ms=60000 if event in ("waiting", "running") else 3500)
    except Exception:
        pass


def announce_refusal(command: str) -> None:
    """The command will not run: show why (the switch is off, or the blocklist refuses it)."""
    if not enabled():
        announce("off", command, OFF_HINT)
        return
    why = blocked_reason(command)
    if why:
        announce("blocked", command, why)


# -- running ------------------------------------------------------------------------------------------------------

def _shell_args(command: str) -> list[str]:
    if _IS_WIN:
        prefix = "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; "
        return ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", prefix + command]
    pwsh = shutil.which("pwsh")
    return [pwsh, "-NoProfile", "-NonInteractive", "-Command", command] if pwsh else ["bash", "-lc", command]


def _kill_tree(proc: subprocess.Popen) -> None:
    try:
        if _IS_WIN:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=10,
                           creationflags=_NO_WINDOW)
        else:
            proc.kill()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _clean(text: str) -> str:
    return _ANSI.sub("", text or "").replace("\r\n", "\n").strip()


def _tail(text: str, limit: int) -> str:
    return text if len(text) <= limit else "..." + text[-limit:]


def _workdir(cwd: str | None) -> str | None:
    if cwd and os.path.isdir(os.path.expandvars(os.path.expanduser(cwd))):
        return os.path.expandvars(os.path.expanduser(cwd))
    return None


def _clamp_timeout(timeout) -> float:
    try:
        t = float(timeout)
    except (TypeError, ValueError):
        return float(DEFAULT_TIMEOUT_S)
    return float(DEFAULT_TIMEOUT_S) if t <= 0 else max(1.0, min(t, float(MAX_TIMEOUT_S)))


_SPINNER = re.compile(r"^[\s\\|/-]*$")                                   # winget's spinner frames: - \ | /
_PROGRESS = re.compile(r"[\u2588\u2592\u2591]|\d+(?:\.\d+)?\s*[KMG]B\s*/\s*\d|^\s*\d{1,3}\s*%\s*$")
LIVE_LINES = 12                  # lines the island card shows
LIVE_EVERY_S = 0.25              # at most ~4 updates per second


class _LiveOutput:
    """The output of a running command, line by line, for the island's live terminal card (`push_terminal_run`).
    `raw` keeps every line (it becomes the result text); `shown` is what the card gets: spinner frames are dropped and a
    progress line (bar, "1.2 MB / 5 MB", "45 %") REPLACES the previous progress line instead of piling up.
    Display only: every push is wrapped, so a broken display can never change a command or its result."""

    def __init__(self, run_id: str, command: str):
        self.run_id, self.command = run_id, command
        self.raw: list[str] = []
        self.shown: list[str] = []
        self._progress = False       # the last shown line is a progress line
        self._dirty = False          # lines arrived that were not pushed yet (throttled)
        self._last = 0.0
        self._lock = threading.Lock()

    def add(self, line: str) -> None:
        line = _ANSI.sub("", line or "").rstrip()
        with self._lock:
            self.raw.append(line)
            if not line.strip() or _SPINNER.match(line):
                return
            prog = bool(_PROGRESS.search(line))
            if prog and self._progress and self.shown:
                self.shown[-1] = line
            else:
                self.shown.append(line)
            self._progress = prog
            del self.shown[:-LIVE_LINES * 3]
            self._dirty = True
        self.flush()

    def lines(self) -> list[str]:
        with self._lock:
            return list(self.shown[-LIVE_LINES:])

    def output(self) -> str:
        with self._lock:
            return "\n".join(self.raw)

    def flush(self, force: bool = False) -> None:
        """Push the newest lines (not more often than LIVE_EVERY_S unless `force`)."""
        now = time.monotonic()
        with self._lock:
            if not force and (not self._dirty or now - self._last < LIVE_EVERY_S):
                return
            self._dirty, self._last = False, now
        self.push("running")

    def push(self, phase: str, note: str = "") -> None:
        try:
            from engine.bridge import ui_events
            ui_events.push_terminal_run(self.run_id, self.command, phase, self.lines(), note)
        except Exception:
            pass


def run(command: str, timeout: float | int | None = None, background: bool = False, cwd: str | None = None,
        argv: list[str] | None = None) -> dict:
    """Run `command` in PowerShell, or, when `argv` is given, that program directly (no shell at all: see
    `program_command`). Never call this without the switch, the blocklist and the confirmation:
    use `execute()` / `execute_program()` (they do the first two). Returns {ok, exit_code, output, timed_out,
    background, pid, log, run_id, live_lines}. A foreground run streams its output to the island while it runs
    (`_LiveOutput`); `_finish` sends the last event (done / failed)."""
    t = _clamp_timeout(timeout)
    base = {"ok": False, "exit_code": None, "output": "", "timed_out": False, "background": bool(background),
            "pid": None, "log": None, "run_id": "", "live_lines": []}
    args, wd = (list(argv) if argv else _shell_args(command)), _workdir(cwd)
    try:
        if background:
            from engine.core import paths
            folder = paths.data_path("terminal_logs")
            os.makedirs(folder, exist_ok=True)
            log_path = os.path.join(str(folder), time.strftime("%Y%m%d-%H%M%S") + ".log")
            with open(log_path, "wb") as fh:
                proc = subprocess.Popen(args, stdout=fh, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, cwd=wd,
                                        creationflags=_DETACHED | _NO_WINDOW if _IS_WIN else 0)
            return {**base, "ok": True, "pid": proc.pid, "log": log_path}
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                cwd=wd, text=True, encoding="utf-8", errors="replace",
                                creationflags=_NO_WINDOW if _IS_WIN else 0)
        live = _LiveOutput(uuid.uuid4().hex[:12], " ".join((command or "").split()))

        def _pump() -> None:                       # reads the output line by line while the command runs
            try:
                for ln in proc.stdout:
                    live.add(ln)
            except Exception:
                pass

        reader = threading.Thread(target=_pump, daemon=True)
        reader.start()
        live.flush(force=True)                     # the card opens at once, before the first line of output
        deadline, timed_out = time.monotonic() + t, False
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                timed_out = True
                break
            try:
                proc.wait(timeout=min(LIVE_EVERY_S, left))
                break
            except subprocess.TimeoutExpired:
                live.flush()                       # lines that were held back by the throttle
        if timed_out:
            _kill_tree(proc)
            try:
                proc.wait(timeout=5)
            except Exception:
                pass
        reader.join(5)
        text = _tail(_clean(live.output()), MAX_OUTPUT_CHARS)
        info = {"pid": proc.pid, "output": text, "run_id": live.run_id, "live_lines": live.lines()}
        if timed_out:
            return {**base, **info, "timed_out": True}
        return {**base, **info, "ok": proc.returncode == 0, "exit_code": proc.returncode}
    except Exception as e:  # noqa: BLE001
        if locals().get("live") is not None:       # a card was opened: close it instead of leaving it "running"
            live.push("failed", f"{type(e).__name__}: {e}")
        return {**base, "output": f"{type(e).__name__}: {e}"}


def _short(output: str) -> str:
    """The part of the output that is fine to read out loud: whole lines, at most SPEAK_OUTPUT_CHARS."""
    lines, used = [], 0
    for ln in (output or "").splitlines():
        ln = ln.strip()
        if not ln:
            continue
        if used + len(ln) > SPEAK_OUTPUT_CHARS and lines:
            lines.append("...")
            break
        lines.append(ln[:SPEAK_OUTPUT_CHARS])
        used += len(ln)
    return " ".join(lines)


def _record(command: str, reply: str) -> None:
    try:
        from engine.features import activity_log
        activity_log.record("terminal", command, reply)
    except Exception:
        pass


def execute(command: str, timeout=None, background: bool = False, cwd: str | None = None) -> tuple[bool, str, dict]:
    """The one entry point for the agent tool: switch -> blocklist -> run -> short reply.
    Returns (ok, short message to speak, full result dict). The confirmation already happened before this."""
    command = (command or "").strip()
    if not enabled():
        return False, OFF_MESSAGE, {}
    why = blocked_reason(command)
    if why:
        msg = f"I won't run that: it means {why}."
        _record(command, msg)
        return False, msg, {"blocked": why}
    if background:                                    # a foreground run shows the live card instead of a one-line toast
        announce("running", command, "Read-only, no question needed" if classify(command) == "read" else "Allowed by you")
    res = run(command, timeout=timeout, background=background, cwd=cwd)
    return _finish(command, res)


_WINGET_NOTHING_TO_DO = 2316632107   # 0x8A15002B: already installed / no newer version (not a failure)
_WINGET_DONE = {"install": "Installed", "uninstall": "Removed", "upgrade": "Updated"}


def _winget_summary(command: str, res: dict) -> str | None:
    """A short plain reply for a finished `winget install|uninstall|upgrade --id X` that worked (or had nothing to do);
    the raw output is licence text and progress bars and must not be read out. None = not such a command / it failed."""
    m = re.match(r"winget\s+(install|uninstall|upgrade)\s+--id\s+(\S+)", command or "", re.I)
    if not m:
        return None
    verb, pkg = m.group(1).lower(), m.group(2)
    if res.get("exit_code") == _WINGET_NOTHING_TO_DO and verb != "uninstall":
        return f"{pkg} is already up to date." if verb == "upgrade" else f"{pkg} is already installed, and there is no newer version."
    return f"{_WINGET_DONE[verb]} {pkg}." if res.get("ok") else None


_WINGET_NO_MATCH = 2316632084        # 0x8A150014: winget has no package with that id / name (the app is not in its catalog)
_NO_MATCH_TEXT = "no package found matching input criteria"


def winget_has_package(pkg_id: str, timeout: float = 25.0) -> bool | None:
    """Ask winget (read-only `winget show --id X -e`, no window, no card) whether it knows this package id.
    True = it does, False = winget itself says "No package found", None = could not tell (winget missing, timed out, any
    other error): the caller must then go on as before and let the real install report. Never raises."""
    try:
        if not _IS_WIN or not _PKG_ID.fullmatch(pkg_id or ""):
            return None
        exe = shutil.which("winget")
        if not exe:
            return None
        p = subprocess.run([exe, "show", "--id", pkg_id, "-e", "--accept-source-agreements"], capture_output=True,
                           text=True, encoding="utf-8", errors="replace", timeout=timeout, stdin=subprocess.DEVNULL,
                           creationflags=_NO_WINDOW)
        out = _ANSI.sub("", (p.stdout or "") + (p.stderr or "")).lower()
        if p.returncode == _WINGET_NO_MATCH or _NO_MATCH_TEXT in out:
            return False
        return True if p.returncode == 0 else None
    except Exception:
        return None


_NAME_QUERY = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._+-]{0,59}")


def winget_has_name(query: str, timeout: float = 25.0) -> bool | None:
    """Like `winget_has_package`, for a plain app NAME (`winget install riff`, no --id): read-only `winget show <name>`.
    False only when winget itself says "No package found". True = exactly one match. None = could not tell (several
    matches, winget missing, timeout, any error): the caller then goes on as before. Never raises."""
    try:
        query = (query or "").strip()
        if not _IS_WIN or not _NAME_QUERY.fullmatch(query):
            return None
        exe = shutil.which("winget")
        if not exe:
            return None
        p = subprocess.run([exe, "show", query, "--accept-source-agreements"], capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=timeout, stdin=subprocess.DEVNULL,
                           creationflags=_NO_WINDOW)
        out = _ANSI.sub("", (p.stdout or "") + (p.stderr or "")).lower()
        if p.returncode == _WINGET_NO_MATCH or _NO_MATCH_TEXT in out:
            return False
        return True if p.returncode == 0 else None
    except Exception:
        return None


# -- after an install with the setup window on: show the person where the program is ------------------------------------
# winget says "already installed" (0x8A15002B) and then nothing happens, which is useless for a launcher such as Roblox
# (the real program is only a bootstrapper). With Settings -> Terminal access -> "Run the setup" on, Lyra then opens the
# program's Start Menu shortcut, or its folder. A fresh install into a custom folder opens that folder in Explorer.

_NOT_A_LAUNCHER = ("uninstall", "remove", "readme", "help", "website", "license", "manual", "documentation")


def _app_name(pkg_id: str) -> str:
    """'Roblox.Roblox' -> 'Roblox', 'Microsoft.VisualStudioCode' -> 'VisualStudioCode' (the part after the first dot)."""
    return pkg_id.split(".", 1)[1] if "." in pkg_id else pkg_id


def _norm_name(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def _open_path(path: str) -> bool:
    """Open a file or folder the way a double click does. Never raises; False = it did not open."""
    try:
        start = getattr(os, "startfile", None)
        if start is None:
            return False
        start(path)
        return True
    except Exception:
        return False


def find_launcher(pkg_id: str) -> tuple[str, str]:
    """("file", <.lnk>) for the program's Start Menu shortcut, ("folder", <dir>) for its Start Menu folder when that holds
    no usable shortcut, else ("", ""). Matches by name only (`Roblox.Roblox` -> a shortcut or folder called Roblox...);
    uninstall / help / readme shortcuts never count."""
    want = _norm_name(_app_name(pkg_id))
    if len(want) < 3:
        return "", ""
    best: tuple[int, int, str, str] | None = None      # (score, depth, name, path): lowest wins
    folder_hit = ""

    def usable(stem: str) -> int | None:
        n = _norm_name(stem)
        if not n or any(w in stem.lower() for w in _NOT_A_LAUNCHER):
            return None
        if n == want:
            return 0
        return 1 if n.startswith(want) else None

    for var in ("APPDATA", "PROGRAMDATA"):
        base = _env(var)
        root = os.path.join(base, "Microsoft", "Windows", "Start Menu", "Programs") if base else ""
        if not root or not os.path.isdir(root):
            continue
        try:
            for name in sorted(os.listdir(root)):
                full = os.path.join(root, name)
                if os.path.isfile(full) and name.lower().endswith(".lnk"):
                    score = usable(name[:-4])
                    if score is not None and (best is None or (score, 0, name) < best[:3]):
                        best = (score, 0, name, full)
                elif os.path.isdir(full) and _norm_name(name) == want:
                    folder_hit = folder_hit or full
                    for inner in sorted(os.listdir(full)):
                        if inner.lower().endswith(".lnk"):
                            score = usable(inner[:-4])
                            if score is not None and (best is None or (score, 1, inner) < best[:3]):
                                best = (score, 1, inner, os.path.join(full, inner))
        except OSError:
            continue
    if best:
        return "file", best[3]
    return ("folder", folder_hit) if folder_hit else ("", "")


def _program_folder(pkg_id: str) -> str:
    """The program's own folder when it has an obvious one (%LOCALAPPDATA%\\<name>, Program Files\\<name>), else ""."""
    name = _app_name(pkg_id)
    for var in ("LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"):
        base = _env(var)
        if base and os.path.isdir(os.path.join(base, name)):
            return os.path.join(base, name)
    return ""


def _after_install(argv: list[str] | None, res: dict) -> str:
    """A short sentence ("I opened Roblox.") when Lyra opened the program or its folder after `winget install ... --interactive`
    finished (installed now, or already installed); "" when nothing was opened. Never raises."""
    try:
        if not argv or argv[:2] != ["winget", "install"] or "--interactive" not in argv or len(argv) < 4:
            return ""
        if res.get("background") or res.get("timed_out"):
            return ""
        already = res.get("exit_code") == _WINGET_NOTHING_TO_DO
        if not (res.get("ok") or already):
            return ""
        pkg, app = argv[3], _app_name(argv[3])
        if already:
            kind, path = find_launcher(pkg)
            if kind == "file" and _open_path(path):
                return f"I opened {app}."
            folder = path if kind == "folder" else _program_folder(pkg)
            if folder and _open_path(folder):
                return f"I opened the {app} folder."
            return ""
        if "--location" in argv:
            folder = argv[argv.index("--location") + 1]
            if os.path.isdir(folder) and _open_path(folder):
                return f"I opened its folder: {folder}."
        return ""
    except Exception:
        return ""


def _finish(command: str, res: dict, extra: str = "") -> tuple[bool, str, dict]:
    """Result dict -> (ok, short message to speak, result); logs it and shows done / failed on the island.
    `extra` = a short sentence about what Lyra opened afterwards (`_after_install`); it is added to a reply that worked."""
    wg = None if (res["background"] or res["timed_out"]) else _winget_summary(command, res)
    if wg and res.get("exit_code") == _WINGET_NOTHING_TO_DO:
        res = {**res, "ok": True}                     # nothing to do is fine, not "Failed"
        if extra:                                     # the card shows ONE line: "X is already installed. I opened it." instead of the long sentence
            wg = wg.replace(", and there is no newer version", "")
    if res["background"] and res["ok"]:
        msg = "Started it in the background. I'll leave it running."
    elif res["timed_out"]:
        msg = "That took too long, so I stopped it."
    elif res["ok"]:
        spoken = wg or _short(res["output"])
        msg = spoken or "Done."
        if extra:
            msg = f"{msg} {extra}"
    else:
        last = _short(res["output"].splitlines()[-1] if res["output"] else "")
        code = res["exit_code"]
        if code == _WINGET_NO_MATCH:                  # not a broken install: the app is simply not in winget's catalog
            msg = "winget has no package with that id."
            res = {**res, "no_winget_package": True}
        else:
            msg = "That failed" + (f" (code {code})" if code is not None else "") + (f": {last}" if last else ".")
    _record(command, msg)
    if res.get("run_id"):                             # a foreground run opened a live card: send its last state (the card replaces the one-line toast)
        try:
            from engine.bridge import ui_events
            lines = res.get("live_lines") or [ln for ln in (res.get("output") or "").splitlines() if ln.strip()][-12:]
            ui_events.push_terminal_run(res["run_id"], command, "done" if res["ok"] else "failed", lines, msg)
        except Exception:
            pass
    elif res["ok"]:                                   # no card (background run): the short toast is all the island shows
        announce("done", command)
    else:
        announce("failed", command, msg)
    return bool(res["ok"]), msg, res


# -- structured programs: exe + argument list, NO shell ------------------------------------------------------------
# `run_program(program, args)` is for the common jobs. There is no PowerShell, so no quoting, chaining or redirects can
# change what runs. Only `winget` is allowed; the arguments are checked and rebuilt by us (`program_command`).
#   winget list | search | show <words>       -> level "read" (no question)
#   winget install | uninstall | upgrade <id> -> level "ask"  (the exact argv is shown, a yes is needed)
# Anything else (another program, another subcommand, an unknown flag, odd characters) is "blocked".

PROGRAMS = ("winget",)
_WINGET_READ = {"list", "search", "show"}
_WINGET_CHANGE = {"install", "uninstall", "upgrade"}
_WINGET_READ_FLAGS = {"--id", "--name", "-e", "--exact", "-q", "--query", "--source", "-s", "--count", "-n"}
_WINGET_SOURCES = {"winget", "msstore"}
_PKG_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{1,100}")
_PLAIN_WORD = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+:-]{0,100}")


def _arg_list(args) -> list[str] | None:
    if args is None or args == "":
        return []
    if isinstance(args, str):
        args = args.split()
    if not isinstance(args, (list, tuple)) or len(args) > 20:
        return None
    out = []
    for a in args:
        if not isinstance(a, (str, int, float)) or isinstance(a, bool):
            return None
        out.append(str(a).strip())
    return out


def program_command(program, args) -> tuple[list[str] | None, str]:
    """(argv, "") for a program call that is allowed, else (None, why). The argv is built here, not copied."""
    prog = str(program or "").strip().lower()
    if prog.endswith(".exe"):
        prog = prog[:-4]
    if prog not in PROGRAMS:
        return None, f"{prog or 'that program'} is not on the list of programs Lyra may run"
    items = _arg_list(args)
    if not items or any(not a or re.search(r"[\x00-\x1f]", a) for a in items):
        return None, "the arguments are missing or not plain text"
    sub, rest = items[0].lower(), items[1:]
    if sub in _WINGET_READ:
        i = 0
        while i < len(rest):
            a = rest[i]
            if a.startswith("-"):
                if a.lower() not in _WINGET_READ_FLAGS:
                    return None, f"the option {a[:30]} is not allowed"
                if a.lower() in ("--source", "-s"):
                    if i + 1 >= len(rest) or rest[i + 1].lower() not in _WINGET_SOURCES:
                        return None, "the source must be winget or msstore"
                    i += 1
            elif not (_PLAIN_WORD.fullmatch(a) or re.fullmatch(r"[A-Za-z0-9 ._+:-]{1,100}", a)):
                return None, "the search text has odd characters"
            i += 1
        return ["winget", sub, *rest], ""
    if sub in _WINGET_CHANGE:
        rest = [a for a in rest if a.lower() not in ("-e", "--exact", "--silent", "--interactive", "-i", "-h")]
        if len(rest) == 2 and rest[0].lower() == "--id":
            rest = rest[1:]
        if len(rest) != 1 or not _PKG_ID.fullmatch(rest[0]):
            return None, f"winget {sub} needs exactly one package id (like Publisher.App)"
        folder, setup_window = _install_options() if sub == "install" else ("", False)
        # Installs show the installer's own setup window when Settings says so (a launcher such as Roblox's only
        # finishes its download when its setup runs); everything else stays silent.
        argv = ["winget", sub, "--id", rest[0], "-e", "--interactive" if setup_window else "--silent", "--accept-source-agreements"]
        if sub != "uninstall":
            argv.append("--accept-package-agreements")
        if folder:                                    # the user's install folder: <folder>\<PackageId>, never the folder itself
            why = install_dir_problem(folder)
            if why:
                return None, why
            argv += ["--location", ntpath.join(folder.rstrip("\\/"), rest[0])]
        return argv, ""
    return None, f"winget {sub[:20]} is not allowed here"


def program_display(program, args) -> str:
    """One line for the question and the island: the exact argv when it is allowed, else what was asked for."""
    argv, _ = program_command(program, args)
    if argv:
        return " ".join(f'"{a}"' if " " in a else a for a in argv)     # a path with a space is quoted so the question shows what really runs
    items = _arg_list(args) or []
    return " ".join(" ".join([str(program or "")] + items).split())


def classify_program(program, args) -> str:
    """"blocked", "read" or "ask" for a run_program call (same words as `classify`)."""
    argv, _ = program_command(program, args)
    if not argv:
        return "blocked"
    return "read" if argv[1] in _WINGET_READ else "ask"


def execute_program(program, args, timeout=None, background: bool = False) -> tuple[bool, str, dict]:
    """The entry point for the run_program tool: switch -> argument check -> run (no shell) -> short reply.
    The confirmation (level "ask") already happened before this."""
    if not enabled():
        return False, OFF_MESSAGE, {}
    argv, why = program_command(program, args)
    shown = program_display(program, args)
    if not argv:
        msg = f"I won't run that: {why}."
        _record(shown, msg)
        return False, msg, {"blocked": why}
    if background:                                    # a foreground run shows the live card instead of a one-line toast
        announce("running", shown, "Read-only, no question needed" if argv[1] in _WINGET_READ else "Allowed by you")
    if "--interactive" in argv:                       # the person has to click through the installer's setup: give it the longest time
        timeout = MAX_TIMEOUT_S
    res = run(shown, timeout=timeout, background=background, argv=argv)
    return _finish(shown, res, extra=_after_install(argv, res))
