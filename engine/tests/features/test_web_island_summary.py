"""web_island.spoken_summary: with a knowledge card Lyra tells the first sentences about it; without one a short line."""
import unittest

from engine.features.web import web_island


class SpokenSummaryTests(unittest.TestCase):
    def test_card_is_read_out(self):
        card = {"title": "Tom Holland", "extract": "Thomas Stanley Holland is a British actor. He plays Spider-Man. Born in 1996."}
        self.assertEqual(web_island.spoken_summary("tom holland", card),
                         "Tom Holland. Thomas Stanley Holland is a British actor. He plays Spider-Man.")

    def test_a_shortened_half_sentence_is_dropped(self):
        card = {"title": "X", "extract": "X is a thing. It is known for being the highest-grossin\u2026"}
        self.assertEqual(web_island.spoken_summary("x", card), "X is a thing.")

    def test_no_card_no_results_is_honest(self):
        self.assertEqual(web_island.spoken_summary("cats", None), "Here is what I found for cats.")
        self.assertEqual(web_island.spoken_summary("cats", {"title": "Cats", "extract": ""}, []), "Here is what I found for cats.")

    def test_results_without_a_card_are_read_out(self):
        rows = [{"source": "bbc.com", "description": "Cats are small carnivorous mammals kept as pets. They sleep a lot."}]
        self.assertEqual(web_island.spoken_summary("cats", None, rows), "According to bbc.com: Cats are small carnivorous mammals kept as pets.")

    def test_results_with_only_short_snippets_get_a_count(self):
        rows = [{"source": "x.com", "description": "Cats."}, {"source": "y.com", "description": ""}]
        self.assertEqual(web_island.spoken_summary("cats", None, rows), "I found 2 results for cats.")

    def test_parse_query_only_asks_for_the_card_for_named_things(self):
        self.assertEqual(web_island.parse_query("who is tom holland"), "tom holland")
        self.assertEqual(web_island.parse_query("search google for cats"), "cats")
        for q in ("what is playing right now", "what's my battery", "what is the price of bitcoin", "how does a rocket work"):
            self.assertEqual(web_island.parse_query(q), "", q)

    def test_the_last_searches_are_cached(self):
        import engine.brain.search as search
        import engine.features.web.web_card as web_card
        calls = []
        web_island._CACHE.clear()
        orig = (search.web_search_results, web_card.build)
        search.web_search_results = lambda q, max_results=5: calls.append(q) or [{"url": "https://a.com", "title": "A", "source": "a.com"}]
        web_card.build = lambda q: None
        try:
            first = web_island.gather("cats")
            second = web_island.gather("Cats")
        finally:
            search.web_search_results, web_card.build = orig
            web_island._CACHE.clear()
        self.assertEqual(first, second)
        self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
