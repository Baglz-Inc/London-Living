#!/usr/bin/env python3
"""Download TfL route sequences and write compact line shapes and a bus graph."""

from __future__ import annotations

import json
import math
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache" / "tfl-sequences"
OUT = ROOT / "public" / "data" / "london"
STATIONS = OUT / "stations.json"
GRAPH = OUT / "transit-graph.json"

RAIL_LINES = [
    "bakerloo",
    "central",
    "circle",
    "district",
    "hammersmith-city",
    "jubilee",
    "metropolitan",
    "northern",
    "piccadilly",
    "victoria",
    "waterloo-city",
    "elizabeth",
    "dlr",
    "liberty",
    "lioness",
    "mildmay",
    "suffragette",
    "weaver",
    "windrush",
    "thameslink",
    "great-northern",
    "c2c",
    "chiltern-railways",
    "greater-anglia",
    "great-western-railway",
    "southeastern",
    "southern",
    "south-western-railway",
    "west-midlands-trains",
    "heathrow-express",
    "london-north-eastern-railway",
]

BUS_KMH = 14.0
WALK_KMH = 4.8
ROUTE_FACTOR = 1.25
LINK_KM = 0.32
LONDON = (-0.52, 51.28, 0.34, 51.70)
UA = "london-where-to-live-private-draft/5.0"


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def fetch_json(url: str, dest: Path, retries: int = 5) -> dict | list | None:
    if dest.exists() and dest.stat().st_size > 20:
        return json.loads(dest.read_text(encoding="utf-8"))
    delay = 1.5
    for attempt in range(retries):
        request = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                payload = response.read()
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(payload)
            return json.loads(payload.decode("utf-8"))
        except urllib.error.HTTPError as err:
            if err.code in {404, 400}:
                dest.write_text("null", encoding="utf-8")
                return None
            if err.code == 429 or err.code >= 500:
                time.sleep(delay)
                delay *= 2
                continue
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            time.sleep(delay)
            delay *= 2
    return None


def parse_shapes(raw: object) -> list[list[list[float]]]:
    shapes: list[list[list[float]]] = []
    if not isinstance(raw, list):
        return shapes
    for item in raw:
        data = json.loads(item) if isinstance(item, str) else item
        if not isinstance(data, list) or not data:
            continue
        first = data[0]
        if (
            isinstance(first, list)
            and first
            and isinstance(first[0], (int, float))
        ):
            shapes.append([[float(pt[0]), float(pt[1])] for pt in data if len(pt) >= 2])
        else:
            for line in data:
                if isinstance(line, list) and line and isinstance(line[0], list):
                    shapes.append(
                        [[float(pt[0]), float(pt[1])] for pt in line if len(pt) >= 2]
                    )
    return [shape for shape in shapes if len(shape) >= 2]


def perpendicular_km(point: list[float], start: list[float], end: list[float]) -> float:
    if start == end:
        return haversine_km(point[0], point[1], start[0], start[1])
    # Local equirectangular approximation is enough for short London segments.
    lat = math.radians((start[1] + end[1]) / 2)
    x1, y1 = start[0] * math.cos(lat), start[1]
    x2, y2 = end[0] * math.cos(lat), end[1]
    x, y = point[0] * math.cos(lat), point[1]
    dx, dy = x2 - x1, y2 - y1
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    proj = [x1 + t * dx, y1 + t * dy]
    # Convert degree distance back to km.
    return math.hypot((x - proj[0]) * 111.32, (y - proj[1]) * 110.57)


def simplify(points: list[list[float]], tolerance_km: float = 0.018) -> list[list[float]]:
    if len(points) <= 2:
        return [[round(pt[0], 5), round(pt[1], 5)] for pt in points]

    def step(chunk: list[list[float]]) -> list[list[float]]:
        if len(chunk) <= 2:
            return chunk
        start, end = chunk[0], chunk[-1]
        worst_i = 0
        worst = -1.0
        for i in range(1, len(chunk) - 1):
            dist = perpendicular_km(chunk[i], start, end)
            if dist > worst:
                worst = dist
                worst_i = i
        if worst <= tolerance_km:
            return [start, end]
        left = step(chunk[: worst_i + 1])
        right = step(chunk[worst_i:])
        return left[:-1] + right

    return [[round(pt[0], 5), round(pt[1], 5)] for pt in step(points)]


def in_london(lon: float, lat: float) -> bool:
    west, south, east, north = LONDON
    return west <= lon <= east and south <= lat <= north


def sequence_stops(payload: dict) -> list[dict]:
    stops = []
    for sequence in payload.get("stopPointSequences") or []:
        branch = []
        for stop in sequence.get("stopPoint") or []:
            lat = stop.get("lat")
            lon = stop.get("lon")
            stop_id = stop.get("id")
            if lat is None or lon is None or not stop_id:
                continue
            branch.append(
                {
                    "id": str(stop_id),
                    "name": stop.get("name") or str(stop_id),
                    "lat": float(lat),
                    "lon": float(lon),
                }
            )
        if len(branch) >= 2:
            stops.append(branch)
    return stops


def download_rail() -> dict[str, list[list[list[float]]]]:
    shapes: dict[str, list[list[list[float]]]] = {}
    for line_id in RAIL_LINES:
        collected: list[list[list[float]]] = []
        for direction in ("outbound", "inbound"):
            payload = fetch_json(
                f"https://api.tfl.gov.uk/Line/{line_id}/Route/Sequence/{direction}",
                CACHE / f"rail-{line_id}-{direction}.json",
            )
            if isinstance(payload, dict):
                collected.extend(parse_shapes(payload.get("lineStrings")))
        unique = []
        seen = set()
        for shape in collected:
            simple = simplify(shape, 0.012)
            key = tuple((pt[0], pt[1]) for pt in simple)
            if key in seen:
                continue
            seen.add(key)
            unique.append(simple)
        shapes[line_id] = unique
        print(f"rail {line_id}: {len(unique)} shapes", flush=True)
    return shapes


