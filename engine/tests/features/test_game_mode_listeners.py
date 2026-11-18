"""Game mode removes EVERY global key listener (Left Alt dictation, recording shortcuts, ...) and the live-stats numbers.

    python -m pytest engine/tests/features/test_game_mode_listeners.py
"""
import unittest
from unittest import mock

from engine.core import game_mode
from engine.features.stats import sysstats

ALL = ("ptt", "dictation_hotkey", "circle_ask", "tab_wheel", "hotkeys", "record_hotkey")


class FakeListener:
    def __init__(self, running=True):
        self.running, self.stops, self.starts = running, 0, 0

    def is_running(self):
        return self.running

    def stop(self):
        self.running, self.stops = False, self.stops + 1

    def start(self):
        self.running, self.starts = True, self.starts + 1


class ListenerTests(unittest.TestCase):
    def setUp(self):
        self.fakes = {n: FakeListener() for n in ALL}
        for patch in (mock.patch.object(game_mode, "_module", side_effect=lambda n: self.fakes.get(n)),
                      mock.patch.object(game_mode, "_wake_start"), mock.patch.object(game_mode, "_wake_stop"),
                      mock.patch.object(game_mode, "_announce"),
                      mock.patch("engine.core.settings_store.feature_on", return_value=True)):
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(lambda: (setattr(game_mode, "_active", False), game_mode._deferred.clear()))

    def test_every_listener_is_registered_with_game_mode(self):
        self.assertEqual({n for n, _ in game_mode._COMPONENTS}, set(ALL))
        for n in ALL:
            self.assertIn(n, game_mode._MODULE_PATHS)

    def test_enter_stops_all_and_leave_brings_back_exactly_those(self):
        game_mode.enter("test")
        self.assertTrue(all(f.stops == 1 and not f.running for f in self.fakes.values()))
        game_mode.leave()
        self.assertTrue(all(f.starts == 1 and f.running for f in self.fakes.values()))

    def test_a_listener_that_was_not_running_is_not_started_after_the_game(self):
        self.fakes["dictation_hotkey"].running = False
        game_mode.enter("test")
        game_mode.leave()
        self.assertEqual(self.fakes["dictation_hotkey"].starts, 0)
        self.assertEqual(self.fakes["ptt"].starts, 1)

    def test_listeners_that_try_to_start_during_a_game_wait_for_its_end(self):
        game_mode.enter("test")
        with mock.patch.object(game_mode, "is_active", return_value=True):
            from engine.voice import dictation_hotkey
            self.assertIs(dictation_hotkey.start(), False)
            with mock.patch("sys.platform", "win32"):
                from engine.core import hotkeys
                from engine.features.recording import record_hotkey
                hotkeys.start()
                record_hotkey.start()
        self.assertTrue({"dictation_hotkey", "hotkeys", "record_hotkey"} <= game_mode._deferred)
        self.assertFalse(hotkeys.is_running() or record_hotkey.is_running())
        game_mode.leave()
        for n in ("dictation_hotkey", "hotkeys", "record_hotkey"):
            self.assertEqual(self.fakes[n].starts, 1, n)


class LiveStatsTests(unittest.TestCase):
    SAMPLE = ('"(PDH-CSV 4.0)","\\\\PC\\GPU Engine(pid_1_engtype_3D)\\Utilization Percentage","\\\\PC\\GPU Engine(pid_2_engtype_3D)\\Utilization Percentage"\n'
              '"11/08/2026 01:23:45.123","30.500000","12.250000"\nThe command completed successfully.\n')

    def test_typeperf_numbers_are_summed_and_capped(self):
        self.assertEqual(sysstats.parse_typeperf(self.SAMPLE), 42.8)
        self.assertEqual(sysstats.parse_typeperf(self.SAMPLE.replace("30.500000", "99.0").replace("12.250000", "50")), 100.0)
        self.assertIsNone(sysstats.parse_typeperf("The command completed successfully.\n"))

    def test_live_uses_nvidia_first_then_the_windows_counters_then_none(self):
        base = [mock.patch.object(sysstats, "_cpu_pct", return_value=23)]
        for p in base:
            p.start(); self.addCleanup(p.stop)
        with mock.patch.object(sysstats, "_gpu", return_value={"pct": 41.4, "temp": 67.0}):
            out = sysstats.live()
        self.assertEqual((out["cpu"], out["gpu"]), (23, {"pct": 41, "temp": 67}))
        with mock.patch.object(sysstats, "_gpu", return_value=None), \
                mock.patch.object(sysstats, "_gpu_counters", return_value={"pct": 55.0, "temp": None}):
            self.assertEqual(sysstats.live()["gpu"], {"pct": 55, "temp": None})
        with mock.patch.object(sysstats, "_gpu", return_value=None), mock.patch.object(sysstats, "_gpu_counters", return_value=None):
            self.assertIsNone(sysstats.live()["gpu"])
            self.assertIsInstance(sysstats.live()["ram"], int)


if __name__ == "__main__":
    unittest.main()
