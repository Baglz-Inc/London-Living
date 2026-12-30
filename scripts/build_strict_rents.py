#!/usr/bin/env python3
"""Write station rents that use only listings inside the station zone."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_stations import (  # noqa: E402
    OUT,
    load_borough_rents,
    load_district_rents,
    load_msoa_prices,
)
from rebuild_station_rents import borough_msoa_medians  # noqa: E402
from rent_model import BEDS, build_station_rents  # noqa: E402

DATA = OUT
LISTINGS = DATA / "rent-listings.json"
SIZES = ["room", "oneBed", "twoBed", "threeBed", "fourBed"]
PRECISIONS = ["point", "postcode", "outcode"]


def decode_listings(bundle: dict) -> list[dict]:
    zones = bundle["zones"]
    rows = []
    for row in bundle["listings"]:
        home_size = bundle["sizes"][row[2]]
        precision = bundle["precisions"][row[8]]
        zone_ids = [zones[index] for index in row[10]]
        rows.append(
            {
                "lat": row[0],
                "lon": row[1],
                "homeSize": home_size,
                "bedrooms": row[3],
                "rentAdjusted": row[4],
                "rent": row[5],
                "month": row[6],
                "sourceId": bundle["sources"][row[7]],
                "precision": precision,
                "outcode": row[9],
                "zoneIds": zone_ids,
            }
        )
    return rows


def main() -> None:
    stations_path = DATA / "stations.json"
    bundle = json.loads(stations_path.read_text(encoding="utf-8"))
    listing_bundle = json.loads(LISTINGS.read_text(encoding="utf-8"))
    listings = decode_listings(listing_bundle)
    district_rents = load_district_rents()
    borough_rents = load_borough_rents()
    prices = load_msoa_prices()
    msoa_median = borough_msoa_medians(bundle["stations"], prices, [])

    by_zone: dict[str, list[dict]] = {station["id"]: [] for station in bundle["stations"]}
    for listing in listings:
        if listing["precision"] == "outcode":
            continue
        for zone_id in listing["zoneIds"]:
            if zone_id in by_zone:
                by_zone[zone_id].append(listing)

    lost_iqr = 0
    kept_iqr = 0
    oval = None
    for station in bundle["stations"]:
        rents, nearby = build_station_rents(
            station,
            by_zone.get(station["id"], []),
            district_rents,
            borough_rents,
            prices,
            msoa_median,
            within_label="in this zone and within 800 m",
        )
        station["rentStrict"] = rents
        station["listingsStrict"] = nearby
        off = station["rent"]["threeBed"]
        on = rents["threeBed"]
        if (off.get("listingCount") or 0) >= 4 and (on.get("listingCount") or 0) < 4:
            lost_iqr += 1
        if (on.get("listingCount") or 0) >= 4:
            kept_iqr += 1
        if station["id"] == "oval":
            oval = {
                "offCount": off.get("listingCount"),
                "offQ1": off.get("perBedQ1"),
                "offQ3": off.get("perBedQ3"),
                "offPerBed": off.get("perBed"),
                "onCount": on.get("listingCount"),
                "onQ1": on.get("perBedQ1"),
                "onQ3": on.get("perBedQ3"),
                "onPerBed": on.get("perBed"),
                "onNearby": nearby,
            }

    bundle["strictRent"] = {
        "radiusKm": 0.8,
        "rule": (
            "Strict rent uses a listing only when it lies inside the station zone "
            "and within 800 m. District-only listings stay out, because the real "
            "location is unknown. The trim, blend, and ONS fallback stay the same."
        ),
        "beds": BEDS,
        "sizes": SIZES,
        "precisions": PRECISIONS,
    }
    stations_path.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    report = {
        "stations": len(bundle["stations"]),
        "threeBedLostIqr": lost_iqr,
        "threeBedStrictIqr": kept_iqr,
        "oval": oval,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
