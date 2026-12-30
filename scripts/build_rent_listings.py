#!/usr/bin/env python3
"""Combine public London rental listing files into one deduplicated table.

The script downloads existing public datasets. It does not scrape listing sites.
It writes:
  scripts/.cache/rent-listings-combined.json
  public/data/london/rent-sources.json
"""

from __future__ import annotations

import csv
import io
import json
import math
import re
import sqlite3
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "public" / "data" / "london"
UA = "london-where-to-live/4.0 (static personal site; public dataset rebuild)"

LONDON_BBOX = (51.28, -0.52, 51.70, 0.34)
POSTCODE_RE = re.compile(r"\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b")
OUTCODE_RE = re.compile(r"\b([A-Z]{1,2}\d[A-Z\d]?)\b")

SOURCES = [
    {
        "id": "psgpyc-kaggle",
        "title": "London Property Rental Dataset",
        "url": "https://www.kaggle.com/datasets/psgpyc/london-property-rental",
        "download": "https://www.kaggle.com/api/v1/datasets/download/psgpyc/london-property-rental",
        "file": "psgpyc-london-property-rental.zip",
        "licence": "MIT",
        "portal": "Rightmove",
        "datasetDate": "2024-05",
        "dateNote": "Kaggle last updated 3 May 2024. The file has no listing date column.",
    },
    {
        "id": "cmcevoy-2025",
        "title": "london_flats.csv",
        "url": "https://github.com/cmcevoy0405/london_recommendation_system/blob/main/london_house_prices/data_gathering/london_flats.csv",
        "download": "https://raw.githubusercontent.com/cmcevoy0405/london_recommendation_system/main/london_house_prices/data_gathering/london_flats.csv",
        "file": "london-rent-listings-2025.csv",
        "licence": "No licence stated",
        "portal": "Rightmove",
        "datasetDate": "2025-06",
        "dateNote": "Repository uploaded 10 June 2025. The file has no listing date column.",
    },
    {
        "id": "serganuf-2025",
        "title": "London_Rent Rightmove workbooks",
        "url": "https://github.com/SergAnuf/London_Rent/tree/main/data/raw",
        "download": "https://api.github.com/repos/SergAnuf/London_Rent/contents/data/raw",
        "file": "serganuf",
        "licence": "No licence stated",
        "portal": "Rightmove",
        "datasetDate": "2025-01",
        "dateNote": "Workbook names are dated 5 to 7 January 2025. Rows also carry addedOn dates.",
    },
    {
        "id": "jakeyk11-2023",
        "title": "london-2023-03-16.csv",
        "url": "https://github.com/jakeyk11/property-value-analysis/blob/main/data_directory/rental_data/london-2023-03-16.csv",
        "download": "https://raw.githubusercontent.com/jakeyk11/property-value-analysis/main/data_directory/rental_data/london-2023-03-16.csv",
        "file": "jakeyk11-london-2023-03-16.csv",
        "licence": "Apache-2.0 on the repository. The README says Rightmove does not authorise scrapers.",
        "portal": "Rightmove",
        "datasetDate": "2023-03",
        "dateNote": "File name date 16 March 2023.",
    },
    {
        "id": "tsteeley-2025",
        "title": "rentalFinder listings.csv",
        "url": "https://github.com/TSteeley/rentalFinder/blob/main/data/listings.csv",
        "download": "https://raw.githubusercontent.com/TSteeley/rentalFinder/main/data/listings.csv",
        "file": "tsteeley-listings.csv",
        "licence": "No licence stated",
        "portal": "Rightmove",
        "datasetDate": "2025-05",
        "dateNote": "Repository pushed 30 May 2025. The file has no listing date column.",
    },
    {
        "id": "fpcmotif-2026",
        "title": "london-rent-tracker sightings",
        "url": "https://github.com/fpcMotif/london-rent-tracker/blob/main/data/tracker.db",
        "download": "https://github.com/fpcMotif/london-rent-tracker/raw/main/data/tracker.db",
        "file": "fpcmotif-tracker.db",
        "licence": "No licence stated",
        "portal": "Rightmove, Zoopla, OpenRent, and build-to-rent",
        "datasetDate": "2026-10",
        "dateNote": "Tracker run date 22 October 2026. The file holds 2-bed listings only.",
    },
    {
        "id": "spareroom-kaggle-2023",
        "title": "Uk Room Prices",
        "url": "https://www.kaggle.com/datasets/kwewqaweae/uk-room-prices",
        "download": "https://www.kaggle.com/api/v1/datasets/download/kwewqaweae/uk-room-prices",
        "file": "kaggle-uk-room-prices.zip",
        "licence": "CC0",
        "portal": "SpareRoom",
        "datasetDate": "2023-04",
        "dateNote": "Snapshot files dated 16 and 17 April 2023.",
    },
    {
        "id": "zoopla-kaggle-2023",
        "title": "Listed Properties in London from Zoopla.co.uk",
        "url": "https://www.kaggle.com/datasets/datasciencerikiakbar/listed-properties-in-london-from-zooplacouk",
        "download": "https://www.kaggle.com/api/v1/datasets/download/datasciencerikiakbar/listed-properties-in-london-from-zooplacouk",
        "file": "kaggle-zoopla-london.zip",
        "licence": "CC BY-NC-SA 4.0",
        "portal": "Zoopla",
        "datasetDate": "2023-01",
        "dateNote": "Listed dates in the file are in January 2023.",
    },
    {
        "id": "onthemarket-hf-2026",
        "title": "UK rental listings by city from OnTheMarket",
        "url": "https://huggingface.co/datasets/bowmark-ai/onthemarket-uk-rents-by-city",
        "download": "https://huggingface.co/datasets/bowmark-ai/onthemarket-uk-rents-by-city/resolve/main/data/onthemarket-uk-rents-by-city-sample.csv",
        "file": "hf-onthemarket-sample.csv",
        "licence": "other, as stated on the Hugging Face card",
        "portal": "OnTheMarket",
        "datasetDate": "2026-12",
        "dateNote": "Sample collected 22 December 2026. London is one of the city samples.",
    },
]


