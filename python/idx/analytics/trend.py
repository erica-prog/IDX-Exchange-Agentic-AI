"""Monthly price trend for a California city from california_sold (pandas).

CLI (used by the market-analytics agent):
  PYTHONPATH=python venv/bin/python -m idx.cli.price_trend --city "San Diego" [--months 24]
prints JSON: {"city", "data_through", "months": [{month, sold_count, avg_price, ...}]}
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import sys

import pandas as pd

from idx.db import get_engine

# mysql-connector does not unescape %% in raw SQL, so the query avoids literal
# % entirely: date bounds are passed as params and LEFT() extracts YYYY-MM.
# CloseDate is a 'YYYY-MM-DD' VARCHAR; the upper bound drops mistyped
# future-dated sales.
TREND_SQL = """
SELECT LEFT(CloseDate, 7) AS month,
       COUNT(*) AS sold_count,
       ROUND(AVG(ClosePrice), 0) AS avg_price,
       ROUND(AVG(ClosePrice / NULLIF(LivingArea, 0)), 0) AS avg_price_per_sqft,
       ROUND(AVG(DaysOnMarket), 1) AS avg_dom
FROM california_sold
WHERE City = %s
  AND PropertyType = 'Residential'
  AND CloseDate >= %s
  AND CloseDate <= %s
GROUP BY month
ORDER BY month
"""

DATA_THROUGH_SQL = "SELECT MAX(CloseDate) AS data_through FROM california_sold WHERE CloseDate <= %s"


def _window(months: int, end: dt.date | None = None) -> tuple[str, str]:
    """Months ending at `end` (the latest real close date), not at today.

    The dump ends 2026-08-14; a window anchored to today's date would drift
    until every city read as having no sales."""
    end = end or dt.date.today()
    start = (pd.Period(end, freq="M") - (months - 1)).start_time.date()
    return start.isoformat(), end.isoformat()


def get_price_trend(city: str, months: int = 24) -> pd.DataFrame:
    months = max(1, min(60, int(months)))
    through = get_data_through()
    end = dt.date.fromisoformat(through) if through else dt.date.today()
    start, end_iso = _window(months, end)
    df = pd.read_sql(TREND_SQL, get_engine(), params=(city, start, end_iso))
    if df.empty:
        df["price_change_pct"] = pd.Series(dtype="float64")
        return df

    # Low-volume cities skip months entirely; fill the gaps so pct_change
    # compares real neighbours and a missing month reads as "no sales".
    full_range = pd.period_range(df["month"].iloc[0], df["month"].iloc[-1], freq="M").strftime("%Y-%m")
    df = df.set_index("month").reindex(full_range).rename_axis("month").reset_index()
    df["sold_count"] = df["sold_count"].fillna(0).astype(int)

    df["price_change_pct"] = df["avg_price"].pct_change(fill_method=None) * 100
    return df


def get_data_through() -> str | None:
    df = pd.read_sql(DATA_THROUGH_SQL, get_engine(), params=(dt.date.today().isoformat(),))
    value = df["data_through"].iloc[0] if not df.empty else None
    return str(value) if value else None


def _clean(value: object) -> object:
    if isinstance(value, float) and math.isnan(value):
        return None
    if hasattr(value, "item"):
        return _clean(value.item())
    return value


def main() -> int:
    parser = argparse.ArgumentParser(description="Monthly price trend for a city")
    parser.add_argument("--city", required=True)
    parser.add_argument("--months", type=int, default=24)
    args = parser.parse_args()

    df = get_price_trend(args.city, args.months)
    rows = [{key: _clean(value) for key, value in row.items()} for row in df.to_dict("records")]
    for row in rows:
        if row.get("price_change_pct") is not None:
            row["price_change_pct"] = round(row["price_change_pct"], 2)

    json.dump({"city": args.city, "data_through": get_data_through(), "months": rows}, sys.stdout)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
