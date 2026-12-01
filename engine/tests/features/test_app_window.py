"""app_window: which hidden window gets restored when an app is closed to the tray (found 2026-12-01 with Discord)."""

from engine.features.apps.app_window import Win, _stems, pick_hidden_window


def W(**kw) -> Win:
    base = dict(hwnd=1, pid=10, title="Friends - Discord", cls="Chrome_WidgetWin_1", visible=False, iconic=True, w=159, h=27)
    base.update(kw)
    return Win(**base)


def test_discord_tray_window_is_picked_helpers_are_not():
    main = W(hwnd=1377170)
    helpers = [
        W(hwnd=2, title="Discord Overlay Input Trap", cls="DiscordDesktopOverlayInputTrap", iconic=False, w=1, h=1),
        W(hwnd=3, title="", cls="Chrome_WidgetWin_0", iconic=False, w=0, h=0),
        W(hwnd=4, title="Default IME", cls="IME", iconic=False, w=0, h=0),
        W(hwnd=5, title="DDE Server Window", cls="OleDdeWndClass", iconic=False, w=0, h=0),
    ]
    assert pick_hidden_window(helpers + [main]) is main


def test_nothing_to_restore_when_no_usable_window():
    assert pick_hidden_window([]) is None
    assert pick_hidden_window([W(title="", cls="Chrome_WidgetWin_0", iconic=False, w=0, h=0)]) is None


def test_visible_window_means_normal_launch():
    # the app is on screen already: leave it to the normal launch (a second browser window, a single-instance app focusing itself)
    shown = W(hwnd=7, visible=True, iconic=False, w=900, h=700)
    assert pick_hidden_window([W(hwnd=8), shown]) is None


def test_hidden_but_not_minimized_window_is_picked_and_preferred():
    parked = W(hwnd=1)                                              # minimized
    hidden = W(hwnd=2, iconic=False, w=1152, h=592, title="Steam")  # hidden with a real size
    assert pick_hidden_window([parked, hidden]) is hidden


def test_owned_and_tool_windows_are_ignored():
    assert pick_hidden_window([W(owned=True), W(tool=True, hwnd=2)]) is None


def test_tiny_non_minimized_window_is_ignored_minimized_one_is_not():
    assert pick_hidden_window([W(iconic=False, w=1, h=1)]) is None
    assert pick_hidden_window([W(iconic=True, w=1, h=1)]) is not None   # a minimized window reports a bogus rect


def test_process_name_stems():
    stems = _stems("Discord", r"C:\no\such\Discord.lnk")        # unresolvable shortcut: the app name still gives the stem
    assert "discord" in stems
    assert "update" not in _stems("Update", r"C:\x\Update.exe")  # launcher stubs say nothing about the app
