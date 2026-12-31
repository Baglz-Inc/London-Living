#!/usr/bin/env python3
"""Derive station rents from combined listings and official baselines."""

from __future__ import annotations

import json
import math
import statistics
from collections import defaultdict
from pathlib import Path

CACHE = Path(__file__).resolve().parent / ".cache"
LISTING_RADIUS_KM = 0.8
SHRINK_K = 18
TARGET_MONTH = "2026-11"
BEDS = {"room": 1, "oneBed": 1, "twoBed": 2, "threeBed": 3, "fourBed": 4}


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def load_london_rent_index() -> dict[str, float]:
    path = CACHE / "pipr-london-prices.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    from python_calamine import CalamineWorkbook

    workbook = CalamineWorkbook.from_path(str(CACHE / "pipr-2026-12.xlsx"))
    sheet = workbook.get_sheet_by_name("Table 1").to_python()
    prices = {}
    for row in sheet[3:]:
        if not row or len(row) < 8 or row[2] != "London":
            continue
        stamp = row[0]
        month = stamp.strftime("%Y-%m") if hasattr(stamp, "strftime") else str(stamp)[:7]
        price = row[7]
        if isinstance(price, (int, float)):
            prices[month] = float(price)
    path.write_text(json.dumps(prices), encoding="utf-8")
    return prices


def adjust_rent(rent: float, month: str, index: dict[str, float]) -> float:
    target = index.get(TARGET_MONTH)
    base = index.get(month) or index.get(TARGET_MONTH)
    if not target or not base:
        return rent
    return rent * (target / base)


def percentile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    pos = (len(ordered) - 1) * q
    low = math.floor(pos)
    high = math.ceil(pos)
    if low == high:
        return ordered[low]
    weight = pos - low
    return ordered[low] * (1 - weight) + ordered[high] * weight


def trim_outliers(values: list[float]) -> list[float]:
    if len(values) < 8:
        return values
    q1 = percentile(values, 0.25)
    q3 = percentile(values, 0.75)
    if q1 is None or q3 is None:
        return values
    iqr = q3 - q1
    low = q1 - 1.5 * iqr
    high = q3 + 1.5 * iqr
    trimmed = [value for value in values if low <= value <= high]
    return trimmed or values


def load_combined_listings() -> dict:
    path = CACHE / "rent-listings-combined.json"
    if not path.exists():
        raise RuntimeError("Run scripts/build_rent_listings.py first.")
    return json.loads(path.read_text(encoding="utf-8"))


def prepare_listings(payload: dict) -> list[dict]:
    index = load_london_rent_index()
    prepared = []
    by_size: dict[str, list[float]] = defaultdict(list)
    for row in payload["listings"]:
        adjusted = adjust_rent(float(row["rent"]), row.get("month") or TARGET_MONTH, index)
        item = dict(row)
        item["rentAdjusted"] = adjusted
        beds = BEDS[row["homeSize"]]
        item["perBedAdjusted"] = adjusted / beds
        prepared.append(item)
        by_size[row["homeSize"]].append(item["perBedAdjusted"])
    fences = {}
    for size, values in by_size.items():
        kept = trim_outliers(values)
        fences[size] = (min(kept), max(kept)) if kept else (None, None)
    cleaned = []
    for item in prepared:
        low, high = fences[item["homeSize"]]
        if low is not None and not (low <= item["perBedAdjusted"] <= high):
            continue
        cleaned.append(item)
    return cleaned


