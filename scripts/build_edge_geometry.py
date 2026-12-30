#!/usr/bin/env python3
"""Precompute track geometry for each transit graph edge.

OpenStreetMap route relations arrive as disconnected fragments. This script
joins those fragments into a track graph, bridges small gaps, and stores the
shortest plausible path for every rail and bus edge.
"""

from __future__ import annotations

import heapq
import json
import math
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"
SHAPES = DATA / "line-shapes.json"
GRAPH = DATA / "transit-graph.json"
BUSES = DATA / "bus-graph.json"
STATIONS = DATA / "stations.json"
OUT = DATA / "edge-shapes.json"

SNAP_KM = 0.5
GAP_KM = 0.22
MERGE_KM = 0.012
DETOUR_RATIO = 3.2
DETOUR_EXTRA_KM = 1.2


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(a)))


def path_length(coords: list[list[float]]) -> float:
    total = 0.0
    for left, right in zip(coords, coords[1:]):
        total += haversine_km(left[0], left[1], right[0], right[1])
    return total


class TrackGraph:
    def __init__(self) -> None:
        self.nodes: list[tuple[float, float]] = []
        self.adj: dict[int, list[tuple[int, float]]] = defaultdict(list)
        self.buckets: dict[tuple[int, int], list[int]] = defaultdict(list)

    def _bucket(self, lon: float, lat: float) -> tuple[int, int]:
        return (int(lon * 200), int(lat * 200))

    def add_node(self, lon: float, lat: float) -> int:
        bx, by = self._bucket(lon, lat)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for index in self.buckets.get((bx + dx, by + dy), []):
                    node = self.nodes[index]
                    if haversine_km(lon, lat, node[0], node[1]) <= MERGE_KM:
                        return index
        index = len(self.nodes)
        self.nodes.append((lon, lat))
        self.buckets[(bx, by)].append(index)
        return index

    def add_edge(self, left: int, right: int) -> None:
        if left == right:
            return
        dist = haversine_km(*self.nodes[left], *self.nodes[right])
        if dist <= 0:
            return
        if any(neighbour == right for neighbour, _dist in self.adj[left]):
            return
        self.adj[left].append((right, dist))
        self.adj[right].append((left, dist))

    def add_fragment(self, fragment: list[list[float]]) -> None:
        previous = None
        for point in fragment:
            if len(point) < 2:
                continue
            node = self.add_node(float(point[0]), float(point[1]))
            if previous is not None:
                self.add_edge(previous, node)
            previous = node

    def bridge_gaps(self) -> int:
        bridges = 0
        ends = [index for index, links in self.adj.items() if len(links) <= 1]
        # Also consider every node, because a fragment can stop beside another track.
        candidates = ends or list(range(len(self.nodes)))
        for index in candidates:
            lon, lat = self.nodes[index]
            bx, by = self._bucket(lon, lat)
            best = None
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for other in self.buckets.get((bx + dx, by + dy), []):
                        if other == index:
                            continue
                        if any(neighbour == other for neighbour, _dist in self.adj[index]):
                            continue
                        dist = haversine_km(lon, lat, *self.nodes[other])
                        if dist <= GAP_KM and (best is None or dist < best[0]):
                            best = (dist, other)
            if best:
                self.add_edge(index, best[1])
                bridges += 1
            # Join an endpoint to every very close node so parallel tracks meet.
            if index in ends:
                lon, lat = self.nodes[index]
                bx, by = self._bucket(lon, lat)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        for other in self.buckets.get((bx + dx, by + dy), []):
                            if other == index:
                                continue
                            dist = haversine_km(lon, lat, *self.nodes[other])
                            if dist <= 0.045:
                                self.add_edge(index, other)
        return bridges

    def nearest_many(self, lon: float, lat: float, max_km: float, limit: int = 8) -> list[int]:
        bx, by = self._bucket(lon, lat)
        found: list[tuple[float, int]] = []
        span = 4
        for dx in range(-span, span + 1):
            for dy in range(-span, span + 1):
                for index in self.buckets.get((bx + dx, by + dy), []):
                    dist = haversine_km(lon, lat, *self.nodes[index])
                    if dist <= max_km:
                        found.append((dist, index))
        found.sort()
        return [index for _dist, index in found[:limit]]

    def nearest(self, lon: float, lat: float, max_km: float) -> int | None:
        found = self.nearest_many(lon, lat, max_km, 1)
        return found[0] if found else None

    def shortest(self, start: int, goal: int) -> list[int] | None:
        if start == goal:
            return [start]
        heap = [(0.0, start)]
        prev = {start: -1}
        cost = {start: 0.0}
        while heap:
            current_cost, node = heapq.heappop(heap)
            if node == goal:
                break
            if current_cost > cost.get(node, 1e18):
                continue
            for neighbour, dist in self.adj.get(node, []):
                nxt = current_cost + dist
                if nxt + 1e-9 < cost.get(neighbour, 1e18):
                    cost[neighbour] = nxt
                    prev[neighbour] = node
                    heapq.heappush(heap, (nxt, neighbour))
        if goal not in prev:
            return None
        path = [goal]
        while path[-1] != start:
            path.append(prev[path[-1]])
        path.reverse()
        return path

    def coords(self, path: list[int]) -> list[list[float]]:
        out: list[list[float]] = []
        for index in path:
            lon, lat = self.nodes[index]
            point = [round(lon, 5), round(lat, 5)]
            if not out or out[-1] != point:
                out.append(point)
        return out


