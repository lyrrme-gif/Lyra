"""Phase 3 tests: Settings -> AI -> "Search & content keys" and Voice -> "Piper (advanced)".
No real keychain, no network. From the repo root:  python -m pytest engine/tests/core/test_content_keys.py"""
import json
import os
import unittest
from unittest import mock

from engine.tests.core._p0_helpers import P0Case  # noqa: E402
import engine.core.secrets_store as ss  # noqa: E402
from engine.core import content_keys as ck  # noqa: E402
from engine.core import settings_store  # noqa: E402
from engine.brain import llm_store  # noqa: E402
from engine.bridge import api_keys  # noqa: E402

TAV = "tvly-FAKEKEY-0123456789"
TAV2 = "tvly-OTHER-9876543210"
ENV_TAV = "tvly-FROM-THE-ENVIRONMENT"
SEC = "spotify-secret-0123456789"
_ENV_NAMES = ("TAVILY_API_KEY", "SERPER_API_KEY", "TMDB_API_KEY", "SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "LYRA_REGION")


class Base(P0Case):
    def setUp(self):
        super().setUp()
        self._env2 = {k: os.environ.pop(k, None) for k in _ENV_NAMES}
        self._lp, self._lc = llm_store.PATH, llm_store._cache
        llm_store.PATH, llm_store._cache = self.tmp / "llm_keys.json", None
        self._sp, self._sc = settings_store.SETTINGS_PATH, settings_store._cache
        settings_store.SETTINGS_PATH, settings_store._cache = self.tmp / "settings.json", None
        ck._reset_for_tests()

    def tearDown(self):
        ck._reset_for_tests()
        llm_store.PATH, llm_store._cache = self._lp, self._lc
        settings_store.SETTINGS_PATH, settings_store._cache = self._sp, self._sc
        for k, v in self._env2.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v
        super().tearDown()

    def item(self, st, key):
        return next(i for i in st["items"] if i["id"] == key)


class KeyOrder(Base):
    def test_no_key_anywhere_is_empty(self):
        for key in ck.KEY_IDS:
            self.assertEqual(ck.get(key), "")
            self.assertEqual(ck.stored(key), "")

    def test_environment_variable_is_the_fallback(self):
        os.environ["TAVILY_API_KEY"] = ENV_TAV
        self.assertEqual(ck.get("tavily"), ENV_TAV)
        self.assertEqual(ck.stored("tavily"), "")          # "stored" never looks at the environment

    def test_saved_key_wins_over_the_environment(self):
        os.environ["TAVILY_API_KEY"] = ENV_TAV
        self.assertEqual(ck.set_key("tavily", TAV), (True, ""))
        self.assertEqual(ck.get("tavily"), TAV)

    def test_removing_the_saved_key_goes_back_to_the_environment(self):
        os.environ["TAVILY_API_KEY"] = ENV_TAV
        ck.set_key("tavily", TAV)
        self.assertEqual(ck.clear_key("tavily"), (True, ""))
        self.assertEqual(ck.get("tavily"), ENV_TAV)

    def test_empty_value_removes_the_key(self):
        ck.set_key("serper", TAV)
        self.assertEqual(ck.set_key("serper", "   "), (True, ""))
        self.assertEqual(ck.get("serper"), "")

    def test_bad_values_are_refused(self):
        self.assertFalse(ck.set_key("tavily", "two words")[0])
        self.assertFalse(ck.set_key("tavily", "x" * 601)[0])
        self.assertFalse(ck.set_key("nope", TAV)[0])
        self.assertEqual(ck.get("tavily"), "")

    def test_spotify_pair_lives_in_the_llm_store_and_keychain(self):
        ck.set_key("spotify_client_id", "client-id-123")
        ck.set_key("spotify_client_secret", SEC)
        self.assertEqual((ck.get("spotify_client_id"), ck.get("spotify_client_secret")), ("client-id-123", SEC))
        self.assertEqual(ss.where("spotify_client_secret"), "keychain")
        self.assertNotIn(SEC, self.all_disk_text())

    def test_spotify_environment_fallback(self):
        os.environ["SPOTIFY_CLIENT_ID"] = "env-id"
        os.environ["SPOTIFY_CLIENT_SECRET"] = "env-secret"
        self.assertEqual((ck.get("spotify_client_id"), ck.get("spotify_client_secret")), ("env-id", "env-secret"))


class Storage(Base):
    def test_keys_go_to_the_keychain_not_to_settings_json(self):
        ck.set_key("tavily", TAV)
        ck.set_key("tmdb", "tmdb-0123456789")
        self.assertEqual(ss.where("tavily_api_key"), "keychain")
        settings_store.get("wake_name")                     # make sure settings.json exists
        self.assertNotIn(TAV, self.all_disk_text())
        self.assertNotIn("tmdb-0123456789", self.all_disk_text())

    def test_status_never_carries_a_value(self):
        ck.set_key("tavily", TAV)
        ck.set_key("spotify_client_secret", SEC)
        os.environ["SERPER_API_KEY"] = ENV_TAV
        text = json.dumps(ck.status())
        for secret in (TAV, SEC, ENV_TAV):
            self.assertNotIn(secret, text)

    def test_status_dots_and_where(self):
        os.environ["SERPER_API_KEY"] = ENV_TAV
        ck.set_key("tavily", TAV)
        st = ck.status()
        t, s, m = self.item(st, "tavily"), self.item(st, "serper"), self.item(st, "tmdb")
        self.assertEqual((t["stored"], t["where"], t["dot"]), (True, "keychain", "green"))
        self.assertEqual((s["stored"], s["env"], s["dot"]), (False, True, "green"))
        self.assertEqual((m["stored"], m["env"], m["dot"]), (False, False, "red"))
        self.assertTrue(st["keychain"])
        for it in st["items"]:
            self.assertTrue(it["unlocks"] and it["without"])      # every key explains itself

    def test_saving_and_removing_never_log_the_value(self):
        with self.assertLogs("lyra", level="DEBUG") as cm:
            ck.set_key("tavily", TAV)
            ck.clear_key("tavily")
        self.assertNotIn(TAV, "\n".join(cm.output))


class StorageWithoutKeychain(Base):
    use_keychain = False

    def test_fallback_file_is_used_and_still_works(self):
        self.assertEqual(ck.set_key("tavily", TAV), (True, ""))
        self.assertEqual(ck.get("tavily"), TAV)
        self.assertFalse(ck.status()["keychain"])
        self.assertEqual(self.item(ck.status(), "tavily")["where"], "file")
        settings_store.get("wake_name")
        self.assertNotIn(TAV, (self.tmp / "settings.json").read_text(encoding="utf-8"))

    def test_old_plain_audd_token_still_works_then_is_blanked_on_save(self):
        self.write_json("settings.json", {"audd_api_token": "legacy-audd-0123456789"})
        self.assertEqual(ck.get("audd"), "legacy-audd-0123456789")
        ck.set_key("audd", "new-audd-0123456789")
        self.assertEqual(ck.get("audd"), "new-audd-0123456789")
        self.assertEqual(self.read_json(self.tmp / "settings.json")["audd_api_token"], "")


class Endpoints(Base):
    def test_set_status_clear_round_trip(self):
        code, st = api_keys.handle("POST", "/p0/content/set", {"name": "tavily", "value": TAV})
        self.assertEqual(code, 200)
        self.assertEqual(self.item(st, "tavily")["dot"], "green")
        self.assertNotIn(TAV, json.dumps(st))
        code, st = api_keys.handle("GET", "/p0/content/status")
        self.assertEqual(code, 200)
        self.assertIn("region", st)
        self.assertIn("piper", st)
        code, st = api_keys.handle("POST", "/p0/content/clear", {"name": "tavily"})
        self.assertEqual(self.item(st, "tavily")["dot"], "red")

    def test_unknown_names_and_routes(self):
        self.assertEqual(api_keys.handle("POST", "/p0/content/set", {"name": "nope", "value": TAV})[0], 400)
        self.assertEqual(api_keys.handle("GET", "/p0/content/nope")[0], 404)

    def test_pick_model_saves_nothing(self):
        with mock.patch.object(ck, "pick_model_file", return_value={"picked": True, "path": "C:/v/a.onnx"}):
            code, obj = api_keys.handle("POST", "/p0/content/pick-model", {})
        self.assertEqual((code, obj["path"]), (200, "C:/v/a.onnx"))
        self.assertEqual(settings_store.get("piper_model"), "")

    def test_keys_are_in_the_secret_status_list(self):
        names = {i[0] for i in api_keys.ITEMS}
        self.assertTrue({"tavily_api_key", "serper_api_key", "tmdb_api_key", "audd_api_token", "spotify_client_secret"} <= names)
        self.assertTrue({"tavily_api_key", "serper_api_key", "tmdb_api_key"} <= ss.SETTINGS_SECRET_KEYS)


class Preferences(Base):
    def test_region_accepts_two_letters_or_nothing(self):
        self.assertEqual(settings_store.update_group("ai", {"watch_region": "ma"})["watch_region"], "MA")
        self.assertEqual(settings_store.update_group("ai", {"watch_region": ""})["watch_region"], "")
        for bad in ("MAR", "1A", 5):
            with self.assertRaises(ValueError):
                settings_store.update_group("ai", {"watch_region": bad})

    def test_piper_values_are_clamped_and_choices_checked(self):
        v = settings_store.update_group("voice", {"piper_noise": 9, "piper_noise_w": -1, "piper_length": 0.01, "offline_voice": "piper"})
        self.assertEqual((v["piper_noise"], v["piper_noise_w"], v["piper_length"], v["offline_voice"]), (2.0, 0.0, 0.3, "piper"))
        with self.assertRaises(ValueError):
            settings_store.update_group("voice", {"offline_voice": "kokoro"})

    def test_defaults_are_the_old_hard_coded_values(self):
        d = settings_store._DEFAULTS
        self.assertEqual((d["piper_noise"], d["piper_noise_w"], d["piper_length"], d["offline_voice"], d["piper_model"], d["watch_region"]),
                         (0.85, 1.0, 1.0, "", "", ""))
        for key in ("watch_region", "piper_model", "offline_voice", "piper_noise", "piper_noise_w", "piper_length"):
            self.assertTrue(any(key in g for g in settings_store.PREF_GROUPS.values()), key)

    def test_reset_never_wipes_the_keys(self):
        ck.set_key("tavily", TAV)
        ck.set_key("spotify_client_secret", SEC)
        settings_store.update_group("ai", {"watch_region": "FR"})
        settings_store.reset_prefs()
        self.assertEqual(settings_store.get("watch_region"), "")
        self.assertEqual((ck.get("tavily"), ck.get("spotify_client_secret")), (TAV, SEC))

    def test_no_secret_is_a_preference(self):
        keys = {k for g in settings_store.PREF_GROUPS.values() for k in g}
        for name in ("tavily_api_key", "serper_api_key", "tmdb_api_key", "audd_api_token", "spotify_client_secret"):
            self.assertNotIn(name, keys)


class Consumers(Base):
    def test_search_keys_settings_first_then_environment_then_none(self):
        from engine.brain import search
        with mock.patch.object(search, "TAVILY_API_KEY", ""), mock.patch.object(search, "SERPER_API_KEY", ""):
            self.assertEqual((search._tavily_key(), search._serper_key()), ("", ""))     # no key: DuckDuckGo path
            ck.set_key("tavily", TAV)
            self.assertEqual(search._tavily_key(), TAV)
        with mock.patch.object(search, "TAVILY_API_KEY", ENV_TAV):
            self.assertEqual(search._tavily_key(), TAV)                                   # saved key wins
            ck.clear_key("tavily")
            self.assertEqual(search._tavily_key(), ENV_TAV)                               # environment still works

    def test_tmdb_key_and_region(self):
        from engine.features.web import web_card
        with mock.patch.object(web_card, "_cfg", side_effect=lambda n: {"TMDB_API_KEY": "env-tmdb", "WATCH_REGION": "fr"}.get(n, "")):
            self.assertEqual(web_card._tmdb_key(), "env-tmdb")
            self.assertEqual(web_card.watch_region(), "FR")                               # LYRA_REGION
            ck.set_key("tmdb", "saved-tmdb")
            settings_store.update_group("ai", {"watch_region": "ma"})
            self.assertEqual(web_card._tmdb_key(), "saved-tmdb")
            self.assertEqual(web_card.watch_region(), "MA")                               # Settings beats the variable
            self.assertEqual(ck.region_info()["effective"], "MA")
        with mock.patch.object(web_card, "_cfg", return_value=""):
            ck.clear_key("tmdb")
            self.assertEqual(web_card._tmdb_key(), "")
            self.assertIsNone(web_card._tmdb("/search/movie", query="x"))                 # no key: no network, no error

    def test_audd_token_comes_from_the_keys(self):
        from engine.features.recognition import music_recognition as mr
        self.assertEqual(mr._providers()[-1].token, "")
        ck.set_key("audd", "audd-0123456789")
        self.assertEqual(mr._providers()[-1].token, "audd-0123456789")

    def test_audd_not_set_never_replaces_the_shazam_answer(self):
        from engine.features.recognition import music_recognition as mr
        shazam_fail = mr.RecognitionResult(False, message="Shazam could not hear a song.", source="shazam")
        with mock.patch.object(mr, "capture_system_audio", return_value=b"wav"), \
                mock.patch.object(mr, "_wav_peak", return_value=5000), \
                mock.patch.object(mr, "music_is_playing", return_value=True), \
                mock.patch.object(mr.ShazamProvider, "recognize", return_value=shazam_fail), \
                mock.patch("builtins.open", mock.mock_open()), \
                mock.patch("wave.open", side_effect=Exception("not a real wav")):
            r = mr.recognize(force_audio=True)
        self.assertEqual(r.message, "Shazam could not hear a song.")
        self.assertNotIn("AudD", r.message)

    def test_audd_message_names_the_real_field(self):
        from engine.features.recognition import music_recognition as mr
        r = mr.AuddProvider("").recognize(b"x")
        self.assertIn("Search & content keys", r.message)

    def test_piper_model_setting_then_environment(self):
        from engine.voice import tts
        a, b = self.tmp / "a.onnx", self.tmp / "b.onnx"
        a.write_text("x"), b.write_text("x")
        os.environ["LYRA_PIPER_MODEL"] = str(b)
        try:
            self.assertEqual(os.path.normcase(tts._piper_model() or ""), os.path.normcase(str(b)))
            settings_store.update_group("voice", {"piper_model": str(a)})
            self.assertEqual(os.path.normcase(tts._piper_model() or ""), os.path.normcase(str(a)))
        finally:
            os.environ.pop("LYRA_PIPER_MODEL", None)


if __name__ == "__main__":
    unittest.main()
