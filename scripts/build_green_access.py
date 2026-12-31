#!/usr/bin/env python3
"""Precompute station-zone and borough green share and park access."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.windows import from_bounds
from shapely import wkb
from shapely.geometry import Point, shape
from shapely.ops import transform
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".cache"
OUT = ROOT / "public" / "data" / "london" / "green-access.json"

GREEN_CLASSES = {10, 20, 30, 90}
PARK_FUNCTIONS = {
    "Public Park Or Garden",
    "Playing Field",
    "Play Space",
    "Other Sports Facility",
}
MIN_PARK_M2 = 20_000
WALK_KMH = 4.8
ROUTE_FACTOR = 1.25
LONDON_BOUNDS = (-0.52, 51.28, 0.34, 51.70)

TO_BNG = Transformer.from_crs(4326, 27700, always_xy=True)
TO_WGS = Transformer.from_crs(27700, 4326, always_xy=True)


def log(message: str) -> None:
    print(message, flush=True)


def gpkg_geom(blob: bytes):
    flags = blob[3]
    envelope = (flags >> 1) & 0x07
    sizes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}
    return wkb.loads(blob[8 + sizes[envelope] :])


def project_to_bng(geom):
    return transform(TO_BNG.transform, geom)


def walk_minutes(metres: float) -> float:
    return ((metres / 1000) * ROUTE_FACTOR / WALK_KMH) * 60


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


def load_worldcover():
    west_path = CACHE / "worldcover" / "N51W003_Map.tif"
    east_path = CACHE / "worldcover" / "N51E000_Map.tif"
    west_src = rasterio.open(west_path)
    east_src = rasterio.open(east_path)
    west_window = from_bounds(-0.53, 51.27, 0.0, 51.71, west_src.transform)
    east_window = from_bounds(0.0, 51.27, 0.35, 51.71, east_src.transform)
    west = west_src.read(1, window=west_window)
    east = east_src.read(1, window=east_window)
    west_transform = west_src.window_transform(west_window)
    east_transform = east_src.window_transform(east_window)
    # Align the join on the shared pixel size. The tiles meet at longitude 0.
    if west.shape[0] != east.shape[0]:
        rows = min(west.shape[0], east.shape[0])
        west = west[:rows]
        east = east[:rows]
    mosaic = np.concatenate([west, east], axis=1)
    transform_affine = west_transform
    west_src.close()
    east_src.close()
    return mosaic, transform_affine


def green_share(geom, mosaic, affine) -> float | None:
    minx, miny, maxx, maxy = geom.bounds
    # Rasterize onto the mosaic grid by shifting the geometry into mosaic pixel space.
    mask = rasterize(
        [(geom, 1)],
        out_shape=mosaic.shape,
        transform=affine,
        fill=0,
        dtype="uint8",
        all_touched=False,
    )
    inside = mask == 1
    total = int(inside.sum())
    if total == 0:
        return None
    values = mosaic[inside]
    valid = values != 0
    valid_count = int(valid.sum())
    if valid_count == 0:
        return None
    green = int(np.isin(values[valid], list(GREEN_CLASSES)).sum())
    return 100.0 * green / valid_count


def load_parks():
    path = CACHE / "greenspace" / "Data" / "opgrsp_gb.gpkg"
    con = sqlite3.connect(path)
    # London bounding box in British National Grid, with a margin.
    min_e, min_n = TO_BNG.transform(-0.55, 51.25)
    max_e, max_n = TO_BNG.transform(0.37, 51.73)
    sites = []
    for site_id, function, name, blob in con.execute(
        "select id, function, distinctive_name_1, geometry from greenspace_site"
    ):
        if function not in PARK_FUNCTIONS:
            continue
        geom = gpkg_geom(blob)
        if geom.is_empty:
            continue
        minx, miny, maxx, maxy = geom.bounds
        if maxx < min_e or minx > max_e or maxy < min_n or miny > max_n:
            continue
        if geom.area < MIN_PARK_M2:
            continue
        label = name or f"Unnamed {function.lower()}"
        sites.append({"id": site_id, "name": label, "geom": geom, "function": function})
    site_ids = {site["id"] for site in sites}
    access_by_site: dict[str, list] = {site_id: [] for site_id in site_ids}
    for access_type, ref, blob in con.execute(
        "select access_type, ref_to_greenspace_site, geometry from access_point"
    ):
        if ref not in site_ids:
            continue
        if access_type not in ("Pedestrian", "Motor Vehicle And Pedestrian"):
            continue
        geom = gpkg_geom(blob)
        if geom.is_empty:
            continue
        access_by_site[ref].append(geom)
    con.close()
    access_points = []
    access_names = []
    no_access = []
    for site in sites:
        points = access_by_site[site["id"]]
        if points:
            for point in points:
                access_points.append(point)
                access_names.append(site["name"])
        else:
            no_access.append(site)
    return access_points, access_names, no_access


def nearest_park(point_bng, access_tree, access_points, access_names, no_access):
    best_m = None
    best_name = None
    if access_points:
        index = access_tree.nearest(point_bng)
        # STRtree.nearest returns an index in Shapely 2.
        candidate = access_points[index]
        best_m = point_bng.distance(candidate)
        best_name = access_names[index]
    for site in no_access:
        distance = point_bng.distance(site["geom"])
        if best_m is None or distance < best_m:
            best_m = distance
            best_name = site["name"]
    if best_m is None:
        return None, None, None
    minutes = walk_minutes(best_m)
    access = 1 / (1 + minutes / 10)
    return best_name, minutes, access


def combine(share_values, access_values):
    share_scaled = min_max_scale(share_values)
    access_scaled = min_max_scale(access_values)
    raw = []
    for share, access in zip(share_scaled, access_scaled):
        parts = []
        if share is not None:
            parts.append(share)
        if access is not None:
            parts.append(access)
        if not parts:
            raw.append(None)
        elif len(parts) == 1:
            raw.append(parts[0])
        else:
            raw.append(0.5 * share + 0.5 * access)
    return raw


def main() -> None:
    log("Load WorldCover windows")
    mosaic, affine = load_worldcover()
    log(f"WorldCover mosaic {mosaic.shape}")
    log("Load parks")
    access_points, access_names, no_access = load_parks()
    log(f"Park access points {len(access_points)}; sites without access {len(no_access)}")
    access_tree = STRtree(access_points) if access_points else None

    zones = json.loads((ROOT / "public" / "data" / "london" / "zones.json").read_text())
    stations = {
        station["id"]: station
        for station in json.loads((ROOT / "public" / "data" / "london" / "stations.json").read_text())[
            "stations"
        ]
    }
    boroughs = json.loads((ROOT / "public" / "data" / "london" / "boroughs.geojson").read_text())
    city = json.loads((ROOT / "public" / "data" / "london" / "city.json").read_text())
    centroid_by_id = {area["id"]: area["centroid"] for area in city["areas"]}

    station_rows = []
    missing = []
    for feature in zones["features"]:
        station_id = feature["properties"]["id"]
        station = stations[station_id]
        geom = shape(feature["geometry"])
        share = green_share(geom, mosaic, affine)
        point = Point(*TO_BNG.transform(station["lon"], station["lat"]))
        park_name, minutes, access = nearest_park(
            point, access_tree, access_points, access_names, no_access
        )
        if share is None or access is None:
            missing.append(
                {
                    "id": station_id,
                    "name": station["name"],
                    "greenSharePct": share,
                    "parkWalkMin": minutes,
                }
            )
        station_rows.append(
            {
                "id": station_id,
                "greenSharePct": None if share is None else round(share, 2),
                "parkName": park_name,
                "parkWalkMin": None if minutes is None else round(minutes, 2),
                "parkAccess": None if access is None else round(access, 4),
            }
        )
        if len(station_rows) % 50 == 0:
            log(f"Stations {len(station_rows)}")

    station_raw = combine(
        [row["greenSharePct"] for row in station_rows],
        [row["parkAccess"] for row in station_rows],
    )
    for row, raw in zip(station_rows, station_raw):
        row["raw"] = None if raw is None else round(raw, 4)

    borough_rows = []
    for feature in boroughs["features"]:
        props = feature["properties"]
        borough_id = props.get("id") or props.get("code")
        name = props.get("name")
        geom = shape(feature["geometry"])
        share = green_share(geom, mosaic, affine)
        centroid = centroid_by_id.get(borough_id)
        if centroid is None:
            # Fall back to the polygon representative point.
            lon, lat = geom.representative_point().x, geom.representative_point().y
        else:
            lon, lat = centroid
        point = Point(*TO_BNG.transform(lon, lat))
        park_name, minutes, access = nearest_park(
            point, access_tree, access_points, access_names, no_access
        )
        borough_rows.append(
            {
                "id": borough_id,
                "name": name,
                "greenSharePct": None if share is None else round(share, 2),
                "parkName": park_name,
                "parkWalkMin": None if minutes is None else round(minutes, 2),
                "parkAccess": None if access is None else round(access, 4),
            }
        )
    borough_raw = combine(
        [row["greenSharePct"] for row in borough_rows],
        [row["parkAccess"] for row in borough_rows],
    )
    for row, raw in zip(borough_rows, borough_raw):
        row["raw"] = None if raw is None else round(raw, 4)

    payload = {
        "builtAt": "2026-12-31",
        "method": {
            "greenShare": "Share of the zone or borough classed as tree cover, shrubland, grassland, or herbaceous wetland in ESA WorldCover 10 m 2021 v200.",
            "parkAccess": "Walk from the station, or from the borough centroid, to the nearest pedestrian access point of a qualifying greenspace of at least 2 ha. Walk time uses straight-line distance times 1.25 at 4.8 km/h. The access score is 1 / (1 + minutes / 10).",
            "functions": sorted(PARK_FUNCTIONS),
            "raw": "Half green-share scaled 0 to 1, plus half park-access scaled 0 to 1.",
        },
        "stations": {row["id"]: row for row in station_rows},
        "boroughs": {row["id"]: row for row in borough_rows},
        "missing": missing,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")))
    log(f"Wrote {OUT}")
    log(f"Missing station inputs: {len(missing)}")
    for name in ("Whitechapel", "Finsbury Park", "Stratford", "Oval"):
        station = next(item for item in stations.values() if item["name"] == name)
        row = payload["stations"][station["id"]]
        log(f"{name}: {row}")


if __name__ == "__main__":
    main()
