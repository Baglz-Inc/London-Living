#!/usr/bin/env python3
"""Build dense rail and bus line geometry from OpenStreetMap route relations."""

from __future__ import annotations

import json
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache" / "osm-routes"
OUT = ROOT / "public" / "data" / "london" / "line-shapes.json"
TFL_SHAPES = Path(__file__).resolve().parent / ".cache" / "tfl-line-shapes.json"
BUS_GRAPH = ROOT / "public" / "data" / "london" / "bus-graph.json"
OVERPASS = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
BBOX = "51.28,-0.52,51.70,0.34"
UA = "london-where-to-live-private-draft/6.0"

LINE_ALIASES = {
    "bakerloo": ["bakerloo"],
    "central": ["central"],
    "circle": ["circle"],
    "district": ["district"],
    "hammersmith-city": ["hammersmith & city", "hammersmith and city"],
    "jubilee": ["jubilee"],
    "metropolitan": ["metropolitan"],
    "northern": ["northern"],
    "piccadilly": ["piccadilly"],
    "victoria": ["victoria"],
    "waterloo-city": ["waterloo & city", "waterloo and city"],
    "elizabeth": ["elizabeth line", "elizabeth"],
    "dlr": ["dlr", "docklands light railway"],
    "liberty": ["liberty"],
    "lioness": ["lioness"],
    "mildmay": ["mildmay"],
    "suffragette": ["suffragette"],
    "weaver": ["weaver"],
    "windrush": ["windrush"],
    "tram": ["tramlink", "london trams"],
    "thameslink": ["thameslink"],
    "great-northern": ["great northern"],
    "c2c": ["c2c"],
    "chiltern-railways": ["chiltern"],
    "greater-anglia": ["greater anglia"],
    "great-western-railway": ["great western"],
    "southeastern": ["southeastern"],
    "southern": ["southern"],
    "south-western-railway": ["south western"],
    "west-midlands-trains": ["west midlands", "london northwestern"],
    "heathrow-express": ["heathrow express"],
    "london-north-eastern-railway": ["london north eastern", "lner"],
}


def overpass(query: str, dest: Path) -> dict:
    if dest.exists() and dest.stat().st_size > 100:
        cached = json.loads(dest.read_text(encoding="utf-8"))
        if cached.get("elements"):
            return cached
        dest.unlink()
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    request = urllib.request.Request(
        OVERPASS,
        data=body,
        headers={"User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded"},
    )
    delay = 4
    last_error = None
    for _ in range(5):
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                payload = response.read()
            dest.parent.mkdir(parents=True, exist_ok=True)
            parsed = json.loads(payload.decode("utf-8"))
            if not parsed.get("elements"):
                raise RuntimeError("Overpass returned no elements")
            dest.write_bytes(payload)
            return parsed
        except Exception as err:  # noqa: BLE001
            last_error = err
            time.sleep(delay)
            delay *= 2
    raise RuntimeError(f"Overpass request failed: {last_error}")


def way_coords(member: dict) -> list[list[float]]:
    coords = []
    for point in member.get("geometry") or []:
        coords.append([round(float(point["lon"]), 5), round(float(point["lat"]), 5)])
    return coords


def close(a: list[float], b: list[float]) -> bool:
    return abs(a[0] - b[0]) < 0.00008 and abs(a[1] - b[1]) < 0.00008


def stitch(ways: list[list[list[float]]]) -> list[list[list[float]]]:
    unused = [way for way in ways if len(way) >= 2]
    lines: list[list[list[float]]] = []
    while unused:
        line = unused.pop(0)
        changed = True
        while changed:
            changed = False
            for index, way in enumerate(unused):
                if close(line[-1], way[0]):
                    line.extend(way[1:])
                elif close(line[-1], way[-1]):
                    line.extend(reversed(way[:-1]))
                elif close(line[0], way[-1]):
                    line = way[:-1] + line
                elif close(line[0], way[0]):
                    line = list(reversed(way))[:-1] + line
                else:
                    continue
                unused.pop(index)
                changed = True
                break
        if len(line) >= 2:
            lines.append(line)
    return lines


