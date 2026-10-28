"""Hybrid similarity: structured facts plus embedding similarity.

`calculate_similarity_score` is the original rubric, kept as written. `score_breakdown`
returns the same points itemized, for the "why this one?" explanation, and adds
a tuned profile whose "same city" points are spent on region and size tiers,
because 42 of the 100 sample listings are alone in their city.
"""

from __future__ import annotations

from dataclasses import dataclass, field

PROFILES = ("baseline", "tuned")
# For a seed with no description to embed (a sold home, ADR-0007): price, size, beds, type and place only.
# Not in PROFILES, so the pairwise evaluation and the --profile flag are unchanged.
STRUCTURED_PROFILE = "structured"


def calculate_similarity_score(target: dict, candidate: dict, sem_sim: float) -> float:
    score = 0.0
    # Structured similarity (60% of total score)
    price_diff = abs(target["L_SystemPrice"] - candidate["L_SystemPrice"])
    if price_diff < 50_000:
        score += 20
    elif price_diff < 150_000:
        score += 12
    elif price_diff < 300_000:
        score += 5
    if target["L_Keyword2"] == candidate["L_Keyword2"]:
        score += 15  # same bed count
    if target["L_City"] == candidate["L_City"]:
        score += 15  # same city
    # Semantic similarity (40% of total score)
    score += sem_sim * 40
    return score


@dataclass
class Breakdown:
    price: float = 0.0
    beds: float = 0.0
    city: float = 0.0
    region: float = 0.0
    size: float = 0.0
    type: float = 0.0
    semantic: float = 0.0
    comps: float = 0.0
    notes: list[str] = field(default_factory=list)

    @property
    def total(self) -> float:
        return round(self.price + self.beds + self.city + self.region + self.size + self.type + self.semantic + self.comps, 2)

    def to_dict(self) -> dict:
        return {
            "price": self.price,
            "beds": self.beds,
            "city": self.city,
            "region": self.region,
            "size": self.size,
            "type": self.type,
            "semantic": round(self.semantic, 2),
            "comps": self.comps,
            "total": self.total,
            "notes": list(self.notes),
        }


def _price_points(target: dict, candidate: dict, b: Breakdown) -> None:
    tp, cp = target.get("L_SystemPrice"), candidate.get("L_SystemPrice")
    if tp is None or cp is None:
        b.notes.append("no price to compare")
        return
    diff = abs(tp - cp)
    if diff < 50_000:
        b.price = 20
        b.notes.append("price within $50k")
    elif diff < 150_000:
        b.price = 12
        b.notes.append("price within $150k")
    elif diff < 300_000:
        b.price = 5
        b.notes.append("price within $300k")
    else:
        b.notes.append(f"price differs by ${diff:,.0f}")


def zip_region(zip_code: object) -> str | None:
    """The first three digits of a ZIP code: a rough region ("926" is coastal Orange County)."""
    text = str(zip_code or "").strip()
    return text[:3] if len(text) >= 3 and text[:3].isdigit() else None


def structured_breakdown(target: dict, candidate: dict) -> Breakdown:
    """Out of 100: price 30 (relative, so a $400k and a $4M seed are treated alike), beds 20,
    city 20 (region 10), size 20, type 10. No semantic part: the seed has no description."""
    b = Breakdown()
    tp, cp = target.get("L_SystemPrice"), candidate.get("L_SystemPrice")
    if tp and cp:
        ratio = abs(tp - cp) / tp
        if ratio <= 0.10:
            b.price = 30
            b.notes.append("price within 10% of that sale")
        elif ratio <= 0.25:
            b.price = 18
            b.notes.append("price within 25% of that sale")
        elif ratio <= 0.50:
            b.price = 8
            b.notes.append("price within 50% of that sale")
        else:
            b.notes.append(f"price differs by {ratio:.0%}")
    else:
        b.notes.append("no price to compare")
    tb, cb = target.get("L_Keyword2"), candidate.get("L_Keyword2")
    if tb is not None and cb is not None:
        if tb == cb:
            b.beds = 20
            b.notes.append("same bed count")
        elif abs(tb - cb) == 1:
            b.beds = 10
            b.notes.append("one bedroom apart")
    if target.get("L_City") is not None and target.get("L_City") == candidate.get("L_City"):
        b.city = 20
        b.notes.append("same city")
    elif zip_region(target.get("L_Zip")) and zip_region(target.get("L_Zip")) == zip_region(candidate.get("L_Zip")):
        b.region = 10
        b.notes.append("same region (ZIP prefix)")
    ts, cs = target.get("LM_Int2_3"), candidate.get("LM_Int2_3")
    if ts and cs:
        size_ratio = abs(ts - cs) / ts
        if size_ratio <= 0.10:
            b.size = 20
            b.notes.append("size within 10%")
        elif size_ratio <= 0.25:
            b.size = 10
            b.notes.append("size within 25%")
    if target.get("L_Type_") and target.get("L_Type_") == candidate.get("L_Type_"):
        b.type = 10
        b.notes.append("same type")
    return b


def score_breakdown(target: dict, candidate: dict, sem_sim: float, profile: str = "baseline") -> Breakdown:
    if profile == STRUCTURED_PROFILE:
        return structured_breakdown(target, candidate)
    b = Breakdown()
    _price_points(target, candidate, b)
    same_beds = target.get("L_Keyword2") is not None and target.get("L_Keyword2") == candidate.get("L_Keyword2")
    same_city = target.get("L_City") is not None and target.get("L_City") == candidate.get("L_City")

    if profile == "baseline":
        if same_beds:
            b.beds = 15
            b.notes.append("same bed count")
        if same_city:
            b.city = 15
            b.notes.append("same city")
    else:
        tb, cb = target.get("L_Keyword2"), candidate.get("L_Keyword2")
        if same_beds:
            b.beds = 10
            b.notes.append("same bed count")
        elif tb is not None and cb is not None and abs(tb - cb) == 1:
            b.beds = 5
            b.notes.append("one bedroom apart")
        if same_city:
            b.city = 10
            b.notes.append("same city")
        elif zip_region(target.get("L_Zip")) and zip_region(target.get("L_Zip")) == zip_region(candidate.get("L_Zip")):
            b.region = 5
            b.notes.append("same region (ZIP prefix)")
        ts, cs = target.get("LM_Int2_3"), candidate.get("LM_Int2_3")
        if ts and cs:
            ratio = abs(ts - cs) / ts
            if ratio <= 0.10:
                b.size = 10
                b.notes.append("size within 10%")
            elif ratio <= 0.25:
                b.size = 5
                b.notes.append("size within 25%")

    b.semantic = float(sem_sim) * 40
    b.notes.append(f"reads alike ({sem_sim:.2f})")
    return b


def apply_comp_penalty(b: Breakdown, delta_pct: float | None, profile: str) -> None:
    """Tuned profile only: a home priced well above its comps loses 5 points."""
    if profile != "tuned" or delta_pct is None:
        return
    if delta_pct > 15:
        b.comps = -5
        b.notes.append("well above comparable sales")
