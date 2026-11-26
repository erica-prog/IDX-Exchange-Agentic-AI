"""Offline checks for the knowledge chunkers (ADR-0008, slice S1).

Run: npm run test:py

Case IDs follow the repository scheme (IDX_KB_<NNN> in method names, underscores as in test_recommend.py); the
inline fixtures mimic the pdftotext -layout output so the parsers are tested
without the PDFs, and the real extracted text is checked when present.
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from idx.knowledge.chunk import (
    CHUNK_DIR,
    METHOD_PATH,
    METRICS_PATH,
    TEXT_DIR,
    TRAINING_FOOTER,
    check_corpus,
    chunk_columns,
    chunk_method,
    chunk_metrics,
    chunk_primer,
    chunk_schema_doc,
    chunk_summaries,
    chunk_trestle,
    parse_summary,
    parse_trestle_fields,
    read_chunks,
)
from idx.knowledge.pipeline import chunk_text, cosine_similarity

PRIMER_FIXTURE = """
                Real Estate Data Analyst Primer

7. MLS Status Codes
Every listing in the MLS has a StandardStatus field that tracks where the property is in its lifecycle.

         Field Name          Example Value                               What It Means
Active                     Property is live and    Use for current inventory and supply analysis. Days on
                           available               market is actively accumulating.
Pending                    Under contract; not     Offer accepted, purchase agreement signed. Excluded from
                           yet closed              active supply. ClosePrice not yet set.
Closed                     Transaction             ClosePrice and CloseDate are populated. Use for price
                           completed               trend and volume analysis.
Back on Market             Returned to Active      Deal fell through. Property is available again. Watch for
                           after going Pending     these when analyzing DOM — the clock may have reset.
\x0cExpired                    Listing term ended      Seller did not renew with agent. Useful for analyzing
                           without a sale          overpriced or hard-to-sell properties.
Withdrawn                  Seller pulled listing   Seller chose to exit the market. May indicate a change in
                           before expiry           seller circumstances.



📌 Analyst Note
When building price trend analyses, always filter to StandardStatus = Closed.


8. Days on Market (DOM)
Days on Market is one of the most widely used metrics in real estate analytics. It measures how long
a property has been listed before going under contract or selling.

How It Is Calculated
DOM is typically calculated as the number of calendar days between the ListingContractDate and
either the date the status changed to Pending or the CloseDate, depending on the platform.
       Field Name           Example Value                               What It Means
DOM                       Days on Market          Days from listing date to Pending or Close for a single
                                                  listing period
CDOM                      Cumulative Days on      Total days across all listing periods for the same property;
                          Market                  resets only on ownership change



How to Interpret DOM
•   Very Low: 1–7 days: Extremely competitive — likely received multiple offers quickly
•   High: 60+ days: Weak demand — property may be overpriced
"""

TRESTLE_FIXTURE = """Property                                                                                      5/13/24, 11:12 AM

    Property

                ListingKey is the primary key and uniquely identifies records in the Property resource.

    Fields


      Field                                           Type                               Size    Description

                                                                                                 Finished area within the structure that is at or above the
      AboveGradeFinishedArea                          Decimal                            14.2    surface of the ground.

                                                                                                 A list or description of the accessibility features included in
      AccessibilityFeatures                           AccessibilityFeatures Enum
                                                                                                 the sale/lease.

https://api-trestle.corelogic.com/trestle/Documentation/MetaData/Resource/Property                                        Page 1 of 36
Property                                                                                      5/13/24, 11:12 AM

      AssociationFee3                               Decimal                          14.2   AssociationFee3

                                                                                            A unique identifier for this record from the immediate
      ListingKey     Key      InKey                 String                            20    system. When records are received from other systems, a
                                                                                            local key is commonly applied.

      PhotosCount                                                                           The total number of pictures or photos included with the
                        InKey                       Int32                              4    listing.

                                                                                            A list of options that describe the type of sale. i.e. Standard,
      SpecialListingConditions                      SpecialListingConditions                REO, Short Sale, Probate, Auction, NOD, etc., at the time of
                                                    Enum
                                                                                            listing.

                                                                                            The year that an occupancy permit is first granted for the
                                                                                            house or other local measure of initial habitability of the

https://api-trestle.corelogic.com/trestle/Documentation/MetaData/Resource/Property                                        Page 2 of 36
Property                                                                                      5/13/24, 11:12 AM


      YearBuilt                                     Int32                              4    build. The type definition permits an empty value.



    Expands


      Name                 Target

      BuyerAgent           Member
