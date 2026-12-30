#!/usr/bin/env python3
"""Build station zones that stay on one bank of the Thames.

The Thames centreline comes from OpenStreetMap river ways. The script
splits Greater London along that line, builds Voronoi zones on each bank,
and clips every zone to its own bank and to the 1.35 km catchment.
"""

from __future__ import annotations

import json
import math
from collections import defaultdict, deque
from pathlib import Path

from shapely.geometry import LineString, MultiPoint, Point, mapping, shape
from shapely.ops import split, transform, unary_union, voronoi_diagram
from shapely.validation import make_valid

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"
CACHE = Path(__file__).resolve().parent / ".cache" / "thames-osm.json"
CATCHMENT_M = 1350.0
LAT0 = 51.5
M_PER_DEG_LAT = 110540.0
M_PER_DEG_LON = 111320.0 * math.cos(math.radians(LAT0))

EXPECTED_BANK = {
    "london-bridge": "south",
    "waterloo": "south",
    "embankment": "north",
    "blackfriars": "north",
    "rotherhithe": "south",
    "canary-wharf": "north",
    "richmond": "south",
    "kew-gardens": "south",
    "kew-bridge": "north",
    "putney": "south",
    "putney-bridge": "north",
    "hampton-wick": "north",
    "kingston": "south",
    "north-greenwich": "south",
    "king-george-v": "north",
}


def to_xy(lon: float, lat: float) -> tuple[float, float]:
    return lon * M_PER_DEG_LON, lat * M_PER_DEG_LAT


def to_lonlat(x: float, y: float) -> tuple[float, float]:
    return x / M_PER_DEG_LON, y / M_PER_DEG_LAT


def project(geom):
    return transform(lambda x, y, z=None: to_xy(x, y), geom)


def unproject(geom):
    return transform(lambda x, y, z=None: to_lonlat(x, y), geom)


def stitch_centreline(osm: dict) -> list[tuple[float, float]]:
    ways: list[list[tuple[float, float]]] = []
    for element in osm["elements"]:
        geom = element.get("geometry") or []
        if len(geom) >= 2:
            ways.append([(point["lon"], point["lat"]) for point in geom])

    nodes: list[tuple[float, float]] = []

    def snap(lon: float, lat: float) -> int:
        for index, (x, y) in enumerate(nodes):
            if (lon - x) ** 2 + (lat - y) ** 2 < 0.0004**2:
                return index
        nodes.append((lon, lat))
        return len(nodes) - 1

    adj: dict[int, list[tuple[int, int, bool]]] = defaultdict(list)
    for index, geom in enumerate(ways):
        start = snap(*geom[0])
        end = snap(*geom[-1])
        if start == end:
            continue
        adj[start].append((end, index, False))
        adj[end].append((start, index, True))

    seen: set[int] = set()
    best: list[int] = []
    for start in list(adj):
        if start in seen:
            continue
        stack = [start]
        seen.add(start)
        component: list[int] = []
        while stack:
            node = stack.pop()
            component.append(node)
            for nxt, _, _ in adj[node]:
                if nxt not in seen:
                    seen.add(nxt)
                    stack.append(nxt)
        if len(component) > len(best):
            best = component

    west = min(best, key=lambda index: nodes[index][0])
    east = max(best, key=lambda index: nodes[index][0])
    prev: dict[int, int | None] = {west: None}
    via: dict[int, tuple[int, bool]] = {}
    queue = deque([west])
    while queue:
        node = queue.popleft()
        if node == east:
            break
        for nxt, way_index, rev in adj[node]:
            if nxt not in prev:
                prev[nxt] = node
                via[nxt] = (way_index, rev)
                queue.append(nxt)
    if east not in prev:
        raise SystemExit("The Thames ways do not join the west edge to the east edge.")

    path: list[int] = []
    cursor: int | None = east
    while cursor is not None:
        path.append(cursor)
        cursor = prev[cursor]
    path.reverse()

    coords = [nodes[path[0]]]
    for node in path[1:]:
        way_index, rev = via[node]
        geom = list(reversed(ways[way_index])) if rev else ways[way_index]
        coords.extend(geom[1:])
    return coords


