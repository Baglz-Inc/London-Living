#!/usr/bin/env python3
"""Download and normalise public London datasets for the static site.

The script writes:
  public/data/london/boroughs.geojson
  public/data/london/city.json
  public/data/london/stations.json
  public/data/london/transit-graph.json
  public/data/london/groceries.json

It uses only public sources. It does not invent missing values.
Run from the repository root:
  python3 scripts/fetch-london-data.py
"""

from __future__ import annotations

import csv
import io
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

try:
    import openpyxl
except ImportError as exc:  # pragma: no cover
    raise SystemExit(
        "Install openpyxl first: python3 -m pip install openpyxl"
    ) from exc

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "public" / "data" / "london"
UA = "london-where-to-live/1.0 (static personal site; public data rebuild)"

SOURCES = {
    "boundaries": {
        "id": "ons-lad-dec-2025-bgc",
        "title": "ONS Local Authority Districts (December 2025) Boundaries UK BGC",
        "vintage": "December 2025",
        "url": "https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/Local_Authority_Districts_DEC_2025_Boundaries_UK_BGC/FeatureServer/0/query",
        "licence": "Open Government Licence v3.0. Contains OS data © Crown copyright and database right.",
        "notes": "Generalised (20 m) boundaries, clipped to the coastline. The script keeps the 33 London local authorities (codes E09*).",
    },
    "wards": {
        "id": "ons-wards-dec-2025-bgc",
        "title": "ONS Wards (December 2025) Boundaries UK BGC",
        "vintage": "December 2025",
        "url": "https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/WD_DEC_2025_UK_BGC/FeatureServer/0/query",
        "licence": "Open Government Licence v3.0. Contains OS data © Crown copyright and database right.",
        "notes": "Ward names and official centroids. The lookup uses these points as neighbourhood search results.",
    },
    "rent": {
        "id": "ons-london-rent-2026q1",
        "title": "ONS Private rental market in London: April 2025 to March 2026",
        "vintage": "April 2025 to March 2026",
        "url": "https://www.ons.gov.uk/file?uri=/economy/inflationandpriceindices/adhocs/3389privaterentalmarketinlondonapril2025tomarch2026/londonrentalstatsaccessibleq12026.xlsx",
        "licence": "Open Government Licence v3.0",
        "notes": "Ad-hoc ONS tables from Valuation Office Agency rent officer data. The app uses the published median monthly rent. A missing median stays empty.",
    },
    "wellbeing": {
        "id": "ons-wellbeing-la-2022-23",
        "title": "ONS Personal well-being estimates by local authority",
        "vintage": "April 2022 to March 2023",
        "url": "https://static.ons.gov.uk/datasets/wellbeing-local-authority-time-series-v4.csv",
        "licence": "Open Government Licence v3.0",
        "notes": "Mean scores for happiness, life satisfaction, worthwhile, and anxiety. ONS paused later local-authority releases because of Annual Population Survey sample issues. ONS advises caution when comparing local authorities. ONS suppresses City of London estimates with marker [u] because the sample is too small. The app leaves those values empty.",
    },
    "crime_mps": {
        "id": "mps-borough-crime-2025-12-2026-11",
        "title": "MPS Recorded Crime: Geographic Breakdown, borough level",
        "vintage": "December 2025 to November 2026",
        "url": "https://data.london.gov.uk/download/exy3m/d97/MPS%20Borough%20Level%20Crime%20(most%20recent%2024%20months).csv",
        "licence": "Open Government Licence",
        "notes": "The script sums recorded offences for the latest 12 months and divides by the ONS mid-2025 population. Fraud groups are excluded so the total matches the usual police recorded crime headline. Aviation Policing and Unknown rows are excluded.",
    },
    "crime_city": {
        "id": "ons-csp-crime-ye-june-2026",
        "title": "ONS Crime in England and Wales: Police Force Area data tables, Table C2",
        "vintage": "Year ending June 2026",
        "url": "https://www.ons.gov.uk/file?uri=/peoplepopulationandcommunity/crimeandjustice/datasets/policeforceareadatatables/yearendingjune2026/pfatablesyejune2026.xlsx",
        "licence": "Open Government Licence v3.0. Source: Home Office police recorded crime.",
        "notes": "The Metropolitan Police borough file does not include the City of London. The City of London figure uses the published Home Office count of recorded crime excluding fraud. ONS does not publish a City of London rate per 1,000 residents because the resident population is small. The script computes the rate from the published count and the ONS mid-2025 population. A high resident rate is expected because many offences relate to the daytime population.",
    },
    "population": {
        "id": "ons-mye-mid-2025",
        "title": "ONS Estimates of the population for the UK, mid-2025",
        "vintage": "Mid-2025",
        "url": "https://www.ons.gov.uk/file?uri=/peoplepopulationandcommunity/populationandmigration/populationestimates/datasets/populationestimatesforukenglandandwalesscotlandandnorthernireland/mid2025/mye25tablesuk.xlsx",
        "licence": "Open Government Licence v3.0",
        "notes": "Usual resident population. The script uses this figure as the crime-rate denominator.",
    },
    "green": {
        "id": "gla-green-cover-2024",
        "title": "GLA Green Cover 2024, borough summary",
        "vintage": "2024 assessment, source imagery primarily 2022",
        "url": "https://data.london.gov.uk/download/e56n0/2a993c9b-20c5-43c6-871b-ce5e5aa5376a/2024_%20green_cover_borough_ward_stats.xlsx",
        "licence": "Open Government Licence",
        "notes": "Share of borough area that is green cover, including tree canopy and other vegetation. This is not the same as publicly accessible park area.",
    },
    "ptal": {
        "id": "tfl-borough-ptal-2015",
        "title": "TfL Public Transport Accessibility Levels, borough average PTAI 2015",
        "vintage": "2015",
        "url": "https://data.london.gov.uk/download/24rz6/8e520b81-dd06-4ce6-aaa0-972dccf84b57/Borough%20AvPTAI2015.csv",
        "licence": "Open Government Licence",
        "notes": "Average Public Transport Accessibility Index by borough. Higher values mean better public transport access. This is the latest borough summary on the London Datastore PTAL page.",
    },
    "stations": {
        "id": "tfl-stoppoint-stations",
        "title": "Transport for London Unified API StopPoint station list",
        "vintage": "Downloaded at data-build time",
        "url": "https://api.tfl.gov.uk/StopPoint/Mode/tube",
        "licence": "TfL open data terms / Open Government Licence",
        "notes": "Station points for tube, DLR, Overground, Elizabeth line, and tram. The deployed site does not call this API.",
    },
    "rail": {
        "id": "naptan-london-rail",
        "title": "NaPTAN National Public Transport Access Nodes, rail stations",
        "vintage": "Downloaded at data-build time",
        "url": "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv",
        "licence": "Open Government Licence v3.0",
        "notes": "Active rail stations (StopType RLY) whose coordinates fall inside a London borough. The deployed site does not call NaPTAN.",
    },
    "landmarks": {
        "id": "wikidata-london-landmarks",
        "title": "Wikidata museums, parks, galleries, and tourist attractions in the London bounding box",
        "vintage": "Downloaded at data-build time",
        "url": "https://query.wikidata.org/sparql",
        "licence": "Creative Commons CC0",
        "notes": "Build-time Wikidata extract with coordinates. The script keeps points that fall inside a London borough. The deployed site does not call Wikidata.",
    },
}

