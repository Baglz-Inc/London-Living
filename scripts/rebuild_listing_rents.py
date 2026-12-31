#!/usr/bin/env python3
"""Write listings-only rents for stations and boroughs."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from shapely.geometry import Point, shape
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parent))

from rent_model import BEDS, LISTING_RADIUS_KM, build_station_rents  # noqa: E402

DATA = Path(__file__).resolve().parents[1] / "public" / "data" / "london"
LISTINGS = DATA / "rent-listings.json"
SIZES = ["room", "oneBed", "twoBed", "threeBed", "fourBed"]
PRECISIONS = ["point", "postcode", "outcode"]
EMPTY = {}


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


def station_rents(station: dict, listings: list[dict], within_label: str, radius_km):
    return build_station_rents(
        station,
        listings,
        EMPTY,
        EMPTY,
        EMPTY,
        EMPTY,
        within_label=within_label,
        radius_km=radius_km,
        listings_only=True,
    )


def borough_listings(listings: list[dict], geometry: dict) -> dict[str, list[dict]]:
    features = geometry["features"]
    polygons = [shape(feature["geometry"]) for feature in features]
    ids = [feature["properties"]["id"] for feature in features]
    tree = STRtree(polygons)
    by_borough = {borough_id: [] for borough_id in ids}
    for listing in listings:
        point = Point(listing["lon"], listing["lat"])
        for index in tree.query(point):
            if polygons[int(index)].covers(point):
                by_borough[ids[int(index)]].append(listing)
    return by_borough


def main() -> None:
    stations_path = DATA / "stations.json"
    city_path = DATA / "city.json"
    bundle = json.loads(stations_path.read_text(encoding="utf-8"))
    city = json.loads(city_path.read_text(encoding="utf-8"))
    geometry = json.loads((DATA / "boroughs.geojson").read_text(encoding="utf-8"))
    listing_bundle = json.loads(LISTINGS.read_text(encoding="utf-8"))
    listings = decode_listings(listing_bundle)

    by_zone: dict[str, list[dict]] = {station["id"]: [] for station in bundle["stations"]}
    for listing in listings:
        for zone_id in listing["zoneIds"]:
            if zone_id in by_zone:
                by_zone[zone_id].append(listing)

    with_median = 0
    for station in bundle["stations"]:
        rents, nearby = station_rents(
            station, listings, "within 800 m", LISTING_RADIUS_KM
        )
        strict, strict_nearby = station_rents(
            station,
            by_zone.get(station["id"], []),
            "inside this station's zone",
            None,
        )
        station["rent"] = rents
        station["listingsWithin800m"] = nearby
        station["rentStrict"] = strict
        station["listingsStrict"] = strict_nearby
        if rents["threeBed"]["listingCount"]:
            with_median += 1

    by_borough = borough_listings(listings, geometry)
    dummy = {"lon": 0.0, "lat": 0.0, "postcodeDistrict": None}
    borough_counts = {}
    for area in city["areas"]:
        rents, nearby = station_rents(
            dummy,
            by_borough.get(area["id"], []),
            "inside this borough",
            None,
        )
        area["listingRent"] = rents
        borough_counts[area["name"]] = {
            size: rents[size]["listingCount"] for size in SIZES
        }

    search = bundle.setdefault("listingSearch", {})
    search["radiusKm"] = LISTING_RADIUS_KM
    search["minCount"] = 4
    search["listingRowsUsed"] = len(listings)
    search["stationsWithListingMedian"] = with_median
    search["sourceNote"] = (
        "Station rent is the median of the trimmed, time-adjusted listings. "
        "Normal mode uses listings within 800 m. Strict mode uses listings "
        "inside the station zone. A station needs at least 4 listings of the "
        "chosen size. Confidence uses listing count, recency, and spread."
    )
    bundle["strictRent"] = {
        "rule": (
            "Strict rent uses the same listing median as normal mode. "
            "The only difference is the selection area: listings inside "
            "this station's zone, not listings within 800 m. A station "
            "needs at least 4 listings of the chosen size."
        ),
        "beds": BEDS,
        "sizes": SIZES,
        "precisions": PRECISIONS,
    }
    stations_path.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    city_path.write_text(json.dumps(city, separators=(",", ":")), encoding="utf-8")

    queensway = next(station for station in bundle["stations"] if station["name"] == "Queensway")
    oval = next(station for station in bundle["stations"] if station["name"] == "Oval")
    report = {
        "stations": len(bundle["stations"]),
        "listings": len(listings),
        "queenswayNormal": queensway["rent"]["threeBed"],
        "queenswayStrict": queensway["rentStrict"]["threeBed"],
        "ovalNormal": {
            key: oval["rent"]["threeBed"][key]
            for key in ("listingCount", "perBed", "perBedQ1", "source")
        },
        "ovalStrict": {
            key: oval["rentStrict"]["threeBed"][key]
            for key in ("listingCount", "perBed", "perBedQ1", "source")
        },
        "boroughThreeBed": {
            name: counts["threeBed"] for name, counts in borough_counts.items()
        },
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