def extend_line(coords: list[tuple[float, float]], bounds: tuple[float, float, float, float]) -> LineString:
    minx, miny, maxx, maxy = bounds
    start = coords[0]
    end = coords[-1]
    # Push both ends past the Greater London box so the split crosses the boundary.
    west = (min(start[0], minx) - 0.05, start[1])
    east = (max(end[0], maxx) + 0.05, end[1])
    return LineString([west, *coords, east])


def side_of_line(line: LineString, lon: float, lat: float) -> str:
    point = Point(lon, lat)
    nearest = line.interpolate(line.project(point))
    # Use a short segment around the nearest point to get the local direction.
    distance = line.project(point)
    before = line.interpolate(max(0.0, distance - 0.0008))
    after = line.interpolate(min(line.length, distance + 0.0008))
    dx = after.x - before.x
    dy = after.y - before.y
    cross = dx * (lat - nearest.y) - dy * (lon - nearest.x)
    if abs(cross) < 1e-14:
        # Fall back to a north/south probe when the station sits on the line.
        north = Point(lon, lat + 0.0003)
        south = Point(lon, lat - 0.0003)
        return "north" if line.distance(north) >= line.distance(south) else "south"
    # The centreline runs west to east, so a positive cross product is the north bank.
    return "north" if cross > 0 else "south"


def london_polygon(boroughs: dict):
    polygons = [make_valid(shape(feature["geometry"])) for feature in boroughs["features"]]
    return make_valid(unary_union(polygons))


def split_banks(london, line: LineString):
    pieces = split(london, line)
    north = []
    south = []
    for piece in pieces.geoms:
        if piece.is_empty:
            continue
        sample = piece.representative_point()
        bank = side_of_line(line, sample.x, sample.y)
        (north if bank == "north" else south).append(piece)
    if not north or not south:
        raise SystemExit("The Thames split did not produce both banks.")
    return make_valid(unary_union(north)), make_valid(unary_union(south))


def bank_cells(bank_stations, bank_poly):
    points = [Point(*to_xy(station["lon"], station["lat"])) for station in bank_stations]
    envelope = project(bank_poly).envelope.buffer(8000)
    diagram = voronoi_diagram(MultiPoint(points), envelope=envelope)
    cells = {}
    for station, point in zip(bank_stations, points):
        chosen = None
        for geom in diagram.geoms:
            if geom.covers(point) or geom.distance(point) < 1.0:
                chosen = geom
                break
        if chosen is not None:
            cells[station["id"]] = chosen
    return cells


def zone_geometry(station, bank_poly, cell):
    station_point = Point(*to_xy(station["lon"], station["lat"]))
    bank_xy = project(bank_poly)
    catchment = station_point.buffer(CATCHMENT_M, quad_segs=16)
    clipped = make_valid(cell.intersection(catchment).intersection(bank_xy))
    if clipped.is_empty:
        return None
    return unproject(clipped)


def as_feature(station, geom) -> dict | None:
    if geom.is_empty:
        return None
    geom = make_valid(geom)
    if geom.geom_type == "GeometryCollection":
        polys = [part for part in geom.geoms if part.geom_type in {"Polygon", "MultiPolygon"}]
        if not polys:
            return None
        geom = unary_union(polys)
    if geom.geom_type not in {"Polygon", "MultiPolygon"}:
        return None
    mapped = mapping(geom)
    # Keep coordinates compact.
    def round_coords(value):
        if isinstance(value, (list, tuple)) and value and isinstance(value[0], (int, float)):
            return [round(value[0], 6), round(value[1], 6)]
        return [round_coords(item) for item in value]

    mapped["coordinates"] = round_coords(mapped["coordinates"])
    return {
        "type": "Feature",
        "properties": {"id": station["id"], "name": station["name"], "bank": station["bank"]},
        "geometry": mapped,
    }


