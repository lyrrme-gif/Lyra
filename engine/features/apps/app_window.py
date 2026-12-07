"""Lyra - bring back an app that is already running but has no visible window.

Apps like Discord, Steam or Slack are "closed to the tray": the process keeps running and its main window is
hidden + minimized (Discord parks it at -25600,-25600). Starting the app again does NOT bring that window back
(the launcher hands off to the running copy, which stays hidden), so "open discord" looked like a success while
nothing appeared (found 2026-12-01). Here we find that hidden window and restore it ourselves.

Only used when the app is running and NONE of its windows is visible: an app that already has a window on
screen is launched the normal way (a second browser window, a single-instance app focusing itself, ...).
"""

from __future__ import annotations

import ctypes
import logging
import os
import sys
import time
from ctypes import wintypes
from dataclasses import dataclass

log = logging.getLogger(__name__)
_WIN = sys.platform == "win32"

# Helper / message-only windows that every Electron / Windows process owns (never the app's main window).
_IGNORE_CLASSES = frozenset({
    "IME", "MSCTFIME UI", "OleDdeWndClass", "Base_PowerMessageWindow", "Electron_NotifyIconHostWindow",
    "DiscordDesktopOverlayInputTrap", "tooltips_class32", "CicMarshalWnd", "GDI+ Hook Window Class",
})
# Squirrel / launcher stubs: their process name says nothing about which app is running.
_GENERIC_STEMS = frozenset({"update", "launcher", "setup", "start", "run", "app", "cmd", "powershell"})
_WS_EX_TOOLWINDOW = 0x00000080
_MIN_W, _MIN_H = 100, 60


@dataclass(frozen=True)
class Win:
    hwnd: int
    pid: int
    title: str
    cls: str
    visible: bool
    iconic: bool
    w: int
    h: int
    owned: bool = False        # has an owner window (a dialog / popup, not a main window)
    tool: bool = False         # WS_EX_TOOLWINDOW


def _candidates(wins: list[Win]) -> list[Win]:
    """Windows that could be an app's main window (titled, not a helper class, not a tool / owned window, not a tiny stub)."""
    out = []
    for w in wins:
        if not w.title.strip() or w.cls in _IGNORE_CLASSES or w.owned or w.tool:
            continue
        if not w.iconic and (w.w < _MIN_W or w.h < _MIN_H):    # a 1x1 trap window; a minimized window reports a bogus rect, so no size test for it
            continue
        out.append(w)
    return out


def pick_hidden_window(wins: list[Win]) -> Win | None:
    """The window to bring back, or None. None when there is no candidate, or when any candidate is already visible
    (the app is on screen: the normal launch decides what to do). Of several hidden ones the biggest wins; minimized ones last."""
    cand = _candidates(wins)
    if not cand or any(w.visible for w in cand):
        return None
    cand.sort(key=lambda w: (w.iconic, -(w.w * w.h)))
    # ^ a hidden, NOT minimized window has a real size and is preferred; among minimized ones (bogus sizes) the order is stable
    return cand[0]


# ── Windows plumbing ──────────────────────────────────────────────────────────

def _target_exe(target: str) -> str:
    """The .exe behind a Start-menu .lnk (or the path itself); '' when it cannot be resolved."""
    path = os.path.expandvars(os.path.expanduser(target or ""))
    if path.lower().endswith(".lnk"):
        try:
            import win32com.client  # type: ignore
            return str(win32com.client.Dispatch("WScript.Shell").CreateShortcut(path).TargetPath or "")
        except Exception:
            return ""
    return path


def _stems(name: str, target: str) -> set[str]:
    """Lower-case process names (without .exe) that could belong to this app."""
    stems = set()
    exe = _target_exe(target)
    if exe:
        stems.add(os.path.splitext(os.path.basename(exe))[0].lower())
    stems.add((name or "").strip().lower().replace(" ", ""))
    stems.add((name or "").strip().lower())
    return {s for s in stems if s and s not in _GENERIC_STEMS}


def _running_pids(stems: set[str]) -> set[int]:
    import psutil
    pids = set()
    for p in psutil.process_iter(["pid", "name"]):
        n = (p.info.get("name") or "").lower()
        if n.endswith(".exe"):
            n = n[:-4]
        if n in stems:
            pids.add(int(p.info["pid"]))
    return pids


