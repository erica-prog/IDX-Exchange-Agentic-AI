"""Comp validation (handbook Week 7): is the asking price sane against recent sales?

The window is measured back from the latest real close date, not from today,
like every other window in the project (docs/data-schema.md).
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import text
from sqlalchemy.engine import Engine

MIN_COMPS = 3

COMPS_SQL = """SELECT AVG(ClosePrice / NULLIF(LivingArea, 0)) AS avg_ppsf, COUNT(*) AS comp_count
    FROM california_sold
    WHERE City = :city AND PropertyType = 'Residential'
      AND LivingArea BETWEEN :lo AND :hi
      AND CloseDate >= :start AND CloseDate <= :end"""
TYPED_SQL = COMPS_SQL + " AND PropertySubType = :sub_type"
DATA_THROUGH_SQL = "SELECT MAX(CloseDate) AS data_through FROM california_sold WHERE CloseDate <= :today"


def comp_window(data_through: str, months: int = 6) -> tuple[str, str]:
    end = dt.date.fromisoformat(data_through)
    month = end.month - months
    year = end.year
    while month <= 0:
        month += 12
        year -= 1
    day = min(end.day, 28)
    return dt.date(year, month, day).isoformat(), end.isoformat()


def comp_assessment(avg_ppsf: float | None, comp_count: int, sqft: int | float, price: int | float) -> dict:
    """The handbook's arithmetic, kept pure so it can be unit tested without a database."""
    avg_ppsf = avg_ppsf or 0
    comp_price = avg_ppsf * sqft
    delta = round((price - comp_price) / comp_price * 100, 1) if comp_price and comp_count >= MIN_COMPS else None
    return {
        "comp_price": round(comp_price) if comp_price else None,
        "list_price": price,
        "comp_count": int(comp_count or 0),
        "delta_pct": delta,
        "verdict": verdict(delta),
    }


def verdict(delta_pct: float | None) -> str:
    if delta_pct is None:
        return "not enough comparable sales"
    if abs(delta_pct) <= 5:
        return "in line with comps"
    if delta_pct > 15:
        return "well above comps"
    if delta_pct > 5:
        return "above comps"
    if delta_pct < -15:
        return "well below comps"
    return "below comps"


def get_data_through(engine: Engine) -> str:
    with engine.connect() as conn:
        row = conn.execute(text(DATA_THROUGH_SQL), {"today": dt.date.today().isoformat()}).first()
    return str(row[0]) if row and row[0] else dt.date.today().isoformat()


def validate_with_comps(
    engine: Engine,
    city: str,
    sqft: int | float,
    price: int | float,
    *,
    data_through: str | None = None,
    months: int = 6,
    sub_type: str | None = None,
) -> dict:
    """Average price per sq ft of sales within ±20% of the size, times the size.

    Same-subtype comps are used when at least MIN_COMPS exist; otherwise any
    residential sale in the band, and the result says which.
    """
    through = data_through or get_data_through(engine)
    start, end = comp_window(through, months)
    params = {"city": city, "lo": sqft * 0.8, "hi": sqft * 1.2, "start": start, "end": end}
    with engine.connect() as conn:
        typed = None
        if sub_type:
            typed = conn.execute(text(TYPED_SQL), {**params, "sub_type": sub_type}).first()
        row = typed if typed and int(typed[1] or 0) >= MIN_COMPS else conn.execute(text(COMPS_SQL), params).first()
    avg_ppsf = float(row[0]) if row and row[0] is not None else None
    count = int(row[1] or 0) if row else 0
    result = comp_assessment(avg_ppsf, count, sqft, price)
    result["window"] = {"start": start, "end": end, "months": months, "data_through": through}
    result["same_type"] = bool(typed is not None and typed is row)
    return result