def build_graph(fragments: list[list[list[float]]]) -> TrackGraph:
    graph = TrackGraph()
    for fragment in fragments:
        if len(fragment) >= 2:
            graph.add_fragment(fragment)
    graph.bridge_gaps()
    return graph


def plausible(coords: list[list[float]], start: dict, end: dict) -> bool:
    if len(coords) < 2:
        return False
    direct = haversine_km(start["lon"], start["lat"], end["lon"], end["lat"])
    length = path_length(coords)
    if direct <= 0.05:
        return length <= 0.4
    return length <= max(direct * DETOUR_RATIO, direct + DETOUR_EXTRA_KM)


def route_between(
    graph: TrackGraph,
    start: dict,
    end: dict,
) -> list[list[float]] | None:
    lefts = graph.nearest_many(start["lon"], start["lat"], SNAP_KM)
    rights = graph.nearest_many(end["lon"], end["lat"], SNAP_KM)
    if not lefts or not rights:
        return None
    path = None
    for left in lefts:
        for right in rights:
            candidate = graph.shortest(left, right)
            if candidate:
                path = candidate
                break
        if path:
            break
    if not path:
        return None
    coords = graph.coords(path)
    # Keep the drawn line tied to the station points.
    coords = [[round(start["lon"], 5), round(start["lat"], 5)], *coords, [round(end["lon"], 5), round(end["lat"], 5)]]
    cleaned: list[list[float]] = []
    for point in coords:
        if not cleaned or cleaned[-1] != point:
            cleaned.append(point)
    if not plausible(cleaned, start, end):
        return None
    return cleaned


def route_via(graph: TrackGraph, stops: list[dict]) -> list[list[float]] | None:
    coords: list[list[float]] = []
    for left, right in zip(stops, stops[1:]):
        piece = route_between(graph, left, right)
        if not piece:
            return None
        if coords and piece and coords[-1] == piece[0]:
            coords.extend(piece[1:])
        else:
            coords.extend(piece)
    return coords if len(coords) >= 2 else None


def old_project(shape: list[list[float]], lon: float, lat: float) -> tuple[float, float]:
    best_km = 1e9
    best_along = 0.0
    walked = 0.0
    for start, end in zip(shape, shape[1:]):
        span = haversine_km(start[0], start[1], end[0], end[1])
        lat0 = math.radians((start[1] + end[1]) / 2)
        x1 = start[0] * math.cos(lat0)
        y1 = start[1]
        x2 = end[0] * math.cos(lat0)
        y2 = end[1]
        x = lon * math.cos(lat0)
        y = lat
        dx = x2 - x1
        dy = y2 - y1
        denom = dx * dx + dy * dy
        t = 0.0 if denom == 0 else max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / denom))
        point = (start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t)
        km = haversine_km(lon, lat, point[0], point[1])
        if km < best_km:
            best_km = km
            best_along = walked + span * t
        walked += span
    return best_km, best_along


