"""answer_mode.decide(): the one place that says how a question is answered. About 60 real English questions."""
import time
import unittest

from engine.brain import answer_mode as am
from engine.brain.answer_mode import CARD, CHAT, EXPLICIT, LOCAL, SEARCH

CASES = [
    # explicit searches
    ("search google for tom holland", EXPLICIT, "tom holland"),
    ("search the web for best pizza in rome", EXPLICIT, "best pizza in rome"),
    ("look up quantum computing on google", EXPLICIT, "quantum computing"),
    ("google search for cheap flights", EXPLICIT, "cheap flights"),
    ("please search the internet for python tutorials", EXPLICIT, "python tutorials"),
    # named things: knowledge card + spoken intro
    ("who is tom holland", CARD, "tom holland"),
    ("who was albert einstein", CARD, "albert einstein"),
    ("what is python", SEARCH, None),                          # a fact: searched quietly, answered out loud, no results bar
    ("what's the matrix", SEARCH, None),
    ("what is love", SEARCH, None),
    ("what are black holes", SEARCH, None),
    ("when was albert einstein born", SEARCH, None),
    ("where is machu picchu", CARD, "machu picchu"),
    ("tell me about dune", CARD, "dune"),
    ("tell me more about the eiffel tower", CARD, "the eiffel tower"),
    ("give me info on elon musk", CARD, "elon musk"),
    ("do you know anything about one piece", CARD, "one piece"),
    ("is arcane an anime", CARD, "is arcane an anime"),
    ("where can I watch dune", CARD, "where can I watch dune"),
    ("is inception a movie", CARD, "is inception a movie"),
    # facts: a live search and a spoken answer
    ("what is the capital of france", SEARCH, None),
    ("who is the president of france", SEARCH, None),
    ("when was the eiffel tower built", SEARCH, None),
    ("how many people live in japan", SEARCH, None),
    ("how old is tom holland", SEARCH, None),
    ("how much is a tesla", SEARCH, None),
    ("who won the world cup", SEARCH, None),
    ("what is the price of bitcoin", SEARCH, "what is the price of bitcoin"),
    ("what's the latest news about openai", SEARCH, None),
    ("what is the score of the lakers game", SEARCH, None),
    # knowledge from the model, no search
    ("how does a rocket work", CHAT, ""),
    ("why is the sky blue", CHAT, ""),
    ("how do i make pasta", CHAT, ""),
    ("explain recursion to me", CHAT, ""),
    ("can dogs eat grapes", CHAT, ""),
    # small talk
    ("how are you", CHAT, ""),
    ("hello", CHAT, ""),
    ("tell me a joke", CHAT, ""),
    ("thank you", CHAT, ""),
    ("who are you", CHAT, ""),
    # the PC, the user, music, timers: never a web question
    ("what's my battery", LOCAL, ""),
    ("what is playing right now", LOCAL, ""),
    ("what time is it", LOCAL, ""),
    ("what's the weather", LOCAL, ""),
    ("what's the weather like in casablanca", LOCAL, ""),
    ("where is my downloads folder", LOCAL, ""),
    ("who am i", LOCAL, ""),
    ("where am i", LOCAL, ""),
    ("what is this", LOCAL, ""),
    ("what's on my screen", LOCAL, ""),
    ("what are my timers", LOCAL, ""),
    ("when is my next alarm", LOCAL, ""),
    ("who is playing the song", LOCAL, ""),
    ("what is my ip", LOCAL, ""),
    ("what is the volume", LOCAL, ""),
    # maths and YouTube have their own handlers
    ("what is 15 percent of 240", LOCAL, ""),
    ("what's 12 times 8", LOCAL, ""),
    ("search tom holland interview on youtube", LOCAL, ""),
    # nobody to refer to
    ("how old is he", CHAT, ""),
]


class DecideTests(unittest.TestCase):
    def test_the_question_list(self):
        wrong = []
        for text, mode, query in CASES:
            d = am.decide(text)
            if d.mode != mode or (query is not None and mode in (EXPLICIT, CARD, SEARCH) and d.query != query):
                wrong.append((text, mode, query, d.mode, d.query))
        self.assertEqual(wrong, [])

    def test_never_raises(self):
        for bad in (None, "", "   ", "?", "a" * 5000):
            self.assertIn(am.decide(bad).mode, (CHAT, LOCAL, SEARCH, CARD, EXPLICIT))

    def test_old_fastpath_contract(self):
        self.assertEqual(am.route_name("who is tom holland"), "research")
        self.assertEqual(am.route_name("how does a rocket work"), "chat")
        self.assertIsNone(am.route_name("what's my battery"))
        self.assertIsNone(am.route_name("open spotify"))


class TopicTests(unittest.TestCase):
    def setUp(self):
        am.clear_topic()
        am.clear_ambiguity()

    def test_followup_uses_the_topic(self):
        am.set_topic("Tom Holland")
        self.assertEqual(am.resolve_followup("how old is he"), "how old is Tom Holland")
        self.assertEqual(am.resolve_followup("what's his latest movie"), "what's Tom Holland's latest movie")
        self.assertEqual(am.resolve_followup("where was he born"), "where was Tom Holland born")

    def test_pc_commands_are_not_followups(self):
        am.set_topic("Tom Holland")
        for text in ("turn it off", "is it on", "play it", "open it", "what's playing"):
            self.assertEqual(am.resolve_followup(text), "", text)

    def test_no_topic_no_rewrite(self):
        self.assertEqual(am.resolve_followup("how old is he"), "")

    def test_topic_expires(self):
        am.set_topic("Tom Holland")
        am._topic["at"] = time.time() - 10_000
        self.assertEqual(am.get_topic(), "")

    def test_a_new_topic_replaces_the_old_one(self):
        am.set_topic("Tom Holland")
        am.remember_topic_from(am.Decision(CARD, "dune"), None)
        self.assertEqual(am.get_topic(), "dune")
        am.remember_topic_from(am.Decision(CARD, "dune"), {"title": "Dune (2021 film)"})
        self.assertEqual(am.get_topic(), "Dune (2021 film)")


class AmbiguityTests(unittest.TestCase):
    OPTIONS = ["Mercury (planet)", "Mercury (element)", "Mercury (mythology)", "Freddie Mercury"]

    def setUp(self):
        am.clear_ambiguity()

    def test_answer_by_word(self):
        am.set_ambiguity("mercury", self.OPTIONS)
        self.assertEqual(am.answer_ambiguity("the planet"), "tell me about Mercury (planet)")

    def test_answer_by_number(self):
        am.set_ambiguity("mercury", self.OPTIONS)
        self.assertEqual(am.answer_ambiguity("the second one"), "tell me about Mercury (element)")

    def test_answer_by_name(self):
        am.set_ambiguity("mercury", self.OPTIONS)
        self.assertEqual(am.answer_ambiguity("freddie"), "tell me about Freddie Mercury")

    def test_a_new_question_is_not_an_answer(self):
        am.set_ambiguity("mercury", self.OPTIONS)
        self.assertEqual(am.answer_ambiguity("what is the capital of france and what is its population"), "")
        self.assertEqual(am.pending_options(), [])          # cleared: the user moved on

    def test_no_pending_means_nothing(self):
        self.assertEqual(am.answer_ambiguity("the planet"), "")


if __name__ == "__main__":
    unittest.main()