def check_zones(zones: dict, banks: dict, stations: list[dict]) -> None:
    by_id = {station["id"]: station for station in stations}
    failures = []
    for feature in zones["features"]:
        station = by_id[feature["properties"]["id"]]
        geom = project(shape(feature["geometry"]))
        other = project(banks["south" if station["bank"] == "north" else "north"])
        overlap = geom.intersection(other)
        if not overlap.is_empty and overlap.area > 25:
            failures.append(f"{station['id']} crosses the river by {overlap.area:.1f} m2")
        station_xy = Point(*to_xy(station["lon"], station["lat"]))
        if geom.distance(station_xy) > 5:
            failures.append(f"{station['id']} zone does not contain its station")
        # Every vertex must stay inside the catchment, with a small rounding margin.
        def walk(coords):
            if coords and isinstance(coords[0], (int, float)):
                point = Point(*to_xy(coords[0], coords[1]))
                if point.distance(station_xy) > CATCHMENT_M + 25:
                    failures.append(f"{station['id']} zone leaves the catchment")
                return
            for item in coords:
                walk(item)
        walk(feature["geometry"]["coordinates"])
    for station_id, bank in EXPECTED_BANK.items():
        station = by_id[station_id]
        if station["bank"] != bank:
            failures.append(f"{station_id} is on the {station['bank']} bank, expected {bank}")
    if failures:
        raise SystemExit("Zone check failed:\n" + "\n".join(failures[:40]))
    print(f"Zone check passed for {len(zones['features'])} zones.")


def main() -> None:
    if CACHE.exists():
        osm = json.loads(CACHE.read_text())
        coords = stitch_centreline(osm)
    else:
        saved = json.loads((DATA / "thames-centreline.json").read_text())
        coords = [tuple(point) for point in saved["coordinates"]]

    boroughs = json.loads((DATA / "boroughs.geojson").read_text())
    stations = json.loads((DATA / "stations.json").read_text())["stations"]
    london = london_polygon(boroughs)
    line = extend_line(coords, london.bounds)
    north, south = split_banks(london, line)
    banks = {"north": north, "south": south}

    for station in stations:
        point = Point(station["lon"], station["lat"])
        if north.covers(point) and not south.covers(point):
            station["bank"] = "north"
        elif south.covers(point) and not north.covers(point):
            station["bank"] = "south"
        elif north.distance(point) <= south.distance(point):
            station["bank"] = "north"
        else:
            station["bank"] = "south"

    features = []
    for bank_name, bank_poly in banks.items():
        bank_stations = [station for station in stations if station["bank"] == bank_name]
        cells = bank_cells(bank_stations, bank_poly)
        for station in bank_stations:
            cell = cells.get(station["id"])
            if cell is None:
                continue
            geom = zone_geometry(station, bank_poly, cell)
            if geom is None:
                continue
            geom = make_valid(geom.intersection(bank_poly))
            if geom.is_empty:
                continue
            feature = as_feature(station, geom)
            if not feature:
                continue
            # Rounding can push a river-edge vertex across the bank. Clip again.
            clipped = make_valid(shape(feature["geometry"]).intersection(bank_poly))
            feature = as_feature(station, clipped)
            if feature:
                features.append(feature)

    zones = {
        "type": "FeatureCollection",
        "builtAt": "2026-12-30",
        "catchmentKm": 1.35,
        "features": features,
    }
    (DATA / "thames-centreline.json").write_text(
        json.dumps(
            {
                "type": "LineString",
                "source": "OpenStreetMap waterway=river River Thames",
                "coordinates": [[round(lon, 6), round(lat, 6)] for lon, lat in coords],
            }
        )
    )
    (DATA / "zones.json").write_text(json.dumps(zones, separators=(",", ":")))
    print(
        f"Wrote {len(features)} zones. "
        f"North stations {sum(1 for s in stations if s['bank']=='north')}, "
        f"south stations {sum(1 for s in stations if s['bank']=='south')}."
    )
    for station_id, bank in EXPECTED_BANK.items():
        station = next(item for item in stations if item["id"] == station_id)
        print(f"  {station_id}: {station['bank']} (expected {bank})")
    check_zones(zones, banks, stations)


if __name__ == "__main__":
    main()