def _enum_windows(pids: set[int]) -> list[Win]:
    u32 = ctypes.windll.user32
    u32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    u32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    u32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    u32.IsWindowVisible.argtypes = u32.IsIconic.argtypes = [wintypes.HWND]
    u32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    u32.GetWindow.argtypes = [wintypes.HWND, ctypes.c_uint]
    u32.GetWindow.restype = wintypes.HWND
    u32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    out: list[Win] = []
    proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lp):
        pid = wintypes.DWORD()
        u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids:
            title, cls, rect = ctypes.create_unicode_buffer(256), ctypes.create_unicode_buffer(256), wintypes.RECT()
            u32.GetWindowTextW(hwnd, title, 256)
            u32.GetClassNameW(hwnd, cls, 256)
            u32.GetWindowRect(hwnd, ctypes.byref(rect))
            out.append(Win(
                hwnd=int(hwnd), pid=int(pid.value), title=title.value, cls=cls.value,
                visible=bool(u32.IsWindowVisible(hwnd)), iconic=bool(u32.IsIconic(hwnd)),
                w=rect.right - rect.left, h=rect.bottom - rect.top,
                owned=bool(u32.GetWindow(hwnd, 4)),                        # GW_OWNER
                tool=bool(u32.GetWindowLongW(hwnd, -20) & _WS_EX_TOOLWINDOW),   # GWL_EXSTYLE
            ))
        return True

    u32.EnumWindows(proc(cb), 0)
    return out


_WM_TRAY = 0x8001                  # WM_APP + 1: the callback message of an Electron tray icon (NotifyIconHost)
_WM_LBUTTONDOWN, _WM_LBUTTONUP = 0x0201, 0x0202


def _tray_click(hwnd: int) -> bool:
    """Click the app's tray icon FOR the user (claude 2026-12-01, DISCORD-GHOST-WINDOW).

    A window un-hidden from outside with ShowWindow is only DRAWN: Electron still believes it is hidden, so it has no
    taskbar button and does not take clicks (a "ghost", user screenshot 2026-12-01). The tray icon's own click makes the
    app show its window itself. Electron apps (Discord, ...) own an `Electron_NotifyIconHostWindow`; the icon id inside
    the message is not known (Discord's was 3), so ids 1..8 are tried one by one until the window is visible.
    False = no tray host (not an Electron app) or nothing showed up: the caller falls back to ShowWindow."""
    u32 = ctypes.windll.user32
    u32.IsWindowVisible.argtypes = [wintypes.HWND]
    u32.PostMessageW.argtypes = [wintypes.HWND, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM]
    pid = wintypes.DWORD()
    u32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    hosts = [w.hwnd for w in _enum_windows({int(pid.value)}) if w.cls == "Electron_NotifyIconHostWindow"]
    if not hosts:
        return False
    for uid in range(1, 9):
        for host in hosts:
            u32.PostMessageW(host, _WM_TRAY, uid, _WM_LBUTTONDOWN)
            u32.PostMessageW(host, _WM_TRAY, uid, _WM_LBUTTONUP)
        deadline = time.monotonic() + 0.6
        while time.monotonic() < deadline:
            if u32.IsWindowVisible(hwnd):
                return True
            time.sleep(0.05)
    return False


def _show(hwnd: int) -> bool:
    """Restore + focus the window; True once it is visible and not minimized."""
    u32 = ctypes.windll.user32
    u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    u32.IsWindowVisible.argtypes = u32.IsIconic.argtypes = [wintypes.HWND]
    try:
        _tray_click(hwnd)                        # Electron apps: let the app show its own window (no ghost)
    except Exception as e:
        log.debug("tray click failed: %s", e)
    u32.ShowWindow(hwnd, 9)                      # SW_RESTORE (a minimized window; for a non-Electron tray app also the un-hide)
    try:
        from engine.computer.keyboard import focus_window
        focus_window(hwnd)
    except Exception as e:
        log.debug("focus after restore failed: %s", e)
    deadline = time.monotonic() + 1.5
    while time.monotonic() < deadline:
        if u32.IsWindowVisible(hwnd) and not u32.IsIconic(hwnd):
            return True
        time.sleep(0.05)
    return bool(u32.IsWindowVisible(hwnd) and not u32.IsIconic(hwnd))


def surface_running_app(name: str, target: str) -> bool:
    """If the app runs with only hidden windows (closed to the tray), bring its window back. True = a window is on screen now.
    False = nothing to do (not running / already has a visible window / no usable window): the caller launches as usual."""
    if not _WIN:
        return False
    try:
        stems = _stems(name, target)
        pids = _running_pids(stems) if stems else set()
        if not pids:
            return False
        win = pick_hidden_window(_enum_windows(pids))
        if win is None:
            return False
        ok = _show(win.hwnd)
        log.info("app_window: restored hidden window of %r (%s, hwnd %s): %s", name, win.title, win.hwnd, "ok" if ok else "FAILED")
        return ok
    except Exception as e:
        log.warning("app_window.surface_running_app(%r) failed: %s", name, e)
        return False
