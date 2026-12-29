#!/usr/bin/env python3
"""Build station hubs, the transit graph, and station-area metrics.

Writes:
  public/data/london/stations.json
  public/data/london/transit-graph.json

The script uses public sources only. It does not invent missing rents,
crime rates, or listing prices.
"""

from __future__ import annotations

import csv
import json
import math
import re
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "public" / "data" / "london"
UA = "london-where-to-live/2.0 (static personal site; public data rebuild)"

CRIME_MONTHS = [
    "202512",
    "202601",
    "202602",
    "202603",
    "202604",
    "202605",
    "202606",
    "202607",
    "202608",
    "202609",
    "202610",
    "202611",
]
FRAUD_GROUPS = {"NFIB FRAUD", "FRAUD AND FORGERY"}

LINES = [
    ("bakerloo", "Bakerloo", "tube"),
    ("central", "Central", "tube"),
    ("circle", "Circle", "tube"),
    ("district", "District", "tube"),
    ("hammersmith-city", "Hammersmith & City", "tube"),
    ("jubilee", "Jubilee", "tube"),
    ("metropolitan", "Metropolitan", "tube"),
    ("northern", "Northern", "tube"),
    ("piccadilly", "Piccadilly", "tube"),
    ("victoria", "Victoria", "tube"),
    ("waterloo-city", "Waterloo & City", "tube"),
    ("elizabeth", "Elizabeth line", "elizabeth"),
    ("dlr", "DLR", "dlr"),
    ("liberty", "Liberty", "overground"),
    ("lioness", "Lioness", "overground"),
    ("mildmay", "Mildmay", "overground"),
    ("suffragette", "Suffragette", "overground"),
    ("weaver", "Weaver", "overground"),
    ("windrush", "Windrush", "overground"),
    ("thameslink", "Thameslink", "national-rail"),
    ("great-northern", "Great Northern", "national-rail"),
    ("c2c", "c2c", "national-rail"),
    ("chiltern-railways", "Chiltern Railways", "national-rail"),
    ("greater-anglia", "Greater Anglia", "national-rail"),
    ("great-western-railway", "Great Western Railway", "national-rail"),
    ("southeastern", "Southeastern", "national-rail"),
    ("southern", "Southern", "national-rail"),
    ("south-western-railway", "South Western Railway", "national-rail"),
    ("west-midlands-trains", "West Midlands Trains", "national-rail"),
    ("heathrow-express", "Heathrow Express", "national-rail"),
    ("london-north-eastern-railway", "London North Eastern Railway", "national-rail"),
]

REQUIRED = [
    "London Bridge",
    "Alexandra Palace",
    "Paddington",
    "Farringdon",
    "King's Cross St Pancras",
    "Finsbury Park",
    "Highbury & Islington",
    "Old Street",
    "Angel",
    "Moorgate",
    "Waterloo",
    "Victoria",
]

RENT_SIZES = {
    "Room": "room",
    "One Bedroom": "oneBed",
    "Two Bedrooms": "twoBed",
    "Three Bedrooms": "threeBed",
    "Four or More Bedrooms": "fourBed",
}

LISTING_URL = (
    "https://raw.githubusercontent.com/cmcevoy0405/"
    "london_recommendation_system/main/london_house_prices/"
    "data_gathering/london_flats.csv"
)
FOI_URL = "https://foi.tfl.gov.uk/FOI-1820-1920/Inter%20station%20database.csv"
WARD_CRIME_URL = (
    "https://data.london.gov.uk/download/exy3m/bpq/"
    "MPS%20Ward%20Level%20Crime%20(most%20recent%2024%20months).csv"
)
MSOA_PRICE_URL = (
    "https://www.ons.gov.uk/file?uri=/peoplepopulationandcommunity/housing/"
    "datasets/medianhousepricesbymiddlelayersuperoutputarea/"
    "yearendingmarch2026/medianpricepaidformsoa.xlsx"
)
RENT_URL = (
    "https://www.ons.gov.uk/file?uri=/economy/inflationandpriceindices/adhocs/"
    "3389privaterentalmarketinlondonapril2025tomarch2026/"
    "londonrentalstatsaccessibleq12026.xlsx"
)

WALK_TRANSFER_KM = 0.25
LISTING_RADIUS_KM = 0.8
LISTING_MIN_COUNT = 5
MODE_SPEED_KMH = {
    "tube": 32.0,
    "elizabeth": 42.0,
    "dlr": 30.0,
    "overground": 34.0,
    "national-rail": 40.0,
}


