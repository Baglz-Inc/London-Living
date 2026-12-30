#!/usr/bin/env python3
"""Build the local London grocery file from Geolytix and OpenStreetMap.

The script writes public/data/london/groceries.json.
It uses the free Geolytix UK Retail Points file and an Overpass extract.
It does not scrape Google Maps.
"""

from __future__ import annotations

import csv
import json
import math
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "public" / "data" / "london"
UA = "london-where-to-live/1.0 (static personal site; public data rebuild)"

GEOLYTIX_ZIP = (
    "https://drive.usercontent.google.com/download"
    "?id=1B8M7m86rQg2sx2TsHhFa2d-x-dZ1DbSy&export=download&confirm=t"
)
GEOLYTIX_PAGE = "https://geolytixmapp.com/product"
OVERPASS_URLS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
LONDON = (-0.52, 51.28, 0.34, 51.70)

SMALL_TOKENS = (
    "express",
    "local",
    "metro",
    "little waitrose",
    "daily",
    "simply food",
    "travel",
    "esso",
    "shell",
    " bp",
    "convenience",
)
DISCOUNTERS = ("aldi", "lidl")

# Typical brand hours. The app labels these as estimates when OSM has no hours.
TYPICAL_HOURS = {
    "tesco express": "Mo-Su 06:00-23:00",
    "tesco extra": "Mo-Su 06:00-22:00",
    "tesco": "Mo-Su 06:00-22:00",
    "sainsburys local": "Mo-Su 07:00-23:00",
    "sainsburys": "Mo-Su 07:00-22:00",
    "aldi": "Mo-Su 08:00-22:00",
    "lidl": "Mo-Su 08:00-22:00",
    "co-op": "Mo-Su 07:00-22:00",
    "little waitrose": "Mo-Su 07:00-22:00",
    "waitrose": "Mo-Su 08:00-21:00",
    "marks and spencer": "Mo-Su 08:00-21:00",
    "asda express": "Mo-Su 06:00-23:00",
    "asda": "Mo-Su 07:00-23:00",
    "morrisons daily": "Mo-Su 07:00-22:00",
    "morrisons": "Mo-Su 07:00-22:00",
    "iceland": "Mo-Su 08:00-20:00",
    "budgens": "Mo-Su 07:00-22:00",
    "spar": "Mo-Su 07:00-22:00",
}

DAY_INDEX = {"mo": 0, "tu": 1, "we": 2, "th": 3, "fr": 4, "sa": 5, "su": 6}


def log(message: str) -> None:
    print(message, flush=True)


def fetch_bytes(url: str, dest: Path, retries: int = 3) -> Path:
    if dest.exists() and dest.stat().st_size > 1000:
        log(f"Use cache {dest.name}")
        return dest
    last_error: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=180) as response:
                dest.write_bytes(response.read())
            return dest
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = exc
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"Download failed for {url}: {last_error}")


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6371000
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * radius * math.asin(min(1, math.sqrt(a)))