def _perp_m(point: list[float], start: list[float], end: list[float]) -> float:
    lat = math.radians((start[1] + end[1]) / 2)
    ax, ay = start[0] * math.cos(lat) * 111320, start[1] * 110540
    bx, by = end[0] * math.cos(lat) * 111320, end[1] * 110540
    px, py = point[0] * math.cos(lat) * 111320, point[1] * 110540
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def simplify(line: list[list[float]], tol_m: float = 8.0) -> list[list[float]]:
    if len(line) < 3:
        return line
    keep = [False] * len(line)
    keep[0] = keep[-1] = True
    stack = [(0, len(line) - 1)]
    while stack:
        left, right = stack.pop()
        farthest = 0.0
        index = None
        for cursor in range(left + 1, right):
            dist = _perp_m(line[cursor], line[left], line[right])
            if dist > farthest:
                farthest = dist
                index = cursor
        if index is not None and farthest > tol_m:
            keep[index] = True
            stack.append((left, index))
            stack.append((index, right))
    return [point for point, flag in zip(line, keep) if flag]


def relation_lines(relation: dict) -> list[list[list[float]]]:
    ways = []
    for member in relation.get("members") or []:
        if member.get("type") != "way":
            continue
        coords = way_coords(member)
        if len(coords) >= 2:
            ways.append(coords)
    return stitch(ways)


def text_blob(tags: dict) -> str:
    parts = [
        tags.get("name") or "",
        tags.get("ref") or "",
        tags.get("operator") or "",
        tags.get("network") or "",
        tags.get("line") or "",
    ]
    return " ".join(parts).lower()


TUBE_REFS = {
    "bakerloo": "bakerloo",
    "central": "central",
    "circle": "circle",
    "district": "district",
    "hammersmith & city": "hammersmith-city",
    "hammersmith and city": "hammersmith-city",
    "jubilee": "jubilee",
    "metropolitan": "metropolitan",
    "northern": "northern",
    "piccadilly": "piccadilly",
    "victoria": "victoria",
    "waterloo & city": "waterloo-city",
    "waterloo and city": "waterloo-city",
}


def match_line(tags: dict) -> str | None:
    name = (tags.get("name") or "").lower()
    if "siding" in name:
        return None
    ref = (tags.get("ref") or "").strip().lower()
    line = (tags.get("line") or "").lower()
    network = (tags.get("network") or "").lower()
    route = (tags.get("route") or "").lower()
    primary = f"{name} {ref} {line}"

    if route == "subway" or "london underground" in network:
        if ref in TUBE_REFS:
            return TUBE_REFS[ref]
        for alias, line_id in TUBE_REFS.items():
            if f"{alias} line" in name:
                return line_id

    if "elizabeth" in primary:
        return "elizabeth"
    if name.startswith("dlr") or ref == "dlr" or "docklands light railway" in network:
        return "dlr"
    for overground in ("liberty", "lioness", "mildmay", "suffragette", "weaver", "windrush"):
        if overground in primary:
            return overground
    if route == "tram" or "london trams" in network or "tramlink" in primary:
        return "tram"

    # Match National Rail from the service name. Do not use the operator:
    # Greater Thameslink Railway also runs Southern services, and
    # "London Victoria" is a station name, not the Victoria line.
    rail_rules = [
        ("thameslink", ["thameslink"]),
        ("great-northern", ["great northern"]),
        ("c2c", ["c2c"]),
        ("chiltern-railways", ["chiltern"]),
        ("greater-anglia", ["greater anglia"]),
        ("great-western-railway", ["great western", "gwr"]),
        ("southeastern", ["southeastern", "south eastern"]),
        ("southern", ["southern"]),
        ("south-western-railway", ["south western"]),
        ("west-midlands-trains", ["west midlands", "london northwestern"]),
        ("heathrow-express", ["heathrow express"]),
        ("london-north-eastern-railway", ["london north eastern", "lner"]),
    ]
    for line_id, aliases in rail_rules:
        if any(alias in primary for alias in aliases):
            return line_id

    operator = (tags.get("operator") or "").lower()
    operator_rules = [
        ("southeastern", ["southeastern", "south eastern"]),
        ("southern", ["southern"]),
        ("south-western-railway", ["south western"]),
        ("great-western-railway", ["great western"]),
        ("greater-anglia", ["greater anglia", "abellio greater anglia"]),
        ("c2c", ["c2c"]),
        ("chiltern-railways", ["chiltern"]),
        ("west-midlands-trains", ["west midlands"]),
        ("heathrow-express", ["heathrow express"]),
        ("london-north-eastern-railway", ["london north eastern"]),
        ("thameslink", ["thameslink"]),
    ]
    # Greater Thameslink Railway runs both Thameslink and Southern, so the
    # operator name is not enough on its own.
    if "greater thameslink" in operator:
        return None
    for line_id, aliases in operator_rules:
        if any(alias in operator for alias in aliases):
            return line_id
    return None


