"""Apps that winget does not have (engine/actions/installer_fallback.py): which release file is chosen and which command is built."""
import pytest

from engine.actions import installer_fallback as fb

BASE = "https://github.com/rootscripts/riff/releases/download/v1.2.0/"


def asset(name, size=100, url=None):
    return {"name": name, "size": size, "browser_download_url": url or BASE + name}


def release(*assets, **kw):
    return {"tag_name": "v1.2.0", "draft": False, "prerelease": False, "assets": list(assets), **kw}


def row(url, title="x"):
    return {"title": title, "url": url, "description": ""}


# -- which repository -------------------------------------------------------------------------------------------------

def test_repo_candidates_keeps_only_repos_that_match_the_app_name():
    rows = [row("https://github.com/rootscripts/riff"), row("https://github.com/someone/awesome-lists"),
            row("https://riff.example.com"), row("https://github.com/rootscripts/riff/releases"),
            row("https://github.com/Diegovsky/riff-ui")]
    assert fb.repo_candidates(rows, "Riff") == [("rootscripts", "riff"), ("Diegovsky", "riff-ui")]


def test_repo_candidates_ignores_github_site_pages_and_short_names():
    assert fb.repo_candidates([row("https://github.com/topics/riff")], "Riff") == []
    assert fb.repo_candidates([row("https://github.com/a/ab")], "ab") == []
    assert fb.repo_candidates([row("https://github.com/rootscripts/riff")], "") == []


def test_repo_candidates_survives_odd_rows():
    assert fb.repo_candidates([None, "x", {}, {"url": None}, row("javascript:alert(1)")], "Riff") == []
    assert fb.repo_candidates(None, "Riff") == []


# -- which file -------------------------------------------------------------------------------------------------------

def test_pick_asset_prefers_a_setup_exe_and_skips_other_systems():
    assets = [asset("Riff-1.2.0.dmg"), asset("Riff-linux-x64.AppImage"), asset("Riff-win-x64-portable.exe"),
              asset("Riff-arm64-setup.exe"), asset("Riff-win-x64.exe"), asset("Riff-Setup-1.2.0.exe"), asset("Riff.msi")]
    assert fb.pick_asset(assets)["name"] == "Riff-Setup-1.2.0.exe"


def test_pick_asset_order_win_exe_then_msi_then_any_exe():
    assert fb.pick_asset([asset("riff.exe"), asset("riff.msi"), asset("riff-win.exe")])["name"] == "riff-win.exe"
    assert fb.pick_asset([asset("riff.exe"), asset("riff.msi")])["name"] == "riff.msi"
    assert fb.pick_asset([asset("riff.exe")])["name"] == "riff.exe"


def test_pick_asset_refuses_a_link_that_is_not_a_github_release_download():
    assert fb.pick_asset([asset("Riff-Setup.exe", url="https://evil.example.com/releases/download/v1/Riff-Setup.exe")]) is None
    assert fb.pick_asset([asset("Riff-Setup.exe", url="http://github.com/a/b/releases/download/v1/Riff-Setup.exe")]) is None
    assert fb.pick_asset([asset("Riff-Setup.exe", url="https://github.com/a/b/archive/v1.zip")]) is None


def test_pick_asset_refuses_odd_file_names_and_nothing_found():
    assert fb.pick_asset([asset("a b.exe"), asset("x;calc.exe"), asset("setup.zip"), asset("setup.exe.txt")]) is None
    assert fb.pick_asset([]) is None and fb.pick_asset(None) is None and fb.pick_asset(["x", None]) is None


# -- the whole lookup -------------------------------------------------------------------------------------------------

def _searcher(rows):
    seen = []

    def search(query, max_results=8):
        seen.append(query)
        return rows
    search.seen = seen
    return search


def test_find_installer_returns_the_asset_of_the_matching_repository():
    asked = []

    def get(url):
        asked.append(url)
        return release(asset("Riff-Setup-1.2.0.exe", size=5))

    search = _searcher([row("https://github.com/rootscripts/riff")])
    info = fb.find_installer("Riff", search=search, get_json=get)
    assert info == {"app": "Riff", "repo": "rootscripts/riff", "tag": "v1.2.0", "name": "Riff-Setup-1.2.0.exe",
                    "url": BASE + "Riff-Setup-1.2.0.exe", "size": 5}
    assert asked == ["https://api.github.com/repos/rootscripts/riff/releases/latest"]
    assert "Riff" in search.seen[0]


