"""Phase 6 tests: the start-up animation setting (p6_startup_anim) is GONE.
The start-up animation is switched off in the app itself (STARTUP_ENABLED = false in startup.ts) and the setting was
removed with the other dead Phase 6 settings, so these tests now pin that: nothing offers it, nothing stores it, and an
old settings.json that still contains it loads without a problem.
From the backend folder:  python -m unittest tests.test_p6_startup_setting -v
Offline; settings.json is redirected to a temp folder."""
import json
import tempfile
import unittest
from pathlib import Path


from engine.core import settings_store  # noqa: E402


class StartupSetting(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="lyra-p6-"))
        self._path, self._cache = settings_store.SETTINGS_PATH, settings_store._cache
        settings_store.SETTINGS_PATH = self.tmp / "settings.json"
        settings_store._cache = None

    def tearDown(self):
        settings_store.SETTINGS_PATH, settings_store._cache = self._path, self._cache

    def test_the_setting_no_longer_exists(self):
        self.assertNotIn("p6_startup_anim", settings_store._DEFAULTS)
        for group, spec in settings_store.PREF_GROUPS.items():
            self.assertNotIn("p6_startup_anim", spec, group)
        self.assertNotIn("p6_startup_anim", settings_store.get_group("features"))

    def test_the_settings_window_cannot_store_it(self):
        out = settings_store.update_group("features", {"p6_startup_anim": False})      # unknown keys are ignored, never an error
        self.assertNotIn("p6_startup_anim", out)
        self.assertNotIn("p6_startup_anim", settings_store.get_all())
        self.assertNotIn("p6_startup_anim", json.loads(settings_store.SETTINGS_PATH.read_text("utf-8")))

    def test_an_old_settings_file_that_still_has_it_loads_and_the_key_is_ignored(self):
        settings_store.SETTINGS_PATH.write_text(json.dumps({"p6_startup_anim": False, "wake_name": "Mia"}), "utf-8")
        settings_store._cache = None                       # a restart
        self.assertEqual(settings_store.get("wake_name"), "Mia")
        self.assertNotIn("p6_startup_anim", settings_store.get_all())

    def test_reset_prefs_still_works(self):
        settings_store.update_group("features", {"feature_eco_mode": True})
        self.assertIs(settings_store.get("feature_eco_mode"), True)
        self.assertGreater(settings_store.reset_prefs(), 0)
        self.assertIs(settings_store.get("feature_eco_mode"), False)

    def test_other_features_untouched(self):
        before = settings_store.get("feature_eco_mode")
        settings_store.update_group("features", {"p6_startup_anim": False})
        self.assertEqual(settings_store.get("feature_eco_mode"), before)


if __name__ == "__main__":
    unittest.main()
