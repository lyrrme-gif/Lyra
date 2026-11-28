"""Phase 2: preferences and the offline clean-up (no network: the LLM is a fake)."""
import sys
import types
import unittest


import engine.voice.dictation_clean as dc  # noqa: E402
from engine.tests.voice.test_dictation_env import isolated  # noqa: E402


class FakeLLM:
    """Stands in for brain: records what it was sent."""
    def __init__(self, reply=None, boom=False, has_client=True):
        self.reply, self.boom, self.has_client, self.calls = reply, boom, has_client, []

    def install(self):
        fake = types.ModuleType("engine.brain.brain")
        fake._get_client = lambda: ((types.SimpleNamespace(with_options=lambda **kw: "client") if self.has_client else None), "m")

        def chat(client, model, msgs):
            self.calls.append(msgs)
            if self.boom:
                raise RuntimeError("offline")
            return types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=self.reply))])
        fake._chat_completion = chat
        self._old = sys.modules.get("engine.brain.brain")
        sys.modules["engine.brain.brain"] = fake
        return self

    def remove(self):
        if self._old is None:
            sys.modules.pop("engine.brain.brain", None)
        else:
            sys.modules["engine.brain.brain"] = self._old


class PrefTests(unittest.TestCase):
    def test_defaults_and_privacy_default(self):
        with isolated():
            p = dc.all_prefs()
            for gone in ("p2_ai_cleanup", "p2_app_styles", "p2_cleanup_style", "p2_snippets_in_dictation"):
                self.assertNotIn(gone, p)                            # writing styles / AI clean-up / snippets are gone
            self.assertEqual((p["p2_output"], p["p2_pill_position"], p["p2_history_retention_days"]), ("paste", "bottom", 30))
            self.assertEqual(set(p), set(dc.P2_DEFAULTS))

    def test_set_validates_and_persists(self):
        with isolated() as (_, store):
            dc.set_prefs({"p2_output": "paste", "p2_history_retention_days": 90, "p2_pill_position": "left"})
            self.assertEqual(store["p2_output"], "paste")
            self.assertEqual(dc.pref("p2_history_retention_days"), 90)

    def test_bad_values_are_rejected_with_the_key_name(self):
        with isolated():
            for key, bad in (("p2_output", "shout"), ("p2_pill_position", "top"),
                             ("p2_history_retention_days", 14), ("p2_history_retention_days", True),
                             ("p2_dictation_key", "esc"), ("p2_talk_key", "f9")):
                with self.assertRaises(ValueError, msg=key) as cm:
                    dc.set_prefs({key: bad})
                self.assertTrue(str(cm.exception).startswith(key + ":"))

    def test_unknown_keys_are_ignored_and_a_bad_stored_value_falls_back(self):
        with isolated({"p2_output": "garbage"}) as (_, store):
            dc.set_prefs({"not_ours": 1})
            self.assertNotIn("not_ours", store)
            self.assertEqual(dc.pref("p2_output"), "paste")

    def test_hotkey_prefs_are_normalised_and_may_be_cleared(self):
        with isolated():
            dc.set_prefs({"p2_dictation_key": " F9 "})
            self.assertEqual(dc.pref("p2_dictation_key"), "f9")
            dc.set_prefs({"p2_dictation_key": ""})
            self.assertEqual(dc.pref("p2_dictation_key"), "lalt")          # cleared = back to Left Alt
            with self.assertRaises(ValueError):
                dc.set_prefs({"p2_talk_key": "lalt"})                      # already the dictation key

    def test_reset(self):
        with isolated({"p2_dictation_key": "f9"}):
            dc.reset_prefs()
            self.assertEqual(dc.pref("p2_dictation_key"), "lalt")


class AppKeyTests(unittest.TestCase):
    def test_app_key(self):
        self.assertEqual(dc.app_key("WINWORD.EXE"), "winword")
        self.assertEqual(dc.app_key(" Discord "), "discord")


class RuleCleanupTests(unittest.TestCase):
    def test_fillers_repeats_and_spacing(self):
        self.assertEqual(dc.rule_cleanup("um the the meeting is uh tomorrow , ok"), "the meeting is tomorrow, ok")

    def test_meaningful_repeats_survive(self):
        self.assertEqual(dc.rule_cleanup("that that is what I said"), "that that is what I said")
        self.assertEqual(dc.rule_cleanup("it was very very good"), "it was very very good")

    def test_lists_are_left_alone(self):
        self.assertEqual(dc.rule_cleanup("1. milk\n2. eggs"), "1. milk\n2. eggs")

    def test_empty(self):
        self.assertEqual(dc.rule_cleanup(""), "")


class CleanupTests(unittest.TestCase):
    def test_cleanup_is_rules_only_and_never_calls_an_llm(self):
        fake = FakeLLM(reply="SHOULD NOT APPEAR").install()
        try:
            self.assertEqual(dc.cleanup("um i will see you tomorrow"), ("i will see you tomorrow", "rules"))
            self.assertEqual(dc.cleanup("fine as is"), ("fine as is", "none"))
            self.assertEqual(fake.calls, [])
        finally:
            fake.remove()


if __name__ == "__main__":
    unittest.main()
