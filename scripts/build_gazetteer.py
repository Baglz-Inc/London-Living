#!/usr/bin/env python3
"""Build the slim offline London place index from open data.

The app loads this curated index. The full v22 extract stays in the build cache
and is not shipped with the app.
"""

from __future__ import annotations

import csv
import gzip
import io
import json
import math
import re
import zipfile
from collections import defaultdict
from datetime import date
from pathlib import Path

import duckdb
from pyproj import Transformer
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache" / "gazetteer"
OUT_JSON = ROOT / "public" / "data" / "london" / "gazetteer.json"
OUT_GZ = ROOT / "public" / "data" / "london" / "gazetteer.json.gz"
OUT_MANIFEST = ROOT / "public" / "data" / "london" / "gazetteer-manifest.json"
BOROUGHS = ROOT / "public" / "data" / "london" / "boroughs.geojson"
STATIONS = ROOT / "public" / "data" / "london" / "stations.json"

WEST, SOUTH, EAST, NORTH = -0.56, 51.24, 0.38, 51.74
BNG = Transformer.from_crs("EPSG:27700", "EPSG:4326", always_xy=True)
STALE_BEFORE = "2023-12-31"
TARGET_MAX = 200_000

OPEN_LOCAL = {
    "City": "area",
    "Town": "area",
    "Village": "area",
    "Hamlet": "area",
    "Suburban Area": "area",
    "Other Settlement": "area",
    "Named Road": "road",
    "Section Of Named Road": "road",
    "Railway Station": "station",
    "London Underground Station": "station",
    "London Underground": "station",
    "Tram Station": "station",
    "Bus Station": "station",
}

POSTCODE_FILES = {
    "br", "cr", "da", "e", "ec", "en", "ha", "ig", "kt", "n", "nw",
    "rm", "se", "sm", "sw", "tn", "tw", "ub", "w", "wc",
}

KIND_WEIGHT = {
    "station": 18,
    "hospital": 16,
    "climbing": 16,
    "health": 12,
    "education": 12,
    "venue": 12,
    "historic": 12,
    "park": 11,
    "gym": 11,
    "sport": 10,
    "restaurant": 10,
    "cafe": 9,
    "bar": 9,
    "supermarket": 10,
    "office": 8,
    "area": 14,
    "road": 8,
    "district": 14,
    "sector": 13,
    "postcode": 12,
}

DROP_TEXT = re.compile(
    r"\b(atm|cash machine|vending|parking|car park|phone box|telephone|"
    r"waste|bin|bench|letter box|post box|bicycle parking|ev charging|"
    r"residential|apartment|flat\b|contractor|plumber|electrician|"
    r"hair salon|beauty salon|nail salon|real estate|estate agent|"
    r"bus stop|toilet|recycling)\b",
    re.I,
)

GENERIC_NAME = re.compile(
    r"^(unit\s*\d+|flat\s*\d+.*|car park|parking|london|the|n/?a|unknown|"
    r"office|shop|store|cafe|restaurant|bar|pub)$",
    re.I,
)

KEEP_HINTS = (
    ("climbing", "climbing"),
    ("rock_climbing", "climbing"),
    ("gym", "gym"),
    ("fitness", "gym"),
    ("sport", "sport"),
    ("pitch", "sport"),
    ("swimming", "sport"),
    ("ice_rink", "sport"),
    ("stadium", "sport"),
    ("park", "park"),
    ("garden", "park"),
    ("museum", "venue"),
    ("theatre", "venue"),
    ("theater", "venue"),
    ("cinema", "venue"),
    ("gallery", "venue"),
    ("arts", "venue"),
    ("music_venue", "venue"),
    ("night_club", "bar"),
    ("restaurant", "restaurant"),
    ("cafe", "cafe"),
    ("coffee", "cafe"),
    ("pub", "bar"),
    ("bar", "bar"),
    ("hospital", "health"),
    ("clinic", "health"),
    ("doctor", "health"),
    ("dentist", "health"),
    ("pharmacy", "health"),
    ("university", "education"),
    ("college", "education"),
    ("school", "education"),
    ("library", "education"),
    ("supermarket", "supermarket"),
    ("grocery", "supermarket"),
    ("cowork", "office"),
    ("landmark", "historic"),
    ("monument", "historic"),
    ("attraction", "historic"),
    ("hotel", "lodging"),
)


def in_london(lon: float, lat: float) -> bool:
    return WEST <= lon <= EAST and SOUTH <= lat <= NORTH


