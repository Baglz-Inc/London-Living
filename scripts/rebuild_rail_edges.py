#!/usr/bin/env python3
"""Rebuild rail edge geometry from ordered branch slices and audit every line."""

from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from slice_line_geometry import (  # noqa: E402
    haversine_km,
    merge_branches,
    path_length,
    project,
    project_candidates,
    slice_leg,
)

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data" / "london"
SHAPES = DATA / "line-shapes.json"
GRAPH = DATA / "transit-graph.json"
STATIONS = DATA / "stations.json"
EDGES = DATA / "edge-shapes.json"
REPORT = Path("/tmp/rail-leg-audit.json")

NORTHERN_BRANCHES = {
    "edgware": {
        "edgware", "burnt-oak", "colindale", "hendon-central", "brent-cross", "golders-green",
        "hampstead", "belsize-park", "chalk-farm", "camden-town",
    },
    "high-barnet": {
        "high-barnet", "totteridge-and-whetstone", "woodside-park", "west-finchley",
        "finchley-central", "east-finchley", "highgate", "archway", "tufnell-park",
        "kentish-town", "camden-town",
    },
    "mill-hill-east": {"mill-hill-east", "finchley-central"},
    "charing-cross": {
        "camden-town", "mornington-crescent", "euston", "warren-street", "goodge-street",
        "tottenham-court-road", "leicester-square", "charing-cross", "embankment", "waterloo",
        "kennington",
    },
    "bank": {
        "camden-town", "euston", "king-s-cross-st-pancras", "angel", "old-street", "moorgate",
        "bank", "london-bridge", "borough", "elephant-and-castle", "kennington",
    },
    "morden": {
        "kennington", "oval", "stockwell", "clapham-north", "clapham-common", "clapham-south",
        "balham", "tooting-bec", "tooting-broadway", "colliers-wood", "south-wimbledon", "morden",
    },
    "battersea": {"kennington", "nine-elms", "battersea-power"},
}


def edge_key(line: str, start: str, end: str) -> str:
    return f"{line}|{start}|{end}"


def heading(start: list[float], end: list[float]) -> float:
    return math.atan2(end[0] - start[0], end[1] - start[1])


def heading_delta(left: float, right: float) -> float:
    return abs((right - left + math.pi) % (2 * math.pi) - math.pi)


def rail_hops(graph: dict) -> list[tuple[str, str, str, list[str]]]:
    hops = []
    seen = set()
    for edge in graph["edges"]:
        if str(edge["line"]).startswith("bus-"):
            continue
        pairs = [(edge["from"], edge["to"], list(edge.get("via") or []))]
        if not edge.get("directed"):
            pairs.append((edge["to"], edge["from"], list(reversed(edge.get("via") or []))))
        for start, end, via in pairs:
            key = edge_key(edge["line"], start, end)
            if key in seen:
                continue
            seen.add(key)
            hops.append((edge["line"], start, end, via))
    return hops


def stored_coords(edges: dict, line: str, start: str, end: str) -> list[list[float]] | None:
    direct = edges.get(edge_key(line, start, end))
    if direct and len(direct) >= 2:
        return direct
    reverse = edges.get(edge_key(line, end, start))
    if reverse and len(reverse) >= 2:
        return list(reversed(reverse))
    return None


def paired_projection(
    branch: list[list[float]],
    start: dict,
    end: dict,
) -> tuple[float, float] | None:
    start_hits = project_candidates(branch, start["lon"], start["lat"], 0.42)
    end_hits = project_candidates(branch, end["lon"], end["lat"], 0.42)
    if not start_hits or not end_hits:
        return None
    direct = haversine_km(start["lon"], start["lat"], end["lon"], end["lat"])
    chosen = None
    for start_hit in start_hits:
        for end_hit in end_hits:
            span = abs(end_hit[1] - start_hit[1])
            if span < 0.004:
                continue
            if direct > 0.15 and span > max(direct * 2.8, direct + 1.6):
                continue
            score = start_hit[0] + end_hit[0] + span * 0.02
            if chosen is None or score < chosen[0]:
                chosen = (score, start_hit[1], end_hit[1])
    return None if chosen is None else (chosen[1], chosen[2])


def branch_for(branches: list[list[list[float]]], start: dict, end: dict) -> list[list[float]] | None:
    best = None
    for branch in branches:
        pair = paired_projection(branch, start, end)
        if pair is None:
            continue
        start_along, end_along = pair
        start_km = min(hit[0] for hit in project_candidates(branch, start["lon"], start["lat"], 0.42))
        end_km = min(hit[0] for hit in project_candidates(branch, end["lon"], end["lat"], 0.42))
        score = start_km + end_km + abs(end_along - start_along) * 0.01
        if best is None or score < best[0]:
            best = (score, branch)
    return None if best is None else best[1]


def _along_delta(left: float, right: float, total: float, ring: bool) -> float:
    delta = right - left
    if not ring or total <= 0:
        return delta
    if delta > total / 2:
        delta -= total
    elif delta < -total / 2:
        delta += total
    return delta


