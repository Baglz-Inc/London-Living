#!/usr/bin/env python3
"""Replace station rent fields with the blended listing model."""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_stations import (  # noqa: E402
    CACHE,
    OUT,
    haversine_km,
    load_borough_rents,
    load_district_rents,
    load_msoa_centroids,
    load_msoa_prices,
    nearest_msoa,
    parse_number,
)
from rent_model import (  # noqa: E402
    build_station_rents,
    coverage_count,
    load_combined_listings,
    prepare_listings,
)

LISTING_RADIUS_KM = 0.8


def old_listings() -> list[dict]:
    path = CACHE / "london-rent-listings-2025.csv"
    rows = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        for row in csv.DictReader(handle):
            price = parse_number(row.get("price"))
            beds = parse_number(row.get("bedrooms"))
            lat = parse_number(row.get("latitude"))
            lon = parse_number(row.get("longitude"))
            if None in (price, beds, lat, lon):
                continue
            if price < 300 or price > 20000:
                continue
            beds_i = int(beds)
            if beds_i <= 0:
                size = "oneBed"
            elif beds_i == 1:
                size = "oneBed"
            elif beds_i == 2:
                size = "twoBed"
            elif beds_i == 3:
                size = "threeBed"
            else:
                size = "fourBed"
            rows.append({"lat": lat, "lon": lon, "homeSize": size, "bedrooms": beds_i})
    return rows


def borough_msoa_medians(stations: list[dict], prices: dict, centroids: list[dict]) -> dict:
    # Prefer values already implied by existing station rents when present.
    grouped: dict[str, list[float]] = {}
    for code, item in prices.items():
        borough_id = item.get("boroughId")
        price = item.get("flatPrice") or item.get("allPrice")
        if borough_id and price:
            grouped.setdefault(borough_id, []).append(price)
    import statistics

    return {key: statistics.median(values) for key, values in grouped.items() if values}


def main() -> None:
    stations_path = OUT / "stations.json"
    bundle = json.loads(stations_path.read_text(encoding="utf-8"))
    stations = bundle["stations"]
    payload = load_combined_listings()
    listings = prepare_listings(payload)
    district_rents = load_district_rents()
    borough_rents = load_borough_rents()
    prices = load_msoa_prices()
    centroids = load_msoa_centroids()
    msoa_median = borough_msoa_medians(stations, prices, centroids)

    before_rows = old_listings()
    psgpyc = [row for row in listings if row["sourceId"] == "psgpyc-kaggle"]
    before_any = coverage_count(stations, before_rows)
    before_one = coverage_count(stations, before_rows, "oneBed")
    psgpyc_any = coverage_count(stations, psgpyc)
    old_plus_psgpyc = coverage_count(stations, before_rows + [
        {"lat": row["lat"], "lon": row["lon"], "homeSize": row["homeSize"]}
        for row in psgpyc
    ])
    after_any = coverage_count(stations, listings)
    after_one = coverage_count(stations, listings, "oneBed")
    after_room = coverage_count(stations, listings, "room")

    blended = 0
    confidence_counts = {"High": 0, "Medium": 0, "Low": 0}
    for station in stations:
        if not station.get("msoaCode"):
            msoa = nearest_msoa(station["lon"], station["lat"], centroids, prices)
            if msoa:
                station["msoaCode"] = msoa["code"]
        rents, nearby = build_station_rents(
            station,
            listings,
            district_rents,
            borough_rents,
            prices,
            msoa_median,
        )
        station["rent"] = rents
        station["listingsWithin800m"] = nearby
        one = rents["oneBed"]
        confidence_counts[one["confidence"]] = confidence_counts.get(one["confidence"], 0) + 1
        if one["source"] == "listings-blended":
            blended += 1

    bundle["listingSearch"] = {
        "radiusKm": LISTING_RADIUS_KM,
        "minCount": 5,
        "listingRowsUsed": len(listings),
        "stationsWithListingMedian": blended,
        "stationsWithFiveListingsBefore": before_any,
        "stationsWithFiveListingsAfter": after_any,
        "stationsWithFiveOneBedBefore": before_one,
        "stationsWithFiveOneBedAfter": after_one,
        "stationsWithFiveListingsPsgpycOnly": psgpyc_any,
        "stationsWithFiveListingsOldPlusPsgpyc": old_plus_psgpyc,
        "stationsWithFiveRoomListingsAfter": after_room,
        "oneBedConfidence": confidence_counts,
        "sourceUrl": "public/data/london/rent-sources.json",
        "sourceNote": (
            "Station rent blends time-adjusted public listings within 800 m "
            "toward the ONS district or borough baseline. The listing weight is "
            "n / (n + 18), so the official baseline keeps more weight. "
            "Confidence uses listing count, recency, and spread."
        ),
        "sources": payload.get("sources") or [],
    }
    stations_path.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    report = {
        "stations": len(stations),
        "listingsAfterTrim": len(listings),
        "beforeAnyBedroomFiveWithin800m": before_any,
        "beforeOneBedFiveWithin800m": before_one,
        "psgpycOnlyFiveWithin800m": psgpyc_any,
        "oldPlusPsgpycFiveWithin800m": old_plus_psgpyc,
        "afterAnyBedroomFiveWithin800m": after_any,
        "afterOneBedFiveWithin800m": after_one,
        "afterRoomFiveWithin800m": after_room,
        "oneBedBlendedStations": blended,
        "oneBedConfidence": confidence_counts,
    }
    (CACHE / "rent-coverage-report.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