def log(message: str) -> None:
    print(message, flush=True)


def fetch(url: str, dest: Path, data: bytes | None = None, retries: int = 4) -> Path:
    if dest.exists() and dest.stat().st_size > 0 and data is None:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    last_error: Exception | None = None
    for attempt in range(retries):
        try:
            headers = {"User-Agent": UA, "Accept": "*/*"}
            if data is not None:
                headers["Content-Type"] = "application/json"
            request = urllib.request.Request(
                url,
                data=data,
                headers=headers,
                method="POST" if data is not None else "GET",
            )
            with urllib.request.urlopen(request, timeout=120) as response:
                dest.write_bytes(response.read())
            return dest
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_error = exc
            time.sleep(2 ** attempt)
    raise RuntimeError(f"Download failed for {url}: {last_error}")


def parse_number(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if isinstance(value, float) and math.isnan(value):
            return None
        return float(value)
    text = str(value).strip()
    if not text or text.lower() in {"ask agent", "nan", "none", "null"}:
        return None
    text = text.replace(",", "").replace("£", "").replace("pcm", "").replace("pw", "")
    match = re.search(r"-?\d+(?:\.\d+)?", text)
    if not match:
        return None
    return float(match.group(0))


def month_from_text(value, fallback: str) -> str:
    if value is None or value == "":
        return fallback
    if isinstance(value, datetime):
        return value.strftime("%Y-%m")
    text = str(value).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%Y-%m-%dT%H:%M:%S", "%d %b %Y", "%dth %b %Y"):
        try:
            return datetime.strptime(text[:19].replace("Z", ""), fmt).strftime("%Y-%m")
        except ValueError:
            continue
    match = re.search(r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})\s+(\d{4})", text)
    if match:
        try:
            return datetime.strptime(
                f"{match.group(1)} {match.group(2)} {match.group(3)}", "%d %b %Y"
            ).strftime("%Y-%m")
        except ValueError:
            pass
    match = re.search(r"(20\d{2})-(\d{2})", text)
    if match:
        return f"{match.group(1)}-{match.group(2)}"
    return fallback


def in_london(lat: float, lon: float) -> bool:
    south, west, north, east = LONDON_BBOX
    return south <= lat <= north and west <= lon <= east


def extract_postcode(text: str) -> str | None:
    match = POSTCODE_RE.search((text or "").upper())
    if not match:
        return None
    raw = re.sub(r"\s+", "", match.group(1))
    return raw[:-3] + " " + raw[-3:]


def extract_outcode(text: str) -> str | None:
    postcode = extract_postcode(text)
    if postcode:
        return postcode.split()[0]
    matches = OUTCODE_RE.findall((text or "").upper())
    return matches[-1] if matches else None