def confidence_for(listings: list[dict], per_beds: list[float]) -> str:
    count = len(listings)
    if count == 0:
        return "Low"
    months = sorted(item["month"] for item in listings if item.get("month"))
    median_month = months[len(months) // 2] if months else "2023-01"
    recent_share = (
        sum(1 for item in listings if (item.get("month") or "") >= "2025-01") / count
    )
    point_share = sum(1 for item in listings if item.get("precision") == "point") / count
    median = statistics.median(per_beds) if per_beds else None
    q1 = percentile(per_beds, 0.25)
    q3 = percentile(per_beds, 0.75)
    spread = None
    if median and q1 is not None and q3 is not None and median > 0:
        spread = (q3 - q1) / median
    recent = median_month >= "2025-01" or recent_share >= 0.4
    level = "Low"
    if count >= 8 and recent and (spread is None or spread <= 0.45) and point_share >= 0.5:
        level = "High"
    elif count >= 4 and (recent or count >= 6) and (spread is None or spread <= 0.75):
        level = "Medium"
    if point_share < 0.5 and level == "High":
        level = "Medium"
    return level


def baseline_monthly(size: str, station: dict, district_rents: dict, borough_rents: dict, msoa_prices: dict, borough_msoa_median: dict):
    borough = borough_rents.get(station["boroughName"]) or {}
    district = district_rents.get(station.get("postcodeDistrict") or "") or {}
    borough_median = (borough.get(size) or {}).get("median")
    district_median = (district.get(size) or {}).get("median")
    district_count = (district.get(size) or {}).get("count")
    msoa = msoa_prices.get(station.get("msoaCode") or "")
    scaled = None
    ratio = None
    price_field = None
    if msoa and borough_median is not None:
        local_price = msoa.get("flatPrice") or msoa.get("allPrice")
        price_field = "flat" if msoa.get("flatPrice") else "all dwellings"
        base = borough_msoa_median.get(station["boroughId"])
        if local_price and base:
            ratio = local_price / base
            scaled = round(borough_median * ratio)
    if district_median is not None:
        return district_median, "ons-postcode-district", district_median, district_count, borough_median, scaled, ratio, price_field
    if scaled is not None:
        return scaled, "msoa-scaled-borough", district_median, district_count, borough_median, scaled, ratio, price_field
    if borough_median is not None:
        return borough_median, "ons-borough", district_median, district_count, borough_median, scaled, ratio, price_field
    return None, None, district_median, district_count, borough_median, scaled, ratio, price_field


def build_station_rents(
    station: dict,
    listings: list[dict],
    district_rents: dict,
    borough_rents: dict,
    msoa_prices: dict,
    borough_msoa_median: dict,
    within_label: str = "within 800 m",
    radius_km: float | None = LISTING_RADIUS_KM,
    listings_only: bool = False,
) -> tuple[dict, int]:
    if radius_km is None:
        nearby = list(listings)
    else:
        nearby = [
            listing
            for listing in listings
            if haversine_km(station["lon"], station["lat"], listing["lon"], listing["lat"])
            <= radius_km
        ]
    by_size: dict[str, list[dict]] = defaultdict(list)
    for listing in nearby:
        by_size[listing["homeSize"]].append(listing)

    rents = {}
    for size in ["room", "oneBed", "twoBed", "threeBed", "fourBed"]:
        rows = by_size.get(size) or []
        monthly_values = [row["rentAdjusted"] for row in rows]
        if len(monthly_values) >= 8:
            q1 = percentile(monthly_values, 0.25)
            q3 = percentile(monthly_values, 0.75)
            if q1 is not None and q3 is not None:
                iqr = q3 - q1
                low = q1 - 1.5 * iqr
                high = q3 + 1.5 * iqr
                trimmed_rows = [
                    row for row in rows if low <= row["rentAdjusted"] <= high
                ]
                if trimmed_rows:
                    rows = trimmed_rows
                    monthly_values = [row["rentAdjusted"] for row in rows]
        beds = BEDS[size]
        per_beds = [value / beds for value in monthly_values]
        listing_median = statistics.median(monthly_values) if monthly_values else None
        if listings_only:
            baseline = None
            baseline_source = None
            district_median = None
            district_count = None
            borough_median = None
            scaled = None
            ratio = None
            price_field = None
        else:
            (
                baseline,
                baseline_source,
                district_median,
                district_count,
                borough_median,
                scaled,
                ratio,
                price_field,
            ) = baseline_monthly(
                size, station, district_rents, borough_rents, msoa_prices, borough_msoa_median
            )
        count = len(monthly_values)
        chosen = None
        source = baseline_source
        if listings_only:
            chosen = listing_median
            source = "listings-only" if count else None
        elif count and baseline is not None:
            weight = count / (count + SHRINK_K)
            chosen = weight * listing_median + (1 - weight) * baseline
            source = "listings-blended"
        elif count:
            chosen = listing_median
            source = "listings-800m"
        elif baseline is not None:
            chosen = baseline
        months = sorted(row["month"] for row in rows if row.get("month"))
        sources = sorted({row["sourceId"] for row in rows})
        q1 = percentile(per_beds, 0.25)
        q3 = percentile(per_beds, 0.75)
        confidence = confidence_for(rows, per_beds)
        label = None
        if source == "listings-only":
            noun = "listing" if count == 1 else "listings"
            label = (
                f"Median asking rent from {count} time-adjusted {noun} {within_label}."
            )
        elif source == "listings-blended":
            label = (
                f"Blended rent from {count} time-adjusted listings {within_label} "
                f"and the {baseline_source} baseline."
            )
        elif source == "listings-800m":
            label = f"Median asking rent from {count} time-adjusted listings {within_label}."
        elif source == "ons-postcode-district":
            label = f"ONS median rent for postcode district {station.get('postcodeDistrict')}."
        elif source == "msoa-scaled-borough":
            label = (
                "Estimate: official borough median rent scaled by the local MSOA "
                "median price ratio."
            )
        elif source == "ons-borough":
            label = "Official ONS borough median rent."
        rents[size] = {
            "monthly": None if chosen is None else round(chosen),
            "perBed": None
            if chosen is None
            else (
                round(statistics.median(per_beds))
                if listings_only and per_beds
                else round(chosen / beds)
            ),
            "bedsDivisor": beds,
            "source": source,
            "label": label,
            "listingCount": count,
            "listingMedian": None if listing_median is None else round(listing_median),
            "listingPerBedMedian": None if not per_beds else round(statistics.median(per_beds)),
            "perBedQ1": None if q1 is None or count < 4 else round(q1),
            "perBedQ3": None if q3 is None or count < 4 else round(q3),
            "dateFrom": months[0] if months else None,
            "dateTo": months[-1] if months else None,
            "listingSources": sources,
            "confidence": confidence,
            "pointPrecisionShare": None
            if not rows
            else round(sum(1 for row in rows if row.get("precision") == "point") / len(rows), 3),
            "districtMedian": district_median,
            "districtCount": district_count,
            "boroughMedian": borough_median,
            "msoaScaled": scaled,
            "msoaRatio": None if ratio is None else round(ratio, 3),
            "msoaPriceBasis": price_field,
            "baselineMonthly": None if baseline is None else round(baseline),
            "blendWeight": None
            if listings_only or not count
            else round(count / (count + SHRINK_K), 3),
        }
    return rents, len(nearby)


def coverage_count(stations: list[dict], listings: list[dict], size: str | None = None) -> int:
    hits = 0
    for station in stations:
        count = 0
        for listing in listings:
            if size is not None and listing.get("homeSize") != size:
                continue
            if (
                haversine_km(station["lon"], station["lat"], listing["lon"], listing["lat"])
                <= LISTING_RADIUS_KM
            ):
                count += 1
                if count >= 5:
                    hits += 1
                    break
    return hits