def bus_ref(tags: dict) -> str | None:
    ref = (tags.get("ref") or "").strip()
    if not ref:
        return None
    # Keep the published route ref, including letter suffixes such as 24 and N29.
    token = ref.split(";")[0].strip()
    return token or None


def add_lines(store: dict[str, list], line_id: str, lines: list[list[list[float]]]) -> None:
    bucket = store.setdefault(line_id, [])
    seen = {tuple((pt[0], pt[1]) for pt in line) for line in bucket}
    for line in lines:
        reduced = simplify(line)
        key = tuple((pt[0], pt[1]) for pt in reduced)
        if key in seen or len(reduced) < 2:
            continue
        seen.add(key)
        bucket.append(reduced)


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    rail_query = f"""
    [out:json][timeout:180];
    (
      relation["route"="subway"]({BBOX});
      relation["route"="light_rail"]({BBOX});
      relation["route"="train"]({BBOX});
      relation["route"="tram"]({BBOX});
    );
    out geom;
    """
    print("download rail relations", flush=True)
    rail = overpass(rail_query, CACHE / "rail-relations.json")
    shapes: dict[str, list] = {}
    matched = 0
    unmatched = 0
    for relation in rail.get("elements") or []:
        if relation.get("type") != "relation":
            continue
        tags = relation.get("tags") or {}
        line_id = match_line(tags)
        if not line_id:
            unmatched += 1
            continue
        matched += 1
        add_lines(shapes, line_id, relation_lines(relation))
    print(f"rail matched {matched} unmatched {unmatched}", flush=True)

    bus_ids = []
    if BUS_GRAPH.exists():
        bus_graph = json.loads(BUS_GRAPH.read_text(encoding="utf-8"))
        bus_ids = [line["id"].removeprefix("bus-") for line in bus_graph.get("lines") or []]
    print(f"download bus relations for {len(bus_ids)} routes", flush=True)
    bus_matched = 0
    # Batch refs so one Overpass response stays manageable.
    for start in range(0, len(bus_ids), 40):
        batch = bus_ids[start : start + 40]
        refs = "|".join(batch)
        query = f"""
        [out:json][timeout:180];
        relation["route"="bus"]["ref"~"^({refs})$",i]({BBOX});
        out geom;
        """
        payload = overpass(query, CACHE / f"bus-{start}.json")
        for relation in payload.get("elements") or []:
            if relation.get("type") != "relation":
                continue
            ref = bus_ref(relation.get("tags") or {})
            if not ref:
                continue
            key = ref.lower()
            if key not in {item.lower() for item in batch}:
                continue
            add_lines(shapes, f"bus-{key}", relation_lines(relation))
            bus_matched += 1
        print(f"bus batch {start + len(batch)}/{len(bus_ids)}", flush=True)

    # Keep TfL bus geometry only where OSM returned no shape for that route.
    if TFL_SHAPES.exists():
        previous = json.loads(TFL_SHAPES.read_text(encoding="utf-8"))
        for line_id, lines in (previous.get("lines") or {}).items():
            if line_id.startswith("bus-") and line_id not in shapes:
                shapes[line_id] = lines

    coverage = {
        line_id: {
            "shapes": len(lines),
            "points": sum(len(line) for line in lines),
        }
        for line_id, lines in sorted(shapes.items())
        if not line_id.startswith("bus-")
    }
    bus_lines = [line_id for line_id in shapes if line_id.startswith("bus-")]
    payload = {
        "schemaVersion": 2,
        "builtAt": time.strftime("%Y-%m-%d"),
        "source": "OpenStreetMap route relations via Overpass",
        "licence": "Open Database Licence",
        "notes": [
            "TfL Unified API route sequence lineStrings are schematic and too sparse for track curves.",
            "TfL does not publish detailed Underground shapefiles.",
            "Each shape is a stitched OpenStreetMap route relation.",
        ],
        "coverage": coverage,
        "busLinesWithShapes": len(bus_lines),
        "lines": shapes,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(
        json.dumps(
            {
                "railLines": len(coverage),
                "busLines": len(bus_lines),
                "bytes": OUT.stat().st_size,
                "victoriaPoints": coverage.get("victoria", {}).get("points"),
                "northernPoints": coverage.get("northern", {}).get("points"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