"""

SCHEMA_FIXTURE = """# Data schema notes

## rets_property (active listings)

| Column | Meaning | Used by |
| --- | --- | --- |
| `L_Keyword2` | **bedrooms** (confusing name) | beds filter |
| `AssociationFee` | monthly HOA fee; a missing fee is unknown, not $0 | HOA cap |

## california_sold (closed sales)

| Column | Meaning | Used by |
| --- | --- | --- |
| `ClosePrice`, `ListPrice`, `OriginalListPrice` | sale and list prices | every metric |

## Quirks the code accounts for

- **Future-dated sales.** Four rows have `CloseDate` up to 2072.
"""


class ChunkTextTest(unittest.TestCase):
    def test_IDX_KB_001_chunk_text_matches_the_prescribed_windows(self):
        text = "x" * 1300
        chunks = chunk_text(text)
        self.assertEqual([len(c) for c in chunks], [600, 600, 300])
        self.assertEqual(chunks[0][-100:], chunk_text(text)[1][:100])  # the overlap is shared
        self.assertEqual(chunk_text("short"), ["short"])
        self.assertEqual(chunk_text(""), [])
        self.assertEqual(chunk_text("abcdef", chunk_size=4, overlap=1), ["abcd", "def"])
        self.assertAlmostEqual(cosine_similarity([1, 0], [1, 0]), 1.0)
        self.assertEqual(cosine_similarity([0, 0], [1, 0]), 0.0)


class PrimerTest(unittest.TestCase):
    def test_IDX_KB_002_tables_yield_one_chunk_per_row_and_sections_their_subsections(self):
        chunks = chunk_primer(PRIMER_FIXTURE)
        by_term = {c.term: c for c in chunks}
        for status in ("Active", "Pending", "Closed", "Back on Market", "Expired", "Withdrawn"):
            self.assertIn(status, by_term, status)
            self.assertEqual(by_term[status].section, "section 7 MLS Status Codes")
        self.assertIn("Seller did not renew", by_term["Expired"].text)  # the form feed before the row is ignored
        self.assertEqual(by_term["Closed"].text, "Closed: Transaction completed. ClosePrice and CloseDate are populated. Use for price trend and volume analysis.")
        self.assertIn("BOM", by_term["Back on Market"].aliases)
        self.assertTrue(by_term["DOM"].text.startswith("DOM: Days on Market. Days from listing date to Pending or Close"))
        self.assertIn("days on market", by_term["DOM"].aliases)
        self.assertIn("cumulative days on market", [a.lower() for a in by_term["CDOM"].aliases])
        self.assertEqual(by_term["CDOM"].section, "section 8 Days on Market (DOM)")
        self.assertIn("How to Interpret DOM", by_term)
        self.assertIn("Extremely competitive", by_term["How to Interpret DOM"].text)
        self.assertEqual(by_term["Analyst Note"].section, "section 7 MLS Status Codes, Analyst Note")
        self.assertTrue(by_term["How It Is Calculated"].header.startswith("Real Estate Data Analyst Primer, section 8"))
        self.assertEqual(len({c.chunk_id for c in chunks}), len(chunks))

    def test_IDX_KB_002_real_primer_when_extracted(self):
        path = TEXT_DIR / "primer.txt"
        if not path.exists():
            self.skipTest("knowledge/text/primer.txt not extracted")
        chunks = chunk_primer(path.read_text(encoding="utf-8"))
        terms = {c.term for c in chunks}
        self.assertTrue({"DOM", "CDOM", "Active", "Withdrawn", "ListPrice", "ClosePrice", "Single Family", "Condo", "What Is an MLS?"} <= terms)
        self.assertEqual(check_corpus(chunks), [])
        self.assertTrue(all(len(c.text.split()) <= 300 for c in chunks))


class TrestleTest(unittest.TestCase):
    def test_IDX_KB_003_fields_keep_type_size_markers_and_wrapped_descriptions(self):
        fields = {f["name"]: f for f in parse_trestle_fields(TRESTLE_FIXTURE)}
        self.assertEqual(set(fields), {"AboveGradeFinishedArea", "AccessibilityFeatures", "AssociationFee3", "ListingKey", "PhotosCount", "SpecialListingConditions", "YearBuilt"})
        self.assertEqual(fields["AboveGradeFinishedArea"], {"name": "AboveGradeFinishedArea", "type": "Decimal", "size": "14.2", "key": False, "in_key_index": False, "description": "Finished area within the structure that is at or above the surface of the ground."})
        self.assertEqual(fields["AccessibilityFeatures"]["type"], "AccessibilityFeatures Enum")
        self.assertEqual(fields["AccessibilityFeatures"]["description"], "A list or description of the accessibility features included in the sale/lease.")
        self.assertEqual((fields["AssociationFee3"]["size"], fields["AssociationFee3"]["description"]), ("14.2", "AssociationFee3"))
        self.assertTrue(fields["ListingKey"]["key"] and fields["ListingKey"]["in_key_index"])
        self.assertEqual((fields["ListingKey"]["type"], fields["ListingKey"]["size"]), ("String", "20"))
        self.assertEqual((fields["PhotosCount"]["type"], fields["PhotosCount"]["size"], fields["PhotosCount"]["in_key_index"]), ("Int32", "4", True))
        self.assertEqual(fields["PhotosCount"]["description"], "The total number of pictures or photos included with the listing.")
        self.assertEqual(fields["SpecialListingConditions"]["type"], "SpecialListingConditions Enum")
        self.assertTrue(fields["SpecialListingConditions"]["description"].endswith("at the time of listing."))
        # The description that started before the page break is rejoined to the field on the next page.
        self.assertTrue(fields["YearBuilt"]["description"].startswith("The year that an occupancy permit is first granted"))
        self.assertIn("build. The type definition", fields["YearBuilt"]["description"])
        chunks = chunk_trestle(TRESTLE_FIXTURE)
        self.assertEqual(chunks[0].chunk_id, "trestle:resource")
        self.assertIn("primary key", chunks[0].text)
        key = next(c for c in chunks if c.term == "ListingKey")
        self.assertTrue(key.text.startswith("ListingKey (String, size 20, primary key): A unique identifier"))

    def test_IDX_KB_003_real_trestle_when_extracted(self):
        path = TEXT_DIR / "trestle.txt"
        if not path.exists():
            self.skipTest("knowledge/text/trestle.txt not extracted")
        fields = parse_trestle_fields(path.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(fields), 700)
        self.assertEqual([f["name"] for f in fields if not f["type"] or not f["description"]], [])
        by_name = {f["name"]: f for f in fields}
        self.assertIn("Closed", by_name["StandardStatus"]["description"])
        self.assertEqual(by_name["ClosePrice"]["type"], "Decimal")
        self.assertTrue(by_name["DaysOnMarket"]["description"].startswith("The number of days the listing is on market"))
        self.assertNotIn("BuyerAgent", by_name)  # the Expands table is not a field list


class SchemaMethodMetricTest(unittest.TestCase):
    def test_IDX_KB_007_method_rules_and_metric_definitions_cover_every_metric(self):
        if not METRICS_PATH.exists():
            self.skipTest("knowledge/text/metrics.json not exported (npx tsx scripts/knowledge/export-metrics.ts)")
        metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
        metric_chunks = chunk_metrics(metrics)
        self.assertEqual({c.chunk_id for c in metric_chunks}, {f"metric:{m['id']}" for m in metrics})
        for c in metric_chunks:
            self.assertIn(c.meta["unit"], {"usd", "usd_per_sqft", "days", "pct", "count"})
            self.assertTrue(c.text.startswith(c.term))
        method = chunk_method(METHOD_PATH.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(method), 10)
        by_term = {c.term: c for c in method}
        self.assertIn("Market verdict", by_term)
        # SIGNAL_BANDS and verdictFor in facts.ts (D59)
        for band in ("100.5%", "98.5%", "14 or fewer", "40 or more", "45% or more", "35% or more", "fewer than three signals"):
            self.assertIn(band, by_term["Market verdict"].text)
        self.assertIn("seller's market", by_term["Market verdict"].aliases)
        self.assertNotIn("Aliases:", by_term["Market verdict"].text)
        self.assertIn("DOM", by_term["Days on market, as this assistant counts it"].aliases)

    def test_IDX_KB_008_schema_chunks_name_columns_and_group_the_column_lists(self):
        chunks = chunk_schema_doc(SCHEMA_FIXTURE)
        by_id = {c.chunk_id: c for c in chunks}
        self.assertIn("schema:rets_property:l-keyword2", by_id)
        self.assertIn("bedrooms", by_id["schema:rets_property:l-keyword2"].text)
        self.assertIn("beds", by_id["schema:rets_property:l-keyword2"].aliases)
        self.assertIn("HOA fee", by_id["schema:rets_property:associationfee"].aliases)
        prices = by_id["schema:california_sold:closeprice"]
        self.assertEqual(prices.term, "ClosePrice")
        self.assertIn("ListPrice", prices.aliases)
        self.assertTrue(any(c.chunk_id.startswith("schema:notes:quirks") and "2072" in c.text for c in chunks))
        columns = chunk_columns({"california_sold": [("ListingKey", "bigint"), ("ClosePrice", "double"), ("City", "varchar"), ("ListAgentFullName", "varchar"), ("YearBuilt", "double")]})
        self.assertEqual(len(columns), 1)
        text = columns[0].text
        self.assertTrue(text.startswith("The table california_sold holds closed sales"))
        self.assertIn("california_sold has 5 columns", text)
        self.assertIn("representation (agents and offices): ListAgentFullName (varchar)", text)
        self.assertIn("location: City (varchar)", text)
        self.assertIn("sale and listing: ListingKey (bigint), ClosePrice (double)", text)
        self.assertIn("home: YearBuilt (double)", text)
        self.assertIn("columns in california_sold", columns[0].aliases)

    def test_IDX_KB_009_summary_chunks_carry_both_dates_and_the_corpus_never_holds_training_text(self):
        with_meta = "---\ncity: Pasadena\ngenerated: 2026-11-04\ndata_through: 2026-08-14\nwindow: the last 12 months\n---\n\n# Pasadena market summary\n\n## Full analysis\n\nBody text."
        meta, body = parse_summary(with_meta)
        self.assertEqual(meta["data_through"], "2026-08-14")
        self.assertTrue(body.startswith("# Pasadena"))
        tmp = Path(__file__).parent / "_tmp_summary.md"
        tmp.write_text(with_meta, encoding="utf-8")
        try:
            [chunk] = chunk_summaries([tmp])
        finally:
            tmp.unlink()
        self.assertEqual(chunk.term, "Pasadena summary")
        self.assertEqual(chunk.text, "*Full analysis*\n\nBody text.")  # the title line is dropped, headings become bold
        self.assertEqual(chunk.section, "Pasadena summary generated 2026-11-04, sales data through 2026-08-14")
        self.assertIn("Pasadena", chunk.aliases)
        self.assertEqual(chunk.meta["file"], "_tmp_summary.md")
        poisoned = chunk_primer(f"1. Test\nSome text. {TRAINING_FOOTER} | Page 3\n")
        self.assertTrue(any("training-document text" in p for p in check_corpus(poisoned)))
        if CHUNK_DIR.exists():
            written = [c for path in CHUNK_DIR.glob("*.jsonl") for c in read_chunks(path)]
            if written:
                self.assertEqual(check_corpus(written), [])
                self.assertTrue(all(c.source in {"primer", "trestle", "schema", "method", "metric", "summary"} for c in written))


if __name__ == "__main__":
    unittest.main()


class IndexFreshnessTest(unittest.TestCase):
    """IDX_KB_004: a changed source is reported stale; the cache round-trips; only changed chunks are re-embedded."""

    def _manifest_in(self, root: Path) -> dict:
        from idx.knowledge.chunk import build_manifest

        src = root / "primer.txt"
        src.write_text("DOM: Days on Market.", encoding="utf-8")
        chunk_file = root / "primer.jsonl"
        chunk_file.write_text("{}\n", encoding="utf-8")
        manifest = build_manifest({"primer": src, "summary:x.md": root / "missing.md"}, {"primer.jsonl": chunk_file}, "2026-11-04T10:00:00+00:00")
        # Paths outside the repository stay absolute, so the checks below resolve them from a root of "/".
        return manifest

    def test_IDX_KB_004_a_changed_or_vanished_source_is_reported_stale(self):
        import tempfile

        from idx.knowledge.chunk import stale_chunk_files, stale_sources

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = self._manifest_in(root)
            self.assertIsNone(manifest["sources"]["summary:x.md"]["sha256"])
            self.assertEqual(stale_sources(manifest, Path("/")), [])
            (root / "primer.txt").write_text("DOM: Days on Market, revised.", encoding="utf-8")
            [problem] = stale_sources(manifest, Path("/"))
            self.assertIn("primer.txt changed after the chunks were built", problem)
            (root / "primer.txt").unlink()
            [problem] = stale_sources(manifest, Path("/"))
            self.assertIn("is missing", problem)
            (root / "missing.md").write_text("late summary", encoding="utf-8")
            self.assertTrue(any("appeared after the chunks were built" in p for p in stale_sources(manifest, Path("/"))))
            self.assertEqual(stale_chunk_files(manifest, Path("/")), [])
            (root / "primer.jsonl").write_text('{"rebuilt": true}\n', encoding="utf-8")
            [problem] = stale_chunk_files(manifest, Path("/"))
            self.assertIn("rebuilt after the index was written", problem)

    def test_IDX_KB_004_cache_round_trip_and_freshness_verdict(self):
        import tempfile

        import numpy as np

        from idx.knowledge.chunk import Chunk
        from idx.knowledge.store import ChunkRow, KnowledgeIndex, freshness, index_from_rows, load_cache, write_cache

        chunk = Chunk("primer:8:row-dom", "primer", "Real Estate Data Analyst Primer", "section 8 Days on Market (DOM)", "DOM", "DOM: Days on Market.", ["days on market"], {"example": "Days on Market"})
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = self._manifest_in(root)
            index = index_from_rows([ChunkRow(chunk, "text-embedding-3-small", "abc", "deadbeef", [0.1, 0.2, 0.3])], "text-embedding-3-small", manifest)
            cache = root / "knowledge.npz"
            write_cache(index, cache)
            loaded = load_cache(cache)
            self.assertIsNotNone(loaded)
            self.assertEqual(loaded.chunk_ids, ["primer:8:row-dom"])
            self.assertEqual(loaded.chunks[0].aliases, ["days on market"])
            self.assertEqual(loaded.chunks[0].header, "Real Estate Data Analyst Primer, section 8 Days on Market (DOM):")
            self.assertEqual(loaded.hashes, ["abc"])
            self.assertTrue(np.allclose(loaded.matrix, np.array([[0.1, 0.2, 0.3]], dtype=np.float32)))
            self.assertEqual(loaded.manifest["built_at"], "2026-11-04T10:00:00+00:00")
            self.assertEqual(freshness(loaded, Path("/")), [])
            (root / "primer.txt").write_text("edited", encoding="utf-8")
            self.assertTrue(any("changed after the chunks were built" in p for p in freshness(loaded, Path("/"))))
            self.assertTrue(any("no source manifest" in p for p in freshness(KnowledgeIndex(model="m"), Path("/"))))
            self.assertIsNone(load_cache(root / "absent.npz"))

    def test_IDX_KB_004_only_changed_chunks_are_embedded_and_vanished_ones_dropped(self):
        from idx.cli.index_knowledge import plan_changes, source_hash_for, text_hash
        from idx.knowledge.chunk import Chunk

        a = Chunk("method:windows", "method", "t", "s", "Time windows", "Windows are measured back.", [], {})
        b = Chunk("summary:pasadena-2026-11-04", "summary", "t", "s", "Pasadena summary", "Body.", [], {"file": "pasadena-2026-11-04.md"})
        existing = {"method:windows": text_hash(a.embedding_text()), "primer:gone": "0000000000000000", "summary:pasadena-2026-11-04": "stale"}
        pending, dropped, reused, refreshed = plan_changes([a, b], existing)
        self.assertEqual([c.chunk_id for c, _ in pending], ["summary:pasadena-2026-11-04"])
        self.assertEqual(dropped, ["primer:gone"])
        self.assertEqual((reused, refreshed), (1, []))
        renamed = Chunk("method:windows", "method", "t", "s", "Time windows", "Windows are measured back.", ["window"], {})
        _, _, reused, refreshed = plan_changes([renamed], existing, {"method:windows": a})
        self.assertEqual((reused, [c.chunk_id for c in refreshed]), (1, ["method:windows"]))
        manifest = {"sources": {"method": {"path": "knowledge/method.md", "sha256": "m1"}, "summary:pasadena-2026-11-04.md": {"path": "x", "sha256": "s1"}}}
        self.assertEqual(source_hash_for(a, manifest), "m1")
        self.assertEqual(source_hash_for(b, manifest), "s1")
        self.assertIsNone(source_hash_for(Chunk("x", "trestle", "t", "s", "x", "x"), manifest))


class RetrievalTest(unittest.TestCase):
    """IDX_KB_020-022: the hybrid retriever, offline (query vectors are passed in, no OpenAI call)."""

    def _index(self):
        import numpy as np

        from idx.knowledge.chunk import Chunk
        from idx.knowledge.store import KnowledgeIndex

        chunks = [
            Chunk("primer:8:row-dom", "primer", "Primer", "section 8", "DOM", "DOM: Days on Market.", ["days on market"], {}),
            Chunk("primer:8:row-cdom", "primer", "Primer", "section 8", "CDOM", "CDOM: cumulative days on market.", ["cumulative days on market"], {}),
            Chunk("trestle:DaysOnMarket", "trestle", "Trestle", "Fields", "DaysOnMarket", "DaysOnMarket (Int32): days on market.", ["Days On Market"], {}),
            Chunk("method:time-windows", "method", "Method", "Time windows", "Time windows", "Windows are measured back from the latest sale.", ["window", "how far back"], {}),
            Chunk("summary:pasadena-2026-11-04", "summary", "Summary", "Pasadena summary", "Pasadena summary", "Pasadena sold for a median of ...", ["Pasadena"], {}),
            Chunk("method:why-and-provenance", "method", "Method", "Why? and provenance", "Why? and provenance", "After any reply, why? prints the provenance.", ["provenance"], {}),
        ]
        matrix = np.array(
            [[1.0, 0.0, 0.0], [0.95, 0.3, 0.0], [0.9, 0.1, 0.1], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.7, 0.7]],
            dtype=np.float32,
        )
        return KnowledgeIndex(model="m", chunks=chunks, hashes=["h"] * 6, matrix=matrix, manifest={})

    def test_IDX_KB_020_wording_picks_the_sources_and_terms_match_whole_phrases(self):
        from idx.knowledge.chunk import Chunk
        from idx.knowledge.search import lexical_score, normalize, source_filter

        self.assertEqual(source_filter("which column holds the HOA fee"), ["trestle", "schema"])
        self.assertEqual(source_filter("what is the StandardStatus field"), ["trestle", "schema"])
        self.assertEqual(source_filter("how do you compute the trend"), ["method", "metric"])
        self.assertEqual(source_filter("what did your Pasadena summary say"), ["summary"])
        self.assertEqual(source_filter("what did you say about La Jolla"), ["summary"])
        self.assertIsNone(source_filter("what does DOM mean"))
        dom = Chunk("x", "primer", "t", "s", "DOM", "text", ["days on market", "time on market"], {})
        self.assertEqual(lexical_score(normalize("What does DOM mean?"), dom), 1.0)
        self.assertEqual(lexical_score(normalize("how are days on market counted"), dom), 0.95 * 3)
        self.assertEqual(lexical_score(normalize("random domain question"), dom), 0.0)  # "dom" inside "domain" is not a match
        self.assertEqual(lexical_score(normalize("sale-to-list"), Chunk("y", "m", "t", "s", "Sale-to-list and list-to-close", "t", ["sale to list"], {})), 0.95 * 3)
        self.assertEqual(lexical_score(normalize("what is the"), Chunk("z", "m", "t", "s", "The", "t", ["of the"], {})), 0.0)  # stop words alone never match

    def test_IDX_KB_021_exact_terms_win_the_fusion_and_near_duplicates_are_diversified(self):
        from idx.knowledge.search import retrieve_knowledge

        index = self._index()
        # The question names CDOM; its vector is closer to the DOM row, but the exact term puts CDOM first.
        result = retrieve_knowledge(index, "what is CDOM", query_vec=[1.0, 0.05, 0.0])
        self.assertFalse(result.abstain)
        self.assertEqual(result.hits[0].chunk.chunk_id, "primer:8:row-cdom")
        self.assertIn("exact match on 'CDOM'", result.reason)
        self.assertEqual(result.sources, ["method", "primer", "summary", "trestle"])
        # Three near-identical DOM chunks: MMR still returns three, the method chunk is not pulled in above them.
        ids = [h.chunk.chunk_id for h in result.hits]
        self.assertEqual(len(ids), 3)
        self.assertNotIn("summary:pasadena-2026-11-04", ids)
        # Source filter from the wording: a summary question only sees summaries.
        result = retrieve_knowledge(index, "what did your Pasadena summary say", query_vec=[0.0, 0.0, 1.0])
        self.assertEqual([h.chunk.chunk_id for h in result.hits], ["summary:pasadena-2026-11-04"])
        self.assertEqual(result.candidates, 1)
        # An explicit source list overrides the wording.
        result = retrieve_knowledge(index, "windows", sources=["method"], query_vec=[0.0, 1.0, 0.0])
        self.assertEqual({h.chunk.source for h in result.hits}, {"method"})
        self.assertEqual(result.hits[0].chunk.chunk_id, "method:time-windows")

    def test_IDX_KB_022_off_topic_questions_abstain_by_the_floors(self):
        from idx.knowledge.search import ABS_FLOOR, retrieve_knowledge

        import numpy as np

        from idx.knowledge.chunk import Chunk
        from idx.knowledge.store import KnowledgeIndex

        index = self._index()
        far = retrieve_knowledge(index, "what is the weather tomorrow", query_vec=[-1.0, -1.0, -1.0])
        self.assertTrue(far.abstain)
        self.assertIn(f"under the floor {ABS_FLOOR}", far.reason)
        self.assertEqual(far.to_json()["results"], [])
        self.assertEqual(len(far.to_json()["shortlist"]), 1)  # nothing clears the floor; the trace still names the closest chunk
        # Every chunk scores about the same: the best one does not stand out from the corpus, so no answer.
        alike = KnowledgeIndex(
            model="m",
            chunks=[Chunk(f"primer:{i}", "primer", "t", "s", f"term {i}", "text", [], {}) for i in range(3)],
            hashes=["h"] * 3,
            matrix=np.array([[1.0, 0.1, 0.0], [1.0, 0.0, 0.1], [0.9, 0.1, 0.1]], dtype=np.float32),
            manifest={},
        )
        flat = retrieve_knowledge(alike, "something about everything", query_vec=[1.0, 0.0, 0.0])
        self.assertTrue(flat.abstain)
        self.assertIn("above the corpus average", flat.reason)
        none = retrieve_knowledge(index, "your summary of Fresno", sources=["metric"], query_vec=[0.0, 0.0, 1.0])
        self.assertTrue(none.abstain)
        self.assertEqual(none.reason, "no chunks in the requested sources")
        on_topic = retrieve_knowledge(index, "how far back do the windows go", query_vec=[0.0, 1.0, 0.0])
        self.assertFalse(on_topic.abstain)
        self.assertEqual(on_topic.hits[0].chunk.chunk_id, "method:time-windows")


class PrescribedPipelineTest(unittest.TestCase):
    """IDX_KB_035 (AC-K13): index_documents, retrieve, and rag_answer run as written, with the model calls replaced."""

    def test_IDX_KB_035_index_retrieve_and_answer_as_prescribed(self):
        from unittest import mock

        from idx.knowledge import pipeline

        vectors = {"DOM means days on market.": [1.0, 0.0], "Escrow holds the funds.": [0.0, 1.0], "what is DOM": [0.9, 0.1]}
        with mock.patch.object(pipeline, "get_embedding", side_effect=lambda text: vectors[text]):
            index = pipeline.index_documents([{"title": "Primer", "content": "DOM means days on market."}, {"title": "Primer", "content": "Escrow holds the funds."}])
            self.assertEqual([(d["source"], d["chunk"]) for d in index], [("Primer", "DOM means days on market."), ("Primer", "Escrow holds the funds.")])
            self.assertEqual(index[0]["embedding"], [1.0, 0.0])
            top = pipeline.retrieve("what is DOM", index, top_k=1)
            self.assertEqual([d["chunk"] for d in top], ["DOM means days on market."])
            both = pipeline.retrieve("what is DOM", index, top_k=4)
            self.assertEqual(len(both), 2)

            class FakeCompletions:
                def __init__(self):
                    self.prompts = []

                def create(self, model, messages):
                    self.prompts.append((model, messages[0]["content"]))
                    return mock.Mock(choices=[mock.Mock(message=mock.Mock(content="DOM is days on market."))])

            fake = FakeCompletions()
            client = mock.Mock()
            client.chat.completions = fake
            with mock.patch("openai.OpenAI", return_value=client):
                answer = pipeline.rag_answer("what is DOM", index)
        self.assertEqual(answer, "DOM is days on market.")
        model, prompt = fake.prompts[0]
        self.assertTrue(prompt.startswith("Answer using only the context below:\n\nDOM means days on market."))
        self.assertTrue(prompt.endswith("Question: what is DOM"))
        self.assertIn("Escrow holds the funds.", prompt)  # the prescribed retrieve returns top 4; both windows are context
