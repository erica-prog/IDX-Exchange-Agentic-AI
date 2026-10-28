"""Recommendation rubric, comps, and seed checks without a database or OpenAI call."""

from __future__ import annotations

import unittest

import numpy as np

from idx.embeddings.store import EmbeddingIndex
from idx.recommend.comps import comp_assessment, comp_window, verdict
from idx.recommend.engine import criteria_seed, describe_criteria, shift_vector, sold_seed_facts
from idx.recommend.score import PROFILES, STRUCTURED_PROFILE, apply_comp_penalty, calculate_similarity_score, score_breakdown, zip_region

TARGET = {"L_SystemPrice": 500_000, "L_Keyword2": 3, "L_City": "Hemet", "L_Zip": "92543", "LM_Int2_3": 1_500}


class RubricTest(unittest.TestCase):
    def test_IDX_REC_001_price_tiers_at_their_boundaries(self):
        same = {**TARGET}
        self.assertEqual(calculate_similarity_score(TARGET, same, 0.0), 20 + 15 + 15)
        self.assertEqual(calculate_similarity_score(TARGET, {**TARGET, "L_SystemPrice": 549_999}, 0.0), 50)
        self.assertEqual(calculate_similarity_score(TARGET, {**TARGET, "L_SystemPrice": 550_000}, 0.0), 42)
        self.assertEqual(calculate_similarity_score(TARGET, {**TARGET, "L_SystemPrice": 649_999}, 0.0), 42)
        self.assertEqual(calculate_similarity_score(TARGET, {**TARGET, "L_SystemPrice": 650_000}, 0.0), 35)
        self.assertEqual(calculate_similarity_score(TARGET, {**TARGET, "L_SystemPrice": 800_000}, 0.0), 30)

    def test_IDX_REC_002_beds_city_and_semantic_weights(self):
        other = {"L_SystemPrice": 2_000_000, "L_Keyword2": 5, "L_City": "Irvine"}
        self.assertEqual(calculate_similarity_score(TARGET, other, 0.0), 0)
        self.assertEqual(calculate_similarity_score(TARGET, other, 1.0), 40)
        self.assertEqual(calculate_similarity_score(TARGET, {**other, "L_Keyword2": 3}, 0.5), 15 + 20)

    def test_IDX_REC_003_breakdown_matches_the_rubric_and_names_each_part(self):
        b = score_breakdown(TARGET, {**TARGET, "L_SystemPrice": 540_000}, 0.5, "baseline")
        self.assertEqual(b.total, calculate_similarity_score(TARGET, {**TARGET, "L_SystemPrice": 540_000}, 0.5))
        self.assertIn("price within $50k", b.notes)
        self.assertIn("same bed count", b.notes)
        self.assertIn("same city", b.notes)

    def test_IDX_REC_004_tuned_profile_spends_city_points_on_region_and_size(self):
        neighbour = {**TARGET, "L_City": "San Jacinto", "L_Zip": "92582", "LM_Int2_3": 1_600, "L_Keyword2": 4}
        b = score_breakdown(TARGET, neighbour, 0.5, "tuned")
        self.assertEqual(b.city, 0)
        self.assertEqual(b.region, 5)
        self.assertEqual(b.size, 10)
        self.assertEqual(b.beds, 5)
        apply_comp_penalty(b, 22.0, "tuned")
        self.assertEqual(b.comps, -5)
        h = score_breakdown(TARGET, neighbour, 0.5, "baseline")
        apply_comp_penalty(h, 22.0, "baseline")
        self.assertEqual(h.comps, 0)
        self.assertIsNone(zip_region(None))
        self.assertEqual(zip_region("92543-1234"), "925")


class CompsTest(unittest.TestCase):
    def test_IDX_REC_005_overpriced_and_underpriced_candidates_get_the_right_sign(self):
        over = comp_assessment(300.0, 12, 1_500, 585_000)  # comp price 450,000
        under = comp_assessment(300.0, 12, 1_500, 360_000)
        self.assertEqual(over["comp_price"], 450_000)
        self.assertEqual(over["delta_pct"], 30.0)
        self.assertEqual(over["verdict"], "well above comps")
        self.assertEqual(under["delta_pct"], -20.0)
        self.assertEqual(under["verdict"], "well below comps")
        self.assertEqual(comp_assessment(300.0, 12, 1_500, 455_000)["verdict"], "in line with comps")

    def test_IDX_REC_006_too_few_comps_means_no_delta(self):
        thin = comp_assessment(300.0, 2, 1_500, 585_000)
        self.assertIsNone(thin["delta_pct"])
        self.assertEqual(thin["verdict"], "not enough comparable sales")
        self.assertEqual(comp_assessment(None, 0, 1_500, 500_000)["comp_price"], None)
        self.assertEqual(verdict(8.0), "above comps")
        self.assertEqual(verdict(-8.0), "below comps")

    def test_IDX_REC_007_comp_window_is_anchored_to_the_data(self):
        self.assertEqual(comp_window("2026-08-14", 6), ("2026-02-14", "2026-08-14"))
        self.assertEqual(comp_window("2026-01-31", 6), ("2025-07-28", "2026-01-31"))


