#!/usr/bin/env python3
"""Measure rail-edge geometry coverage before and after the per-edge build."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from build_edge_geometry import old_slice

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"


def main() -> None:
    shapes = json.loads((DATA / "line-shapes.json").read_text(encoding="utf-8"))["lines"]
    graph = json.loads((DATA / "transit-graph.json").read_text(encoding="utf-8"))
    stations = {
        station["id"]: station
        for station in json.loads((DATA / "stations.json").read_text(encoding="utf-8"))["stations"]
    }
    stored = json.loads((DATA / "edge-shapes.json").read_text(encoding="utf-8"))["edges"]

    rail_edges = []
    seen = set()
    for edge in graph["edges"]:
        pairs = [(edge["from"], edge["to"])]
        if not edge.get("directed"):
            pairs.append((edge["to"], edge["from"]))
        for start, end in pairs:
            key = f"{edge['line']}|{start}|{end}"
            if key in seen:
                continue
            seen.add(key)
            via = list(edge.get("via") or [])
            if start != edge["from"]:
                via = list(reversed(via))
            rail_edges.append((edge["line"], start, end, via))

    before_ok = 0
    after_ok = 0
    slice_cache: dict[str, dict[tuple[str, int], tuple[float, float]]] = defaultdict(dict)
    by_line: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    for line, start, end, via in rail_edges:
        by_line[line][start].add(end)
        by_line[line][end].add(start)
        start_node = stations.get(start)
        end_node = stations.get(end)
        if not start_node or not end_node:
            continue
        stops_along = [start_node, *[stations[item] for item in via if item in stations], end_node]
        if old_slice(
            shapes.get(line) or [],
            stops_along if len(stops_along) > 2 else [start_node, end_node],
            slice_cache[line],
        ):
            before_ok += 1
        if f"{line}|{start}|{end}" in stored or f"{line}|{end}|{start}" in stored:
            after_ok += 1

    multi_total = 0
    multi_fail = 0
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
                seq = [stations[item] for item in path if item in stations]
                if len(seq) < 3 or not old_slice(fragments, seq, slice_cache[line]):
                    multi_fail += 1

    rail_total = len(rail_edges)
    print(f"Rail edges before: {before_ok}/{rail_total} ({before_ok / rail_total:.1%})")
    print(f"Rail edges after: {after_ok}/{rail_total} ({after_ok / rail_total:.1%})")
    if multi_total:
        print(
            f"Multi-station legs that previously fell back: {multi_fail}/{multi_total} ({multi_fail / multi_total:.1%})"
        )


if __name__ == "__main__":
    main()