def bng_to_wgs(east: float, north: float) -> tuple[float, float]:
    lon, lat = BNG.transform(east, north)
    return float(lon), float(lat)


def fold(name: str) -> str:
    text = name.casefold().replace("'", "").replace("’", "").replace("&", " and ")
    cleaned = "".join(char if char.isalnum() else " " for char in text)
    return " ".join(cleaned.split())


def metres(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    dy = (lat1 - lat2) * 111_320
    dx = (lon1 - lon2) * 111_320 * math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot(dx, dy)


def load_boroughs():
    data = json.loads(BOROUGHS.read_text())
    geoms = []
    names = []
    codes = {}
    for feature in data["features"]:
        geoms.append(shape(feature["geometry"]))
        names.append(feature["properties"]["name"])
        codes[feature["properties"]["id"]] = feature["properties"]["name"]
    return STRtree(geoms), geoms, names, codes


_BOROUGH_CACHE: dict[tuple[int, int], str] = {}


def borough_at(lon: float, lat: float, tree: STRtree, geoms, names) -> str:
    key = (round(lon * 2000), round(lat * 2000))
    cached = _BOROUGH_CACHE.get(key)
    if cached is not None:
        return cached
    point = Point(lon, lat)
    found = ""
    for index in tree.query(point):
        if geoms[int(index)].covers(point):
            found = names[int(index)]
            break
    _BOROUGH_CACHE[key] = found
    return found


def generic_name(name: str) -> bool:
    folded = fold(name)
    if len(folded) < 2:
        return True
    if GENERIC_NAME.match(name.strip()) or GENERIC_NAME.match(folded):
        return True
    if folded.isdigit():
        return True
    return False


def classify(text: str, name: str = "") -> str | None:
    blob = f"{text} {name}".lower()
    if DROP_TEXT.search(blob) and "climbing" not in blob:
        return None
    if "climb" in blob:
        return "climbing"
    for needle, kind in KEEP_HINTS:
        if needle in blob:
            return kind
    return None


def osm_kind(tags: dict[str, str]) -> str | None:
    amenity = tags.get("amenity", "")
    if amenity in {"restaurant", "fast_food", "food_court"}:
        return "restaurant"
    if amenity == "cafe":
        return "cafe"
    if amenity in {"pub", "bar", "biergarten", "nightclub"}:
        return "bar"
    if amenity in {"hospital", "clinic", "doctors", "dentist", "pharmacy"} or tags.get("healthcare"):
        return "health"
    if amenity in {"university", "college", "school", "library", "kindergarten"}:
        return "education"
    if amenity in {"theatre", "cinema", "arts_centre", "community_centre", "events_venue"}:
        return "venue"
    if amenity in {"atm", "vending_machine", "parking", "bicycle_parking", "telephone", "bench", "waste_basket", "post_box", "charging_station"}:
        return None
    shop = tags.get("shop", "")
    if shop in {"supermarket", "convenience", "greengrocer", "butcher", "bakery"}:
        return "supermarket" if shop == "supermarket" else None
    if tags.get("sport") == "climbing" or tags.get("leisure") == "climbing" or "climb" in tags.get("name", "").lower():
        return "climbing"
    if tags.get("leisure") in {"fitness_centre", "sports_centre"} or tags.get("sport") in {"fitness", "gym"}:
        return "gym"
    if tags.get("leisure") in {"park", "garden", "nature_reserve"}:
        return "park"
    if tags.get("leisure") in {"pitch", "swimming_pool", "ice_rink", "stadium", "track", "sports_hall"} or tags.get("club") == "sport" or tags.get("sport"):
        return "sport"
    if tags.get("tourism") in {"museum", "gallery", "attraction", "theme_park", "zoo", "artwork"}:
        return "venue" if tags.get("tourism") != "attraction" else "historic"
    if tags.get("historic") and tags.get("name"):
        return "historic"
    office = tags.get("office", "")
    if office in {"coworking", "coworking_space"}:
        return "office"
    if office and (tags.get("wikidata") or tags.get("wikipedia") or tags.get("brand") or tags.get("website")):
        return "office"
    if amenity in {"hospital"}:
        return "health"
    return None


class Place:
    __slots__ = (
        "name", "kind", "lat", "lon", "area", "street", "source", "brand",
        "wiki", "website", "phone", "hours", "confidence", "sources", "importance",
    )

    def __init__(self, **kwargs):
        for key in self.__slots__:
            setattr(self, key, kwargs.get(key))
        self.sources = set(kwargs.get("sources") or [kwargs.get("source")])
        self.importance = 0.0


def score_place(place: Place) -> float:
    score = float(KIND_WEIGHT.get(place.kind, 4))
    if place.wiki:
        score += 40
    if place.confidence:
        score += float(place.confidence) * 16
    score += 12 * max(0, len(place.sources) - 1)
    if place.website:
        score += 5
    if place.phone:
        score += 3
    if place.hours:
        score += 3
    if place.brand:
        score += 7
    if place.street:
        score += 1
    return score


class Index:
    def __init__(self):
        self.places: list[Place] = []
        self.grid: dict[tuple[int, int], list[int]] = defaultdict(list)
        self.drop_counts: dict[str, int] = defaultdict(int)

    def cell(self, lat: float, lon: float) -> tuple[int, int]:
        return (int(lat * 1000), int(lon * 1000))

    def find(self, name: str, lat: float, lon: float) -> Place | None:
        key = fold(name)
        cx, cy = self.cell(lat, lon)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for index in self.grid.get((cx + dx, cy + dy), []):
                    place = self.places[index]
                    if fold(place.name) == key and metres(lat, lon, place.lat, place.lon) < 60:
                        return place
        return None

    def add(self, place: Place, dedupe: bool = True) -> None:
        if not place.name or not in_london(place.lon, place.lat):
            self.drop_counts["outside_or_unnamed"] += 1
            return
        if generic_name(place.name):
            self.drop_counts["generic_name"] += 1
            return
        if dedupe:
            existing = self.find(place.name, place.lat, place.lon)
            if existing:
                existing.sources.update(place.sources)
                existing.wiki = existing.wiki or place.wiki
                existing.website = existing.website or place.website
                existing.phone = existing.phone or place.phone
                existing.hours = existing.hours or place.hours
                existing.brand = existing.brand or place.brand
                existing.street = existing.street or place.street
                existing.area = existing.area or place.area
                if (place.confidence or 0) > (existing.confidence or 0):
                    existing.confidence = place.confidence
                if place.kind in {"climbing", "hospital", "health"} and existing.kind in {"place", "office", "shop"}:
                    existing.kind = place.kind
                self.drop_counts["merged_duplicate"] += 1
                return
        index = len(self.places)
        self.places.append(place)
        self.grid[self.cell(place.lat, place.lon)].append(index)


def read_stations(index: Index):
    for station in json.loads(STATIONS.read_text())["stations"]:
        index.add(
            Place(
                name=station["name"],
                kind="station",
                lat=float(station["lat"]),
                lon=float(station["lon"]),
                area=station.get("boroughName") or "",
                street="",
                source="tfl",
                brand="",
                wiki=False,
                website="",
                phone="",
                hours="",
                confidence=1.0,
            ),
            dedupe=False,
        )


def read_open_names(index: Index, tree, geoms, names):
    seen_roads: set[tuple[str, str]] = set()
    archive = CACHE / "opname_csv_gb.zip"
    with zipfile.ZipFile(archive) as zf:
        for member in zf.namelist():
            if not member.lower().endswith(".csv"):
                continue
            with zf.open(member) as raw:
                text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
                for item in csv.reader(text):
                    if len(item) < 10:
                        continue
                    kind = OPEN_LOCAL.get(item[7].strip())
                    if not kind:
                        continue
                    try:
                        lon, lat = bng_to_wgs(float(item[8]), float(item[9]))
                    except ValueError:
                        continue
                    borough = borough_at(lon, lat, tree, geoms, names)
                    if not borough:
                        index.drop_counts["os_outside_borough"] += 1
                        continue
                    area = ""
                    if len(item) > 21 and item[21].strip():
                        area = item[21].strip()
                    elif len(item) > 18 and item[18].strip():
                        area = item[18].strip()
                    if not area:
                        area = borough
                    name = item[2].strip()
                    if kind == "road":
                        key = (fold(name), borough)
                        if key in seen_roads:
                            index.drop_counts["road_duplicate"] += 1
                            continue
                        seen_roads.add(key)
                    index.add(
                        Place(
                            name=name,
                            kind=kind,
                            lat=lat,
                            lon=lon,
                            area=area,
                            street="",
                            source="os",
                            brand="",
                            wiki=False,
                            website="",
                            phone="",
                            hours="",
                            confidence=1.0,
                        ),
                        dedupe=False,
                    )


def sector_name(postcode: str) -> str:
    parts = postcode.split()
    if len(parts) != 2 or not parts[1]:
        return ""
    return f"{parts[0]} {parts[1][0]}"


def read_postcodes(tree, geoms, names, codes):
    districts: dict[str, list[tuple[float, float, str]]] = defaultdict(list)
    sectors: dict[str, list[tuple[float, float, str]]] = defaultdict(list)
    full: list[tuple[str, float, float, str]] = []
    archive = CACHE / "codepo_gb.zip"
    with zipfile.ZipFile(archive) as zf:
        for member in zf.namelist():
            stem = Path(member).stem.lower()
            if not member.lower().endswith(".csv") or stem not in POSTCODE_FILES:
                continue
            with zf.open(member) as raw:
                text = io.TextIOWrapper(raw, encoding="utf-8", newline="")
                for item in csv.reader(text):
                    if len(item) < 4:
                        continue
                    postcode = item[0].strip().upper()
                    try:
                        east = float(item[2])
                        north = float(item[3])
                    except ValueError:
                        continue
                    if east == 0 and north == 0:
                        continue
                    lon, lat = bng_to_wgs(east, north)
                    area = codes.get(item[8].strip(), "") if len(item) > 8 else ""
                    if not area:
                        area = borough_at(lon, lat, tree, geoms, names)
                    if not area:
                        continue
                    full.append((postcode, lat, lon, area))
                    districts[postcode.split()[0]].append((lat, lon, area))
                    sector = sector_name(postcode)
                    if sector:
                        sectors[sector].append((lat, lon, area))
    return districts, sectors, full


def read_osm(index: Index, tree, geoms, names):
    path = CACHE / "london-named.geojsonseq"
    with path.open() as handle:
        for line in handle:
            line = line.strip().lstrip("\x1e")
            if not line:
                continue
            feature = json.loads(line)
            props = feature.get("properties") or {}
            tags = {str(key): str(value) for key, value in props.items()}
            name = tags.get("name")
            if not name:
                continue
            kind = osm_kind(tags)
            if not kind:
                index.drop_counts["osm_category"] += 1
                continue
            geom = feature.get("geometry") or {}
            coords = geom.get("coordinates")
            if not coords:
                continue
            if geom.get("type") == "Point":
                lon, lat = float(coords[0]), float(coords[1])
            else:
                point = shape(geom).representative_point()
                lon, lat = float(point.x), float(point.y)
            street = " ".join(part for part in (tags.get("addr:housenumber"), tags.get("addr:street")) if part)
            area = tags.get("addr:suburb") or borough_at(lon, lat, tree, geoms, names)
            index.add(
                Place(
                    name=name,
                    kind=kind,
                    lat=lat,
                    lon=lon,
                    area=area,
                    street=street,
                    source="osm",
                    brand=tags.get("brand") or "",
                    wiki=bool(tags.get("wikidata") or tags.get("wikipedia")),
                    website=tags.get("website") or tags.get("contact:website") or "",
                    phone=tags.get("phone") or tags.get("contact:phone") or "",
                    hours=tags.get("opening_hours") or "",
                    confidence=0.9,
                )
            )


def keep_commercial(index: Index, name: str, category: str, lat: float, lon: float, confidence: float | None, source: str) -> str | None:
    kind = classify(category, name)
    if not kind:
        index.drop_counts[f"{source}_category"] += 1
        return None
    if kind == "lodging":
        index.drop_counts[f"{source}_lodging"] += 1
        return None
    if kind == "office" and not any(word in category.lower() for word in ("cowork", "headquarter", "hq")):
        # Keep a commercial office only when another source already holds the same place,
        # or when the later merge can attach a website or brand. The caller checks that.
        pass
    corroborated = index.find(name, lat, lon) is not None
    if source == "overture" and confidence is not None and confidence < 0.7 and not corroborated:
        index.drop_counts["overture_low_confidence"] += 1
        return None
    return kind


def read_overture(index: Index, tree, geoms, names):
    path = CACHE / "overture-london-rich.parquet"
    con = duckdb.connect()
    rows = con.execute(
        f"""
        SELECT name, category, basic_category, street, lat, lon, confidence, operating_status, website, phone, brand
        FROM read_parquet('{path}')
        """
    ).fetchall()
    for name, category, basic, street, lat, lon, confidence, status, website, phone, brand in rows:
        if status in {"permanently_closed", "temporarily_closed"}:
            index.drop_counts["overture_closed"] += 1
            continue
        kind = keep_commercial(index, name, f"{category or ''} {basic or ''}", float(lat), float(lon), confidence, "overture")
        if not kind:
            continue
        if kind == "office" and not (website or brand or index.find(name, float(lat), float(lon))):
            index.drop_counts["overture_small_office"] += 1
            continue
        area = borough_at(float(lon), float(lat), tree, geoms, names)
        index.add(
            Place(
                name=name,
                kind=kind,
                lat=float(lat),
                lon=float(lon),
                area=area,
                street=street or "",
                source="overture",
                brand=brand or "",
                wiki=False,
                website=website or "",
                phone=phone or "",
                hours="",
                confidence=float(confidence) if confidence is not None else 0.7,
            )
        )


def read_foursquare(index: Index, tree, geoms, names):
    path = CACHE / "fsq-london-rich.parquet"
    con = duckdb.connect()
    rows = con.execute(
        f"""
        SELECT name, category, street, lat, lon, date_closed, date_refreshed, phone, website
        FROM read_parquet('{path}')
        """
    ).fetchall()
    for name, category, street, lat, lon, closed, refreshed, phone, website in rows:
        if closed:
            index.drop_counts["foursquare_closed"] += 1
            continue
        if refreshed and str(refreshed) < STALE_BEFORE:
            index.drop_counts["foursquare_stale"] += 1
            continue
        kind = keep_commercial(index, name, str(category or ""), float(lat), float(lon), None, "foursquare")
        if not kind:
            continue
        if kind == "office" and not (website or index.find(name, float(lat), float(lon))):
            index.drop_counts["foursquare_small_office"] += 1
            continue
        area = borough_at(float(lon), float(lat), tree, geoms, names)
        index.add(
            Place(
                name=name,
                kind=kind,
                lat=float(lat),
                lon=float(lon),
                area=area,
                street=street or "",
                source="foursquare",
                brand="",
                wiki=False,
                website=website or "",
                phone=phone or "",
                hours="",
                confidence=0.75,
            )
        )


def add_postcode_rows(index: Index, districts, sectors):
    for name, points in districts.items():
        lat = sum(item[0] for item in points) / len(points)
        lon = sum(item[1] for item in points) / len(points)
        area = next((item[2] for item in points if item[2]), "")
        index.add(
            Place(
                name=name, kind="district", lat=lat, lon=lon, area=area, street="",
                source="codepoint", brand="", wiki=False, website="", phone="", hours="", confidence=1.0,
            ),
            dedupe=False,
        )
    for name, points in sectors.items():
        lat = sum(item[0] for item in points) / len(points)
        lon = sum(item[1] for item in points) / len(points)
        area = next((item[2] for item in points if item[2]), "")
        index.add(
            Place(
                name=name, kind="sector", lat=lat, lon=lon, area=area, street="",
                source="codepoint", brand="", wiki=False, website="", phone="", hours="", confidence=1.0,
            ),
            dedupe=False,
        )


def trim_if_needed(places: list[Place], drop_counts: dict[str, int]) -> list[Place]:
    food = [place for place in places if place.kind in {"restaurant", "cafe", "bar"}]
    other = [place for place in places if place.kind not in {"restaurant", "cafe", "bar"}]
    food.sort(key=lambda place: place.importance, reverse=True)
    # Keep the strongest restaurants, cafes, and bars even when other categories are large.
    food_keep = min(len(food), 45_000)
    kept_food = food[:food_keep]
    drop_counts["food_below_importance_cut"] += len(food) - len(kept_food)
    kept = other + kept_food
    if len(kept) <= TARGET_MAX:
        return kept
    flexible = [place for place in other if place.kind in {"sport", "park", "education", "health"}]
    fixed = [place for place in other if place.kind not in {"sport", "park", "education", "health"}]
    flexible.sort(key=lambda place: place.importance, reverse=True)
    room = max(0, TARGET_MAX - len(fixed) - len(kept_food))
    drop_counts["flexible_below_importance_cut"] += max(0, len(flexible) - room)
    return fixed + flexible[:room] + kept_food


def dictionary(values: list[str]) -> tuple[list[str], dict[str, int]]:
    table = [""]
    lookup = {"": 0}
    for value in values:
        if value not in lookup:
            lookup[value] = len(table)
            table.append(value)
    return table, lookup


def write_outputs(places: list[Place], full_postcodes, drop_counts):
    for place in places:
        place.importance = score_place(place)
    places = trim_if_needed(places, drop_counts)
    places.sort(key=lambda place: (-place.importance, place.name))

    kinds, kind_id = dictionary([place.kind for place in places])
    sources, source_id = dictionary([place.source for place in places])
    areas, area_id = dictionary([place.area or "" for place in places])
    streets, street_id = dictionary([place.street or "" for place in places])
    brands, brand_id = dictionary([place.brand or "" for place in places])

    payload = {
        "builtAt": date.today().isoformat(),
        "kinds": kinds,
        "sources": sources,
        "areas": areas,
        "streets": streets,
        "brands": brands,
        "name": [place.name for place in places],
        "kind": [kind_id[place.kind] for place in places],
        "lat": [round(place.lat * 1e5) for place in places],
        "lon": [round(place.lon * 1e5) for place in places],
        "area": [area_id[place.area or ""] for place in places],
        "street": [street_id[place.street or ""] for place in places],
        "source": [source_id[place.source] for place in places],
        "brand": [brand_id[place.brand or ""] for place in places],
        "importance": [round(place.importance, 1) for place in places],
        "postcodes": {
            "name": [item[0] for item in full_postcodes],
            "lat": [round(item[1] * 1e5) for item in full_postcodes],
            "lon": [round(item[2] * 1e5) for item in full_postcodes],
            "area": [item[3] for item in full_postcodes],
        },
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    # The app loads only the gzip file. Keep the raw JSON in the build cache for checks.
    OUT_JSON_CACHE = CACHE / "gazetteer-v23.json"
    OUT_JSON_CACHE.write_bytes(raw)
    if OUT_JSON.exists():
        OUT_JSON.unlink()
    with gzip.open(OUT_GZ, "wb", compresslevel=9) as handle:
        handle.write(raw)

    # Size of the same payload without full postcodes, for the report.
    slim = dict(payload)
    slim["postcodes"] = {"name": [], "lat": [], "lon": [], "area": []}
    slim_raw = json.dumps(slim, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    slim_gz = gzip.compress(slim_raw, compresslevel=9)

    source_counts: dict[str, int] = defaultdict(int)
    kind_counts: dict[str, int] = defaultdict(int)
    for place in places:
        source_counts[place.source] += 1
        kind_counts[place.kind] += 1
    source_counts["codepoint_full"] = len(full_postcodes)

    manifest = {
        "builtAt": date.today().isoformat(),
        "rows": len(places),
        "fullPostcodes": len(full_postcodes),
        "sourceCounts": dict(sorted(source_counts.items())),
        "kindCounts": dict(sorted(kind_counts.items())),
        "dropCounts": dict(sorted(drop_counts.items())),
        "bytesRaw": len(raw),
        "bytesGzip": OUT_GZ.stat().st_size,
        "bytesRawCache": (CACHE / "gazetteer-v23.json").stat().st_size,
        "bytesRawWithoutFullPostcodes": len(slim_raw),
        "bytesGzipWithoutFullPostcodes": len(slim_gz),
        "sources": [
            {"id": "os-open-names", "title": "OS Open Names", "licence": "Open Government Licence v3.0"},
            {"id": "os-code-point-open", "title": "OS Code-Point Open", "licence": "Open Government Licence v3.0"},
            {"id": "osm", "title": "OpenStreetMap Greater London extract", "licence": "Open Database Licence (ODbL)"},
            {"id": "overture", "title": "Overture Maps Places 2026-12-16.0", "licence": "CDLA-Permissive-2.0"},
            {"id": "foursquare", "title": "Foursquare Open Source Places", "licence": "Apache-2.0"},
        ],
    }
    OUT_MANIFEST.write_text(json.dumps(manifest, indent=2))
    print(json.dumps(manifest, indent=2))


def main():
    tree, geoms, names, codes = load_boroughs()
    index = Index()
    read_stations(index)
    read_open_names(index, tree, geoms, names)
    districts, sectors, full = read_postcodes(tree, geoms, names, codes)
    add_postcode_rows(index, districts, sectors)
    read_osm(index, tree, geoms, names)
    read_overture(index, tree, geoms, names)
    read_foursquare(index, tree, geoms, names)
    write_outputs(index.places, full, index.drop_counts)


if __name__ == "__main__":
    main()
