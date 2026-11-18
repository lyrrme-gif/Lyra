"""Lyra's features have no on/off switch in Settings any more: an old settings file that says "off" must not switch them off.
The few real preferences (game mode, Eco mode, the Mochi) keep their switch."""
import unittest
from unittest import mock

from engine.core import settings_store


OFF = {f"feature_{n}": False for n in (
    "notifications", "clipboard", "downloads", "volume", "status", "light_mode", "circle_ask", "tab_wheel", "ollama",
    "plugins", "proactive_extra", "file_search", "dev", "translate", "guide", "planner", "game_mode", "eco_mode", "mascot")}
OFF["proactive_enabled"] = False


class AlwaysOnTests(unittest.TestCase):
    def setUp(self):
        self.patch = mock.patch.object(settings_store, "_ensure_loaded", return_value=dict(OFF))
        self.patch.start()

    def tearDown(self):
        self.patch.stop()

    def test_removed_switches_are_always_on(self):
        for name in settings_store._ALWAYS_ON:
            self.assertTrue(settings_store.feature_on(name), name)
            self.assertTrue(settings_store.get(f"feature_{name}"), name)
        self.assertTrue(settings_store.get("proactive_enabled"))

    def test_the_real_preferences_keep_their_switch(self):
        for name in ("game_mode", "eco_mode", "mascot"):
            self.assertFalse(settings_store.feature_on(name), name)

    def test_google_is_gone(self):
        self.assertNotIn("feature_google", settings_store._DEFAULTS)
        with self.assertRaises(ImportError):
            from engine.features import google_workspace  # noqa: F401


class WhatsAppTests(unittest.TestCase):
    def test_whatsapp_cannot_be_switched_off(self):
        from engine.plugins import loader
        with mock.patch.object(loader, "disabled_names", return_value={"WhatsApp", "Dice roll"}):
            self.assertTrue(loader.is_enabled("WhatsApp"))
            self.assertFalse(loader.is_enabled("Dice roll"))


if __name__ == "__main__":
    unittest.main()
