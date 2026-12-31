#!/usr/bin/env python3
"""Precompute Character & scenery for station zones and boroughs."""

from __future__ import annotations

import csv
import json
import math
import sqlite3
from pathlib import Path

from pyproj import Transformer
from shapely import wkb
from shapely.geometry import Point, shape
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".cache" / "character"
OUT = ROOT / "public" / "data" / "london" / "character.json"

GRADE_WEIGHT = {"I": 3, "II*": 2, "II": 1}
SCENIC_FALLBACK_M = 500

TO_BNG = Transformer.from_crs(4326, 27700, always_xy=True)


def log(message: str) -> None:
    print(message, flush=True)


def gpkg_geom(blob: bytes):
    flags = blob[3]
    envelope = (flags >> 1) & 0x07
    sizes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}
    return wkb.loads(blob[8 + sizes[envelope] :])


def project(geom):
    return transform(TO_BNG.transform, geom)


def min_max_scale(values: list[float | None]) -> list[float | None]:
    known = [value for value in values if value is not None]
    if not known:
        return [None for _ in values]
    low = min(known)
    high = max(known)
    scaled = []
    for value in values:
        if value is None:
            scaled.append(None)
        elif high == low:
            scaled.append(1.0)
        else:
            scaled.append((value - low) / (high - low))
    return scaled


def listed_points():
    data = json.loads((CACHE / "listed-buildings.geojson").read_text())
    points = []
    for feature in data["features"]:
        grade = feature["properties"].get("Grade")
        weight = GRADE_WEIGHT.get(grade)
        if weight is None:
            continue
        geom = feature["geometry"]
        coords = geom["coordinates"]
        if geom["type"] == "Point":
            pairs = [coords]
        elif geom["type"] == "MultiPoint":
            pairs = coords
        else:
            continue
        # Count each list entry once. Use the first coordinate.
        lon, lat = pairs[0][:2]
        points.append(
            {
                "point": Point(*TO_BNG.transform(lon, lat)),
                "grade": grade,
                "weight": weight,
            }
        )
    return points


def conservation_areas():
    con = sqlite3.connect(CACHE / "Conservation_Areas.gpkg")
    areas = []
    for name, blob in con.execute("select sitename, geom from conservation_areas"):
        geom = gpkg_geom(blob)
        if geom.is_empty:
            continue
        if not geom.is_valid:
            geom = geom.buffer(0)
        areas.append({"name": name or "Conservation area", "geom": geom})
    con.close()
    return areas