class SeedTest(unittest.TestCase):
    def test_IDX_REC_008_criteria_seed_uses_the_budget_midpoint_or_ninety_percent_of_the_cap(self):
        facts, _ = criteria_seed({"city": "Hemet", "maxPrice": 500_000, "beds": 3}, np.zeros(3))
        self.assertEqual(facts["L_SystemPrice"], 450_000)
        self.assertEqual(facts["L_City"], "Hemet")
        facts2, _ = criteria_seed({"minPrice": 400_000, "maxPrice": 600_000}, np.zeros(3))
        self.assertEqual(facts2["L_SystemPrice"], 500_000)
        self.assertEqual(describe_criteria({"type": "Condominium", "city": "Irvine", "beds": 2, "maxPrice": 1_000_000, "description": "walkable"}), "Condo in Irvine, CA. 2 beds. Price around $900,000. walkable")

    def test_IDX_REC_009_feedback_shifts_the_seed_toward_liked_and_away_from_disliked(self):
        index = EmbeddingIndex(model="m")
        index.listing_ids = ["a", "b"]
        index.listing_matrix = np.array([[1.0, 0.0], [0.0, 1.0]], dtype=np.float32)
        shifted = shift_vector(np.array([0.5, 0.5]), index, like=["a"], dislike=["b"])
        self.assertTrue(np.allclose(shifted, [1.0, 0.0]))
        same = shift_vector(np.array([0.5, 0.5]), index, like=["missing"], dislike=[])
        self.assertTrue(np.allclose(same, [0.5, 0.5]))



class SoldSeedTest(unittest.TestCase):
    """ADR-0007: a sold home seeds recommendations on structured facts only."""

    def test_IDX_REC_014_structured_profile_scores_price_beds_place_size_and_type_without_semantics(self):
        twin = score_breakdown({**TARGET, "L_Type_": "Condominium"}, {**TARGET, "L_Type_": "Condominium"}, 0.9, STRUCTURED_PROFILE)
        self.assertEqual(twin.total, 100)
        self.assertEqual(twin.semantic, 0)
        self.assertNotIn("reads alike", " ".join(twin.notes))
        near = score_breakdown(TARGET, {**TARGET, "L_SystemPrice": 600_000, "L_Keyword2": 4, "L_City": "San Jacinto", "L_Zip": "92582", "LM_Int2_3": 1_800}, 0.0, STRUCTURED_PROFILE)
        self.assertEqual((near.price, near.beds, near.city, near.region, near.size, near.type), (18, 10, 0, 10, 10, 0))
        far = score_breakdown(TARGET, {**TARGET, "L_SystemPrice": 2_000_000}, 0.0, STRUCTURED_PROFILE)
        self.assertEqual(far.price, 0)
        self.assertIn("price differs by 300%", far.notes)
        self.assertNotIn(STRUCTURED_PROFILE, PROFILES, "the pairwise evaluation and --profile are unchanged")
        self.assertEqual(score_breakdown(TARGET, TARGET, 0.5, "baseline").type, 0)

    def test_IDX_REC_015_a_sale_becomes_seed_facts_with_the_close_price_as_the_price(self):
        facts = sold_seed_facts({"ListingKey": 9002, "City": "Pasadena", "PostalCode": "91101", "ClosePrice": 840000.0, "CloseDate": "2026-08-12", "BedroomsTotal": 2.0, "LivingArea": 1100.0, "PropertySubType": "Condominium"})
        self.assertEqual(facts["L_ListingID"], "sold:9002")
        self.assertEqual((facts["L_SystemPrice"], facts["L_Keyword2"], facts["LM_Int2_3"], facts["L_Type_"]), (840_000, 2, 1_100, "Condominium"))
        self.assertEqual(facts["close_date"], "2026-08-12")
        sparse = sold_seed_facts({"ListingKey": 1, "ClosePrice": 500000, "BedroomsTotal": None, "LivingArea": 0})
        self.assertIsNone(sparse["L_Keyword2"])
        self.assertIsNone(sparse["LM_Int2_3"])


if __name__ == "__main__":
    unittest.main()
