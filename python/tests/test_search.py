"""Offline checks for the embedding ranking, diversification, and text handling (no OpenAI call).

Run: npm run test:py
"""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import numpy as np

from idx.embeddings.client import clean_text
from idx.embeddings.search import best_sentence, candidate_conditions, cosine_scores, find_similar_listings, mmr, rank_listings
from idx.embeddings.store import EmbeddingIndex, load_cache, write_cache
from idx.embeddings.text import build_listing_text, build_query_text, split_sentences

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
        self.assertEqual(mmr(QUERY, [], np.zeros((0, 0)), 5), [])


class MmrTest(unittest.TestCase):
    def test_mmr_prefers_a_different_listing_over_a_near_duplicate(self):
        ids = ["plan-a", "plan-a-copy", "cabin"]
        matrix = np.array([[1.0, 0.0, 0.0], [0.99, 0.01, 0.0], [0.6, 0.8, 0.0]])
        query = [1.0, 0.1, 0.0]
        plain = [lid for lid, _ in rank_listings(query, list(zip(ids, matrix.tolist())), top_k=2)]
        diverse = [lid for lid, _ in mmr(query, ids, matrix, top_k=2, lam=0.5)]
        self.assertEqual(set(plain), {"plan-a", "plan-a-copy"})
        self.assertEqual(diverse[0] in {"plan-a", "plan-a-copy"}, True)
        self.assertEqual(diverse[1], "cabin")

    def test_mmr_keeps_relevance_scores_not_mmr_scores(self):
        ids = ["a", "b"]
        matrix = np.array([[1.0, 0.0], [0.0, 1.0]])
        scores = dict(mmr([1.0, 0.0], ids, matrix, top_k=2))
        self.assertAlmostEqual(scores["a"], 1.0)
        self.assertAlmostEqual(scores["b"], 0.0)


class SentenceTest(unittest.TestCase):
    def test_split_sentences_drops_fragments_and_caps_count(self):
        remarks = "Must see! Wrapped in pines and rich with character, this vintage A-frame has iconic mountain design. " + "A long sentence about the kitchen and the views from the deck. " * 20
        sentences = split_sentences(remarks)
        self.assertEqual(sentences[0], "Wrapped in pines and rich with character, this vintage A-frame has iconic mountain design.")
        self.assertEqual(len(sentences), 12)
        self.assertEqual(split_sentences(None), [])

    def test_best_sentence_picks_the_closest_sentence_of_that_listing(self):
        index = EmbeddingIndex(model="m")
        index.listing_ids = ["L1"]
        index.listing_matrix = np.array([[1.0, 0.0]], dtype=np.float32)
        index.sentence_listing_ids = ["L1", "L1", "L2"]
        index.sentence_texts = ["about the kitchen", "wrapped in pines", "other listing"]
        index.sentence_matrix = np.array([[0.0, 1.0], [1.0, 0.1], [1.0, 0.0]], dtype=np.float32)
        text, score = best_sentence([1.0, 0.0], index, "L1")
        self.assertEqual(text, "wrapped in pines")
        self.assertGreater(score, 0.9)
        self.assertIsNone(best_sentence([1.0, 0.0], index, "L3"))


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

    def test_query_template_mirrors_the_listing_shape_only_with_filters(self):
        self.assertEqual(build_query_text("quiet cabin", None), "quiet cabin")
        self.assertEqual(build_query_text("quiet cabin", {"city": "Big Bear Lake", "type": "Cabin", "beds": 2}), "Cabin in Big Bear Lake, CA. 2 beds. quiet cabin")

    def test_clean_text_collapses_newlines_and_caps_length(self):
        self.assertEqual(clean_text(" a\nb "), "a b")
        self.assertEqual(len(clean_text("x" * 9000)), 8000)


class CacheTest(unittest.TestCase):
    def test_cache_round_trips(self):
        index = EmbeddingIndex(model="m")
        index.listing_ids = ["L1", "L2"]
        index.listing_hashes = ["h1", "h2"]
        index.listing_matrix = np.array([[1.0, 0.0], [0.0, 1.0]], dtype=np.float32)
        index.sentence_listing_ids = ["L1"]
        index.sentence_texts = ["wrapped in pines"]
        index.sentence_matrix = np.array([[0.5, 0.5]], dtype=np.float32)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cache.npz"
            write_cache(index, path)
            loaded = load_cache(path)
            self.assertEqual(loaded.listing_ids, ["L1", "L2"])
            self.assertEqual(loaded.sentence_texts, ["wrapped in pines"])
            self.assertTrue(np.allclose(loaded.listing_matrix, index.listing_matrix))
            self.assertEqual(cosine_scores([1.0, 0.0], loaded.listing_matrix).tolist(), [1.0, 0.0])
            self.assertIsNone(load_cache(Path(tmp) / "missing.npz"))



class CandidateFilterTest(unittest.TestCase):
    def test_IDX_SEM_001_hybrid_searches_apply_the_new_filters_with_bound_parameters(self):
        conditions, params = candidate_conditions({"city": "Irvine", "maxBeds": 3, "minLotSqft": 5000, "minYearBuilt": 2001, "maxYearBuilt": 2020, "schoolDistrict": "Walnut_Valley%", "fireplace": "True", "newConstruction": "True", "waterfront": "True"})
        for condition in ("L_Keyword2 <= :max_beds", "LotSizeSquareFeet >= :min_lot", "YearBuilt >= :min_year", "YearBuilt <= :max_year", "HighSchoolDistrict LIKE :district", "FireplaceYN IN :flags", "NewConstructionYN IN :flags"):
            self.assertIn(condition, conditions)
        self.assertEqual(params["district"], "%Walnut\\_Valley\\%%")
        self.assertFalse(any("Waterfront" in c for c in conditions), "the active feed has no waterfront column")
        self.assertEqual(candidate_conditions({})[0], ["L_Status = 'Active'"])


if __name__ == "__main__":
    unittest.main()