def continuous_along(
    branch: list[list[float]],
    coords: list[list[float]],
    start_along: float,
    end_along: float,
    ring: bool,
) -> list[float]:
    total = path_length(branch)
    direction = 1 if _along_delta(start_along, end_along, total, ring) >= 0 else -1
    samples = [start_along]
    previous = start_along
    for point in coords[1:]:
        hits = project_candidates(branch, point[0], point[1], 0.28)
        if not hits:
            nearest = project(branch, point[0], point[1])
            hits = [nearest]

        def cost(hit: tuple[float, float, list[float], int]) -> tuple[int, float, float]:
            step = _along_delta(previous, hit[1], total, ring) * direction
            return (0 if step >= -0.04 else 1, abs(step), hit[0])

        chosen = min(hits, key=cost)
        samples.append(chosen[1])
        previous = chosen[1]
    return samples


def audit_leg(
    coords: list[list[float]] | None,
    start: dict,
    end: dict,
    branch: list[list[float]] | None,
) -> dict:
    result = {
        "ok": False,
        "missing": coords is None,
        "backtrack": False,
        "pastDestination": False,
        "ratio": None,
        "gap": False,
        "stub": False,
        "maxGapM": None,
    }
    if not coords or len(coords) < 2:
        return result
    gaps = [
        haversine_km(left[0], left[1], right[0], right[1]) * 1000
        for left, right in zip(coords, coords[1:])
    ]
    result["maxGapM"] = round(max(gaps), 1) if gaps else 0
    for index in range(1, len(coords) - 1):
        first = haversine_km(coords[index - 1][0], coords[index - 1][1], coords[index][0], coords[index][1])
        second = haversine_km(coords[index][0], coords[index][1], coords[index + 1][0], coords[index + 1][1])
        if first < 0.012 or second < 0.012:
            turn = heading_delta(
                heading(coords[index - 1], coords[index]),
                heading(coords[index], coords[index + 1]),
            )
            if turn > math.radians(100):
                result["stub"] = True
                break
    if branch is None:
        result["gap"] = any(gap > 180 for gap in gaps)
        result["ok"] = not result["gap"] and not result["stub"]
        return result
    # A gap is a jump whose midpoint leaves the track, not ordinary vertex spacing.
    for left, right, gap in zip(coords, coords[1:], gaps):
        if gap <= 30:
            continue
        mid = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2]
        off_m = project(branch, mid[0], mid[1])[0] * 1000
        if off_m > 40 and gap > 80:
            result["gap"] = True
            break
    pair = paired_projection(branch, start, end)
    if pair is None:
        result["ok"] = not result["gap"] and not result["stub"]
        return result
    start_along, end_along = pair
    ring = haversine_km(branch[0][0], branch[0][1], branch[-1][0], branch[-1][1]) <= 0.04
    total = path_length(branch)
    along_line = abs(_along_delta(start_along, end_along, total, ring))
    length = path_length(coords)
    result["ratio"] = None if along_line <= 0.01 else round(length / along_line, 3)
    if along_line > 0.01 and length > along_line * 1.3 + 0.03:
        result["backtrack"] = True
    samples = continuous_along(branch, coords, start_along, end_along, ring)
    direction = 1 if _along_delta(start_along, end_along, total, ring) >= 0 else -1
    travelled = 0.0
    previous = samples[0]
    for sample in samples[1:]:
        step = _along_delta(previous, sample, total, ring) * direction
        if step < -0.03:
            result["backtrack"] = True
            break
        travelled += max(0.0, step)
        previous = sample
    if travelled > along_line + 0.05:
        result["pastDestination"] = True
    result["ok"] = not (
        result["backtrack"] or result["pastDestination"] or result["gap"] or result["stub"]
    )
    return result


