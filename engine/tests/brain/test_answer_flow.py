"""The brain follows answer_mode: which questions get a live search, a model-requested search, an honest "no answer".
Offline: the model, the search and the voice are fakes."""
import os
import tempfile
import types
import unittest

os.environ.setdefault("LYRA_DATA_DIR", tempfile.mkdtemp(prefix="lyra-test-"))

from engine.tools_bench import _stubs  # noqa: E402

_stubs.install()
brain = _stubs.import_with_stubs("engine.brain.brain")


class FlowTests(unittest.TestCase):
    def setUp(self):
        self.searches, self.sent, self.spoken = [], [], []
        self.script = []                                   # replies the fake model gives, in order
        self.saved = {k: getattr(brain, k) for k in ("_get_client", "_stream_reply", "_chat_completion", "_live_search")}

        def fake_search(query, with_card=False, show=None):
            self.searches.append((query, with_card, with_card if show is None else show))
            return "1. Source A: the answer is 42." if self.search_result else ""
        self.search_result = True

        def fake_stream(client, model, messages, on_text, max_tokens=None, max_sentences=0):
            self.sent.append(messages)
            reply = self.script.pop(0)
            for i in range(0, len(reply), 7):
                on_text(reply[i:i + 7])
            return reply

        def fake_chat(client, model, messages, max_tokens=None):
            self.sent.append(messages)
            msg = types.SimpleNamespace(content=self.script.pop(0))
            return types.SimpleNamespace(choices=[types.SimpleNamespace(message=msg)])

        brain._get_client = lambda provider=None: (object(), "fake-model")
        brain._stream_reply = fake_stream
        brain._chat_completion = fake_chat
        brain._live_search = fake_search

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(brain, k, v)

    def ask(self, prompt, intent="unknown", stream=True):
        history = []
        spoken = []
        reply = brain.ask_brain(prompt, history, intent, spoken.append if stream else None)
        return reply, "".join(spoken)

    def last_user_message(self):
        return self.sent[-1][-1]["content"]

    def test_a_fact_question_searches_without_a_card_and_answers_from_the_results(self):
        self.script = ["The president is Emmanuel Macron."]
        reply, spoken = self.ask("who is the president of france", "research")
        self.assertEqual(self.searches, [("who is the president of france", False, False)])      # quiet: no results bar for a plain fact
        self.assertIn("Live Search Data", self.last_user_message())
        self.assertIn("could not find a reliable answer", self.last_user_message())
        self.assertEqual(spoken, reply)

    def test_small_talk_never_searches(self):
        self.script = ["I'm doing great."]
        self.ask("how are you", "chat")
        self.assertEqual(self.searches, [])

    def test_a_how_question_is_answered_from_knowledge(self):
        self.script = ["Rockets push gas out one way and move the other."]
        self.ask("how does a rocket engine really work", "chat")
        self.assertEqual(self.searches, [])

    def test_the_model_can_ask_for_a_search_and_nothing_of_it_is_spoken(self):
        self.script = ["[[SEARCH: nba draft lottery rules]]", "The worst teams get the best odds."]
        reply, spoken = self.ask("how does the nba draft lottery work", "chat")
        self.assertEqual(self.searches, [("nba draft lottery rules", False, False)])
        self.assertEqual(reply, "The worst teams get the best odds.")
        self.assertEqual(spoken, "The worst teams get the best odds.")
        self.assertNotIn("[[", spoken)
        self.assertIn("Live Search Data", self.last_user_message())

    def test_a_requested_search_that_finds_nothing_is_honest(self):
        self.search_result = False
        self.script = ["[[SEARCH: something obscure]]"]
        reply, spoken = self.ask("how does the nba draft lottery work", "chat")
        self.assertIn("reliable answer", reply)
        self.assertEqual(spoken, reply)

    def test_the_search_hint_is_only_given_for_knowledge_questions(self):
        self.script = ["Fine."]
        self.ask("how are you", "chat")
        self.assertNotIn("[[SEARCH", self.sent[-1][0]["content"])
        self.script = ["Fine."]
        self.ask("how does the nba draft lottery work", "chat")
        self.assertIn("[[SEARCH", self.sent[-1][0]["content"])

    def test_non_streaming_path_also_handles_the_marker(self):
        self.script = ["[[SEARCH: nba draft lottery rules]]", "The worst teams get the best odds."]
        reply, _ = self.ask("how does the nba draft lottery work", "chat", stream=False)
        self.assertEqual(reply, "The worst teams get the best odds.")
        self.assertEqual(len(self.searches), 1)


class ResultsBarTests(unittest.TestCase):
    """The island's results bar opens only for named things and explicit searches, not for every question."""

    def setUp(self):
        self.pushed = []
        import engine.features.web.web_island as web_island
        import engine.bridge.ui_bridge as ui_bridge
        self.web_island, self.ui_bridge = web_island, ui_bridge
        self.saved = (web_island.gather, getattr(ui_bridge, "push_search_results", None))
        web_island.gather = lambda q, n=4, want_card=True: ([{"title": "T", "source": "s.com", "url": "https://s.com", "description": "d", "provider": "x"}], None)
        ui_bridge.push_search_results = lambda *a, **k: self.pushed.append(a[0])

    def tearDown(self):
        self.web_island.gather = self.saved[0]
        self.ui_bridge.push_search_results = self.saved[1]

    def test_a_plain_fact_is_searched_quietly(self):
        ctx = brain._live_search("who is the president of france")
        self.assertIn("s.com", ctx)
        self.assertEqual(self.pushed, [])

    def test_a_named_thing_or_explicit_search_shows_the_bar(self):
        brain._live_search("tom holland", with_card=True)
        brain._live_search("cheap flights", show=True)
        self.assertEqual(self.pushed, ["tom holland", "cheap flights"])


if __name__ == "__main__":
    unittest.main()