def log(message: str) -> None:
    print(message, flush=True)


def fetch(url: str, dest: Path, data: bytes | None = None, retries: int = 4) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0 and data is None:
        return dest
    last_error: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                url,
                data=data,
                headers={"User-Agent": UA, "Content-Type": "application/json"}
                if data
                else {"User-Agent": UA},
            )
            with urllib.request.urlopen(req, timeout=120) as response:
                dest.write_bytes(response.read())
            if dest.stat().st_size == 0:
                raise RuntimeError(f"Empty download: {url}")
            return dest
        except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
            last_error = exc
            time.sleep(2 ** attempt)
            log(f"Retry {attempt + 1}/{retries} for {url}: {exc}")
    raise RuntimeError(f"Failed to download {url}: {last_error}")


def parse_number(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if isinstance(value, float) and math.isnan(value):
            return None
        return float(value)
    text = str(value).strip()
    if text in {"", "-", "..", ":", "x", "[x]", "[u]", "[z]"}:
        return None
    try:
        return float(text.replace(",", ""))
    except ValueError:
        return None


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    to_rad = math.radians
    d_lat = to_rad(lat2 - lat1)
    d_lon = to_rad(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(to_rad(lat1)) * math.cos(to_rad(lat2)) * math.sin(d_lon / 2) ** 2
    )
    return 2 * 6371 * math.asin(min(1.0, math.sqrt(a)))


def point_in_ring(lon: float, lat: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i, point in enumerate(ring):
        xi, yi = point[0], point[1]
        xj, yj = ring[j][0], ring[j][1]
        intersects = ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-15) + xi
        )
        if intersects:
            inside = not inside
        j = i
    return inside


def point_in_geometry(lon: float, lat: float, geometry: dict) -> bool:
    coords = geometry["coordinates"]
    polygons = [coords] if geometry["type"] == "Polygon" else coords
    for polygon in polygons:
        if not polygon:
            continue
        if point_in_ring(lon, lat, polygon[0]) and not any(
            point_in_ring(lon, lat, hole) for hole in polygon[1:]
        ):
            return True
    return False


def clean_station_name(name: str) -> str:
    cleaned = name.strip()
    suffixes = [
        " Underground Station",
        " Rail Station",
        " DLR Station",
        " (London) Rail Station",
        "-Underground",
        " Station",
    ]
    for suffix in suffixes:
        if cleaned.endswith(suffix):
            cleaned = cleaned[: -len(suffix)]
    cleaned = cleaned.replace(" (London)", "")
    cleaned = re.sub(
        r"\s*\((?:H&C Line|Bakerloo|Central|District|Circle)\)",
        "",
        cleaned,
    )
    cleaned = cleaned.replace("St. Pancras", "St Pancras")
    cleaned = cleaned.replace("St Pancras International", "St Pancras")
    cleaned = cleaned.replace("’", "'")
    if cleaned.endswith(" LL"):
        cleaned = cleaned[: -3]
    london_keep = {"London Bridge", "London Fields", "London City Airport"}
    if cleaned.startswith("London ") and cleaned not in london_keep:
        cleaned = cleaned[len("London ") :]
    rename = {
        "St Pancras": "King's Cross St Pancras",
        "King's Cross": "King's Cross St Pancras",
        "Queens Park": "Queen's Park",
        "Shepherds Bush": "Shepherd's Bush",
        "Shepherd's Bush (Central)": "Shepherd's Bush",
        "New Cross ELL": "New Cross",
    }
    return rename.get(cleaned.strip(), cleaned.strip())


def norm_name(name: str) -> str:
    text = clean_station_name(name).upper()
    text = text.replace("&", " AND ")
    text = text.replace("ST.", "ST ")
    text = re.sub(r"\(.*?\)", " ", text)
    text = re.sub(r"[^A-Z0-9 ]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    aliases = {
        "KINGS CROSS": "KINGS CROSS ST PANCRAS",
        "KINGS CROSS ST PANCRAS": "KINGS CROSS ST PANCRAS",
        "ST PANCRAS": "KINGS CROSS ST PANCRAS",
        "ST PANCRAS LL": "KINGS CROSS ST PANCRAS",
        "HIGHBURY AND ISLINGTON": "HIGHBURY AND ISLINGTON",
        "HIGHBURY": "HIGHBURY AND ISLINGTON",
        "QUEENS PARK": "QUEEN S PARK",
        "SHEPHERDS BUSH": "SHEPHERD S BUSH",
        "SHEPHERD S BUSH CENTRAL": "SHEPHERD S BUSH",
    }
    return aliases.get(text, text)