def audit(edges: dict, hops: list, stations: dict, shapes: dict) -> dict:
    branches = {}
    for line in sorted({hop[0] for hop in hops}):
        print(f"merge {line}", flush=True)
        branches[line] = merge_branches(shapes.get(line) or [])
    by_line: dict[str, dict] = {}
    for line, start, end, _via in hops:
        bucket = by_line.setdefault(
            line,
            {"hops": 0, "ok": 0, "missing": 0, "backtrack": 0, "pastDestination": 0, "gap": 0, "stub": 0, "examples": []},
        )
        start_node = stations.get(start)
        end_node = stations.get(end)
        if not start_node or not end_node:
            continue
        coords = stored_coords(edges, line, start, end)
        branch = branch_for(branches.get(line) or [], start_node, end_node)
        result = audit_leg(coords, start_node, end_node, branch)
        bucket["hops"] += 1
        if result["missing"]:
            bucket["missing"] += 1
        if result["backtrack"]:
            bucket["backtrack"] += 1
        if result["pastDestination"]:
            bucket["pastDestination"] += 1
        if result["gap"]:
            bucket["gap"] += 1
        if result["stub"]:
            bucket["stub"] += 1
        if result["ok"]:
            bucket["ok"] += 1
        elif len(bucket["examples"]) < 4:
            bucket["examples"].append({"from": start, "to": end, **result})
    if "northern" in by_line:
        by_line["northern"]["branches"] = {}
        for name, members in NORTHERN_BRANCHES.items():
            branch_bucket = {"hops": 0, "ok": 0, "backtrack": 0, "pastDestination": 0, "gap": 0, "stub": 0}
            for line, start, end, _via in hops:
                if line != "northern" or start not in members or end not in members:
                    continue
                start_node = stations.get(start)
                end_node = stations.get(end)
                if not start_node or not end_node:
                    continue
                coords = stored_coords(edges, line, start, end)
                branch = branch_for(branches.get(line) or [], start_node, end_node)
                result = audit_leg(coords, start_node, end_node, branch)
                branch_bucket["hops"] += 1
                if result["ok"]:
                    branch_bucket["ok"] += 1
                for key in ("backtrack", "pastDestination", "gap", "stub"):
                    if result[key]:
                        branch_bucket[key] += 1
            by_line["northern"]["branches"][name] = branch_bucket
    return by_line


def rebuild(edges: dict, hops: list, stations: dict, shapes: dict) -> tuple[dict, int, int]:
    next_edges = {
        key: value
        for key, value in edges.items()
        if key.split("|", 1)[0].startswith("bus-")
    }
    built = 0
    failed = 0
    branches = {}
    for line, start, end, via in hops:
        start_node = stations.get(start)
        end_node = stations.get(end)
        if not start_node or not end_node:
            failed += 1
            continue
        via_nodes = [stations[item] for item in via if item in stations]
        if line not in branches:
            print(f"slice {line}", flush=True)
            branches[line] = merge_branches(shapes.get(line) or [])
        coords = slice_leg(shapes.get(line) or [], start_node, end_node, via_nodes, branches[line])
        if not coords and via_nodes:
            coords = slice_leg(shapes.get(line) or [], start_node, end_node, None, branches[line])
        if not coords:
            failed += 1
            old = stored_coords(edges, line, start, end)
            direct = haversine_km(start_node["lon"], start_node["lat"], end_node["lon"], end_node["lat"])
            # Keep an old path only when it stays close to the direct station span.
            if old and path_length(old) <= max(direct * 1.6, direct + 0.4):
                next_edges[edge_key(line, start, end)] = old
            continue
        next_edges[edge_key(line, start, end)] = coords
        built += 1
    return next_edges, built, failed


def main() -> None:
    shapes = json.loads(SHAPES.read_text(encoding="utf-8"))["lines"]
    graph = json.loads(GRAPH.read_text(encoding="utf-8"))
    stations = {station["id"]: station for station in json.loads(STATIONS.read_text(encoding="utf-8"))["stations"]}
    payload = json.loads(EDGES.read_text(encoding="utf-8"))
    hops = rail_hops(graph)
    original_edges = Path("/tmp/original-edges/public/data/london/edge-shapes.json")
    if original_edges.exists():
        print("audit before", flush=True)
        before = audit(json.loads(original_edges.read_text(encoding="utf-8"))["edges"], hops, stations, shapes)
    else:
        print("audit before", flush=True)
        before = audit(payload["edges"], hops, stations, shapes)
    print("rebuild", flush=True)
    next_edges, built, failed = rebuild(payload["edges"], hops, stations, shapes)
    print("audit after", flush=True)
    after = audit(next_edges, hops, stations, shapes)
    payload["edges"] = next_edges
    payload["builtAt"] = "2026-12-31"
    payload["source"] = "OpenStreetMap route fragments merged into ordered branches and sliced between stations"
    payload["railEdgesWithGeometry"] = built
    EDGES.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    report = {"before": before, "after": after, "built": built, "failed": failed, "hops": len(hops)}
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"hops {len(hops)} built {built} failed {failed}")
    for line in sorted(set(before) | set(after)):
        b = before.get(line, {})
        a = after.get(line, {})
        print(
            f"{line}: before {b.get('ok', 0)}/{b.get('hops', 0)} "
            f"back {b.get('backtrack', 0)} past {b.get('pastDestination', 0)} gap {b.get('gap', 0)} stub {b.get('stub', 0)} "
            f"| after {a.get('ok', 0)}/{a.get('hops', 0)} "
            f"back {a.get('backtrack', 0)} past {a.get('pastDestination', 0)} gap {a.get('gap', 0)} stub {a.get('stub', 0)}"
        )
        if line == "northern":
            for name, bucket in (a.get("branches") or {}).items():
                before_branch = ((b.get("branches") or {}).get(name) or {})
                print(
                    f"  northern/{name}: before {before_branch.get('ok', 0)}/{before_branch.get('hops', 0)} "
                    f"| after {bucket.get('ok', 0)}/{bucket.get('hops', 0)}"
                )


if __name__ == "__main__":
    main()