RENT_KEYS = {
    "Room": "room",
    "One Bedroom": "oneBed",
    "Two Bedrooms": "twoBed",
    "Three Bedrooms": "threeBed",
    "Four or More Bedrooms": "fourBed",
}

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
SKIP_BOCU = {"Aviation Policing", "Unknown"}

LONDON_BBOX = (51.28, -0.52, 51.70, 0.34)  # south, west, north, east


def log(message: str) -> None:
    print(message, flush=True)


def fetch(url: str, dest: Path, data: bytes | None = None, retries: int = 4) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    last_error: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as response:
                dest.write_bytes(response.read())
            if dest.stat().st_size == 0:
                raise RuntimeError(f"Empty download: {url}")
            return dest
        except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
            last_error = exc
            wait = 2 ** attempt
            log(f"Retry {attempt + 1}/{retries} for {url}: {exc}")
            time.sleep(wait)
    raise RuntimeError(f"Failed to download {url}: {last_error}")


def parse_number(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if isinstance(value, float) and math.isnan(value):
            return None
        return float(value)
    text = str(value).strip()
    if text in {"", "-", "..", ":", "x", "[x]", "[u]", "[u1]", "[z]"}:
        return None
    try:
        return float(text.replace(",", ""))
    except ValueError:
        return None


def arcgis_query(base: str, params: dict) -> dict:
    query = urllib.parse.urlencode(params)
    url = f"{base}?{query}"
    dest = CACHE / f"arcgis-{abs(hash(url))}.json"
    fetch(url, dest)
    return json.loads(dest.read_text(encoding="utf-8"))


def load_boundaries() -> tuple[dict, dict]:
    payload = arcgis_query(
        SOURCES["boundaries"]["url"],
        {
            "where": "LAD25CD LIKE 'E09%'",
            "outFields": "LAD25CD,LAD25NM,LONG,LAT",
            "returnGeometry": "true",
            "outSR": "4326",
            "f": "geojson",
        },
    )
    features = payload.get("features") or []
    if len(features) != 33:
        raise RuntimeError(f"Expected 33 London boundaries, got {len(features)}")
    areas = {}
    cleaned = []
    for feature in features:
        props = feature["properties"]
        code = props["LAD25CD"]
        name = props["LAD25NM"]
        lon = float(props["LONG"])
        lat = float(props["LAT"])
        areas[code] = {
            "id": code,
            "name": name,
            "centroid": [round(lon, 6), round(lat, 6)],
        }
        cleaned.append(
            {
                "type": "Feature",
                "properties": {"id": code, "name": name, "lon": lon, "lat": lat},
                "geometry": feature["geometry"],
            }
        )
    geojson = {"type": "FeatureCollection", "features": cleaned}
    return geojson, areas


def load_wards() -> list[dict]:
    payload = arcgis_query(
        SOURCES["wards"]["url"],
        {
            "where": "LAD25CD LIKE 'E09%'",
            "outFields": "WD25CD,WD25NM,LAD25CD,LAD25NM,LONG,LAT",
            "returnGeometry": "false",
            "resultRecordCount": "2000",
            "f": "json",
        },
    )
    places = []
    for feature in payload.get("features") or []:
        attrs = feature["attributes"]
        places.append(
            {
                "id": attrs["WD25CD"],
                "name": attrs["WD25NM"],
                "kind": "neighbourhood",
                "borough": attrs["LAD25NM"],
                "lon": round(float(attrs["LONG"]), 6),
                "lat": round(float(attrs["LAT"]), 6),
            }
        )
    if len(places) < 600:
        raise RuntimeError(f"Expected London wards, got {len(places)}")
    return places


def load_rent() -> dict:
    path = fetch(SOURCES["rent"]["url"], CACHE / "rent-2026q1.xlsx")
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb["2"]
    by_borough: dict[str, dict] = defaultdict(dict)
    for row in ws.iter_rows(min_row=4, values_only=True):
        borough, category = row[0], row[1]
        if not borough or category not in RENT_KEYS:
            continue
        by_borough[str(borough)][RENT_KEYS[category]] = {
            "median": parse_number(row[5]),
            "count": parse_number(row[2]),
            "lowerQuartile": parse_number(row[4]),
            "upperQuartile": parse_number(row[6]),
        }
    wb.close()
    if len(by_borough) != 33:
        raise RuntimeError(f"Expected rent for 33 boroughs, got {len(by_borough)}")
    return by_borough


def load_wellbeing() -> dict:
    path = fetch(SOURCES["wellbeing"]["url"], CACHE / "wellbeing.csv")
    wanted = {
        "Happiness": "happiness",
        "Life satisfaction": "lifeSatisfaction",
        "Worthwhile": "worthwhile",
        "Anxiety": "anxiety",
    }
    out: dict[str, dict] = defaultdict(dict)
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            code = row["administrative-geography"]
            if not code.startswith("E09"):
                continue
            if row["Time"] != "2022-23" or row["Estimate"] != "Average (mean)":
                continue
            key = wanted.get(row["MeasureOfWellbeing"])
            if not key:
                continue
            out[code][key] = parse_number(row["v4_3"])
            out[code]["year"] = "2022-23"
            if row["Data marking"]:
                out[code]["marking"] = row["Data marking"]
    if len(out) != 33:
        raise RuntimeError(f"Expected wellbeing for 33 boroughs, got {len(out)}")
    return out


def load_population() -> dict:
    path = fetch(SOURCES["population"]["url"], CACHE / "mye25.xlsx")
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb["MYE2 - Persons"]
    out = {}
    header_seen = False
    for row in ws.iter_rows(values_only=True):
        if not header_seen:
            if row and row[0] == "Code":
                header_seen = True
            continue
        code = row[0]
        if isinstance(code, str) and code.startswith("E09"):
            out[code] = int(row[3])
    wb.close()
    if len(out) != 33:
        raise RuntimeError(f"Expected population for 33 boroughs, got {len(out)}")
    return out


def load_mps_crime() -> dict:
    path = fetch(SOURCES["crime_mps"]["url"], CACHE / "mps-borough-crime.csv")
    totals: dict[str, int] = defaultdict(int)
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        missing = [month for month in CRIME_MONTHS if month not in (reader.fieldnames or [])]
        if missing:
            raise RuntimeError(f"MPS crime file is missing months: {missing}")
        for row in reader:
            borough = row["BOCU"]
            if borough in SKIP_BOCU:
                continue
            if row["Group"] in FRAUD_GROUPS:
                continue
            totals[borough] += sum(int(row[month] or 0) for month in CRIME_MONTHS)
    if len(totals) != 32:
        raise RuntimeError(f"Expected MPS totals for 32 boroughs, got {len(totals)}: {sorted(totals)}")
    return totals


def load_city_crime_count() -> int:
    path = fetch(SOURCES["crime_city"]["url"], CACHE / "ons-crime-ye-june-2026.xlsx")
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb["Table C2"]
    count = None
    for row in ws.iter_rows(values_only=True):
        if row and row[4] == "E09000001":
            count = parse_number(row[6])
            break
    wb.close()
    if count is None:
        raise RuntimeError("City of London crime count not found in ONS Table C2")
    return int(count)


def load_green() -> dict:
    path = fetch(SOURCES["green"]["url"], CACHE / "green-cover-2024.xlsx")
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb["Borough"]
    out = {}
    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row[1]:
            continue
        pct = parse_number(row[4])
        if pct is None:
            continue
        # Source stores a proportion (0-1).
        out[str(row[1])] = round(pct * 100, 2) if pct <= 1 else round(pct, 2)
    wb.close()
    if len(out) != 33:
        raise RuntimeError(f"Expected green cover for 33 boroughs, got {len(out)}")
    return out


def load_ptal() -> dict:
    path = fetch(SOURCES["ptal"]["url"], CACHE / "ptal-2015.csv")
    out = {}
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            out[row["Borough Code"]] = {
                "averageIndex": parse_number(row["AvPTAI2015"]),
                "band": row["PTAL"],
            }
    if len(out) != 33:
        raise RuntimeError(f"Expected PTAL for 33 boroughs, got {len(out)}")
    return out


def in_london(lat: float, lon: float) -> bool:
    south, west, north, east = LONDON_BBOX
    return south <= lat <= north and west <= lon <= east


def clean_station_name(name: str) -> str:
    suffixes = [
        " Underground Station",
        " Rail Station",
        " DLR Station",
        " Tram Stop",
        " (London) Rail Station",
    ]
    cleaned = name
    for suffix in suffixes:
        if cleaned.endswith(suffix):
            cleaned = cleaned[: -len(suffix)]
    return cleaned.strip()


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
    gtype = geometry["type"]
    coords = geometry["coordinates"]
    polygons = [coords] if gtype == "Polygon" else coords
    for polygon in polygons:
        if not polygon:
            continue
        if point_in_ring(lon, lat, polygon[0]) and not any(
            point_in_ring(lon, lat, hole) for hole in polygon[1:]
        ):
            return True
    return False


def in_any_borough(lon: float, lat: float, geojson: dict) -> bool:
    return any(
        point_in_geometry(lon, lat, feature["geometry"]) for feature in geojson["features"]
    )


def load_stations(geojson: dict) -> list[dict]:
    modes = {
        "tube": "NaptanMetroStation",
        "dlr": "NaptanMetroStation",
        "overground": "NaptanRailStation",
        "elizabeth-line": "NaptanRailStation",
        "tram": "NaptanMetroStation",
    }
    seen = {}
    for mode, stop_type in modes.items():
        url = f"https://api.tfl.gov.uk/StopPoint/Mode/{mode}"
        path = CACHE / f"tfl-{mode}.json"
        fetch(url, path, retries=5)
        payload = json.loads(path.read_text(encoding="utf-8"))
        for stop in payload.get("stopPoints") or []:
            if stop.get("stopType") != stop_type:
                continue
            lat = stop.get("lat")
            lon = stop.get("lon")
            if lat is None or lon is None:
                continue
            lat_f, lon_f = float(lat), float(lon)
            if not in_london(lat_f, lon_f):
                continue
            name = clean_station_name(stop.get("commonName") or "")
            if not name:
                continue
            key = name.lower()
            mode_label = {
                "tube": "Tube",
                "dlr": "DLR",
                "overground": "Overground",
                "elizabeth-line": "Elizabeth line",
                "tram": "Tram",
            }[mode]
            existing = seen.get(key)
            if existing:
                if mode_label not in existing["modes"]:
                    existing["modes"].append(mode_label)
                continue
            seen[key] = {
                "id": stop.get("naptanId") or stop.get("stationNaptan") or f"{mode}-{name}",
                "name": name,
                "kind": "station",
                "modes": [mode_label],
                "lon": round(lon_f, 6),
                "lat": round(lat_f, 6),
            }

    naptan_path = fetch(SOURCES["rail"]["url"], CACHE / "naptan.csv", retries=3)
    with naptan_path.open(newline="", encoding="utf-8", errors="replace") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            if row.get("StopType") != "RLY":
                continue
            if (row.get("Status") or "active").lower() != "active":
                continue
            try:
                lat_f = float(row["Latitude"])
                lon_f = float(row["Longitude"])
            except (TypeError, ValueError, KeyError):
                continue
            if not in_any_borough(lon_f, lat_f, geojson):
                continue
            name = clean_station_name(row.get("CommonName") or "")
            name = name.replace(" (London)", "").strip()
            if not name:
                continue
            key = name.lower()
            existing = seen.get(key)
            if existing:
                if "National Rail" not in existing["modes"]:
                    existing["modes"].append("National Rail")
                continue
            seen[key] = {
                "id": row.get("ATCOCode") or f"rail-{name}",
                "name": name,
                "kind": "station",
                "modes": ["National Rail"],
                "lon": round(lon_f, 6),
                "lat": round(lat_f, 6),
            }

    places = list(seen.values())
    if len(places) < 200:
        raise RuntimeError(f"Expected a substantial station list, got {len(places)}")
    return places


def load_landmarks(geojson: dict) -> list[dict]:
    query = """
    SELECT DISTINCT ?item ?itemLabel ?lat ?lon WHERE {
      SERVICE wikibase:box {
        ?item wdt:P625 ?location .
        bd:serviceParam wikibase:cornerSouthWest "Point(-0.51 51.28)"^^geo:wktLiteral .
        bd:serviceParam wikibase:cornerNorthEast "Point(0.33 51.70)"^^geo:wktLiteral .
      }
      { ?item wdt:P31 ?t . VALUES ?t { wd:Q33506 wd:Q207694 wd:Q22698 wd:Q570116 wd:Q839954 } }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      BIND(geof:latitude(?location) AS ?lat)
      BIND(geof:longitude(?location) AS ?lon)
    }
    LIMIT 2000
    """
    dest = CACHE / "wikidata-landmarks.json"
    url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode(
        {"format": "json", "query": query}
    )
    try:
        fetch(url, dest, retries=3)
        payload = json.loads(dest.read_text(encoding="utf-8"))
    except Exception as exc:
        log(f"Landmark download failed, continue without landmarks: {exc}")
        return []

    unique = {}
    for row in payload.get("results", {}).get("bindings", []):
        name = (row.get("itemLabel", {}).get("value") or "").strip()
        if not name or name.startswith("Q"):
            continue
        lat = float(row["lat"]["value"])
        lon = float(row["lon"]["value"])
        if not in_any_borough(lon, lat, geojson):
            continue
        item = row["item"]["value"].rsplit("/", 1)[-1]
        unique.setdefault(
            name.lower(),
            {
                "id": f"wd-{item}",
                "name": name,
                "kind": "landmark",
                "lon": round(lon, 6),
                "lat": round(lat, 6),
            },
        )
    trimmed = list(unique.values())
    log(f"Landmarks kept: {len(trimmed)}")
    return trimmed


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    log("Download boundaries")
    geojson, areas = load_boundaries()
    log("Download wards")
    wards = load_wards()
    log("Download rent")
    rent = load_rent()
    log("Download wellbeing")
    wellbeing = load_wellbeing()
    log("Download population")
    population = load_population()
    log("Download MPS crime")
    mps_crime = load_mps_crime()
    log("Download City of London crime count")
    city_crime_count = load_city_crime_count()
    log("Download green cover")
    green = load_green()
    log("Download PTAL")
    ptal = load_ptal()
    log("Download stations")
    stations = load_stations(geojson)
    log("Download landmarks")
    landmarks = load_landmarks(geojson)

    name_to_code = {area["name"]: code for code, area in areas.items()}
    records = []
    for code, area in sorted(areas.items(), key=lambda item: item[1]["name"]):
        name = area["name"]
        pop = population[code]
        if name == "City of London":
            offences = city_crime_count
            crime_source = SOURCES["crime_city"]["id"]
            crime_period = "Year ending June 2026"
            crime_note = (
                "Home Office count of recorded crime excluding fraud. "
                "ONS does not publish a City of London rate per 1,000 residents. "
                "This rate uses the published count and the ONS mid-2025 population."
            )
        else:
            if name not in mps_crime:
                raise RuntimeError(f"No MPS crime total for {name}")
            offences = mps_crime[name]
            crime_source = SOURCES["crime_mps"]["id"]
            crime_period = "December 2025 to November 2026"
            crime_note = (
                "Sum of MPS recorded offences excluding fraud, divided by the ONS mid-2025 population."
            )
        rate = round(offences / pop * 1000, 2)
        rent_row = rent.get(name)
        if not rent_row:
            raise RuntimeError(f"No rent row for {name}")
        well = wellbeing.get(code)
        if not well:
            raise RuntimeError(f"No wellbeing row for {name}")
        records.append(
            {
                **area,
                "population": pop,
                "rent": rent_row,
                "wellbeing": well,
                "crime": {
                    "offences": offences,
                    "ratePer1000": rate,
                    "period": crime_period,
                    "sourceId": crime_source,
                    "note": crime_note,
                },
                "greenCoverPct": green[code],
                "ptal": ptal[code],
            }
        )

    places = []
    for area in records:
        places.append(
            {
                "id": f"borough-{area['id']}",
                "name": area["name"],
                "kind": "borough",
                "lon": area["centroid"][0],
                "lat": area["centroid"][1],
            }
        )
    places.extend(wards)
    places.extend(stations)
    places.extend(landmarks)

    bank = next((place for place in stations if place["name"] == "Bank"), None)
    if bank is None:
        raise RuntimeError("Bank station not found in the TfL station list")

    city = {
        "schemaVersion": 1,
        "city": {
            "id": "london",
            "name": "London",
            "country": "United Kingdom",
            "center": [-0.118, 51.509],
            "bounds": [[-0.52, 51.28], [0.34, 51.70]],
            "defaultZoom": 10,
            "areaUnitLabel": "borough",
            "areaUnitLabelPlural": "boroughs",
        },
        "builtAt": time.strftime("%Y-%m-%d"),
        "sources": list(SOURCES.values()),
        "areas": records,
        "places": places,
        "defaults": {
            "flatSize": "oneBed",
            "starterPoi": {
                "name": "Work",
                "placeName": "Bank",
                "lat": bank["lat"],
                "lon": bank["lon"],
                "weight": 1,
                "maxDistanceKm": None,
            },
        },
    }

    (OUT / "boroughs.geojson").write_text(
        json.dumps(geojson, separators=(",", ":")), encoding="utf-8"
    )
    (OUT / "city.json").write_text(
        json.dumps(city, separators=(",", ":")), encoding="utf-8"
    )
    log(f"Wrote {OUT / 'boroughs.geojson'}")
    log(f"Wrote {OUT / 'city.json'}")
    log(f"Areas: {len(records)}; places: {len(places)}")
    log("Build combined rental listing table")
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from build_rent_listings import main as build_listing_table

    build_listing_table()
    log("Build station hubs and transit graph")
    from build_stations import main as build_station_data

    build_station_data()
    log("Build grocery stores and opening hours")
    from build_groceries import build as build_grocery_data

    build_grocery_data()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        log(f"ERROR: {exc}")
        sys.exit(1)