def bus_ids() -> list[str]:
    payload = fetch_json(
        "https://api.tfl.gov.uk/Line/Mode/bus/Route",
        CACHE / "bus-routes.json",
    )
    if not isinstance(payload, list):
        raise RuntimeError("TfL bus route list did not download.")
    ids = []
    for item in payload:
        line_id = item.get("id")
        if line_id:
            ids.append(str(line_id))
    return ids


def download_bus(line_id: str) -> tuple[str, list[dict], list[list[list[float]]]]:
    branches: list[dict] = []
    shapes: list[list[list[float]]] = []
    for direction in ("outbound", "inbound"):
        payload = fetch_json(
            f"https://api.tfl.gov.uk/Line/{line_id}/Route/Sequence/{direction}",
            CACHE / f"bus-{line_id}-{direction}.json",
        )
        if not isinstance(payload, dict):
            continue
        for branch in sequence_stops(payload):
            branches.append(branch)
        for shape in parse_shapes(payload.get("lineStrings")):
            shapes.append(simplify(shape, 0.02))
    return line_id, branches, shapes


def build_bus_graph(stations: list[dict]) -> tuple[dict, dict[str, list]]:
    ids = bus_ids()
    print(f"bus routes {len(ids)}", flush=True)
    stops: dict[str, dict] = {}
    edges: dict[tuple[str, str, str], dict] = {}
    shapes: dict[str, list] = {}
    done = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(download_bus, line_id) for line_id in ids]
        for future in as_completed(futures):
            line_id, branches, line_shapes = future.result()
            graph_line = f"bus-{line_id}"
            kept_shapes = []
            seen = set()
            for shape in line_shapes:
                if len(shape) < 2:
                    continue
                key = tuple((pt[0], pt[1]) for pt in shape)
                if key in seen:
                    continue
                seen.add(key)
                kept_shapes.append(shape)
            if kept_shapes:
                shapes[graph_line] = kept_shapes
            for branch in branches:
                london_branch = [
                    stop for stop in branch if in_london(stop["lon"], stop["lat"])
                ]
                for stop in london_branch:
                    stops[stop["id"]] = {
                        "id": stop["id"],
                        "name": stop["name"],
                        "lat": round(stop["lat"], 5),
                        "lon": round(stop["lon"], 5),
                    }
                for left, right in zip(london_branch, london_branch[1:]):
                    km = haversine_km(left["lon"], left["lat"], right["lon"], right["lat"])
                    if km <= 0 or km > 4:
                        continue
                    minutes = max(1.0, round((km / BUS_KMH) * 60, 2))
                    edges[(left["id"], right["id"], graph_line)] = {
                        "from": left["id"],
                        "to": right["id"],
                        "line": graph_line,
                        "minutes": minutes,
                        "km": round(km, 3),
                    }
            done += 1
            if done % 40 == 0 or done == len(ids):
                print(f"bus sequences {done}/{len(ids)}", flush=True)

    links = []
    stop_list = list(stops.values())
    for station in stations:
        nearby = []
        for stop in stop_list:
            km = haversine_km(station["lon"], station["lat"], stop["lon"], stop["lat"])
            if km <= LINK_KM:
                nearby.append((km, stop))
        nearby.sort(key=lambda item: item[0])
        for km, stop in nearby[:8]:
            minutes = max(1.0, round(((km * ROUTE_FACTOR) / WALK_KMH) * 60, 2))
            links.append(
                {
                    "from": station["id"],
                    "to": stop["id"],
                    "minutes": minutes,
                    "km": round(km, 3),
                }
            )

    lines = [
        {"id": f"bus-{line_id}", "name": f"Bus {line_id}", "mode": "bus"}
        for line_id in ids
        if any(edge["line"] == f"bus-{line_id}" for edge in edges.values())
    ]
    graph = {
        "schemaVersion": 1,
        "builtAt": time.strftime("%Y-%m-%d"),
        "assumptions": {
            "busKmh": BUS_KMH,
            "linkKm": LINK_KM,
            "notes": [
                "Bus stop order comes from TfL route sequences.",
                "Bus ride time uses stop-to-stop distance at 14 km/h.",
                "A rail station links to bus stops within 320 m.",
                "Bus edges follow the published direction.",
            ],
        },
        "lines": lines,
        "stops": list(stops.values()),
        "edges": list(edges.values()),
        "links": links,
    }
    return graph, shapes


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    stations = json.loads(STATIONS.read_text(encoding="utf-8"))["stations"]
    rail_shapes = download_rail()
    bus_graph, bus_shapes = build_bus_graph(stations)
    shapes = {
        "schemaVersion": 1,
        "builtAt": time.strftime("%Y-%m-%d"),
        "source": "TfL Unified API route sequences",
        "lines": {**rail_shapes, **bus_shapes},
    }
    (OUT / "line-shapes.json").write_text(
        json.dumps(shapes, separators=(",", ":")), encoding="utf-8"
    )
    (OUT / "bus-graph.json").write_text(
        json.dumps(bus_graph, separators=(",", ":")), encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "railLinesWithShapes": sum(1 for value in rail_shapes.values() if value),
                "busLines": len(bus_graph["lines"]),
                "busStops": len(bus_graph["stops"]),
                "busEdges": len(bus_graph["edges"]),
                "stationLinks": len(bus_graph["links"]),
                "shapeBytes": (OUT / "line-shapes.json").stat().st_size,
                "busBytes": (OUT / "bus-graph.json").stat().st_size,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