def scenic_points():
    points = []
    scores = []
    with (CACHE / "London-Scenic-Predictions.csv").open(newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            lat = float(row["wgs84_lat"])
            lon = float(row["wgs84_long"])
            score = float(row["Predicted.Scenicness"])
            points.append(Point(*TO_BNG.transform(lon, lat)))
            scores.append(score)
    return points, scores


def heritage_for(geom, tree, points):
    hits = tree.query(geom)
    grade_i = 0
    grade_ii_star = 0
    grade_ii = 0
    weighted = 0
    for index in hits:
        item = points[index]
        if not geom.covers(item["point"]):
            continue
        weighted += item["weight"]
        if item["grade"] == "I":
            grade_i += 1
        elif item["grade"] == "II*":
            grade_ii_star += 1
        else:
            grade_ii += 1
    area_km2 = geom.area / 1_000_000
    density = None if area_km2 <= 0 else weighted / area_km2
    return {
        "listedWeighted": weighted,
        "listedGradeI": grade_i,
        "listedGradeIIStar": grade_ii_star,
        "listedGradeII": grade_ii,
        "heritageDensity": None if density is None else density,
        "heritageLog": None if density is None else math.log1p(density),
        "areaKm2": area_km2,
    }


def conservation_for(geom, areas, tree, union):
    if geom.area <= 0:
        return None, None
    overlap = geom.intersection(union)
    pct = 100.0 * overlap.area / geom.area
    main_name = None
    main_area = 0.0
    for index in tree.query(geom):
        area = areas[index]
        piece = geom.intersection(area["geom"]).area
        if piece > main_area:
            main_area = piece
            main_name = area["name"]
    return pct, main_name


def scenic_for(geom, tree, points, scores):
    inside = []
    for index in tree.query(geom):
        if geom.covers(points[index]):
            inside.append(scores[index])
    if inside:
        return sum(inside) / len(inside), len(inside), False
    nearby = []
    buffered = geom.buffer(SCENIC_FALLBACK_M)
    for index in tree.query(buffered):
        if geom.distance(points[index]) <= SCENIC_FALLBACK_M:
            nearby.append(scores[index])
    if nearby:
        return sum(nearby) / len(nearby), len(nearby), True
    return None, 0, False


def score_places(places, listed, listed_tree, areas, area_tree, union, scenic, scenic_scores, scenic_tree):
    rows = []
    for place in places:
        heritage = heritage_for(place["geom"], listed_tree, listed)
        pct, main_name = conservation_for(place["geom"], areas, area_tree, union)
        scenic_score, scenic_count, fallback = scenic_for(
            place["geom"], scenic_tree, scenic, scenic_scores
        )
        rows.append(
            {
                "id": place["id"],
                "name": place["name"],
                **heritage,
                "conservationPct": pct,
                "conservationName": main_name,
                "scenicScore": scenic_score,
                "scenicPoints": scenic_count,
                "scenicFallback": fallback,
            }
        )
    heritage_scaled = min_max_scale([row["heritageLog"] for row in rows])
    conservation_scaled = min_max_scale([row["conservationPct"] for row in rows])
    scenic_scaled = min_max_scale([row["scenicScore"] for row in rows])
    missing = []
    for row, heritage, conservation, scenic_value in zip(
        rows, heritage_scaled, conservation_scaled, scenic_scaled
    ):
        parts = []
        weights = []
        notes = []
        if heritage is None:
            notes.append("heritage")
            heritage = 0.5
        if conservation is None:
            notes.append("conservation")
            conservation = 0.5
        if scenic_value is None:
            notes.append("scenic")
            scenic_value = 0.5
        raw = 0.4 * heritage + 0.3 * conservation + 0.3 * scenic_value
        row["heritageScaled"] = round(heritage, 4)
        row["conservationScaled"] = round(conservation, 4)
        row["scenicScaled"] = round(scenic_value, 4)
        row["raw"] = round(raw, 4)
        row["listedWeighted"] = row["listedWeighted"]
        row["heritageDensity"] = (
            None if row["heritageDensity"] is None else round(row["heritageDensity"], 4)
        )
        row["heritageLog"] = None if row["heritageLog"] is None else round(row["heritageLog"], 4)
        row["areaKm2"] = round(row["areaKm2"], 4)
        row["conservationPct"] = (
            None if row["conservationPct"] is None else round(row["conservationPct"], 2)
        )
        row["scenicScore"] = None if row["scenicScore"] is None else round(row["scenicScore"], 3)
        if notes or row["scenicFallback"]:
            missing.append(
                {
                    "id": row["id"],
                    "name": row["name"],
                    "neutralInputs": notes,
                    "scenicFallback": row["scenicFallback"],
                    "scenicPoints": row["scenicPoints"],
                }
            )
    return rows, missing


def main() -> None:
    log("Load listed buildings")
    listed = listed_points()
    listed_tree = STRtree([item["point"] for item in listed])
    log(f"Listed buildings {len(listed)}")
    log("Load conservation areas")
    areas = conservation_areas()
    area_tree = STRtree([item["geom"] for item in areas])
    union = unary_union([item["geom"] for item in areas])
    log(f"Conservation areas {len(areas)}")
    log("Load scenic points")
    scenic, scenic_scores = scenic_points()
    scenic_tree = STRtree(scenic)
    log(f"Scenic points {len(scenic)}; range {min(scenic_scores):.3f} to {max(scenic_scores):.3f}")

    zones = json.loads((ROOT / "public" / "data" / "london" / "zones.json").read_text())
    station_places = []
    for feature in zones["features"]:
        station_places.append(
            {
                "id": feature["properties"]["id"],
                "name": feature["properties"]["name"],
                "geom": project(shape(feature["geometry"])),
            }
        )
    log("Score station zones")
    station_rows, station_missing = score_places(
        station_places,
        listed,
        listed_tree,
        areas,
        area_tree,
        union,
        scenic,
        scenic_scores,
        scenic_tree,
    )

    boroughs = json.loads((ROOT / "public" / "data" / "london" / "boroughs.geojson").read_text())
    borough_places = []
    for feature in boroughs["features"]:
        borough_places.append(
            {
                "id": feature["properties"]["id"],
                "name": feature["properties"]["name"],
                "geom": project(shape(feature["geometry"])),
            }
        )
    log("Score boroughs")
    borough_rows, borough_missing = score_places(
        borough_places,
        listed,
        listed_tree,
        areas,
        area_tree,
        union,
        scenic,
        scenic_scores,
        scenic_tree,
    )

    payload = {
        "builtAt": "2026-12-31",
        "method": {
            "heritage": "Weighted listed-building count per km2. Grade I counts 3, Grade II* counts 2, Grade II counts 1. The density uses log1p before scaling 0 to 1.",
            "conservation": "Percent of the zone or borough inside a GLA conservation area.",
            "scenic": "Mean predicted scenicness of points inside the zone. If a zone has no points, the build uses points within 500 m. If none exist, the scenic input stays neutral.",
            "combine": "40% heritage, 30% conservation, 30% scenic, after each input is scaled 0 to 1.",
            "scenicColumns": ["Geograph.URI", "wgs84_lat", "wgs84_long", "Predicted.Scenicness"],
            "scenicCrs": "WGS84 latitude and longitude",
            "scenicRange": [min(scenic_scores), max(scenic_scores)],
        },
        "stations": {row["id"]: row for row in station_rows},
        "boroughs": {row["id"]: row for row in borough_rows},
        "missingStations": station_missing,
        "missingBoroughs": borough_missing,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")))
    log(f"Wrote {OUT}")
    ranked = sorted(station_rows, key=lambda row: row["raw"], reverse=True)[:10]
    log("Top 10 character")
    for row in ranked:
        log(
            f"{row['name']}: raw {row['raw']} listed {row['listedWeighted']} "
            f"I {row['listedGradeI']} II* {row['listedGradeIIStar']} "
            f"cons {row['conservationPct']} scenic {row['scenicScore']}"
        )
    stations = {
        station["name"]: station["id"]
        for station in json.loads((ROOT / "public" / "data" / "london" / "stations.json").read_text())[
            "stations"
        ]
    }
    for name in ("Whitechapel", "Finsbury Park", "Stratford", "Oval"):
        log(f"{name}: {payload['stations'][stations[name]]}")
    log(f"Station notes {len(station_missing)}")


if __name__ == "__main__":
    main()