def norm(text: str) -> str:
    value = text.lower().replace("&", " and ").replace("'", "")
    value = value.replace("sainsbury s", "sainsburys").replace("sainsburys", "sainsburys")
    value = re.sub(r"[^a-z0-9]+", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def brand_key(text: str) -> str:
    value = norm(text)
    aliases = [
        ("tesco express", "tesco"),
        ("tesco", "tesco"),
        ("sainsburys", "sainsburys"),
        ("co operative", "coop"),
        ("co op", "coop"),
        ("coop", "coop"),
        ("marks and spencer", "ms"),
        ("m and s", "ms"),
        ("little waitrose", "waitrose"),
        ("waitrose", "waitrose"),
        ("morrisons", "morrisons"),
        ("asda", "asda"),
        ("aldi", "aldi"),
        ("lidl", "lidl"),
        ("iceland", "iceland"),
        ("budgens", "budgens"),
        ("spar", "spar"),
        ("londis", "londis"),
    ]
    for needle, key in aliases:
        if needle in value:
            return key
    return value.split(" ")[0] if value else ""


def size_class(fascia: str, retailer: str, size_band: str) -> str:
    label = f"{fascia} {retailer}".lower()
    if any(token in label for token in DISCOUNTERS):
        return "large"
    if any(token in label for token in SMALL_TOKENS):
        return "small"
    if size_band.startswith("<"):
        return "small"
    return "large"


def typical_hours(fascia: str, retailer: str) -> str:
    label = norm(f"{fascia} {retailer}")
    for key, hours in TYPICAL_HOURS.items():
        if key in label:
            return hours
    if any(token in label for token in SMALL_TOKENS) or "coop" in label.replace(" ", ""):
        return "Mo-Su 07:00-22:00"
    return "Mo-Su 08:00-21:00"


def parse_clock(value: str) -> int | None:
    match = re.fullmatch(r"(\d{1,2}):(\d{2})", value.strip())
    if not match:
        return None
    hour = int(match.group(1))
    minute = int(match.group(2))
    if hour == 24 and minute == 0:
        return 24 * 60
    if hour > 24 or minute > 59:
        return None
    return hour * 60 + minute


def expand_days(spec: str) -> list[int] | None:
    spec = spec.strip().lower()
    if not spec or spec in {"ph", "sh"}:
        return []
    days: list[int] = []
    for part in spec.split(","):
        part = part.strip()
        if "-" in part:
            start, end = [item.strip() for item in part.split("-", 1)]
            if start not in DAY_INDEX or end not in DAY_INDEX:
                return None
            index = DAY_INDEX[start]
            stop = DAY_INDEX[end]
            while True:
                days.append(index)
                if index == stop:
                    break
                index = (index + 1) % 7
        else:
            if part not in DAY_INDEX:
                return None
            days.append(DAY_INDEX[part])
    return days


def parse_opening_hours(raw: str) -> list[dict[str, object]] | None:
    text = raw.strip()
    if not text:
        return None
    week = [{"open": None, "close": None, "closed": True, "label": "Closed"} for _ in range(7)]
    if text in {"24/7", "Mo-Su 00:00-24:00", "00:00-24:00"}:
        return [
            {"open": 0, "close": 1440, "closed": False, "label": "Open 24 hours"}
            for _ in range(7)
        ]
    parsed_any = False
    for rule in text.split(";"):
        rule = rule.strip()
        if not rule:
            continue
        lower = rule.lower()
        if lower.startswith("ph") or lower.startswith("sh"):
            continue
        closed = " off" in f" {lower}" or lower.endswith("closed") or " closed" in lower
        time_match = re.search(r"(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})", rule)
        day_part = rule
        if time_match:
            day_part = rule[: time_match.start()].strip(" ,")
        elif closed:
            day_part = re.sub(r"\b(off|closed)\b", "", rule, flags=re.I).strip(" ,")
        else:
            return None
        days = expand_days(day_part) if day_part else list(range(7))
        if days is None:
            return None
        if not days:
            continue
        if closed and not time_match:
            for day in days:
                week[day] = {"open": None, "close": None, "closed": True, "label": "Closed"}
            parsed_any = True
            continue
        if not time_match:
            return None
        start = parse_clock(time_match.group(1))
        end = parse_clock(time_match.group(2))
        if start is None or end is None:
            return None
        label = f"{time_match.group(1)}–{time_match.group(2)}"
        if start == 0 and end == 1440:
            label = "Open 24 hours"
        for day in days:
            week[day] = {"open": start, "close": end, "closed": False, "label": label}
        parsed_any = True
    if not parsed_any:
        return None
    return week


def hours_flags(week: list[dict[str, object]]) -> tuple[bool, bool]:
    open24 = all(
        (not day["closed"]) and day["open"] == 0 and day["close"] == 1440 for day in week
    )
    late = False
    for day in week:
        if day["closed"] or day["close"] is None or day["open"] is None:
            continue
        close = int(day["close"])
        open_at = int(day["open"])
        if close >= 1440 or (close < open_at) or (close == 0 and open_at > 0):
            late = True
    return open24, late or open24


def load_geolytix() -> tuple[list[dict[str, str]], str]:
    csv_path = CACHE / "geolytix_retailpoints_v51_202612.csv"
    if not csv_path.exists():
        zip_path = fetch_bytes(GEOLYTIX_ZIP, CACHE / "GeolytixRetailPoints.zip")
        with zipfile.ZipFile(zip_path) as archive:
            names = [name for name in archive.namelist() if name.endswith(".csv")]
            if not names:
                raise RuntimeError("The Geolytix zip has no CSV file")
            csv_path.write_bytes(archive.read(names[0]))
            vintage = names[0]
    else:
        vintage = csv_path.name
    west, south, east, north = LONDON
    rows = []
    with csv_path.open(newline="", encoding="utf-8-sig") as handle:
        for row in csv.DictReader(handle):
            try:
                lon = float(row["long_wgs"])
                lat = float(row["lat_wgs"])
            except (KeyError, ValueError):
                continue
            if not (west <= lon <= east and south <= lat <= north):
                continue
            rows.append(row)
    log(f"Geolytix London stores: {len(rows)} from {vintage}")
    return rows, vintage


def load_osm() -> tuple[list[dict[str, object]], str]:
    cache = CACHE / "osm-grocery-london.json"
    if not cache.exists() or cache.stat().st_size < 1000:
        west, south, east, north = LONDON
        query = f"""
[out:json][timeout:180];
(
  node["shop"~"^(supermarket|convenience)$"]({south},{west},{north},{east});
  way["shop"~"^(supermarket|convenience)$"]({south},{west},{north},{east});
  relation["shop"~"^(supermarket|convenience)$"]({south},{west},{north},{east});
);
out center tags;
"""
        last_error = None
        for url in OVERPASS_URLS:
            try:
                body = urllib.parse.urlencode({"data": query}).encode()
                req = urllib.request.Request(url, data=body, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=180) as response:
                    cache.write_bytes(response.read())
                json.loads(cache.read_text())
                break
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                log(f"Overpass failed at {url}: {exc}")
        else:
            raise RuntimeError(f"Overpass download failed: {last_error}")
    payload = json.loads(cache.read_text())
    stamp = str(payload.get("osm3s", {}).get("timestamp_osm_base") or "unknown")
    points = []
    for element in payload.get("elements", []):
        tags = element.get("tags") or {}
        if element.get("type") == "node":
            lon, lat = element.get("lon"), element.get("lat")
        else:
            center = element.get("center") or {}
            lon, lat = center.get("lon"), center.get("lat")
        if lon is None or lat is None:
            continue
        points.append(
            {
                "lon": float(lon),
                "lat": float(lat),
                "name": tags.get("name") or "",
                "brand": tags.get("brand") or tags.get("operator") or "",
                "hours": tags.get("opening_hours") or "",
                "shop": tags.get("shop") or "",
            }
        )
    log(f"OSM grocery points: {len(points)}; timestamp {stamp}")
    return points, stamp


def match_hours(store: dict[str, str], osm: list[dict[str, object]]) -> dict[str, object] | None:
    lon = float(store["long_wgs"])
    lat = float(store["lat_wgs"])
    wanted = brand_key(f"{store['fascia']} {store['retailer']} {store['store_name']}")
    best = None
    best_score = None
    for point in osm:
        dist = haversine_m(lon, lat, float(point["lon"]), float(point["lat"]))
        if dist > 90:
            continue
        other = brand_key(f"{point['brand']} {point['name']}")
        brand_ok = bool(wanted and other and (wanted == other or wanted in other or other in wanted))
        if not brand_ok and dist > 35:
            continue
        if not point["hours"] and not brand_ok:
            continue
        score = dist - (40 if brand_ok else 0) - (10 if point["hours"] else 0)
        if best_score is None or score < best_score:
            best = point
            best_score = score
    return best


def build() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    stores_raw, geolytix_file = load_geolytix()
    osm, osm_stamp = load_osm()
    built = time.strftime("%Y-%m-%d")
    stores = []
    matched = 0
    estimated = 0
    for row in stores_raw:
        fascia = row["fascia"]
        retailer = row["retailer"]
        hit = match_hours(row, osm)
        hours_raw = ""
        hours_source = "brand-typical"
        hours_date = built
        estimated_hours = True
        if hit and hit.get("hours"):
            parsed = parse_opening_hours(str(hit["hours"]))
            if parsed:
                hours_raw = str(hit["hours"])
                hours_source = "osm"
                hours_date = osm_stamp[:10]
                estimated_hours = False
                week = parsed
                matched += 1
            else:
                hours_raw = typical_hours(fascia, retailer)
                week = parse_opening_hours(hours_raw)
                estimated += 1
        else:
            hours_raw = typical_hours(fascia, retailer)
            week = parse_opening_hours(hours_raw)
            estimated += 1
        if week is None:
            week = parse_opening_hours("Mo-Su 08:00-21:00")
            hours_raw = "Mo-Su 08:00-21:00"
            estimated_hours = True
            hours_source = "brand-typical"
        assert week is not None
        open24, late = hours_flags(week)
        klass = size_class(fascia, retailer, row["size_band"])
        stores.append(
            {
                "id": f"g-{row['id']}",
                "name": row["store_name"],
                "retailer": retailer,
                "fascia": fascia,
                "lat": round(float(row["lat_wgs"]), 6),
                "lon": round(float(row["long_wgs"]), 6),
                "postcode": row.get("postcode") or "",
                "sizeBand": row["size_band"],
                "sizeClass": klass,
                "discounter": any(token in f"{fascia} {retailer}".lower() for token in DISCOUNTERS),
                "hoursRaw": hours_raw,
                "hoursSource": hours_source,
                "hoursDate": hours_date,
                "hoursEstimated": estimated_hours,
                "open24h": open24,
                "lateNight": late,
                "week": week,
            }
        )
    payload = {
        "schemaVersion": 1,
        "builtAt": built,
        "walk": {"kmh": 4.8, "routeFactor": 1.25, "nearMetres": 400, "farMetres": 800},
        "sources": [
            {
                "id": "geolytix-retail-points-v51",
                "title": "Geolytix UK Retail Points",
                "vintage": "December 2026, file v51",
                "url": GEOLYTIX_PAGE,
                "licence": "CC0. Attribution: Retail Points © Geolytix copyright and database right 2026.",
                "notes": (
                    "Open grocery store list with retailer, fascia, and size band. "
                    f"The London extract uses {geolytix_file}."
                ),
            },
            {
                "id": "osm-grocery-hours",
                "title": "OpenStreetMap supermarket and convenience opening hours",
                "vintage": osm_stamp,
                "url": "https://www.openstreetmap.org/copyright",
                "licence": "Open Database Licence (ODbL)",
                "notes": (
                    "Hours come from the opening_hours tag. The build matches an OSM point to a "
                    "Geolytix store by distance and brand. If OSM has no usable hours, the store "
                    "uses labelled typical brand hours."
                ),
            },
        ],
        "counts": {
            "stores": len(stores),
            "osmHours": matched,
            "estimatedHours": estimated,
            "large": sum(1 for store in stores if store["sizeClass"] == "large"),
            "small": sum(1 for store in stores if store["sizeClass"] == "small"),
            "open24h": sum(1 for store in stores if store["open24h"]),
            "lateNight": sum(1 for store in stores if store["lateNight"]),
        },
        "stores": stores,
    }
    target = OUT / "groceries.json"
    target.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    log(f"Wrote {target}")
    log(json.dumps(payload["counts"]))


if __name__ == "__main__":
    build()