def test_find_installer_tries_the_next_repository_when_the_first_has_no_installer():
    rows = [row("https://github.com/a/riff"), row("https://github.com/b/riff")]
    answers = {"https://api.github.com/repos/a/riff/releases/latest": release(asset("riff.dmg")),
               "https://api.github.com/repos/b/riff/releases/latest": release(asset("riff-setup.exe"))}
    info = fb.find_installer("Riff", search=_searcher(rows), get_json=answers.get)
    assert info and info["repo"] == "b/riff"


def test_find_installer_skips_a_draft_or_a_missing_release():
    rows = [row("https://github.com/a/riff"), row("https://github.com/b/riff")]
    answers = {"https://api.github.com/repos/b/riff/releases/latest": release(asset("riff-setup.exe"), draft=True)}
    assert fb.find_installer("Riff", search=_searcher(rows), get_json=answers.get) is None


def test_find_installer_is_none_without_a_repository_or_an_app_name():
    assert fb.find_installer("Riff", search=_searcher([row("https://example.com")]), get_json=lambda u: release()) is None
    assert fb.find_installer("", search=_searcher([]), get_json=lambda u: None) is None
    assert fb.find_installer("ab", search=_searcher([]), get_json=lambda u: None) is None


def test_find_installer_never_raises():
    def boom(*a, **k):
        raise RuntimeError("offline")
    assert fb.find_installer("Riff", search=boom, get_json=boom) is None
    assert fb.find_installer("Riff", search=_searcher([row("https://github.com/a/riff")]), get_json=boom) is None


# -- the command ------------------------------------------------------------------------------------------------------

GOOD = {"url": BASE + "Riff-Setup-1.2.0.exe", "name": "Riff-Setup-1.2.0.exe"}


def test_download_command_downloads_then_shows_the_file_and_never_starts_it():
    cmd = fb.download_command(GOOD, folder="C:\\Users\\tester\\Downloads")
    assert cmd == ("$ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri '" + BASE + "Riff-Setup-1.2.0.exe' "
                   "-OutFile 'C:\\Users\\tester\\Downloads\\Riff-Setup-1.2.0.exe'; "
                   "if ($?) { explorer.exe /select,\"C:\\Users\\tester\\Downloads\\Riff-Setup-1.2.0.exe\" }")
    assert "start-process" not in cmd.lower() and "iex" not in cmd.lower().split()


def test_download_command_is_never_blocked_by_the_terminal_blocklist():
    from engine.actions import terminal
    cmd = fb.download_command(GOOD, folder="C:\\Users\\tester\\Downloads")
    assert terminal.blocked_reason(cmd) is None
    assert terminal.classify(cmd) == "ask"            # it always needs the person's yes


@pytest.mark.parametrize("info", [
    {"url": "https://evil.example.com/a/b/releases/download/v1/x.exe", "name": "x.exe"},
    {"url": BASE + "x.exe", "name": "x.exe'; calc; '.exe"},
    {"url": BASE + "x.exe", "name": "x.zip"},
    {"url": BASE + "x.exe'; calc; '", "name": "x.exe"},
    {}, None,
])
def test_download_command_refuses_anything_odd(info):
    assert fb.download_command(info, folder="C:\\Users\\tester\\Downloads") is None


@pytest.mark.parametrize("folder", ["C:\\Users\\te'ster\\Downloads", "C:\\Users\\$env\\Downloads", "relative\\Downloads",
                                    "C:\\a;calc", "\\\\server\\share"])
def test_download_command_refuses_an_odd_folder(folder):
    assert fb.download_command(GOOD, folder=folder) is None


def test_download_command_uses_the_downloads_folder_by_default(monkeypatch):
    monkeypatch.setattr(fb.os.path, "expanduser", lambda p: "C:\\Users\\tester" if p == "~" else p)
    assert "C:\\Users\\tester\\Downloads\\Riff-Setup-1.2.0.exe" in fb.download_command(GOOD)
