#!/usr/bin/env python3
"""Pre-bucket listed buildings and conservation areas for the Culture tab."""

from __future__ import annotations

import json
import math
import sqlite3
from pathlib import Path

from pyproj import Transformer
from shapely import wkb
from shapely.geometry import Point, mapping, shape
from shapely.ops import transform
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".cache" / "character"
OUT = ROOT / "public" / "data" / "london" / "culture.json"

TO_BNG = Transformer.from_crs(4326, 27700, always_xy=True)
TO_WGS = Transformer.from_crs(27700, 4326, always_xy=True)
ROUTE_FACTOR = 1.25


def log(message: str) -> None:
    print(message, flush=True)


def gpkg_geom(blob: bytes):
    flags = blob[3]
    envelope = (flags >> 1) & 0x07
    sizes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}
    return wkb.loads(blob[8 + sizes[envelope] :])


def project(geom, transformer):
    return transform(transformer.transform, geom)


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371000
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(d_lon / 2) ** 2
    return 2 * radius * math.asin(min(1, math.sqrt(a)))


def round_coords(value):
    if isinstance(value, (list, tuple)):
        if value and isinstance(value[0], (int, float)):
            return [round(float(value[0]), 5), round(float(value[1]), 5)]
        return [round_coords(item) for item in value]
    return value


def listed_buildings():
    data = json.loads((CACHE / "listed-buildings.geojson").read_text())
    buildings = []
    for feature in data["features"]:
        grade = feature["properties"].get("Grade")
        if grade not in ("I", "II*", "II"):
            continue
        geom = feature["geometry"]
        coords = geom["coordinates"]
        pair = coords if geom["type"] == "Point" else coords[0]
        lon, lat = float(pair[0]), float(pair[1])
        buildings.append(
            {
                "entry": int(feature["properties"]["ListEntry"]),
                "name": str(feature["properties"].get("Name") or "Listed building"),
                "grade": grade,
                "lon": lon,
                "lat": lat,
                "point": Point(*TO_BNG.transform(lon, lat)),
            }
        )
    return buildings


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


def buildings_in(geom, tree, buildings, origin_lon, origin_lat):
    rows = []
    for index in tree.query(geom):
        item = buildings[index]
        if not geom.covers(item["point"]):
            continue
        walk_m = haversine_m(origin_lon, origin_lat, item["lon"], item["lat"]) * ROUTE_FACTOR
        rows.append(
            [
                item["entry"],
                item["name"],
                item["grade"],
                round(item["lon"], 5),
                round(item["lat"], 5),
                int(round(walk_m)),
            ]
        )
    rows.sort(key=lambda row: ({"I": 0, "II*": 1, "II": 2}[row[2]], row[5], row[1]))
    return rows


def areas_in(geom, tree, areas):
    features = []
    for index in tree.query(geom):
        area = areas[index]
        piece = geom.intersection(area["geom"])
        if piece.is_empty or piece.area < 20:
            continue
        wgs = project(piece, TO_WGS).simplify(0.00006, preserve_topology=True)
        if wgs.is_empty:
            continue
        if wgs.geom_type == "GeometryCollection":
            polygons = [part for part in wgs.geoms if part.geom_type in ("Polygon", "MultiPolygon")]
            if not polygons:
                continue
            wgs = polygons[0] if len(polygons) == 1 else polygons[0].union(polygons[1])
            for extra in polygons[2:]:
                wgs = wgs.union(extra)
        if wgs.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        geometry = mapping(wgs)
        geometry["coordinates"] = round_coords(geometry["coordinates"])
        features.append({"name": area["name"], "geometry": geometry})
    features.sort(key=lambda item: item["name"])
    return features


def main() -> None:
    log("Load listed buildings")
    buildings = listed_buildings()
    building_tree = STRtree([item["point"] for item in buildings])
    log(f"Listed buildings {len(buildings)}")
    log("Load conservation areas")
    areas = conservation_areas()
    area_tree = STRtree([item["geom"] for item in areas])
    log(f"Conservation areas {len(areas)}")

    stations = {
        station["id"]: station
        for station in json.loads((ROOT / "public" / "data" / "london" / "stations.json").read_text())[
            "stations"
        ]
    }
    zones = json.loads((ROOT / "public" / "data" / "london" / "zones.json").read_text())
    station_out = {}
    building_total = 0
    for feature in zones["features"]:
        station_id = feature["properties"]["id"]
        station = stations[station_id]
        geom = project(shape(feature["geometry"]), TO_BNG)
        rows = buildings_in(geom, building_tree, buildings, station["lon"], station["lat"])
        station_out[station_id] = {
            "buildings": rows,
            "areas": areas_in(geom, area_tree, areas),
        }
        building_total += len(rows)
    log(f"Station building rows {building_total}")

    city = json.loads((ROOT / "public" / "data" / "london" / "city.json").read_text())
    centroids = {area["id"]: area["centroid"] for area in city["areas"]}
    boroughs = json.loads((ROOT / "public" / "data" / "london" / "boroughs.geojson").read_text())
    borough_out = {}
    for feature in boroughs["features"]:
        borough_id = feature["properties"]["id"]
        lon, lat = centroids[borough_id]
        geom = project(shape(feature["geometry"]), TO_BNG)
        borough_out[borough_id] = {
            "buildings": buildings_in(geom, building_tree, buildings, lon, lat),
            "areas": areas_in(geom, area_tree, areas),
        }

    catalog: dict[str, list] = {}

    def compact(places: dict) -> dict:
        out = {}
        for place_id, row in places.items():
            entries = []
            for entry, name, grade, lon, lat, walk_m in row["buildings"]:
                key = str(entry)
                if key not in catalog:
                    catalog[key] = [name, grade, lon, lat]
                entries.append([entry, walk_m])
            out[place_id] = {"buildings": entries, "areas": row["areas"]}
        return out

    payload = {
        "builtAt": "2026-12-31",
        "walk": "Walk distance is straight-line metres times 1.25.",
        "catalog": catalog,
        "stations": compact(station_out),
        "boroughs": compact(borough_out),
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")))
    size = OUT.stat().st_size
    log(f"Wrote {OUT} ({size} bytes)")
    for name in ("Oval", "Bethnal Green", "Westminster"):
        station = next(item for item in stations.values() if item["name"] == name)
        row = station_out[station["id"]]
        log(f"{name}: {len(row['buildings'])} buildings, {len(row['areas'])} conservation areas")


if __name__ == "__main__":
    main()
