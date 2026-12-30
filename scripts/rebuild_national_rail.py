#!/usr/bin/env python3
"""Replace National Rail graph edges with weekday GTFS calling patterns.

The TfL route sequence lists stations a train passes. This script uses the
Planar Network National Rail GTFS feed, which lists the stations where a
train calls. It keeps station ids and the rest of the station records.
"""

from __future__ import annotations

import csv
import io
import json
import math
import statistics
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache" / "gb-transit-nr"
OUT = ROOT / "public" / "data" / "london"
GTFS_URL = (
    "https://github.com/planarnetwork/gb-transit/releases/latest/download/"
    "gtfs-national-rail-only.zip"
)
DAY = "20270106"
UA = "london-where-to-live-private-draft/7.0"

# GTFS route id -> app line id. Replacement-bus routes stay out.
OPERATORS = {
    "TL": "thameslink",
    "GN": "great-northern",
    "CC": "c2c",
    "CH": "chiltern-railways",
    "LE": "greater-anglia",
    "GW": "great-western-railway",
    "SE": "southeastern",
    "SN": "southern",
    "SW": "south-western-railway",
    "LM": "west-midlands-trains",
    "HX": "heathrow-express",
    "GR": "london-north-eastern-railway",
}
NR_LINES = set(OPERATORS.values())


def log(message: str) -> None:
    print(message, flush=True)


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def parse_minutes(value: str) -> float | None:
    if not value:
        return None
    parts = value.split(":")
    if len(parts) != 3:
        return None
    hours, minutes, seconds = (int(parts[0]), int(parts[1]), int(parts[2]))
    return hours * 60 + minutes + seconds / 60


def norm_name(name: str) -> str:
    text = name.upper().replace("&", " AND ")
    cleaned = []
    for char in text:
        cleaned.append(char if char.isalnum() else " ")
    return " ".join("".join(cleaned).split())


def ensure_gtfs() -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    marker = CACHE / "stop_times.txt"
    if marker.exists() and marker.stat().st_size > 1000:
        return CACHE
    log(f"Download {GTFS_URL}")
    request = urllib.request.Request(GTFS_URL, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=120) as response:
        payload = response.read()
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        archive.extractall(CACHE)
    return CACHE


