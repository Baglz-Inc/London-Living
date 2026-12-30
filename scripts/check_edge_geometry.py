#!/usr/bin/env python3
"""Check that Victoria to Finsbury Park follows the track."""

from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"
PATH = [
    "victoria",
    "green-park",
    "oxford-circus",
    "warren-street",
    "euston",
    "king-s-cross-st-pancras",
    "highbury-and-islington",
    "finsbury-park",
]


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def path_length(coords: list[list[float]]) -> float:
    return sum(
        haversine_km(left[0], left[1], right[0], right[1])
        for left, right in zip(coords, coords[1:])
    )


def lookup(edges: dict[str, list[list[float]]], start: str, end: str) -> list[list[float]]:
    direct = edges.get(f"victoria|{start}|{end}")
    if direct and len(direct) >= 2:
        return direct
    reverse = edges.get(f"victoria|{end}|{start}")
    if reverse and len(reverse) >= 2:
        return list(reversed(reverse))
    raise SystemExit(f"Missing Victoria geometry for {start} to {end}")


def main() -> None:
    edges = json.loads((DATA / "edge-shapes.json").read_text(encoding="utf-8"))["edges"]
    stations = {
        station["id"]: station
        for station in json.loads((DATA / "stations.json").read_text(encoding="utf-8"))["stations"]
    }
    coords: list[list[float]] = []
    for start, end in zip(PATH, PATH[1:]):
        piece = lookup(edges, start, end)
        if coords and piece and coords[-1] == piece[0]:
            piece = piece[1:]
        coords.extend(piece)
    if len(coords) < 8:
        raise SystemExit("Victoria to Finsbury Park path is too short")
    kings = stations["king-s-cross-st-pancras"]
    nearest = min(haversine_km(point[0], point[1], kings["lon"], kings["lat"]) for point in coords)
    if nearest > 0.25:
        raise SystemExit(f"Victoria path misses King's Cross by {nearest:.3f} km")
    start = stations["victoria"]
    end = stations["finsbury-park"]
    straight = haversine_km(start["lon"], start["lat"], end["lon"], end["lat"])
    length = path_length(coords)
    if length < straight * 1.05:
        raise SystemExit("Victoria to Finsbury Park path is too close to a straight line")
    print(
        f"Victoria to Finsbury Park: {len(coords)} points, {length:.2f} km, "
        f"King's Cross within {nearest * 1000:.0f} m"
    )


if __name__ == "__main__":
    main()
