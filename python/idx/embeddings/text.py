"""The text a listing is embedded from, and the sentence split used for "why" matches."""

from __future__ import annotations

import re

from idx.embeddings.client import get_embedding

MIN_SENTENCE_CHARS = 25
MAX_SENTENCE_CHARS = 300
MAX_SENTENCES_PER_LISTING = 12

TYPE_WORDS = {
    "SingleFamilyResidence": "Single family home",
    "Condominium": "Condo",
    "Townhouse": "Townhome",
    "MultiFamily": "Multifamily home",
    "Cabin": "Cabin",
    "ManufacturedOnLand": "Manufactured home",
    "Land": "Land",
}


def build_listing_text(row: dict) -> str:
    text = f"""
    {row["L_Type_"]} in {row["L_City"]}, CA.
    {row["L_Keyword2"]} beds, {row["LM_Dec_3"]} baths.
    {row["LM_Int2_3"]} sq ft. Built {row["YearBuilt"]}.
    Price: ${row["L_SystemPrice"]:,}.
    {row.get("L_Remarks", "")}
    """.strip()
    return text


def build_listing_embedding(row: dict) -> list[float]:
    return get_embedding(build_listing_text(row))


def split_sentences(remarks: str | None) -> list[str]:
    """Sentences of the agent's remarks worth embedding on their own.

    Short fragments ("Must see!") carry no meaning; very long runs are capped so
    one sentence never dominates. At most MAX_SENTENCES_PER_LISTING per listing.
    """
    if not remarks:
        return []
    cleaned = re.sub(r"\s+", " ", remarks).strip()
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])", cleaned)
    out: list[str] = []
    for part in parts:
        sentence = part.strip(" -*#")
        if len(sentence) < MIN_SENTENCE_CHARS:
            continue
        out.append(sentence[:MAX_SENTENCE_CHARS])
        if len(out) >= MAX_SENTENCES_PER_LISTING:
            break
    return out


def build_query_text(query: str, filters: dict | None = None) -> str:
    """Optional "template symmetry": phrase the query like a listing when the
    user also gave hard constraints, so query and document share a shape."""
    if not filters:
        return query
    parts = []
    type_word = TYPE_WORDS.get(str(filters.get("type") or ""), None)
    city = filters.get("city")
    if type_word or city:
        parts.append(f"{type_word or 'Home'}{' in ' + str(city) + ', CA' if city else ''}.")
    if filters.get("beds"):
        parts.append(f"{filters['beds']} beds.")
    if filters.get("maxPrice"):
        parts.append(f"Price around ${int(filters['maxPrice']):,}.")
    parts.append(query)
    return " ".join(parts)