def active_services(root: Path) -> set[str]:
    active: set[str] = set()
    with (root / "calendar.txt").open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if row.get("wednesday") == "1" and row["start_date"] <= DAY <= row["end_date"]:
                active.add(row["service_id"])
    dates = root / "calendar_dates.txt"
    if dates.exists():
        with dates.open(newline="", encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                if row.get("date") != DAY:
                    continue
                if row.get("exception_type") == "1":
                    active.add(row["service_id"])
                elif row.get("exception_type") == "2":
                    active.discard(row["service_id"])
    return active


def load_stops(root: Path) -> tuple[dict[str, str], dict[str, dict]]:
    parent: dict[str, str] = {}
    places: dict[str, dict] = {}
    with (root / "stops.txt").open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            stop_id = row["stop_id"]
            parent_id = row.get("parent_station") or stop_id
            parent[stop_id] = parent_id
            if parent_id not in places and row.get("stop_lat") and row.get("stop_lon"):
                places[parent_id] = {
                    "name": row["stop_name"],
                    "lat": float(row["stop_lat"]),
                    "lon": float(row["stop_lon"]),
                }
            elif row.get("location_type") == "1" and row.get("stop_lat"):
                places[parent_id] = {
                    "name": row["stop_name"],
                    "lat": float(row["stop_lat"]),
                    "lon": float(row["stop_lon"]),
                }
    return parent, places


def map_stations(stations: list[dict], places: dict[str, dict]) -> dict[str, str]:
    by_naptan = {station["naptan"]: station["id"] for station in stations if station.get("naptan")}
    by_name: dict[str, list[dict]] = defaultdict(list)
    for station in stations:
        by_name[norm_name(station["name"])].append(station)
    mapped: dict[str, str] = {}
    for parent_id, place in places.items():
        if parent_id in by_naptan:
            mapped[parent_id] = by_naptan[parent_id]
            continue
        candidates = by_name.get(norm_name(place["name"].replace(" Rail Station", "")), [])
        best = None
        for station in candidates:
            dist = haversine_km(place["lon"], place["lat"], station["lon"], station["lat"])
            if dist <= 0.6 and (best is None or dist < best[0]):
                best = (dist, station["id"])
        if best:
            mapped[parent_id] = best[1]
            continue
        nearest = None
        for station in stations:
            dist = haversine_km(place["lon"], place["lat"], station["lon"], station["lat"])
            if dist <= 0.12 and (nearest is None or dist < nearest[0]):
                nearest = (dist, station["id"])
        if nearest:
            mapped[parent_id] = nearest[1]
    return mapped


def load_shapes(root: Path, shape_ids: set[str]) -> dict[str, list[tuple[float, float]]]:
    shapes: dict[str, list[tuple[float, float, int]]] = defaultdict(list)
    path = root / "shapes.txt"
    if not path.exists() or not shape_ids:
        return {}
    with path.open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            shape_id = row["shape_id"]
            if shape_id not in shape_ids:
                continue
            shapes[shape_id].append(
                (
                    float(row["shape_pt_lon"]),
                    float(row["shape_pt_lat"]),
                    int(row["shape_pt_sequence"]),
                )
            )
    ordered: dict[str, list[tuple[float, float]]] = {}
    for shape_id, points in shapes.items():
        points.sort(key=lambda item: item[2])
        ordered[shape_id] = [(lon, lat) for lon, lat, _seq in points]
    return ordered


def nearest_index(shape: list[tuple[float, float]], lon: float, lat: float) -> int:
    best_i = 0
    best = 1e9
    for index, (shape_lon, shape_lat) in enumerate(shape):
        dist = (shape_lon - lon) ** 2 + (shape_lat - lat) ** 2
        if dist < best:
            best = dist
            best_i = index
    return best_i


def via_along_chord(start: dict, end: dict, stations: list[dict]) -> list[str]:
    span = haversine_km(start["lon"], start["lat"], end["lon"], end["lat"])
    if span < 0.4:
        return []
    found: list[tuple[float, str]] = []
    for station in stations:
        if station["id"] in (start["id"], end["id"]):
            continue
        # Distance from the station to the straight segment, in km.
        lat0 = math.radians((start["lat"] + end["lat"]) / 2)
        ax = start["lon"] * math.cos(lat0)
        ay = start["lat"]
        bx = end["lon"] * math.cos(lat0)
        by = end["lat"]
        px = station["lon"] * math.cos(lat0)
        py = station["lat"]
        dx = bx - ax
        dy = by - ay
        denom = dx * dx + dy * dy
        t = 0 if denom == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
        proj_lon = (ax + t * dx) / math.cos(lat0)
        proj_lat = ay + t * dy
        if 0.08 < t < 0.92 and haversine_km(station["lon"], station["lat"], proj_lon, proj_lat) <= 0.35:
            found.append((t, station["id"]))
    found.sort()
    via: list[str] = []
    for _t, station_id in found:
        if not via or via[-1] != station_id:
            via.append(station_id)
    return via


def via_stations(
    shape: list[tuple[float, float]] | None,
    start: dict,
    end: dict,
    stations: list[dict],
) -> list[str]:
    if not shape or len(shape) < 2:
        return []
    left = nearest_index(shape, start["lon"], start["lat"])
    right = nearest_index(shape, end["lon"], end["lat"])
    if left == right:
        return []
    step = 1 if right > left else -1
    segment = shape[left : right + step : step]
    found: list[tuple[int, str]] = []
    for station in stations:
        if station["id"] in (start["id"], end["id"]):
            continue
        best_i = None
        best = 0.22
        for index, (lon, lat) in enumerate(segment):
            dist = haversine_km(lon, lat, station["lon"], station["lat"])
            if dist < best:
                best = dist
                best_i = index
        if best_i is not None:
            found.append((best_i, station["id"]))
    found.sort()
    via: list[str] = []
    for _index, station_id in found:
        if not via or via[-1] != station_id:
            via.append(station_id)
    return via or via_along_chord(start, end, stations)


def wait_from_departures(departures: list[float]) -> float:
    window = sorted(time for time in departures if 6 * 60 <= time <= 22 * 60)
    if len(window) < 2:
        return 20.0
    gaps = [window[i] - window[i - 1] for i in range(1, len(window)) if window[i] > window[i - 1]]
    if not gaps:
        return 20.0
    headway = statistics.median(gaps)
    return round(min(25.0, max(1.5, headway / 2)), 2)


def main() -> None:
    root = ensure_gtfs()
    stations_bundle = json.loads((OUT / "stations.json").read_text(encoding="utf-8"))
    graph = json.loads((OUT / "transit-graph.json").read_text(encoding="utf-8"))
    stations = stations_bundle["stations"]
    station_by_id = {station["id"]: station for station in stations}

    services = active_services(root)
    parent, places = load_stops(root)
    mapped = map_stations(stations, places)
    log(f"Mapped GTFS stations: {len(mapped)}")

    trips: dict[str, dict] = {}
    with (root / "trips.txt").open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if row["service_id"] not in services:
                continue
            line = OPERATORS.get(row["route_id"])
            if not line:
                continue
            trips[row["trip_id"]] = {
                "line": line,
                "shape": row.get("shape_id") or "",
            }
    log(f"Weekday operator trips: {len(trips)}")

    calls: dict[str, list[dict]] = defaultdict(list)
    with (root / "stop_times.txt").open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            trip = trips.get(row["trip_id"])
            if not trip:
                continue
            if row.get("pickup_type") == "1" and row.get("drop_off_type") == "1":
                continue
            parent_id = parent.get(row["stop_id"], row["stop_id"])
            station_id = mapped.get(parent_id)
            if not station_id:
                continue
            arrival = parse_minutes(row.get("arrival_time") or "")
            departure = parse_minutes(row.get("departure_time") or "")
            if arrival is None or departure is None:
                continue
            calls[row["trip_id"]].append(
                {
                    "station": station_id,
                    "arrival": arrival,
                    "departure": departure,
                    "sequence": int(row["stop_sequence"]),
                }
            )

    patterns: dict[tuple[str, tuple[str, ...]], dict] = {}
    for trip_id, rows in calls.items():
        rows.sort(key=lambda item: item["sequence"])
        compact: list[dict] = []
        for row in rows:
            if compact and compact[-1]["station"] == row["station"]:
                compact[-1] = row
                continue
            compact.append(row)
        if len(compact) < 2:
            continue
        sequence = tuple(item["station"] for item in compact)
        line = trips[trip_id]["line"]
        key = (line, sequence)
        bucket = patterns.get(key)
        if bucket is None:
            bucket = {
                "line": line,
                "sequence": sequence,
                "hops": defaultdict(list),
                "departures": defaultdict(list),
                "shape": trips[trip_id]["shape"],
                "trips": 0,
            }
            patterns[key] = bucket
        bucket["trips"] += 1
        if not bucket["shape"] and trips[trip_id]["shape"]:
            bucket["shape"] = trips[trip_id]["shape"]
        for left, right in zip(compact, compact[1:]):
            runtime = right["arrival"] - left["departure"]
            if runtime <= 0 or runtime > 90:
                continue
            bucket["hops"][(left["station"], right["station"])].append(runtime)
            bucket["departures"][left["station"]].append(left["departure"])

    log(f"Calling patterns: {len(patterns)}")
    shapes = load_shapes(root, {bucket["shape"] for bucket in patterns.values() if bucket["shape"]})
    hop_departures: dict[tuple[str, str, str], list[float]] = defaultdict(list)
    for (line, _sequence), bucket in patterns.items():
        for (left, right), _samples in bucket["hops"].items():
            hop_departures[(line, left, right)].extend(bucket["departures"].get(left) or [])

    kept = [edge for edge in graph["edges"] if edge["line"] not in NR_LINES]
    new_edges = []
    called_lines: dict[str, set[str]] = defaultdict(set)
    pattern_index = 0
    for (line, sequence), bucket in sorted(patterns.items(), key=lambda item: (item[0][0], item[0][1])):
        pattern_index += 1
        pattern_id = f"{line}:{pattern_index}"
        shape = shapes.get(bucket["shape"])
        for station_id in sequence:
            called_lines[station_id].add(line)
        for left, right in zip(sequence, sequence[1:]):
            samples = bucket["hops"].get((left, right)) or []
            if not samples:
                continue
            start = station_by_id[left]
            end = station_by_id[right]
            minutes = statistics.median(samples)
            new_edges.append(
                {
                    "from": left,
                    "to": right,
                    "line": line,
                    "pattern": pattern_id,
                    "minutes": round(minutes, 2),
                    "waitMinutes": wait_from_departures(hop_departures.get((line, left, right)) or []),
                    "km": round(haversine_km(start["lon"], start["lat"], end["lon"], end["lat"]), 3),
                    "via": via_stations(shape, start, end, stations),
                    "source": "gb-transit-gtfs",
                    "directed": True,
                }
            )

    graph["edges"] = kept + new_edges
    graph["builtAt"] = "2026-12-30"
    notes = [
        note
        for note in graph["assumptions"]["notes"]
        if "straight-line distance" not in note and "National Rail" not in note
    ]
    notes.append(
        "National Rail edges use weekday calling patterns and running times from the Planar Network GTFS feed for 6 January 2027."
    )
    notes.append(
        "A National Rail pattern stays separate from the other patterns of the same operator. A pattern change adds the interchange time and the wait for the next pattern."
    )
    notes.append(
        "The National Rail wait is half the median weekday headway at the boarding station, limited to 1.5 to 25 minutes."
    )
    graph["assumptions"]["notes"] = notes

    for station in stations:
        kept_lines = [line for line in station["lines"] if line not in NR_LINES]
        for line in sorted(called_lines.get(station["id"], [])):
            if line not in kept_lines:
                kept_lines.append(line)
        station["lines"] = kept_lines
        station["lineCount"] = len(kept_lines)
        modes = [mode for mode in station["modes"] if mode != "national-rail"]
        if any(line in NR_LINES for line in kept_lines):
            modes.append("national-rail")
        station["modes"] = modes

    (OUT / "transit-graph.json").write_text(json.dumps(graph, separators=(",", ":")), encoding="utf-8")
    (OUT / "stations.json").write_text(
        json.dumps(stations_bundle, separators=(",", ":")), encoding="utf-8"
    )
    log(f"Kept non-National-Rail edges: {len(kept)}")
    log(f"National Rail edges: {len(new_edges)}")
    alex = station_by_id.get("alexandra-palace")
    if alex:
        log(f"Alexandra Palace lines: {', '.join(alex['lines'])}")
    direct = [
        edge
        for edge in new_edges
        if edge["line"] == "thameslink"
        and {edge["from"], edge["to"]} == {"london-bridge", "alexandra-palace"}
    ]
    log(f"Direct Thameslink London Bridge to Alexandra Palace edges: {len(direct)}")


if __name__ == "__main__":
    main()