def old_slice_coords(fragments: list[list[list[float]]], stations: list[dict]) -> list[list[float]] | None:
    best = None
    for shape in fragments:
        if len(shape) < 2:
            continue
        projections = [old_project(shape, station["lon"], station["lat"]) for station in stations]
        if any(item[0] > 0.35 for item in projections):
            continue
        increasing = all(projections[i][1] + 0.02 >= projections[i - 1][1] for i in range(1, len(projections)))
        decreasing = all(projections[i][1] - 0.02 <= projections[i - 1][1] for i in range(1, len(projections)))
        if not increasing and not decreasing:
            continue
        start_along = projections[0][1]
        end_along = projections[-1][1]
        forward = start_along <= end_along
        lo, hi = (start_along, end_along) if forward else (end_along, start_along)
        coords = []
        walked = 0.0
        coords.append([round(stations[0]["lon"], 5), round(stations[0]["lat"], 5)])
        for index, point in enumerate(shape):
            if index > 0:
                walked += haversine_km(shape[index - 1][0], shape[index - 1][1], point[0], point[1])
            if lo - 0.01 <= walked <= hi + 0.01:
                coords.append([round(point[0], 5), round(point[1], 5)])
        coords.append([round(stations[-1]["lon"], 5), round(stations[-1]["lat"], 5)])
        if not forward:
            coords = list(reversed(coords))
        cleaned = []
        for point in coords:
            if not cleaned or cleaned[-1] != point:
                cleaned.append(point)
        if len(cleaned) >= 2 and (best is None or path_length(cleaned) < path_length(best)):
            best = cleaned
    return best


def old_slice(
    fragments: list[list[list[float]]],
    stations: list[dict],
    cache: dict[tuple[str, int], tuple[float, float]] | None = None,
) -> bool:
    for shape_index, shape in enumerate(fragments):
        if len(shape) < 2:
            continue
        projections = []
        for station in stations:
            key = (station["id"], shape_index)
            if cache is not None and key in cache:
                projections.append(cache[key])
            else:
                projected = old_project(shape, station["lon"], station["lat"])
                if cache is not None:
                    cache[key] = projected
                projections.append(projected)
        if any(item[0] > 0.35 for item in projections):
            continue
        increasing = all(projections[i][1] + 0.02 >= projections[i - 1][1] for i in range(1, len(projections)))
        decreasing = all(projections[i][1] - 0.02 <= projections[i - 1][1] for i in range(1, len(projections)))
        if increasing or decreasing:
            return True
    return False


def edge_key(line: str, start: str, end: str) -> str:
    return f"{line}|{start}|{end}"


