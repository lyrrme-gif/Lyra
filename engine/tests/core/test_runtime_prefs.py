"""Phase 4 tests: values that used to be fixed in config.py and are now also in Settings
(speech speed, chat memory turns, reset chat after idle, interrupt while speaking).
No network, no speech stack. From the repo root:  python -m pytest engine/tests/core/test_runtime_prefs.py"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from engine.core import runtime_prefs as rp  # noqa: E402
from engine.core import settings_store  # noqa: E402
from engine.brain import convo_idle  # noqa: E402

_KEYS = ("tts_rate_pct", "barge_in", "convo_memory_turns", "convo_idle_reset_seconds")


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._sp, self._sc = settings_store.SETTINGS_PATH, settings_store._cache
        settings_store.SETTINGS_PATH, settings_store._cache = Path(self._tmp.name) / "settings.json", None
        convo_idle._last = None

    def tearDown(self):
        settings_store.SETTINGS_PATH, settings_store._cache = self._sp, self._sc
        convo_idle._last = None
        self._tmp.cleanup()

    @staticmethod
    def put(**values):
        settings_store.set_many(values)


class Defaults(Base):
    def test_shipped_defaults_are_the_old_config_values(self):
        d = settings_store._DEFAULTS
        self.assertEqual((d["tts_rate_pct"], d["barge_in"], d["convo_memory_turns"], d["convo_idle_reset_seconds"]),
                         (0, "", 6, 180))

    def test_every_new_key_is_in_its_settings_group(self):
        g = settings_store.PREF_GROUPS
        self.assertEqual(g["voice"]["tts_rate_pct"], ("int", -30, 30))
        self.assertEqual(g["voice"]["barge_in"], ("choice", ("", "on", "off")))
        self.assertEqual(g["ai"]["convo_memory_turns"], ("int", 1, 20))
        self.assertEqual(g["ai"]["convo_idle_reset_seconds"], ("int", 0, 86400))

    def test_untouched_settings_change_nothing(self):
        self.assertEqual(rp.edge_rate("+0%"), "+0%")
        self.assertEqual(rp.edge_rate("+10%"), "+10%")           # the config.py value still applies
        self.assertEqual(rp.kokoro_speed(), 1.0)
        self.assertFalse(rp.barge_in(False))
        self.assertTrue(rp.barge_in(True))                        # LYRA_BARGE_IN=1 still works
        self.assertEqual(rp.memory_turns(6), 6)
        self.assertEqual(rp.memory_turns(9), 9)                   # a different config.py value is kept
        self.assertEqual(rp.idle_reset_seconds(180), 180.0)
        self.assertEqual(rp.idle_reset_seconds(300), 300.0)


class SpeechSpeed(Base):
    def test_slider_value_wins_over_config(self):
        self.put(tts_rate_pct=15)
        self.assertEqual(rp.speech_rate_pct("+10%"), 15)
        self.assertEqual(rp.edge_rate("+10%"), "+15%")
        self.assertEqual(rp.kokoro_speed(), 1.15)

    def test_slower_has_a_minus_sign(self):
        self.put(tts_rate_pct=-30)
        self.assertEqual(rp.edge_rate("+0%"), "-30%")
        self.assertEqual(rp.kokoro_speed(), 0.7)

    def test_unreadable_config_text_is_zero(self):
        self.assertEqual(rp.speech_rate_pct("fast"), 0)
        self.assertEqual(rp.edge_rate(None), "+0%")

    def test_kokoro_only_follows_the_slider(self):
        # config.TTS_RATE_PCT never moved Kokoro; only the Settings slider does.
        self.assertEqual(rp.kokoro_speed(), 1.0)


class BargeIn(Base):
    def test_empty_follows_the_environment_default(self):
        self.assertFalse(rp.barge_in(False))
        self.assertTrue(rp.barge_in(True))

    def test_on_and_off_win_over_the_environment(self):
        self.put(barge_in="on")
        self.assertTrue(rp.barge_in(False))
        self.put(barge_in="off")
        self.assertFalse(rp.barge_in(True))

    def test_odd_stored_text_follows_the_environment(self):
        self.put(barge_in="maybe")
        self.assertTrue(rp.barge_in(True))
        self.assertFalse(rp.barge_in(False))


class ChatMemory(Base):
    def test_memory_turns(self):
        self.put(convo_memory_turns=12)
        self.assertEqual(rp.memory_turns(6), 12)
        self.put(convo_memory_turns=1)
        self.assertEqual(rp.memory_turns(6), 1)

    def test_putting_the_default_back_hands_control_to_config(self):
        self.put(convo_memory_turns=12)
        self.put(convo_memory_turns=6)
        self.assertEqual(rp.memory_turns(9), 9)

    def test_idle_reset_never_is_zero(self):
        self.put(convo_idle_reset_seconds=0)
        self.assertEqual(rp.idle_reset_seconds(180), 0.0)

    def test_idle_reset_value(self):
        self.put(convo_idle_reset_seconds=600)
        self.assertEqual(rp.idle_reset_seconds(180), 600.0)

    def test_convo_idle_uses_the_setting(self):
        self.put(convo_idle_reset_seconds=60)
        self.assertEqual(convo_idle._limit(), 60.0)
        history = [{"user": "a", "lyra": "b"}]
        self.assertFalse(convo_idle.reset_if_idle(history, now=1000.0))   # first turn: nothing to forget
        self.assertTrue(convo_idle.reset_if_idle(history, now=1100.0))    # 100 s later > 60 s
        self.assertEqual(history, [])

    def test_convo_idle_never_keeps_the_chat(self):
        self.put(convo_idle_reset_seconds=0)
        history = [{"user": "a", "lyra": "b"}]
        convo_idle.reset_if_idle(history, now=1000.0)
        self.assertFalse(convo_idle.reset_if_idle(history, now=10 ** 6))
        self.assertEqual(len(history), 1)

    def test_convo_idle_default_is_unchanged(self):
        self.assertEqual(convo_idle._limit(), 180.0)


class SavingAndReset(Base):
    def test_values_are_clamped_by_the_settings_window_route(self):
        settings_store.update_group("voice", {"tts_rate_pct": 99})
        self.assertEqual(settings_store.get("tts_rate_pct"), 30)
        settings_store.update_group("voice", {"tts_rate_pct": -99})
        self.assertEqual(settings_store.get("tts_rate_pct"), -30)
        settings_store.update_group("ai", {"convo_memory_turns": 0, "convo_idle_reset_seconds": -5})
        self.assertEqual(settings_store.get("convo_memory_turns"), 1)
        self.assertEqual(settings_store.get("convo_idle_reset_seconds"), 0)
        settings_store.update_group("ai", {"convo_memory_turns": 500, "convo_idle_reset_seconds": 10 ** 7})
        self.assertEqual(settings_store.get("convo_memory_turns"), 20)
        self.assertEqual(settings_store.get("convo_idle_reset_seconds"), 86400)

    def test_a_bad_barge_in_choice_is_refused(self):
        with self.assertRaises(ValueError):
            settings_store.update_group("voice", {"barge_in": "sometimes"})
        self.assertEqual(settings_store.get("barge_in"), "")

    def test_reset_puts_all_four_back(self):
        self.put(tts_rate_pct=20, barge_in="on", convo_memory_turns=15, convo_idle_reset_seconds=0)
        settings_store.reset_prefs()
        for key in _KEYS:
            self.assertEqual(settings_store.get(key), settings_store._DEFAULTS[key], key)
        self.assertFalse(rp.barge_in(False))
        self.assertEqual(rp.memory_turns(6), 6)
        self.assertEqual(rp.idle_reset_seconds(180), 180.0)
        self.assertEqual(rp.edge_rate("+0%"), "+0%")

    def test_old_settings_file_without_the_keys_still_loads(self):
        Path(settings_store.SETTINGS_PATH).write_text('{"wake_name": "Nova"}', encoding="utf-8")
        settings_store._cache = None
        self.assertEqual(settings_store.get("wake_name"), "Nova")
        self.assertEqual(settings_store.get("convo_memory_turns"), 6)
        self.assertEqual(settings_store.get("tts_rate_pct"), 0)


class SettingsUnreadable(unittest.TestCase):
    def test_every_helper_falls_back_to_the_old_behaviour(self):
        with mock.patch.object(rp, "_settings", side_effect=RuntimeError("no settings")):
            self.assertEqual(rp.edge_rate("+10%"), "+10%")
            self.assertEqual(rp.kokoro_speed(), 1.0)
            self.assertTrue(rp.barge_in(True))
            self.assertFalse(rp.barge_in(False))
            self.assertEqual(rp.memory_turns(7), 7)
            self.assertEqual(rp.idle_reset_seconds(120), 120.0)


if __name__ == "__main__":
    unittest.main()
