"""Offline checks for the Week 6 ranking (no OpenAI call).

Run: venv/bin/python -m unittest discover -s python -p "test_*.py"
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from week6.embeddings import build_listing_text, clean_text  # noqa: E402
from week6.search import find_similar_listings, rank_listings  # noqa: E402

LISTINGS = [
    ("cabin", [0.9, 0.1, 0.0]),
    ("condo", [0.0, 1.0, 0.0]),
    ("craftsman", [0.8, 0.3, 0.1]),
    ("zero", [0.0, 0.0, 0.0]),
]
QUERY = [1.0, 0.2, 0.0]


class RankingTest(unittest.TestCase):
    def test_most_similar_first(self):
        self.assertEqual(find_similar_listings("", LISTINGS, top_k=2, query_vec=QUERY), ["cabin", "craftsman"])

    def test_numpy_ranking_matches_sklearn(self):
        expected = find_similar_listings("", LISTINGS, top_k=4, query_vec=QUERY)
        self.assertEqual([lid for lid, _ in rank_listings(QUERY, LISTINGS, top_k=4)], expected)

    def test_scores_are_cosine_and_zero_vector_is_safe(self):
        scores = dict(rank_listings(QUERY, LISTINGS, top_k=4))
        self.assertAlmostEqual(scores["condo"], 0.2 / (1.04**0.5), places=6)
        self.assertEqual(scores["zero"], 0.0)

    def test_empty_index(self):
        self.assertEqual(rank_listings(QUERY, [], top_k=5), [])


class ListingTextTest(unittest.TestCase):
    def test_combines_structured_facts_and_remarks(self):
        text = build_listing_text(
            {
                "L_Type_": "Cabin",
                "L_City": "Oroville",
                "L_Keyword2": 3,
                "LM_Dec_3": 1.0,
                "LM_Int2_3": 950,
                "YearBuilt": 1945,
                "L_SystemPrice": 199000,
                "L_Remarks": "Knotty pine interior.",
            }
        )
        self.assertIn("Cabin in Oroville, CA.", text)
        self.assertIn("Price: $199,000.", text)
        self.assertTrue(text.endswith("Knotty pine interior."))

    def test_clean_text_collapses_newlines_and_caps_length(self):
        self.assertEqual(clean_text(" a\nb "), "a b")
        self.assertEqual(len(clean_text("x" * 9000)), 8000)


if __name__ == "__main__":
    unittest.main()
