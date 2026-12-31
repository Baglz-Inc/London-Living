#!/usr/bin/env python3
"""Precompute station-to-Zone-1 transit access. No runtime search."""

from __future__ import annotations

import heapq
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "london" / "zone1-access.json"
ZONES = ROOT / "scripts" / ".cache" / "tfl-zones" / "zones.json"


def log(message: str) -> None:
    print(message, flush=True)


def zone_tokens(value: str | None) -> list[str]:
    if not value:
        return []
    text = str(value).replace(" ", "").replace("/", "+")
    return [part for part in text.split("+") if part]


def is_zone1(value: str | None) -> bool:
    return "1" in zone_tokens(value)


def min_max_scale(values: list[float | None], invert: bool) -> list[float | None]:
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
            unit = (value - low) / (high - low)
            scaled.append(1 - unit if invert else unit)
    return scaled


class Graph:
    def __init__(self) -> None:
        self.ride: dict[str, list[tuple[str, str, str, float, float]]] = {}
        self.walk: dict[str, list[tuple[str, float]]] = {}
        self.pattern_line: dict[str, str] = {}
        self.line_name: dict[str, str] = {}

    def add_ride(self, frm, to, line, pattern, minutes, wait) -> None:
        self.ride.setdefault(frm, []).append((to, line, pattern, minutes, wait))
        self.pattern_line.setdefault(pattern, line)

    def add_walk(self, frm, to, minutes) -> None:
        self.walk.setdefault(frm, []).append((to, minutes))


def load_graph() -> tuple[Graph, dict, list[dict]]:
    stations = json.loads((ROOT / "public" / "data" / "london" / "stations.json").read_text())[
        "stations"
    ]
    rail = json.loads((ROOT / "public" / "data" / "london" / "transit-graph.json").read_text())
    buses = json.loads((ROOT / "public" / "data" / "london" / "bus-graph.json").read_text())
    graph = Graph()
    boarding = rail["assumptions"]["boardingMinutes"]
    for line in rail["lines"]:
        graph.line_name[line["id"]] = line["name"]
    for line in buses["lines"]:
        graph.line_name[line["id"]] = line["name"]
    for edge in rail["edges"]:
        pattern = edge.get("pattern") or edge["line"]
        wait = edge.get("waitMinutes", boarding)
        graph.add_ride(edge["from"], edge["to"], edge["line"], pattern, edge["minutes"], wait)
        if not edge.get("directed"):
            graph.add_ride(edge["to"], edge["from"], edge["line"], pattern, edge["minutes"], wait)
    for edge in rail["walks"]:
        graph.add_walk(edge["from"], edge["to"], edge["minutes"])
        graph.add_walk(edge["to"], edge["from"], edge["minutes"])
    for edge in buses["edges"]:
        graph.add_ride(
            edge["from"],
            edge["to"],
            edge["line"],
            edge["line"],
            edge["minutes"],
            boarding,
        )
    for link in buses["links"]:
        graph.add_walk(link["from"], link["to"], link["minutes"])
        graph.add_walk(link["to"], link["from"], link["minutes"])
    return graph, rail["assumptions"], stations


def search(origin: str, graph: Graph, interchange: float, targets: set[str]):
    # State: node, pattern, rode. Pattern "" means not currently on a ride.
    start = (origin, "", False)
    best = {start: 0.0}
    prev: dict[tuple, tuple | None] = {start: None}
    via: dict[tuple, str] = {start: ""}
    heap = [(0.0, origin, "", False)]
    found: dict[str, tuple[float, tuple]] = {}

    while heap:
        cost, node, pattern, rode = heapq.heappop(heap)
        state = (node, pattern, rode)
        if cost > best.get(state, float("inf")) + 1e-9:
            continue
        if rode and node in targets and node not in found:
            found[node] = (cost, state)
            if len(found) == len(targets):
                break
        current_line = graph.pattern_line.get(pattern, pattern) if pattern else ""
        for to, line, next_pattern, minutes, wait in graph.ride.get(node, []):
            extra = minutes
            if not pattern:
                extra += wait
            elif pattern != next_pattern:
                extra += interchange + wait
            next_state = (to, next_pattern, True)
            next_cost = cost + extra
            if next_cost + 1e-9 < best.get(next_state, float("inf")):
                best[next_state] = next_cost
                prev[next_state] = state
                via[next_state] = line
                heapq.heappush(heap, (next_cost, to, next_pattern, True))
        for to, minutes in graph.walk.get(node, []):
            next_state = (to, "", rode)
            next_cost = cost + minutes
            if next_cost + 1e-9 < best.get(next_state, float("inf")):
                best[next_state] = next_cost
                prev[next_state] = state
                via[next_state] = "walk"
                heapq.heappush(heap, (next_cost, to, "", rode))
    return found, prev, via


