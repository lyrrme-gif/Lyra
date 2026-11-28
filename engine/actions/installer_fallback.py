"""Lyra - an app that winget does not have: find the project's own Windows installer and propose ONE download command.

When `winget` says "No package found" (the app is not in its catalog, e.g. a small open-source player), Lyra does not stop:
she looks for the project on GitHub and builds a single PowerShell command that downloads its installer. That command goes
through the normal terminal approval card, so the person sees the exact link before anything is downloaded.

What is enforced here in code, not in a prompt:
  * The link is never written by the language model. It comes from GitHub's own release list
    (api.github.com/repos/<owner>/<repo>/releases/latest) of a repository that the web search returned AND whose name matches
    the app.
  * Only a github.com `.../releases/download/...` link to a `.exe` or `.msi` is accepted; the file name, the link and the
    folder are all checked for characters that could change what the command does.
  * The file goes to the Downloads folder and is only SHOWN in Explorer afterwards. Lyra does not start it: the person
    double-clicks it (Windows' own SmartScreen / UAC questions still apply).
Nothing in this module runs a downloaded file, and `download_command` only builds text.
"""
from __future__ import annotations

import json
import os
import re
import urllib.request

_REPO_URL = re.compile(
    r"^https?://(?:www\.)?github\.com/([A-Za-z0-9][A-Za-z0-9-]{0,38})/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$", re.I)
_NOT_OWNERS = {"topics", "orgs", "sponsors", "marketplace", "features", "about", "login", "search", "settings", "apps",
               "collections", "trending", "explore", "pricing", "enterprise"}
_ASSET_URL = re.compile(
    r"^https://github\.com/[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}/releases/download/"
    r"[A-Za-z0-9._%+~-]{1,120}/[A-Za-z0-9._%+~-]{1,160}$")
_FILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+~-]{0,150}\.(?:exe|msi)$", re.I)
_NOT_WINDOWS_X64 = re.compile(r"(?:^|[^a-z])(?:arm64|arm|linux|mac|macos|darwin|portable|debug|symbols|uninstall|source)(?:[^a-z]|$)")
_UNSAFE_IN_FOLDER = re.compile(r"[\"'`$;&|<>%\r\n]")
_TIMEOUT_S = 12


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def repo_candidates(rows, app: str, limit: int = 3) -> list[tuple[str, str]]:
    """(owner, repo) of GitHub repositories in the web results whose name matches the app (in result order)."""
    want = _norm(app)
    out: list[tuple[str, str]] = []
    if len(want) < 3:
        return out
    for r in rows or []:
        m = _REPO_URL.match(str((r or {}).get("url") or "").strip()) if isinstance(r, dict) else None
        if not m:
            continue
        owner, repo = m.group(1), re.sub(r"\.git$", "", m.group(2), flags=re.I)
        name = _norm(repo)
        if owner.lower() in _NOT_OWNERS or len(name) < 3 or not (want in name or name in want):
            continue
        if (owner, repo) not in out:
            out.append((owner, repo))
        if len(out) >= limit:
            break
    return out


def pick_asset(assets) -> dict | None:
    """The best Windows installer among a release's assets: {"name", "url", "size"} or None. A "setup" / "install" .exe wins,
    then a Windows / x64 .exe, then an .msi, then any other .exe. Mac, Linux, ARM, portable and debug files never count."""
    best = None
    for i, a in enumerate(assets or []):
        if not isinstance(a, dict):
            continue
        name, url = str(a.get("name") or ""), str(a.get("browser_download_url") or "")
        low = name.lower()
        if not _FILE_NAME.match(name) or not _ASSET_URL.match(url) or _NOT_WINDOWS_X64.search(low):
            continue
        if low.endswith(".exe"):
            score = 0 if re.search(r"setup|install", low) else (1 if re.search(r"win|x64|x86_64|amd64", low) else 3)
        else:
            score = 2
        try:
            size = int(a.get("size") or 0)
        except (TypeError, ValueError):
            size = 0
        if best is None or (score, i) < best[0]:
            best = ((score, i), {"name": name, "url": url, "size": size})
    return best[1] if best else None


def _github_json(url: str):
    """GET a GitHub API url -> parsed JSON, or None on any problem (no release, rate limit, offline)."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Lyra", "Accept": "application/vnd.github+json"})
        with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as r:
            return json.loads(r.read(2_000_000).decode("utf-8", "replace"))
    except Exception:
        return None


def find_installer(app: str, search=None, get_json=None) -> dict | None:
    """{"app", "repo", "tag", "name", "url", "size"} for the app's newest GitHub release installer, or None when none is found.
    `search(query, max_results=)` and `get_json(url)` can be replaced (tests). Never raises."""
    try:
        app = " ".join(str(app or "").split())
        if len(_norm(app)) < 3:
            return None
        if search is None:
            from engine.brain import search as _web
            search = _web.web_search_results
        get = get_json or _github_json
        rows = search(f"{app} windows installer download github releases", max_results=8) or []
        for owner, repo in repo_candidates(rows, app):
            rel = get(f"https://api.github.com/repos/{owner}/{repo}/releases/latest")
            if not isinstance(rel, dict) or rel.get("draft") or rel.get("prerelease"):
                continue
            asset = pick_asset(rel.get("assets"))
            if asset:
                return {"app": app, "repo": f"{owner}/{repo}", "tag": str(rel.get("tag_name") or ""), **asset}
    except Exception:
        return None
    return None


def downloads_dir() -> str:
    return os.path.join(os.path.expanduser("~"), "Downloads")


def download_command(info, folder: str | None = None) -> str | None:
    """The one PowerShell command to propose for `find_installer`'s answer, or None when anything about it looks unsafe.
    It downloads into the Downloads folder and then shows the file in Explorer (only when the download worked)."""
    try:
        url, name = str((info or {}).get("url") or ""), str((info or {}).get("name") or "")
        folder = (folder or downloads_dir()).rstrip("\\/")
        if not _ASSET_URL.match(url) or not _FILE_NAME.match(name):
            return None
        if _UNSAFE_IN_FOLDER.search(folder) or not re.match(r"^[A-Za-z]:\\", folder):
            return None
        path = f"{folder}\\{name}"
        return (f"$ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri '{url}' -OutFile '{path}'; "
                f"if ($?) {{ explorer.exe /select,\"{path}\" }}")
    except Exception:
        return None