def room_or_beds(property_type: str, bedrooms: float | None, rent: float) -> tuple[str, int] | None:
    kind = (property_type or "").lower()
    if "parking" in kind:
        return None
    shared = "share" in kind or kind.strip() == "room"
    if shared and rent <= 2500:
        return ("room", 0)
    if bedrooms is None:
        if "studio" in kind:
            return ("oneBed", 0)
        return None
    beds = int(bedrooms)
    if beds <= 0:
        return ("oneBed", 0)
    if beds == 1:
        return ("oneBed", 1)
    if beds == 2:
        return ("twoBed", 2)
    if beds == 3:
        return ("threeBed", 3)
    return ("fourBed", beds)


def monthly_from_price(text: str, fallback: float | None = None) -> float | None:
    raw = (text or "").lower()
    value = parse_number(text) if text else fallback
    if value is None:
        return None
    if "pw" in raw or "per week" in raw or "/week" in raw:
        return round(value * 52 / 12, 2)
    return value


class GeoCache:
    def __init__(self) -> None:
        self.outcodes: dict[str, dict | None] = {}
        self.postcodes: dict[str, dict | None] = {}
        path = CACHE / "rent-geocode-cache.json"
        if path.exists():
            payload = json.loads(path.read_text(encoding="utf-8"))
            self.outcodes = payload.get("outcodes") or {}
            self.postcodes = payload.get("postcodes") or {}

    def save(self) -> None:
        (CACHE / "rent-geocode-cache.json").write_text(
            json.dumps({"outcodes": self.outcodes, "postcodes": self.postcodes}),
            encoding="utf-8",
        )

    def lookup_postcodes(self, codes: list[str]) -> None:
        missing = [code for code in codes if code not in self.postcodes]
        for start in range(0, len(missing), 100):
            chunk = missing[start : start + 100]
            body = json.dumps({"postcodes": chunk}).encode("utf-8")
            dest = CACHE / f"postcodes-bulk-{start}-{len(chunk)}.json"
            if dest.exists():
                dest.unlink()
            fetch("https://api.postcodes.io/postcodes", dest, data=body)
            payload = json.loads(dest.read_text(encoding="utf-8"))
            for item in payload.get("result") or []:
                query = str(item.get("query") or "").upper()
                result = item.get("result")
                if result and result.get("latitude") is not None:
                    self.postcodes[query] = {
                        "lat": result["latitude"],
                        "lon": result["longitude"],
                        "outcode": result.get("outcode"),
                    }
                else:
                    self.postcodes[query] = None
            time.sleep(0.15)
        self.save()

    def lookup_outcodes(self, codes: list[str]) -> None:
        missing = [code for code in sorted(set(codes)) if code and code not in self.outcodes]
        for code in missing:
            dest = CACHE / "outcodes" / f"{code}.json"
            try:
                fetch(f"https://api.postcodes.io/outcodes/{urllib.parse.quote(code)}", dest)
                payload = json.loads(dest.read_text(encoding="utf-8"))
                result = payload.get("result") or {}
                if result.get("latitude") is None:
                    self.outcodes[code] = None
                else:
                    self.outcodes[code] = {
                        "lat": result["latitude"],
                        "lon": result["longitude"],
                    }
            except RuntimeError:
                self.outcodes[code] = None
            time.sleep(0.05)
        self.save()


def locate(geo: GeoCache, address: str, outcode: str | None, postcode: str | None):
    if postcode:
        hit = geo.postcodes.get(postcode.upper())
        if hit:
            return hit["lat"], hit["lon"], "postcode", hit.get("outcode") or outcode
    code = (outcode or extract_outcode(address) or "").upper()
    if code:
        hit = geo.outcodes.get(code)
        if hit:
            return hit["lat"], hit["lon"], "outcode", code
    return None


