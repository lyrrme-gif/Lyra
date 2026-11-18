"""FPS for the game pill: the averaging and the PresentMon CSV parsing (PresentMon itself is not run here)."""
from engine.features.games import fps_meter as f


def test_fps_is_frames_over_time():
    w = f.FpsWindow()
    for i in range(60):
        w.add(10.0 + i / 60, 1000 / 60, "a")           # 60 frames of 16.67 ms inside one second
    assert round(w.fps(11.0)) == 60


def test_no_frames_or_stale_frames_give_none():
    w = f.FpsWindow()
    assert w.fps(5.0) is None
    w.add(1.0, 16.0, "a")
    assert w.fps(1.5) is not None and w.fps(10.0) is None


def test_busiest_swap_chain_wins():
    w = f.FpsWindow()
    for i in range(30):
        w.add(1.0 + i * 0.03, 33.3, "game")
    for i in range(4):
        w.add(1.0 + i * 0.2, 250.0, "overlay")
    assert round(w.fps(2.0)) == 30


def test_parse_header_and_rows():
    cols = f.parse_header("Application,ProcessID,SwapChainAddress,PresentRuntime,MsBetweenPresents,MsInPresentAPI")
    assert cols == (4, 1, 2)
    assert f.parse_row("game.exe,123,0xABC,DXGI,16.7,0.2", cols) == (16.7, "123|0xABC")
    assert f.parse_row("garbage", cols) is None
    assert f.parse_header("nothing useful") is None
    assert f.parse_header("FrameTime,ProcessID") == (0, 1, -1)