def main() -> None:
    shapes = json.loads(SHAPES.read_text(encoding="utf-8"))["lines"]
    graph = json.loads(GRAPH.read_text(encoding="utf-8"))
    buses = json.loads(BUSES.read_text(encoding="utf-8"))
    stations = {station["id"]: station for station in json.loads(STATIONS.read_text(encoding="utf-8"))["stations"]}
    stops = {
        stop["id"]: {"id": stop["id"], "lon": stop["lon"], "lat": stop["lat"]}
        for stop in buses["stops"]
    }
    nodes = {**stations, **stops}

    rail_fragments = [
        fragment
        for line, fragments in shapes.items()
        if not line.startswith("bus-")
        for fragment in fragments
    ]
    shared = build_graph(rail_fragments)
    line_graphs: dict[str, TrackGraph] = {}

    def graph_for(line: str) -> TrackGraph:
        cached = line_graphs.get(line)
        if cached is None:
            cached = build_graph(shapes.get(line) or [])
            line_graphs[line] = cached
        return cached

    rail_edges = []
    seen = set()
    for edge in graph["edges"]:
        pairs = [(edge["from"], edge["to"])]
        if not edge.get("directed"):
            pairs.append((edge["to"], edge["from"]))
        for start, end in pairs:
            key = edge_key(edge["line"], start, end)
            if key in seen:
                continue
            seen.add(key)
            via = list(edge.get("via") or [])
            if start != edge["from"]:
                via = list(reversed(via))
            rail_edges.append((edge["line"], start, end, via))

    print(f"Rail directed edges: {len(rail_edges)}", flush=True)
    before_ok = 0
    multi_total = 0
    multi_fail = 0
    slice_cache: dict[str, dict[tuple[str, int], tuple[float, float]]] = defaultdict(dict)
    # Previous multi-station legs: shortest station paths of three or more stops on one line.
    by_line: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    for line, start, end, _via in rail_edges:
        by_line[line][start].add(end)
        by_line[line][end].add(start)

    for line, start, end, via in rail_edges:
        start_node = nodes.get(start)
        end_node = nodes.get(end)
        if not start_node or not end_node:
            continue
        stops_along = [start_node, *[nodes[item] for item in via if item in nodes], end_node]
        if old_slice(
            shapes.get(line) or [],
            stops_along if len(stops_along) > 2 else [start_node, end_node],
            slice_cache[line],
        ):
            before_ok += 1

    for line, adj in by_line.items():
        fragments = shapes.get(line) or []
        stations_on_line = list(adj)
        for origin in stations_on_line:
            prev = {origin: None}
            queue = [origin]
            for node in queue:
                for nxt in adj[node]:
                    if nxt not in prev:
                        prev[nxt] = node
                        queue.append(nxt)
            for dest in stations_on_line:
                if dest <= origin or dest not in prev:
                    continue
                path = [dest]
                while path[-1] != origin:
                    parent = prev.get(path[-1])
                    if parent is None:
                        path = []
                        break
                    path.append(parent)
                if len(path) < 3:
                    continue
                path.reverse()
                multi_total += 1
                seq = [nodes[item] for item in path if item in nodes]
                if len(seq) < 3 or not old_slice(fragments, seq, slice_cache[line]):
                    multi_fail += 1

    print(
        f"Previous rail edges with one-fragment geometry: {before_ok}/{len(rail_edges)}",
        flush=True,
    )
    print(
        f"Previous multi-station legs that fell back: {multi_fail}/{multi_total}",
        flush=True,
    )

    edge_shapes: dict[str, list[list[float]]] = {}
    after_ok = 0
    shared_used = 0
    for line, start, end, via in rail_edges:
        start_node = nodes.get(start)
        end_node = nodes.get(end)
        if not start_node or not end_node:
            continue
        stops_along = [start_node, *[nodes[item] for item in via if item in nodes], end_node]
        coords = route_via(graph_for(line), stops_along)
        if coords is None:
            coords = route_via(shared, stops_along)
            if coords is not None:
                shared_used += 1
        if coords is None:
            coords = old_slice_coords(shapes.get(line) or [], stops_along)
        if coords is None:
            continue
        edge_shapes[edge_key(line, start, end)] = coords
        after_ok += 1

    print(f"Rail edges routed: {after_ok}", flush=True)
    bus_ok = 0
    bus_total = 0
    for edge in buses["edges"]:
        bus_total += 1
        if bus_total % 10000 == 0:
            print(f"Bus edges processed: {bus_total}", flush=True)
        start_node = nodes.get(edge["from"])
        end_node = nodes.get(edge["to"])
        if not start_node or not end_node:
            continue
        coords = route_between(graph_for(edge["line"]), start_node, end_node)
        if coords is None:
            continue
        edge_shapes[edge_key(edge["line"], edge["from"], edge["to"])] = coords
        bus_ok += 1

    payload = {
        "schemaVersion": 1,
        "builtAt": "2026-12-30",
        "source": "OpenStreetMap route fragments joined into per-edge track paths",
        "railEdges": len(rail_edges),
        "railEdgesWithGeometry": after_ok,
        "busEdges": bus_total,
        "busEdgesWithGeometry": bus_ok,
        "edges": edge_shapes,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

    rail_total = len(rail_edges)
    print(f"Rail edges before: {before_ok}/{rail_total} ({before_ok / rail_total:.1%})")
    print(f"Rail edges after: {after_ok}/{rail_total} ({after_ok / rail_total:.1%})")
    print(f"Shared-track fallbacks: {shared_used}")
    if multi_total:
        print(
            f"Multi-station legs that previously fell back: {multi_fail}/{multi_total} ({multi_fail / multi_total:.1%})"
        )
    print(f"Bus edges after: {bus_ok}/{bus_total} ({(bus_ok / bus_total) if bus_total else 0:.1%})")
    print(f"Wrote {OUT} ({OUT.stat().st_size} bytes)")

    # Regression: Victoria to Finsbury Park must follow the track across King's Cross.
    victoria = ["victoria", "green-park", "oxford-circus", "warren-street", "euston", "king-s-cross-st-pancras", "highbury-and-islington", "finsbury-park"]
    missing = [
        edge_key("victoria", left, right)
        for left, right in zip(victoria, victoria[1:])
        if edge_key("victoria", left, right) not in edge_shapes
        and edge_key("victoria", right, left) not in edge_shapes
    ]
    if missing:
        raise SystemExit(f"Victoria to Finsbury Park is missing geometry: {missing}")
    print("Regression: Victoria to Finsbury Park edges have track geometry")


if __name__ == "__main__":
    main()