def add_listing(rows: list[dict], **kwargs) -> None:
    rent = kwargs.get("rent")
    if rent is None:
        return
    size = room_or_beds(kwargs.get("propertyType") or "", kwargs.get("bedrooms"), rent)
    if size is None:
        return
    home_size, beds = size
    if home_size == "room":
        if rent < 250 or rent > 2500:
            return
    elif rent < 400 or rent > 20000:
        return
    rows.append(
        {
            "sourceId": kwargs["sourceId"],
            "listingId": kwargs.get("listingId") or "",
            "address": kwargs.get("address") or "",
            "propertyType": kwargs.get("propertyType") or "",
            "rent": float(rent),
            "bedrooms": beds,
            "homeSize": home_size,
            "month": kwargs["month"],
            "lat": kwargs.get("lat"),
            "lon": kwargs.get("lon"),
            "precision": kwargs.get("precision") or "",
            "outcode": kwargs.get("outcode") or "",
            "postcode": kwargs.get("postcode") or "",
            "portal": kwargs.get("portal") or "",
        }
    )


def load_psgpyc(geo: GeoCache, source: dict) -> tuple[list[dict], dict]:
    path = fetch(source["download"], CACHE / source["file"])
    with zipfile.ZipFile(path) as archive:
        text = archive.read("rent_ads_rightmove_extended.csv").decode("utf-8", errors="replace")
    raw_rows = list(csv.DictReader(io.StringIO(text)))
    postcodes = []
    outcodes = []
    prepared = []
    short_term = 0
    for row in raw_rows:
        let_type = (row.get("Let type") or "").lower()
        if "short" in let_type:
            short_term += 1
            continue
        address = row.get("address") or ""
        postcode = extract_postcode(address)
        outcode = (row.get("subdistrict_code") or "").strip().upper() or extract_outcode(address)
        if postcode:
            postcodes.append(postcode)
        if outcode:
            outcodes.append(outcode)
        prepared.append((row, address, postcode, outcode))
    geo.lookup_postcodes(postcodes)
    geo.lookup_outcodes(outcodes)
    listings = []
    ungeocoded = 0
    for row, address, postcode, outcode in prepared:
        placed = locate(geo, address, outcode, postcode)
        if not placed:
            ungeocoded += 1
            continue
        lat, lon, precision, code = placed
        if not in_london(lat, lon):
            continue
        add_listing(
            listings,
            sourceId=source["id"],
            address=address,
            propertyType=row.get("PROPERTY TYPE") or "",
            rent=parse_number(row.get("rent")),
            bedrooms=parse_number(row.get("BEDROOMS")),
            month=source["datasetDate"],
            lat=lat,
            lon=lon,
            precision=precision,
            outcode=code,
            postcode=postcode or "",
            portal="Rightmove",
        )
    stats = {
        "rawRows": len(raw_rows),
        "shortTermDropped": short_term,
        "ungeocoded": ungeocoded,
        "keptBeforeDedupe": len(listings),
        "withFullPostcode": sum(1 for item in listings if item["precision"] == "postcode"),
        "withOutcodeCentroid": sum(1 for item in listings if item["precision"] == "outcode"),
    }
    return listings, stats


