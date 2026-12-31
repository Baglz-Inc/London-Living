#!/usr/bin/env python3
"""Rewrite culture.json so each listed building is stored once."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "public" / "data" / "london" / "culture.json"


def compact_places(places: dict, catalog: dict) -> dict:
    out = {}
    for place_id, row in places.items():
        entries = []
        for entry, name, grade, lon, lat, walk_m in row["buildings"]:
            key = str(entry)
            if key not in catalog:
                catalog[key] = [name, grade, lon, lat]
            entries.append([entry, walk_m])
        out[place_id] = {"buildings": entries, "areas": row["areas"]}
    return out


def main() -> None:
    data = json.loads(PATH.read_text())
    if "catalog" in data:
        print(f"{PATH} is already compact ({PATH.stat().st_size} bytes)")
        return
    catalog: dict[str, list] = {}
    payload = {
        "builtAt": data.get("builtAt", "2026-12-31"),
        "walk": data.get("walk", "Walk distance is straight-line metres times 1.25."),
        "catalog": catalog,
        "stations": compact_places(data["stations"], catalog),
        "boroughs": compact_places(data["boroughs"], catalog),
    }
    PATH.write_text(json.dumps(payload, separators=(",", ":")))
    print(f"Wrote {PATH} ({PATH.stat().st_size} bytes), catalog {len(catalog)}")


if __name__ == "__main__":
    main()
