"""Lyra - find the games installed on this PC (Settings -> Features -> Game mode -> "Scan for games").

Reads only what the game stores already put on disk, nothing is started or changed:
    Steam            every library folder (libraryfolders.vdf) and its appmanifest_*.acf files
    Epic Games       %ProgramData%\\Epic\\EpicGamesLauncher\\Data\\Manifests\\*.item
    GOG Galaxy       HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games
    Ubisoft Connect  HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs
    Riot / Xbox / EA / "Games" folders on any drive: every sub-folder is looked at as a game folder

For each game folder the program that really runs is picked: Unreal games use "<Name>-Win64-Shipping.exe", everything
else the biggest .exe that is not an installer, redistributable, crash reporter or launcher helper. The result is a
list of {"name", "exe", "source"}; merge() adds the new exe names to the game list in Settings (nothing is removed).

Pure file reading: every function takes the folders to look at, so the tests build a fake library in a temp folder.
Windows is where this matters; on other systems the registry sources are simply skipped.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

# .exe names that are never the game itself (lower-case fragments of the file name).
_JUNK = ("unins", "uninstall", "setup", "install", "redist", "vcredist", "vc_redist", "dxsetup", "dotnet", "directx",
         "crashhandler", "crashreport", "crashpad", "crashsender", "unitycrash", "cefprocess", "helper", "updater",
         "launcher", "easyanticheat", "battleye", "beclient", "benchmark", "touchup", "prereq")
_SKIP_APPS = ("steamworks common redistributables", "steam linux runtime", "proton", "wallpaper engine", "steamvr")
_MAX_DEPTH = 3
_MAX_ENTRIES = 3000          # per game folder: never walk a huge tree


def _exes(folder: Path) -> list[tuple[int, str]]:
    """(size, file name) of every candidate .exe in the folder, looking up to _MAX_DEPTH levels down."""
    found: list[tuple[int, str]] = []
    seen = 0
    stack = [(folder, 0)]
    while stack:
        d, depth = stack.pop()
        try:
            with os.scandir(d) as it:
                for e in it:
                    seen += 1
                    if seen > _MAX_ENTRIES:
                        return found
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if depth < _MAX_DEPTH:
                                stack.append((Path(e.path), depth + 1))
                        elif e.name.lower().endswith(".exe"):
                            low = e.name.lower()
                            if not any(j in low for j in _JUNK):
                                found.append((e.stat().st_size, low))
                    except OSError:
                        continue
        except OSError:
            continue
    return found


def best_exes(folder: Path) -> list[str]:
    """The program(s) of the game in this folder (lower-case file names), best first. [] when there is none."""
    exes = _exes(folder)
    if not exes:
        return []
    shipping = sorted((e for e in exes if e[1].endswith("-shipping.exe")), reverse=True)
    if shipping:
        return [shipping[0][1]]                                   # an Unreal game: the one -Win64-Shipping.exe
    return [max(exes)[1]]


# ── the stores ───────────────────────────────────────────────────────────────────────────────

def _acf_value(text: str, key: str) -> str:
    m = re.search(r'"%s"\s+"([^"]*)"' % re.escape(key), text, re.I)
    return m.group(1) if m else ""


def steam_libraries(steam_dir: Path) -> list[Path]:
    """<steam>\\steamapps plus every extra library folder listed in libraryfolders.vdf."""
    libs = [steam_dir / "steamapps"]
    try:
        text = (steam_dir / "steamapps" / "libraryfolders.vdf").read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'"path"\s+"([^"]+)"', text):
            libs.append(Path(m.group(1).replace("\\\\", "\\")) / "steamapps")
    except OSError:
        pass
    out: list[Path] = []
    for p in libs:
        if p not in out and p.is_dir():
            out.append(p)
    return out


def scan_steam(steam_dir: Path) -> list[dict]:
    games: list[dict] = []
    for lib in steam_libraries(steam_dir):
        for acf in sorted(lib.glob("appmanifest_*.acf")):
            try:
                text = acf.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            name, inst = _acf_value(text, "name"), _acf_value(text, "installdir")
            if not name or not inst or any(s in name.lower() for s in _SKIP_APPS):
                continue
            for exe in best_exes(lib / "common" / inst):
                games.append({"name": name, "exe": exe, "source": "Steam"})
    return games


def scan_epic(manifest_dir: Path) -> list[dict]:
    games: list[dict] = []
    for item in sorted(manifest_dir.glob("*.item")):
        try:
            d = json.loads(item.read_text(encoding="utf-8", errors="ignore"))
            loc, name = d.get("InstallLocation") or "", d.get("DisplayName") or ""
        except (OSError, ValueError):
            continue
        if not loc or not name or not Path(loc).is_dir():
            continue
        for exe in best_exes(Path(loc)):
            games.append({"name": name, "exe": exe, "source": "Epic"})
    return games


def scan_folders(roots: list[Path], source: str) -> list[dict]:
    """Every sub-folder of each root is a game folder (C:\\Games\\X, C:\\XboxGames\\X, C:\\Riot Games\\X ...)."""
    games: list[dict] = []
    for root in roots:
        try:
            subs = sorted(p for p in root.iterdir() if p.is_dir())
        except OSError:
            continue
        for sub in subs:
            for exe in best_exes(sub):
                games.append({"name": sub.name, "exe": exe, "source": source})
    return games


def _registry_games() -> list[dict]:
    """GOG and Ubisoft Connect keep their install folders in the registry (Windows only)."""
    if sys.platform != "win32":
        return []
    try:
        import winreg
    except ImportError:
        return []
    games: list[dict] = []

    def _each(base: str, fields: tuple[str, ...]):
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, base) as k:
                i = 0
                while True:
                    try:
                        sub = winreg.EnumKey(k, i)
                    except OSError:
                        return
                    i += 1
                    try:
                        with winreg.OpenKey(k, sub) as sk:
                            yield sub, {f: winreg.QueryValueEx(sk, f)[0] for f in fields if _has(sk, f)}
                    except OSError:
                        continue
        except OSError:
            return

    def _has(key, name) -> bool:
        try:
            winreg.QueryValueEx(key, name)
            return True
        except OSError:
            return False

    for _sub, v in _each(r"SOFTWARE\WOW6432Node\GOG.com\Games", ("gameName", "path", "exe")):
        folder = Path(str(v.get("path") or ""))
        if folder.is_dir():
            exe = os.path.basename(str(v.get("exe") or "")).lower()
            for e in ([exe] if exe.endswith(".exe") and not any(j in exe for j in _JUNK) else best_exes(folder)):
                games.append({"name": str(v.get("gameName") or folder.name), "exe": e, "source": "GOG"})
    for sub, v in _each(r"SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs", ("InstallDir",)):
        folder = Path(str(v.get("InstallDir") or ""))
        if folder.is_dir():
            for e in best_exes(folder):
                games.append({"name": folder.name, "exe": e, "source": "Ubisoft"})
    return games


def _drives() -> list[Path]:
    if sys.platform != "win32":
        return []
    return [Path(f"{c}:\\") for c in "CDEFGHIJKL" if Path(f"{c}:\\").exists()]


def _steam_dir() -> Path | None:
    if sys.platform == "win32":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as k:
                p = Path(str(winreg.QueryValueEx(k, "SteamPath")[0]))
                if p.is_dir():
                    return p
        except OSError:
            pass
    for guess in (os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), os.environ.get("ProgramFiles", r"C:\Program Files")):
        p = Path(guess) / "Steam"
        if p.is_dir():
            return p
    return None


def scan() -> list[dict]:
    """All games found on this PC: [{"name", "exe", "source"}], one entry per exe, sorted by name."""
    games: list[dict] = []
    steam = _steam_dir()
    if steam:
        games += scan_steam(steam)
    epic = Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Epic" / "EpicGamesLauncher" / "Data" / "Manifests"
    if epic.is_dir():
        games += scan_epic(epic)
    games += _registry_games()
    for drive in _drives():
        games += scan_folders([drive / "Riot Games"], "Riot")
        games += scan_folders([drive / "XboxGames"], "Xbox")
        games += scan_folders([drive / "Program Files" / "EA Games", drive / "Program Files (x86)" / "Origin Games"], "EA")
        games += scan_folders([drive / "Games"], "Games folder")
    return dedupe(games)


def dedupe(games: list[dict]) -> list[dict]:
    """One entry per exe (the first source that reported it), sorted by game name."""
    seen: set[str] = set()
    out: list[dict] = []
    for g in games:
        if g["exe"] in seen:
            continue
        seen.add(g["exe"])
        out.append(g)
    return sorted(out, key=lambda g: (g["name"].lower(), g["exe"]))


def _stem(name: str) -> str:
    n = name.strip().lower()
    return n[:-4] if n.endswith(".exe") else n


def merge(current: str, games: list[dict]) -> tuple[str, list[dict]]:
    """Add the found games to the game list text from Settings ("cs2.exe, valorant-win64-shipping").
    Returns (new text, the games that were really new). Nothing already in the list is changed or removed."""
    parts = [p.strip() for p in re.split(r"[,;\n]", current or "") if p.strip()]
    have = {_stem(p) for p in parts}
    added: list[dict] = []
    for g in games:
        if _stem(g["exe"]) in have:
            continue
        have.add(_stem(g["exe"]))
        parts.append(g["exe"])
        added.append(g)
    return ", ".join(parts), added