def load_cmcevoy(source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    listings = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        for row in csv.DictReader(handle):
            lat = parse_number(row.get("latitude"))
            lon = parse_number(row.get("longitude"))
            if lat is None or lon is None or not in_london(lat, lon):
                continue
            add_listing(
                listings,
                sourceId=source["id"],
                listingId=row.get("property_id") or "",
                address=row.get("address") or "",
                propertyType="",
                rent=parse_number(row.get("price")),
                bedrooms=parse_number(row.get("bedrooms")),
                month=source["datasetDate"],
                lat=lat,
                lon=lon,
                precision="point",
                outcode=(row.get("postcode") or "").strip().upper(),
                postcode="",
                portal="Rightmove",
            )
    return listings


def load_jakey(source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    listings = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        for row in csv.DictReader(handle):
            lat = parse_number(row.get("Latitude"))
            lon = parse_number(row.get("Longitude"))
            if lat is None or lon is None or not in_london(lat, lon):
                continue
            beds = parse_number(row.get("Bedrooms"))
            kind = row.get("Property Type") or ""
            description = row.get("Description") or ""
            if beds is None and "studio" in f"{kind} {description}".lower():
                beds = 0
            url = row.get("Url") or ""
            listing_id = ""
            match = re.search(r"/properties/(\d+)", url)
            if match:
                listing_id = match.group(1)
            add_listing(
                listings,
                sourceId=source["id"],
                listingId=listing_id,
                address=row.get("Address") or "",
                propertyType=kind,
                rent=parse_number(row.get("Monthly Rental")),
                bedrooms=beds,
                month=source["datasetDate"],
                lat=lat,
                lon=lon,
                precision="point",
                outcode=extract_outcode(row.get("Address") or "") or "",
                portal="Rightmove",
            )
    return listings


def load_tsteeley(source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    listings = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        for row in csv.DictReader(handle):
            lat = parse_number(row.get("lat"))
            lon = parse_number(row.get("lon"))
            if lat is None or lon is None or not in_london(lat, lon):
                continue
            add_listing(
                listings,
                sourceId=source["id"],
                listingId=str(row.get("id") or ""),
                address=row.get("displayAddress") or "",
                propertyType=row.get("propertySubType") or "",
                rent=parse_number(row.get("price")),
                bedrooms=parse_number(row.get("bedrooms")),
                month=source["datasetDate"],
                lat=lat,
                lon=lon,
                precision="point",
                outcode=extract_outcode(row.get("displayAddress") or "") or "",
                postcode=extract_postcode(row.get("displayAddress") or "") or "",
                portal="Rightmove",
            )
    return listings


def load_serganuf(source: dict) -> list[dict]:
    from python_calamine import CalamineWorkbook

    folder = CACHE / "serganuf"
    folder.mkdir(parents=True, exist_ok=True)
    index_path = CACHE / "serganuf-index.json"
    fetch(source["download"], index_path)
    files = json.loads(index_path.read_text(encoding="utf-8"))
    listings = []
    seen = set()
    for item in files:
        dest = folder / item["name"]
        fetch(item["download_url"], dest)
        workbook = CalamineWorkbook.from_path(str(dest))
        sheet = workbook.get_sheet_by_name(workbook.sheet_names[0]).to_python()
        if not sheet:
            continue
        header = [str(cell) if cell is not None else "" for cell in sheet[0]]
        idx = {name: i for i, name in enumerate(header)}
        needed = ["id", "price", "bedrooms", "coordinates/latitude", "coordinates/longitude"]
        if any(name not in idx for name in needed):
            log(f"Skip {dest.name}: missing columns")
            continue
        for row in sheet[1:]:
            listing_id = str(row[idx["id"]] or "")
            if listing_id and listing_id in seen:
                continue
            lat = parse_number(row[idx["coordinates/latitude"]])
            lon = parse_number(row[idx["coordinates/longitude"]])
            if lat is None or lon is None or not in_london(lat, lon):
                continue
            rent = monthly_from_price(str(row[idx["price"]] or ""))
            kind = str(row[idx["propertyType"]] or "") if "propertyType" in idx else ""
            month = source["datasetDate"]
            if "addedOn" in idx:
                month = month_from_text(row[idx["addedOn"]], month)
            elif "firstVisibleDate" in idx:
                month = month_from_text(row[idx["firstVisibleDate"]], month)
            before = len(listings)
            add_listing(
                listings,
                sourceId=source["id"],
                listingId=listing_id,
                address=str(row[idx["displayAddress"]] or "") if "displayAddress" in idx else "",
                propertyType=kind,
                rent=rent,
                bedrooms=parse_number(row[idx["bedrooms"]]),
                month=month,
                lat=lat,
                lon=lon,
                precision="point",
                outcode=str(row[idx["outcode"]] or "") if "outcode" in idx else "",
                portal="Rightmove",
            )
            if listing_id and len(listings) > before:
                seen.add(listing_id)
        log(f"Read {dest.name}")
    return listings


def load_tracker(source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    con = sqlite3.connect(path)
    listings = []
    for row in con.execute(
        "SELECT source, listing_id, address, postcode_district, price_pcm, beds, lat, lng, run_date FROM sightings"
    ):
        portal, listing_id, address, district, price, beds, lat, lon, run_date = row
        if lat is None or lon is None or not in_london(float(lat), float(lon)):
            continue
        add_listing(
            listings,
            sourceId=source["id"],
            listingId=f"{portal}:{listing_id}",
            address=address or "",
            propertyType="",
            rent=parse_number(price),
            bedrooms=parse_number(beds),
            month=month_from_text(run_date, source["datasetDate"]),
            lat=float(lat),
            lon=float(lon),
            precision="point",
            outcode=district or "",
            portal=str(portal or ""),
        )
    con.close()
    return listings


def load_spareroom(geo: GeoCache, source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    listings = []
    outcodes = []
    prepared = []
    with zipfile.ZipFile(path) as archive:
        # Use the later snapshot. The two files overlap.
        name = "Spareroom2023-04-17.csv"
        text = archive.read(name).decode("utf-8", errors="replace")
    for row in csv.DictReader(io.StringIO(text)):
        kind = row.get("property_type") or ""
        if "share" not in kind.lower() and "room" not in kind.lower():
            continue
        outcode = (row.get("postal_code_area") or "").strip().upper()
        if not outcode:
            continue
        rent = monthly_from_price(row.get("price") or "")
        outcodes.append(outcode)
        prepared.append((row, outcode, rent, kind))
    geo.lookup_outcodes(outcodes)
    for row, outcode, rent, kind in prepared:
        hit = geo.outcodes.get(outcode)
        if not hit or not in_london(hit["lat"], hit["lon"]):
            continue
        link = row.get("property_link") or ""
        match = re.search(r"flatshare_id=(\d+)", link)
        add_listing(
            listings,
            sourceId=source["id"],
            listingId=match.group(1) if match else "",
            address=row.get("location") or "",
            propertyType=kind or "Room share",
            rent=rent,
            bedrooms=0,
            month=month_from_text(row.get("asof_date"), source["datasetDate"]),
            lat=hit["lat"],
            lon=hit["lon"],
            precision="outcode",
            outcode=outcode,
            portal="SpareRoom",
        )
    return listings


def load_zoopla(geo: GeoCache, source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    with zipfile.ZipFile(path) as archive:
        text = archive.read("zooplacouk_londonlistedproperties.csv").decode("utf-8", errors="replace")
    listings = []
    outcodes = []
    prepared = []
    for row in csv.DictReader(io.StringIO(text), delimiter="|"):
        location = row.get("location") or ""
        outcode = extract_outcode(location)
        if outcode:
            outcodes.append(outcode)
        prepared.append((row, location, outcode))
    geo.lookup_outcodes(outcodes)
    for row, location, outcode in prepared:
        if not outcode or not geo.outcodes.get(outcode):
            continue
        hit = geo.outcodes[outcode]
        if not in_london(hit["lat"], hit["lon"]):
            continue
        link = row.get("listing_link") or ""
        match = re.search(r"/details/(\d+)", link)
        add_listing(
            listings,
            sourceId=source["id"],
            listingId=match.group(1) if match else "",
            address=location,
            propertyType=row.get("listing_title") or "",
            rent=monthly_from_price(row.get("listing_price_pcm") or ""),
            bedrooms=parse_number(row.get("bedroom")),
            month=month_from_text(row.get("listed"), source["datasetDate"]),
            lat=hit["lat"],
            lon=hit["lon"],
            precision="outcode",
            outcode=outcode,
            portal="Zoopla",
        )
    return listings


def load_onthemarket(geo: GeoCache, source: dict) -> list[dict]:
    path = fetch(source["download"], CACHE / source["file"])
    listings = []
    outcodes = []
    prepared = []
    with path.open(newline="", encoding="utf-8", errors="replace") as handle:
        for row in csv.DictReader(handle):
            if (row.get("city") or "").strip().lower() != "london":
                continue
            address = row.get("address") or ""
            outcode = extract_outcode(address)
            if outcode:
                outcodes.append(outcode)
            prepared.append((row, address, outcode))
    geo.lookup_outcodes(outcodes)
    for row, address, outcode in prepared:
        if not outcode or not geo.outcodes.get(outcode):
            continue
        hit = geo.outcodes[outcode]
        beds = parse_number(row.get("bedrooms"))
        kind = row.get("property_type") or ""
        if beds is None and "studio" in f"{kind} {row.get('title') or ''}".lower():
            beds = 0
        add_listing(
            listings,
            sourceId=source["id"],
            listingId=row.get("listing_id") or "",
            address=address,
            propertyType=kind,
            rent=parse_number(row.get("rent_pcm_gbp")),
            bedrooms=beds,
            month=month_from_text(row.get("collected_at"), source["datasetDate"]),
            lat=hit["lat"],
            lon=hit["lon"],
            precision="outcode",
            outcode=outcode,
            portal="OnTheMarket",
        )
    return listings


def dedupe(listings: list[dict]) -> list[dict]:
    precision_rank = {"point": 3, "postcode": 2, "outcode": 1}
    ordered = sorted(
        listings,
        key=lambda item: (
            item["month"],
            precision_rank.get(item["precision"], 0),
        ),
        reverse=True,
    )
    kept = []
    seen_ids = set()
    seen_points = set()
    seen_coarse = set()
    for item in ordered:
        ident = (item["portal"], item["listingId"])
        if item["listingId"] and ident in seen_ids:
            continue
        address_key = re.sub(r"[^a-z0-9]", "", item["address"].lower())[:48]
        coarse = (
            item["homeSize"],
            round(item["rent"]),
            item.get("outcode") or "",
            address_key,
        )
        if item["precision"] == "point":
            point = (
                round(item["lat"], 4),
                round(item["lon"], 4),
                item["homeSize"],
                round(item["rent"] / 10) * 10,
            )
            if point in seen_points:
                continue
            seen_points.add(point)
        elif address_key and coarse in seen_coarse:
            continue
        if address_key:
            seen_coarse.add(coarse)
        if item["listingId"]:
            seen_ids.add(ident)
        kept.append(item)
    return kept


def source_by_id(source_id: str) -> dict:
    return next(item for item in SOURCES if item["id"] == source_id)


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    geo = GeoCache()
    collected: dict[str, list[dict]] = {}
    extra_stats: dict[str, dict] = {}

    log("Load Kaggle London Property Rental Dataset")
    psgpyc, extra_stats["psgpyc-kaggle"] = load_psgpyc(geo, source_by_id("psgpyc-kaggle"))
    collected["psgpyc-kaggle"] = psgpyc

    loaders = {
        "cmcevoy-2025": lambda: load_cmcevoy(source_by_id("cmcevoy-2025")),
        "jakeyk11-2023": lambda: load_jakey(source_by_id("jakeyk11-2023")),
        "tsteeley-2025": lambda: load_tsteeley(source_by_id("tsteeley-2025")),
        "serganuf-2025": lambda: load_serganuf(source_by_id("serganuf-2025")),
        "fpcmotif-2026": lambda: load_tracker(source_by_id("fpcmotif-2026")),
        "spareroom-kaggle-2023": lambda: load_spareroom(geo, source_by_id("spareroom-kaggle-2023")),
        "zoopla-kaggle-2023": lambda: load_zoopla(geo, source_by_id("zoopla-kaggle-2023")),
        "onthemarket-hf-2026": lambda: load_onthemarket(geo, source_by_id("onthemarket-hf-2026")),
    }
    for source_id, loader in loaders.items():
        log(f"Load {source_id}")
        collected[source_id] = loader()
        log(f"  kept {len(collected[source_id])}")

    combined = []
    report = []
    for source in SOURCES:
        rows = collected.get(source["id"]) or []
        months = sorted({row["month"] for row in rows if row.get("month")})
        report.append(
            {
                "id": source["id"],
                "title": source["title"],
                "url": source["url"],
                "licence": source["licence"],
                "portal": source["portal"],
                "datasetDate": source["datasetDate"],
                "dateNote": source["dateNote"],
                "listingCountKept": len(rows),
                "dateRange": [months[0], months[-1]] if months else [source["datasetDate"], source["datasetDate"]],
                "precision": {
                    "point": sum(1 for row in rows if row["precision"] == "point"),
                    "postcode": sum(1 for row in rows if row["precision"] == "postcode"),
                    "outcode": sum(1 for row in rows if row["precision"] == "outcode"),
                },
                "extra": extra_stats.get(source["id"]) or {},
            }
        )
        combined.extend(rows)

    deduped = dedupe(combined)
    log(f"Combined {len(combined)}; after dedupe {len(deduped)}")
    payload = {
        "builtAt": time.strftime("%Y-%m-%d"),
        "targetMonth": "2026-11",
        "sources": report,
        "listings": deduped,
        "combinedBeforeDedupe": len(combined),
        "combinedAfterDedupe": len(deduped),
    }
    (CACHE / "rent-listings-combined.json").write_text(
        json.dumps(payload), encoding="utf-8"
    )
    public = {
        "builtAt": payload["builtAt"],
        "combinedBeforeDedupe": len(combined),
        "combinedAfterDedupe": len(deduped),
        "sources": report,
        "notes": [
            "The build uses existing public dataset files. It does not scrape listing sites.",
            "Rows with only a postcode district use the postcodes.io district centroid.",
            "A district centroid is less precise than a listing coordinate.",
        ],
    }
    (OUT / "rent-sources.json").write_text(json.dumps(public, indent=2), encoding="utf-8")
    log(f"Wrote {CACHE / 'rent-listings-combined.json'}")


if __name__ == "__main__":
    main()
