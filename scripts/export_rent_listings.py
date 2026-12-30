#!/usr/bin/env python3
"""Write the cleaned rent listings that feed the station rent counts."""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from rent_model import BEDS, LISTING_RADIUS_KM, TARGET_MONTH, load_combined_listings, prepare_listings
from shapely.geometry import Point, shape
from shapely.strtree import STRtree
from shapely.validation import make_valid

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"
OUT = DATA / "rent-listings.json"
ZONES = DATA / "zones.json"
SIZES = ["room", "oneBed", "twoBed", "threeBed", "fourBed"]
PRECISIONS = ["point", "postcode", "outcode"]


def zone_index() -> tuple[list[str], list, STRtree]:
    payload = json.loads(ZONES.read_text(encoding="utf-8"))
    ids = []
    geoms = []
    for feature in payload["features"]:
        geom = make_valid(shape(feature["geometry"]))
        if geom.is_empty:
            continue
        ids.append(feature["properties"]["id"])
        geoms.append(geom)
    return ids, geoms, STRtree(geoms)


def zones_for(lon: float, lat: float, ids: list[str], geoms: list, tree: STRtree) -> list[int]:
    point = Point(lon, lat)
    hits = []
    for index in tree.query(point):
        if geoms[int(index)].covers(point):
            hits.append(int(index))
    hits.sort()
    return hits


def main() -> None:
    payload = load_combined_listings()
    cleaned = prepare_listings(payload)
    zone_ids, zone_geoms, zone_tree = zone_index()
    sources = sorted({row["sourceId"] for row in cleaned})
    source_index = {name: index for index, name in enumerate(sources)}
    size_index = {name: index for index, name in enumerate(SIZES)}
    precision_index = {name: index for index, name in enumerate(PRECISIONS)}
    rows = []
    multi_zone = 0
    no_zone = 0
    for row in cleaned:
        precision = row.get("precision") or "outcode"
        if precision not in precision_index:
            precision = "outcode"
        lat = round(float(row["lat"]), 6)
        lon = round(float(row["lon"]), 6)
        zone_hits = zones_for(lon, lat, zone_ids, zone_geoms, zone_tree)
        if not zone_hits:
            no_zone += 1
        elif len(zone_hits) > 1:
            multi_zone += 1
        rows.append(
            [
                lat,
                lon,
                size_index[row["homeSize"]],
                int(row["bedrooms"]),
                round(float(row["rentAdjusted"]), 2),
                round(float(row["rent"]), 2),
                row.get("month") or "",
                source_index[row["sourceId"]],
                precision_index[precision],
                row.get("outcode") or "",
                zone_hits,
            ]
        )
    bundle = {
        "schemaVersion": 2,
        "builtAt": payload.get("builtAt"),
        "targetMonth": TARGET_MONTH,
        "radiusKm": LISTING_RADIUS_KM,
        "beds": BEDS,
        "sizes": SIZES,
        "precisions": PRECISIONS,
        "sources": sources,
        "zones": zone_ids,
        "fields": [
            "lat",
            "lon",
            "size",
            "bedrooms",
            "rentAdjusted",
            "rent",
            "month",
            "source",
            "precision",
            "outcode",
            "zones",
        ],
        "listings": rows,
        "counts": {
            "raw": len(payload["listings"]),
            "kept": len(rows),
            "point": sum(1 for row in cleaned if row.get("precision") == "point"),
            "postcode": sum(1 for row in cleaned if row.get("precision") == "postcode"),
            "outcode": sum(1 for row in cleaned if row.get("precision") == "outcode"),
        },
    }
    OUT.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT} ({OUT.stat().st_size} bytes)")
    print("counts", bundle["counts"])
    print("precision", Counter(row[8] for row in rows))
    print("zones", len(zone_ids), "no zone", no_zone, "multi zone", multi_zone)


if __name__ == "__main__":
    main()
