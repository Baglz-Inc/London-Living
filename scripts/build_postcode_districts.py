#!/usr/bin/env python3
"""Build simplified postcode district polygons and listing rents."""

from __future__ import annotations

import json
import statistics
import sys
import urllib.request
from pathlib import Path

from shapely.geometry import Point, mapping, shape
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parent))

from rent_model import BEDS, percentile  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"
CACHE = Path(__file__).resolve().parent / ".cache" / "postcode-districts"
SOURCE = (
    "https://raw.githubusercontent.com/missinglink/uk-postcode-polygons/"
    "master/geojson/{area}.geojson"
)
AREAS = [
    "BR",
    "CR",
    "DA",
    "E",
    "EC",
    "EN",
    "HA",
    "IG",
    "KT",
    "N",
    "NW",
    "RM",
    "SE",
    "SM",
    "SW",
    "TN",
    "TW",
    "UB",
    "W",
    "WC",
]
SIZES = ["room", "oneBed", "twoBed", "threeBed", "fourBed"]
SIMPLIFY = 0.00035


def download_areas() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    for area in AREAS:
        path = CACHE / f"{area}.geojson"
        if path.exists() and path.stat().st_size > 100:
            continue
        url = SOURCE.format(area=area)
        with urllib.request.urlopen(url, timeout=60) as response:
            path.write_bytes(response.read())


def decode_listings(bundle: dict) -> list[dict]:
    rows = []
    for row in bundle["listings"]:
        rows.append(
            {
                "lat": row[0],
                "lon": row[1],
                "homeSize": bundle["sizes"][row[2]],
                "rentAdjusted": row[4],
            }
        )
    return rows


def trim_rows(rows: list[dict]) -> list[dict]:
    if len(rows) < 8:
        return rows
    values = [row["rentAdjusted"] for row in rows]
    q1 = percentile(values, 0.25)
    q3 = percentile(values, 0.75)
    if q1 is None or q3 is None:
        return rows
    iqr = q3 - q1
    low = q1 - 1.5 * iqr
    high = q3 + 1.5 * iqr
    trimmed = [row for row in rows if low <= row["rentAdjusted"] <= high]
    return trimmed or rows


def rent_stats(rows: list[dict], size: str) -> dict:
    trimmed = trim_rows(rows)
    beds = BEDS[size]
    per_beds = [row["rentAdjusted"] / beds for row in trimmed]
    count = len(trimmed)
    median = None if not per_beds else round(statistics.median(per_beds))
    q1 = percentile(per_beds, 0.25)
    q3 = percentile(per_beds, 0.75)
    return {
        "listingCount": count,
        "perBed": median,
        "perBedQ1": None if q1 is None or count < 4 else round(q1),
        "perBedQ3": None if q3 is None or count < 4 else round(q3),
    }


def load_districts(wanted: set[str]) -> dict[str, object]:
    found = {}
    for area in AREAS:
        bundle = json.loads((CACHE / f"{area}.geojson").read_text(encoding="utf-8"))
        for feature in bundle["features"]:
            code = feature["properties"]["name"]
            if code in wanted:
                found[code] = shape(feature["geometry"])
    missing = sorted(wanted - set(found))
    if missing:
        raise SystemExit(f"Missing district polygons: {', '.join(missing)}")
    return found


def main() -> None:
    download_areas()
    stations = json.loads((DATA / "stations.json").read_text(encoding="utf-8"))["stations"]
    listings = decode_listings(
        json.loads((DATA / "rent-listings.json").read_text(encoding="utf-8"))
    )
    wanted = {station["postcodeDistrict"] for station in stations if station.get("postcodeDistrict")}
    polygons = load_districts(wanted)
    codes = sorted(polygons)
    shapes = [polygons[code] for code in codes]
    tree = STRtree(shapes)

    listings_by = {code: {size: [] for size in SIZES} for code in codes}
    for listing in listings:
        point = Point(listing["lon"], listing["lat"])
        for index in tree.query(point):
            if shapes[int(index)].covers(point):
                listings_by[codes[int(index)]][listing["homeSize"]].append(listing)

    stations_by = {code: [] for code in codes}
    for station in stations:
        point = Point(station["lon"], station["lat"])
        matched = set()
        for index in tree.query(point):
            if shapes[int(index)].covers(point):
                matched.add(codes[int(index)])
        district = station.get("postcodeDistrict")
        if district in stations_by:
            matched.add(district)
        for code in matched:
            stations_by[code].append(station["name"])

    features = []
    rents = {}
    for code in codes:
        geom = polygons[code].simplify(SIMPLIFY, preserve_topology=True)
        if geom.is_empty:
            geom = polygons[code]
        label = geom.representative_point()
        rents[code] = {
            size: rent_stats(listings_by[code][size], size) for size in SIZES
        }
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "code": code,
                    "labelLon": round(label.x, 5),
                    "labelLat": round(label.y, 5),
                    "stations": sorted(set(stations_by[code])),
                },
                "geometry": mapping(geom),
            }
        )

    geo = {
        "type": "FeatureCollection",
        "source": {
            "title": "UK postcode district polygons from Wikipedia",
            "via": "missinglink/uk-postcode-polygons",
            "url": "https://github.com/missinglink/uk-postcode-polygons",
            "licence": "Creative Commons Attribution-ShareAlike 3.0 Unported",
            "note": (
                "District outlines come from Wikipedia KML, via the "
                "missinglink/uk-postcode-polygons GeoJSON dump. The build keeps "
                "the districts that contain a London station and simplifies the outlines."
            ),
        },
        "features": features,
    }
    rent_bundle = {
        "schemaVersion": 1,
        "rule": (
            "Each district rent is the median rent per bed of the trimmed, "
            "time-adjusted listings whose stored coordinate lies inside the district. "
            "A district with fewer than 4 listings has no colour."
        ),
        "districts": rents,
    }
    (DATA / "postcode-districts.geojson").write_text(
        json.dumps(geo, separators=(",", ":")), encoding="utf-8"
    )
    (DATA / "postcode-rents.json").write_text(
        json.dumps(rent_bundle, separators=(",", ":")), encoding="utf-8"
    )
    three = [rents[code]["threeBed"] for code in codes]
    print(
        json.dumps(
            {
                "districts": len(codes),
                "threeBedWithFour": sum(1 for row in three if row["listingCount"] >= 4),
                "threeBedThin": sum(1 for row in three if row["listingCount"] < 4),
                "geoBytes": (DATA / "postcode-districts.geojson").stat().st_size,
                "sample": {code: rents[code]["threeBed"] for code in ("SW1A", "E1", "SE1", "W2") if code in rents},
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