def count_changes(state, prev, via, graph: Graph) -> int:
    lines = []
    cursor = state
    guard = set()
    while cursor is not None and cursor not in guard:
        guard.add(cursor)
        step = via.get(cursor, "")
        if step and step != "walk":
            name = graph.line_name.get(step, step)
            if not lines or lines[-1] != name:
                lines.append(name)
        cursor = prev.get(cursor)
    lines.reverse()
    return max(0, len(lines) - 1)


def main() -> None:
    graph, assumptions, stations = load_graph()
    zones = json.loads(ZONES.read_text())
    zone1 = [station for station in stations if is_zone1(zones.get(station["naptan"]))]
    zone1_ids = {station["id"] for station in zone1}
    log(f"Zone 1 stations {len(zone1_ids)}")
    missing_zone = [station["name"] for station in stations if not zones.get(station["naptan"])]
    log(f"Stations with no fare zone {missing_zone}")

    rows = []
    unreachable_notes = []
    for index, station in enumerate(stations, start=1):
        targets = set(zone1_ids)
        self_zone1 = station["id"] in zone1_ids
        if self_zone1:
            targets.remove(station["id"])
        found, prev, via = search(
            station["id"], graph, assumptions["interchangeMinutes"], targets
        )
        minutes = []
        changes = []
        reachable30 = 0
        missing_targets = []
        if self_zone1:
            minutes.append(0.0)
            changes.append(0)
            reachable30 += 1
        for target in targets:
            hit = found.get(target)
            if hit is None:
                missing_targets.append(target)
                continue
            cost, state = hit
            minutes.append(cost)
            changes.append(count_changes(state, prev, via, graph))
            if cost <= 30:
                reachable30 += 1
        if missing_targets:
            unreachable_notes.append(
                {"id": station["id"], "name": station["name"], "unreachable": missing_targets}
            )
        mean_minutes = sum(minutes) / len(minutes) if minutes else None
        mean_changes = sum(changes) / len(changes) if changes else None
        rows.append(
            {
                "id": station["id"],
                "name": station["name"],
                "fareZone": zones.get(station["naptan"]),
                "zone1": self_zone1,
                "meanMinutes": None if mean_minutes is None else round(mean_minutes, 2),
                "reachable30": reachable30,
                "zone1Count": len(zone1_ids),
                "reachedCount": len(minutes),
                "meanChanges": None if mean_changes is None else round(mean_changes, 2),
            }
        )
        if index % 25 == 0 or index == len(stations):
            log(f"Searched {index}/{len(stations)}")

    minute_scaled = min_max_scale([row["meanMinutes"] for row in rows], invert=True)
    share_values = [
        None
        if row["zone1Count"] == 0
        else row["reachable30"] / row["zone1Count"]
        for row in rows
    ]
    share_scaled = min_max_scale(share_values, invert=False)
    for row, minute_score, share_score, share in zip(rows, minute_scaled, share_scaled, share_values):
        row["share30"] = None if share is None else round(share, 4)
        if minute_score is None or share_score is None:
            row["raw"] = None
        else:
            row["raw"] = round(0.7 * minute_score + 0.3 * share_score, 4)

    by_borough: dict[str, list] = {}
    station_by_id = {station["id"]: station for station in stations}
    for row in rows:
        borough_id = station_by_id[row["id"]]["boroughId"]
        by_borough.setdefault(borough_id, []).append(row)

    borough_rows = {}
    for borough_id, items in by_borough.items():
        def avg(key):
            values = [item[key] for item in items if item[key] is not None]
            return None if not values else sum(values) / len(values)

        borough_rows[borough_id] = {
            "id": borough_id,
            "meanMinutes": None if avg("meanMinutes") is None else round(avg("meanMinutes"), 2),
            "reachable30": None if avg("reachable30") is None else round(avg("reachable30"), 2),
            "zone1Count": len(zone1_ids),
            "meanChanges": None if avg("meanChanges") is None else round(avg("meanChanges"), 2),
            "raw": None if avg("raw") is None else round(avg("raw"), 4),
            "stationCount": len(items),
        }

    payload = {
        "builtAt": "2026-12-31",
        "method": {
            "zone1": "A station is in Zone 1 when its TfL fare zone includes 1, including a Zone 1/2 boundary.",
            "search": "Dijkstra on the rail and bus graph, with the same waits and change penalties as journeys. The search starts at the station. A walk-only path does not count.",
            "raw": "70% inverted mean minutes to Zone 1 stations, scaled 0 to 1, plus 30% share of Zone 1 stations reachable within 30 minutes, scaled 0 to 1.",
            "borough": "A borough uses the average of its stations.",
        },
        "zone1StationIds": sorted(zone1_ids),
        "stations": {row["id"]: row for row in rows},
        "boroughs": borough_rows,
        "unreachable": unreachable_notes,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")))
    log(f"Wrote {OUT}")
    for name in ("Whitechapel", "Finsbury Park", "Stratford", "Oval"):
        station = next(item for item in stations if item["name"] == name)
        log(f"{name}: {payload['stations'][station['id']]}")


if __name__ == "__main__":
    main()
