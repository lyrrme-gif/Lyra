"""Island launch card (claude 2026-12-01, APP-LAUNCH-CARD): ONE card for everything Lyra opens, apps AND folders.

The card shows the REAL icon (title = the app / folder name, subtitle = Opening... / Opened / Couldn't open).
It is pushed as an `app_launch` activity; the island draws it (desktop/src/windows/island/launchUi.ts).
Never reports success unless the caller says so. Every function is safe to call from any thread and never raises.
"""
from __future__ import annotations

import os
import shutil
import threading
import time

_SUBTITLE = {"start": "Opening…", "success": "Opened", "fail": "Couldn't open"}
_DURATION = {"start": 6000, "success": 2200, "fail": 3000}
_SUCCESS_DELAY = 0.65          # "Opening…" lands first on the island, then the result
_icon_cache: dict[str, str | None] = {}


def display_name(name: str) -> str:
    """'visual studio code' -> 'Visual Studio Code' (already mixed-case names are left alone)."""
    raw = (name or "").strip().replace("_", " ")
    if not raw:
        return "App"
    if any(c.isupper() for c in raw):
        return raw
    return " ".join(p[:1].upper() + p[1:] for p in raw.split())


def _cached(key: str, make) -> str | None:
    if key in _icon_cache:
        return _icon_cache[key]
    try:
        icon = make()
    except Exception:  # noqa: BLE001
        icon = None
    if icon:                      # a miss is NOT cached: the next launch may work (COM, app installed later)
        _icon_cache[key] = icon
    return icon


def app_icon(name: str) -> str | None:
    """Best icon (PNG data URL) of an app by name: the installed-app index first (also Store apps), then the
    built-in launch table (notepad, calc, ...) through the executable on PATH."""
    key = "app:" + (name or "").strip().lower()
    if key == "app:":
        return None

    def make() -> str | None:
        from engine.features.apps import app_icons
        try:
            from engine.actions import apps
            icon = apps.app_icon_for_name(name)
            if icon:
                return icon
            exe = apps.LOCAL_APPS.get((name or "").strip().lower())
        except Exception:  # noqa: BLE001
            exe = None
        if isinstance(exe, (list, tuple)):
            exe = exe[0] if exe else None
        if exe:
            path = os.path.expandvars(str(exe))
            if not os.path.isfile(path):
                path = shutil.which(path) or ""
            if path and os.path.isfile(path):
                return app_icons.icon_for_target(path, "file")
        return None

    return _cached(key, make)


def folder_icon(path: str) -> str | None:
    """The icon Explorer shows for this folder / drive (a plain folder, a drive, a library folder like Downloads ...)."""
    p = os.path.normpath(os.path.expandvars(os.path.expanduser(path or "")))
    if not p:
        return None
    return _cached("dir:" + p.lower(), lambda: __import__(
        "engine.features.apps.app_icons", fromlist=["icon_for_target"]).icon_for_target(p, "file"))


def folder_name(path: str) -> str:
    p = os.path.normpath(os.path.expandvars(os.path.expanduser(path or "")))
    base = os.path.basename(p.rstrip("\\/"))
    return base or p or "Folder"          # a drive root ("C:\\") has no basename


def _push(kind_app: str, title: str, phase: str, icon_url: str | None, folder: bool = False) -> None:
    try:
        from engine.bridge import ui_bridge
        ui_bridge.push_activity("app_launch", title, phase=phase, subtitle=_SUBTITLE.get(phase, ""),
                                app=("folder" if folder else kind_app), duration_ms=_DURATION.get(phase, 2800),
                                icon_url=icon_url)
    except Exception:  # noqa: BLE001
        pass


def _show(kind_app: str, title: str, phase: str, icon_url: str | None, folder: bool) -> None:
    if phase == "success":
        def later() -> None:
            time.sleep(_SUCCESS_DELAY)
            _push(kind_app, title, "success", icon_url, folder)
        threading.Thread(target=later, daemon=True, name="lyra-launch-card").start()
    else:
        _push(kind_app, title, "start" if phase == "start" else "fail", icon_url, folder)


def show_app(name: str, phase: str, icon_url: str | None = None) -> None:
    """phase: 'start' | 'success' | 'fail'."""
    title = display_name(name)
    _show((name or "app").strip().lower() or "app", title, phase, icon_url or app_icon(name), False)


def show_folder(path: str, phase: str) -> None:
    """phase: 'start' | 'success' | 'fail'."""
    _show("folder", folder_name(path), phase, folder_icon(path), True)


def folder_opened(path: str) -> None:
    """Both phases for a folder that opens instantly (os.startfile returns at once): Opening… then Opened."""
    show_folder(path, "start")
    show_folder(path, "success")