def slug(name: str) -> str:
    text = norm_name(name).lower().replace(" ", "-")
    return text


def load_route(line_id: str) -> dict | None:
    dest = CACHE / f"tfl-seq-{line_id}.json"
    url = f"https://api.tfl.gov.uk/Line/{line_id}/Route/Sequence/all"
    try:
        fetch(url, dest, retries=4)
    except RuntimeError as exc:
        log(f"Route sequence failed for {line_id}: {exc}")
        return None
    try:
        return json.loads(dest.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        log(f"Route sequence was not JSON for {line_id}")
        return None


def load_foi_times() -> dict[tuple[str, str], float]:
    path = fetch(FOI_URL, CACHE / "tfl-interstation-2011.csv")
    times: dict[tuple[str, str], list[float]] = defaultdict(list)
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        first = handle.readline()
        if "Line" not in first:
            reader = csv.DictReader(handle)
        else:
            handle.seek(0)
            reader = csv.DictReader(handle)
        for row in reader:
            start = norm_name(row.get("Station from (A)") or "")
            end = norm_name(row.get("Station to (B)") or "")
            minutes = parse_number(row.get("Inter peak (1000 - 1600) Running time (mins)"))
            if minutes is None:
                minutes = parse_number(row.get("Un-impeded Running Time (Mins)"))
            if not start or not end or minutes is None or minutes <= 0:
                continue
            times[(start, end)].append(minutes)
            times[(end, start)].append(minutes)
    return {key: statistics.median(values) for key, values in times.items()}


def foi_speed_kmh(path: Path) -> float:
    speeds = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        first = handle.readline()
        if "Line" not in first:
            reader = csv.DictReader(handle)
        else:
            handle.seek(0)
            reader = csv.DictReader(handle)
        for row in reader:
            dist = parse_number(row.get("Distance (Kms)"))
            minutes = parse_number(row.get("Inter peak (1000 - 1600) Running time (mins)"))
            if dist and minutes and minutes > 0:
                speeds.append(dist / (minutes / 60))
    if not speeds:
        return 32.0
    return statistics.median(speeds)


def collect_network(boroughs: dict) -> tuple[dict, list, list]:
    stations: dict[str, dict] = {}
    sequences: list[tuple[str, str, list[str]]] = []

    for line_id, line_name, mode in LINES:
        payload = load_route(line_id)
        if not payload:
            continue
        for sequence in payload.get("stopPointSequences") or []:
            ordered: list[str] = []
            for stop in sequence.get("stopPoint") or []:
                lat = stop.get("lat")
                lon = stop.get("lon")
                raw_name = stop.get("name") or ""
                if lat is None or lon is None or not raw_name:
                    continue
                lat_f = float(lat)
                lon_f = float(lon)
                borough = borough_for(lon_f, lat_f, boroughs)
                if borough is None:
                    continue
                name = clean_station_name(raw_name)
                key = norm_name(name)
                station_id = slug(name)
                existing = stations.get(station_id)
                if existing and haversine_km(existing["lon"], existing["lat"], lon_f, lat_f) > 0.55:
                    station_id = f"{station_id}-{borough['id']}"
                    existing = stations.get(station_id)
                if existing is None:
                    stations[station_id] = {
                        "id": station_id,
                        "name": name,
                        "norm": key,
                        "lat": lat_f,
                        "lon": lon_f,
                        "points": 1,
                        "boroughId": borough["id"],
                        "boroughName": borough["name"],
                        "lines": [],
                        "modes": [],
                        "naptan": stop.get("stationId") or stop.get("id"),
                    }
                    existing = stations[station_id]
                else:
                    count = existing.get("points", 1)
                    existing["lat"] = (existing["lat"] * count + lat_f) / (count + 1)
                    existing["lon"] = (existing["lon"] * count + lon_f) / (count + 1)
                    existing["points"] = count + 1
                    if len(name) < len(existing["name"]):
                        existing["name"] = name
                if line_id not in existing["lines"]:
                    existing["lines"].append(line_id)
                if mode not in existing["modes"]:
                    existing["modes"].append(mode)
                if not ordered or ordered[-1] != station_id:
                    ordered.append(station_id)
            if len(ordered) >= 2:
                sequences.append((line_id, mode, ordered))
        log(f"Loaded {line_name}: {len(stations)} stations so far")

    return stations, sequences, []


def borough_for(lon: float, lat: float, boroughs: dict) -> dict | None:
    for feature in boroughs["features"]:
        if point_in_geometry(lon, lat, feature["geometry"]):
            props = feature["properties"]
            return {"id": props["id"], "name": props["name"]}
    return None


def ward_for(lon: float, lat: float, wards: dict) -> dict | None:
    for feature in wards["features"]:
        if point_in_geometry(lon, lat, feature["geometry"]):
            props = feature["properties"]
            return {
                "code": props["WD25CD"],
                "name": props["WD25NM"],
                "boroughId": props["LAD25CD"],
            }
    return None


def load_msoa_prices() -> dict[str, dict]:
    path = fetch(MSOA_PRICE_URL, CACHE / "msoa-prices.xlsx")
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    out: dict[str, dict] = {}

    def read_sheet(sheet_name: str, field: str) -> None:
        ws = wb[sheet_name]
        header = None
        price_idx = None
        for index, row in enumerate(ws.iter_rows(values_only=True), start=1):
            if index == 3:
                header = row
                price_idx = len(header) - 1
                continue
            if index < 4 or not row or not row[0]:
                continue
            if not str(row[0]).startswith("E09"):
                continue
            code = str(row[2])
            item = out.setdefault(
                code,
                {
                    "code": code,
                    "name": str(row[3]),
                    "boroughId": str(row[0]),
                    "boroughName": str(row[1]),
                    "flatPrice": None,
                    "allPrice": None,
                },
            )
            item[field] = parse_number(row[price_idx])

    read_sheet("1e", "flatPrice")
    read_sheet("1a", "allPrice")
    wb.close()
    return out


def load_msoa_centroids() -> list[dict]:
    cached = CACHE / "msoa-centroids-london.json"
    if cached.exists():
        return json.loads(cached.read_text(encoding="utf-8"))
    base = (
        "https://services-eu1.arcgis.com/6BsumkdKnml1ntNV/arcgis/rest/services/"
        "2021_MSOA_Population_Weighted_Centroid/FeatureServer/0/query"
    )
    features = []
    offset = 0
    while True:
        params = {
            "where": "1=1",
            "geometry": "-0.52,51.28,0.34,51.70",
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "CODE",
            "returnGeometry": "true",
            "outSR": "4326",
            "resultOffset": str(offset),
            "resultRecordCount": "1000",
            "f": "json",
        }
        dest = CACHE / f"msoa-centroids-page-{offset}.json"
        fetch(base + "?" + urllib.parse.urlencode(params), dest)
        payload = json.loads(dest.read_text(encoding="utf-8"))
        batch = payload.get("features") or []
        features.extend(batch)
        if not batch or not payload.get("exceededTransferLimit"):
            break
        offset += len(batch)
    rows = []
    for feature in features:
        code = feature["attributes"]["CODE"]
        if not str(code).startswith("E02"):
            continue
        rows.append(
            {
                "code": code,
                "lon": feature["geometry"]["x"],
                "lat": feature["geometry"]["y"],
            }
        )
    cached.write_text(json.dumps(rows), encoding="utf-8")
    return rows


def nearest_msoa(lon: float, lat: float, centroids: list[dict], prices: dict) -> dict | None:
    best = None
    best_km = 1e9
    for row in centroids:
        if row["code"] not in prices:
            continue
        km = haversine_km(lon, lat, row["lon"], row["lat"])
        if km < best_km:
            best_km = km
            best = row
    if best is None or best_km > 4:
        return None
    return {**best, "km": round(best_km, 3)}


def load_district_rents() -> dict[str, dict]:
    path = fetch(RENT_URL, CACHE / "rent-2026q1.xlsx")
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb["3"]
    out: dict[str, dict] = defaultdict(dict)
    for row in ws.iter_rows(min_row=4, values_only=True):
        if not row or not row[0] or row[1] not in RENT_SIZES:
            continue
        out[str(row[0]).strip()][RENT_SIZES[row[1]]] = {
            "median": parse_number(row[5]),
            "count": parse_number(row[2]),
        }
    wb.close()
    return out


def load_borough_rents() -> dict[str, dict]:
    path = fetch(RENT_URL, CACHE / "rent-2026q1.xlsx")
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb["2"]
    out: dict[str, dict] = defaultdict(dict)
    for row in ws.iter_rows(min_row=4, values_only=True):
        if not row or not row[0] or row[1] not in RENT_SIZES:
            continue
        out[str(row[0])][RENT_SIZES[row[1]]] = {
            "median": parse_number(row[5]),
            "count": parse_number(row[2]),
        }
    wb.close()
    return out


def load_listings() -> list[dict]:
    path = fetch(LISTING_URL, CACHE / "london-rent-listings-2025.csv")
    rows = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            price = parse_number(row.get("price"))
            beds = parse_number(row.get("bedrooms"))
            lat = parse_number(row.get("latitude"))
            lon = parse_number(row.get("longitude"))
            if price is None or beds is None or lat is None or lon is None:
                continue
            if price < 300 or price > 20000:
                continue
            rows.append(
                {
                    "price": price,
                    "bedrooms": int(beds),
                    "lat": lat,
                    "lon": lon,
                    "postcode": row.get("postcode") or "",
                }
            )
    return rows


def listing_size(bedrooms: int) -> str | None:
    if bedrooms <= 0:
        return None
    if bedrooms == 1:
        return "oneBed"
    if bedrooms == 2:
        return "twoBed"
    if bedrooms == 3:
        return "threeBed"
    return "fourBed"


def load_ward_crime() -> dict[str, dict]:
    path = fetch(WARD_CRIME_URL, CACHE / "mps-ward-crime.csv")
    totals: dict[str, dict] = {}
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        missing = [month for month in CRIME_MONTHS if month not in (reader.fieldnames or [])]
        if missing:
            raise RuntimeError(f"Ward crime file is missing months: {missing}")
        for row in reader:
            if row["Group"] in FRAUD_GROUPS:
                continue
            code = row["WardCode"]
            item = totals.setdefault(
                code,
                {
                    "code": code,
                    "name": row["WardName"],
                    "borough": row["LookUp_BoroughName"],
                    "offences": 0,
                },
            )
            item["offences"] += sum(int(row[month] or 0) for month in CRIME_MONTHS)
    return totals


def load_wards() -> dict:
    path = CACHE / "wards-london.geojson"
    if not path.exists() or path.stat().st_size == 0:
        params = urllib.parse.urlencode(
            {
                "where": "LAD25CD LIKE 'E09%'",
                "outFields": "WD25CD,WD25NM,LAD25CD",
                "returnGeometry": "true",
                "outSR": "4326",
                "f": "geojson",
            }
        )
        fetch(
            "https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/"
            f"WD_DEC_2025_UK_BGC/FeatureServer/0/query?{params}",
            path,
        )
    return json.loads(path.read_text(encoding="utf-8"))


def load_ward_population(ward_codes: list[str]) -> dict[str, int]:
    path = CACHE / "nomis-ward-pop-2025.csv"
    if not path.exists() or path.stat().st_size == 0:
        rows = []
        for start in range(0, len(ward_codes), 80):
            chunk = ward_codes[start : start + 80]
            params = urllib.parse.urlencode(
                {
                    "date": "latest",
                    "geography": ",".join(chunk),
                    "c_age": "200",
                    "gender": "0",
                    "measures": "20100",
                    "select": "geography_code,geography_name,date_name,obs_value",
                }
            )
            dest = CACHE / f"nomis-ward-pop-{start}.csv"
            fetch(
                "https://www.nomisweb.co.uk/api/v01/dataset/NM_2014_1.data.csv?" + params,
                dest,
            )
            with dest.open(newline="", encoding="utf-8") as handle:
                rows.extend(csv.DictReader(handle))
        with path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(
                handle,
                fieldnames=["GEOGRAPHY_CODE", "GEOGRAPHY_NAME", "DATE_NAME", "OBS_VALUE"],
            )
            writer.writeheader()
            writer.writerows(rows)
    out = {}
    with path.open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            value = parse_number(row.get("OBS_VALUE"))
            if value is None:
                continue
            out[row["GEOGRAPHY_CODE"]] = int(value)
    return out


def reverse_districts(stations: list[dict]) -> None:
    cache_path = CACHE / "station-districts.json"
    cached = {}
    if cache_path.exists():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
    missing = [station for station in stations if station["id"] not in cached]
    for start in range(0, len(missing), 100):
        chunk = missing[start : start + 100]
        body = json.dumps(
            {
                "geolocations": [
                    {"longitude": station["lon"], "latitude": station["lat"], "limit": 1}
                    for station in chunk
                ]
            }
        ).encode("utf-8")
        dest = CACHE / f"postcodes-reverse-{start}.json"
        if dest.exists():
            dest.unlink()
        fetch("https://api.postcodes.io/postcodes", dest, data=body, retries=4)
        payload = json.loads(dest.read_text(encoding="utf-8"))
        for station, item in zip(chunk, payload.get("result") or []):
            result = (item.get("result") or [None])[0]
            cached[station["id"]] = {
                "outcode": result.get("outcode") if result else None,
                "postcode": result.get("postcode") if result else None,
            }
        time.sleep(0.2)
    cache_path.write_text(json.dumps(cached), encoding="utf-8")
    for station in stations:
        info = cached.get(station["id"]) or {}
        station["postcodeDistrict"] = info.get("outcode")
        station["nearestPostcode"] = info.get("postcode")


def median(values: list[float]) -> float | None:
    if not values:
        return None
    return float(statistics.median(values))


def build_rents(
    station: dict,
    listings: list[dict],
    district_rents: dict,
    borough_rents: dict,
    msoa_prices: dict,
    borough_msoa_median: dict,
) -> dict:
    nearby = [
        listing
        for listing in listings
        if haversine_km(station["lon"], station["lat"], listing["lon"], listing["lat"])
        <= LISTING_RADIUS_KM
    ]
    by_size: dict[str, list[float]] = defaultdict(list)
    for listing in nearby:
        size = listing_size(listing["bedrooms"])
        if size:
            by_size[size].append(listing["price"])

    borough = borough_rents.get(station["boroughName"]) or {}
    district = district_rents.get(station.get("postcodeDistrict") or "") or {}
    msoa = msoa_prices.get(station.get("msoaCode") or "")
    rents = {}
    for size in ["room", "oneBed", "twoBed", "threeBed", "fourBed"]:
        borough_median = (borough.get(size) or {}).get("median")
        listing_prices = by_size.get(size) or []
        listing_median = median(listing_prices)
        district_median = (district.get(size) or {}).get("median")
        district_count = (district.get(size) or {}).get("count")
        scaled = None
        ratio = None
        price_field = None
        if msoa and borough_median is not None:
            local_price = msoa.get("flatPrice") or msoa.get("allPrice")
            price_field = "flat" if msoa.get("flatPrice") else "all dwellings"
            base = borough_msoa_median.get(station["boroughId"])
            if local_price and base:
                ratio = local_price / base
                scaled = round(borough_median * ratio)

        chosen = None
        source = None
        label = None
        if size != "room" and listing_median is not None and len(listing_prices) >= LISTING_MIN_COUNT:
            chosen = round(listing_median)
            source = "listings-800m"
            label = (
                f"Median asking rent from {len(listing_prices)} public listings "
                f"within 800 m of the station."
            )
        elif district_median is not None:
            chosen = district_median
            source = "ons-postcode-district"
            label = (
                f"ONS median rent for postcode district {station.get('postcodeDistrict')}."
            )
        elif scaled is not None:
            chosen = scaled
            source = "msoa-scaled-borough"
            label = (
                "Estimate: official borough median rent scaled by the local MSOA "
                "median price ratio."
            )
        elif borough_median is not None:
            chosen = borough_median
            source = "ons-borough"
            label = "Official ONS borough median rent."

        beds = {"room": 1, "oneBed": 1, "twoBed": 2, "threeBed": 3, "fourBed": 4}[size]
        rents[size] = {
            "monthly": chosen,
            "perBed": None if chosen is None else round(chosen / beds),
            "bedsDivisor": beds,
            "source": source,
            "label": label,
            "listingCount": len(listing_prices),
            "listingMedian": None if listing_median is None else round(listing_median),
            "districtMedian": district_median,
            "districtCount": district_count,
            "boroughMedian": borough_median,
            "msoaScaled": scaled,
            "msoaRatio": None if ratio is None else round(ratio, 3),
            "msoaPriceBasis": price_field,
        }
    return rents


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    boroughs = json.loads((OUT / "boroughs.geojson").read_text(encoding="utf-8"))
    city = json.loads((OUT / "city.json").read_text(encoding="utf-8"))
    wards = load_wards()

    log("Load route sequences")
    stations_map, sequences, _ = collect_network(boroughs)
    stations = list(stations_map.values())
    if len(stations) < 200:
        raise RuntimeError(f"Expected a large station list, got {len(stations)}")

    found = {norm_name(station["name"]) for station in stations}
    missing_required = [name for name in REQUIRED if norm_name(name) not in found]
    if missing_required:
        raise RuntimeError(f"Required stations missing: {missing_required}")

    log("Load inter-station times")
    foi = load_foi_times()
    tube_speed = foi_speed_kmh(CACHE / "tfl-interstation-2011.csv")
    log(f"FOI pairs: {len(foi)}; median FOI speed {tube_speed:.1f} km/h")

    index = {station["id"]: i for i, station in enumerate(stations)}
    edges = []
    seen_edges = set()
    foi_used = 0
    estimated = 0
    for line_id, mode, ordered in sequences:
        for left, right in zip(ordered, ordered[1:]):
            if left == right:
                continue
            a = stations[index[left]]
            b = stations[index[right]]
            key = tuple(sorted((left, right)) + [line_id])
            if key in seen_edges:
                continue
            seen_edges.add(key)
            foi_minutes = foi.get((a["norm"], b["norm"]))
            dist = haversine_km(a["lon"], a["lat"], b["lon"], b["lat"])
            if foi_minutes is not None and mode == "tube":
                minutes = foi_minutes
                source = "tfl-foi-2011"
                foi_used += 1
            else:
                speed = tube_speed if mode == "tube" else MODE_SPEED_KMH[mode]
                minutes = max(1.2, (dist / speed) * 60)
                source = "distance-estimate"
                estimated += 1
            edges.append(
                {
                    "from": left,
                    "to": right,
                    "line": line_id,
                    "minutes": round(minutes, 2),
                    "km": round(dist, 3),
                    "source": source,
                }
            )

    walks = []
    for i, left in enumerate(stations):
        for right in stations[i + 1 :]:
            dist = haversine_km(left["lon"], left["lat"], right["lon"], right["lat"])
            if dist <= WALK_TRANSFER_KM and left["id"] != right["id"]:
                minutes = max(2.0, (dist / 4.8) * 60)
                walks.append(
                    {
                        "from": left["id"],
                        "to": right["id"],
                        "minutes": round(minutes, 2),
                        "km": round(dist, 3),
                    }
                )

    log("Assign wards, MSOA, districts, rents, and crime")
    prices = load_msoa_prices()
    centroids = load_msoa_centroids()
    borough_msoa_values: dict[str, list[float]] = defaultdict(list)
    for item in prices.values():
        price = item.get("flatPrice") or item.get("allPrice")
        if price:
            borough_msoa_values[item["boroughId"]].append(price)
    borough_msoa_median = {
        code: statistics.median(values) for code, values in borough_msoa_values.items() if values
    }
    district_rents = load_district_rents()
    borough_rents = load_borough_rents()
    listings = load_listings()
    ward_crime = load_ward_crime()
    ward_codes = [feature["properties"]["WD25CD"] for feature in wards["features"]]
    ward_pop = load_ward_population(ward_codes)
    crime_by_name = {
        (item["name"].lower(), item["borough"].lower()): item for item in ward_crime.values()
    }

    reverse_districts(stations)

    areas = {area["id"]: area for area in city["areas"]}
    listing_hits = 0
    for station in stations:
        ward = ward_for(station["lon"], station["lat"], wards)
        station["wardCode"] = ward["code"] if ward else None
        station["wardName"] = ward["name"] if ward else None
        msoa = nearest_msoa(station["lon"], station["lat"], centroids, prices)
        if msoa and prices.get(msoa["code"], {}).get("boroughId") == station["boroughId"]:
            station["msoaCode"] = msoa["code"]
            station["msoaName"] = prices[msoa["code"]]["name"]
            station["msoaKm"] = msoa["km"]
        elif msoa:
            station["msoaCode"] = msoa["code"]
            station["msoaName"] = prices[msoa["code"]]["name"]
            station["msoaKm"] = msoa["km"]
        else:
            station["msoaCode"] = None
            station["msoaName"] = None
            station["msoaKm"] = None

        crime_row = None
        if station["wardCode"] and station["wardCode"] in ward_crime:
            crime_row = ward_crime[station["wardCode"]]
        elif station["wardName"]:
            crime_row = crime_by_name.get(
                (station["wardName"].lower(), station["boroughName"].lower())
            )
        population = None
        if station["wardCode"]:
            population = ward_pop.get(station["wardCode"])
        if crime_row and population:
            rate = round(crime_row["offences"] / population * 1000, 2)
            station["crime"] = {
                "offences": crime_row["offences"],
                "population": population,
                "ratePer1000": rate,
                "granularity": "ward",
                "period": "December 2025 to November 2026",
                "note": (
                    f"MPS ward offences excluding fraud in {station['wardName']}, "
                    "divided by the Nomis mid-2025 ward population."
                ),
            }
        else:
            area = areas[station["boroughId"]]
            station["crime"] = {
                "offences": area["crime"]["offences"],
                "population": area["population"],
                "ratePer1000": area["crime"]["ratePer1000"],
                "granularity": "borough",
                "period": area["crime"]["period"],
                "note": (
                    "Ward crime or ward population was not available for this station. "
                    "The score uses the borough rate."
                ),
            }

        station["rent"] = build_rents(
            station,
            listings,
            district_rents,
            borough_rents,
            prices,
            borough_msoa_median,
        )
        if any(
            (station["rent"][size]["source"] == "listings-800m")
            for size in station["rent"]
        ):
            listing_hits += 1
        station["lineCount"] = len(station["lines"])
        station["lat"] = round(station["lat"], 6)
        station["lon"] = round(station["lon"], 6)
        station.pop("norm", None)
        station.pop("points", None)

    stations.sort(key=lambda item: item["name"])
    graph = {
        "schemaVersion": 2,
        "builtAt": time.strftime("%Y-%m-%d"),
        "assumptions": {
            "interchangeMinutes": 4,
            "boardingMinutes": 2,
            "stationAccessMinutes": 6,
            "walkKmh": 4.8,
            "cycleKmh": 15.5,
            "routeFactor": 1.25,
            "walkTransferKm": WALK_TRANSFER_KM,
            "notes": [
                "Tube edges use TfL FOI inter-station inter-peak running times from 2011 when both station names match.",
                "Other edges use straight-line distance and a documented mode speed. These times are estimates, not a timetable.",
                "A line change adds 4 minutes. The first boarding adds 2 minutes.",
                "A station hub journey adds a 6 minute access walk, the midpoint of a 5 to 10 minute walk.",
                "Walking and cycling times use straight-line distance times 1.25, at 4.8 km/h and 15.5 km/h.",
            ],
        },
        "lines": [
            {"id": line_id, "name": name, "mode": mode} for line_id, name, mode in LINES
        ],
        "edges": edges,
        "walks": walks,
    }
    payload = {
        "schemaVersion": 2,
        "builtAt": time.strftime("%Y-%m-%d"),
        "listingSearch": {
            "radiusKm": LISTING_RADIUS_KM,
            "minCount": LISTING_MIN_COUNT,
            "listingRowsUsed": len(listings),
            "stationsWithListingMedian": listing_hits,
            "sourceUrl": LISTING_URL,
            "sourceNote": (
                "Public GitHub CSV of London rental listings. The repository says the "
                "listings were scraped from Rightmove. The file was uploaded on 10 June 2025. "
                "The repository does not state a licence. The app uses a listing median only "
                "when at least 5 listings of that bedroom count lie within 800 m."
            ),
        },
        "stations": stations,
    }
    (OUT / "stations.json").write_text(
        json.dumps(payload, separators=(",", ":")), encoding="utf-8"
    )
    (OUT / "transit-graph.json").write_text(
        json.dumps(graph, separators=(",", ":")), encoding="utf-8"
    )
    log(f"Stations: {len(stations)}")
    log(f"Edges: {len(edges)} (FOI {foi_used}, estimated {estimated})")
    log(f"Walk transfers: {len(walks)}")
    log(f"Listings used: {len(listings)}; stations with a listing median: {listing_hits}")
    log(f"Wrote {OUT / 'stations.json'}")
    log(f"Wrote {OUT / 'transit-graph.json'}")


if __name__ == "__main__":
    main()
